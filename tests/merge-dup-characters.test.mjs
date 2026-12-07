// 同一人拆成两条目的归并（analysis/merge-dup-characters.mjs）单测
// 守护两件事：①归并规则本身（别名／笔记／统计／关系怎么并）在样例上是对的；②真库里那两对已经并干净、账也对得上
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MERGES, mergeCharacters, listCandidates, recountTiers, renameKeep, stripSelfRefs } from '../analysis/merge-dup-characters.mjs';
import { verifyIds } from '../analysis/verify-ids.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const bookFile = bid => new URL(`../plugin/data/books/${bid}/book.json`, import.meta.url);
const clone = o => JSON.parse(JSON.stringify(o));

test('mergeCharacters：keep 空着的字段用 drop 的补，别名与拼音取并集，名册笔记按块取并集', () => {
  const keep = { id: 'jia', name: '甲', aliases: ['小甲'], pinyin: 'jia,xiaojia', seal: '<svg>甲</svg>', rosterNotes: [{ chunk: 4, note: '四' }], relationships: [{ name: '乙', relation: '儿子', id: 'yi' }] };
  const drop = { id: 'jiaren', name: '甲氏', aliases: ['小甲', '甲家主母'], pinyin: 'jiaren,jiazhumu', faction: '李家', cultivation: '练气一层', rosterNotes: [{ chunk: 5, note: '五' }, { chunk: 3, note: '三' }, { chunk: 4, note: '四的另一种说法' }], seal: '<svg>李家</svg>' };
  const notes = mergeCharacters(keep, drop);
  assert.equal(keep.faction, '李家');
  assert.equal(keep.cultivation, '练气一层');
  assert.deepEqual(keep.aliases, ['小甲', '甲氏', '甲家主母'], 'drop 的名字收作别名，已有的不重复');
  assert.equal(keep.pinyin, 'jia,xiaojia,jiaren,jiazhumu');
  assert.deepEqual(keep.rosterNotes.map(n => n.chunk + n.note), ['3三', '4四', '5五'], '按块排序，同一块 keep 的说法优先');
  assert.deepEqual(keep.relationships, [{ name: '乙', relation: '儿子', id: 'yi' }]);
  assert.ok(notes.includes('faction') && notes.includes('别名 +2（甲氏、甲家主母）') && notes.includes('名册笔记 +2'), notes.join('｜'));
  assert.equal(keep.seal, '<svg>李家</svg>', '刚补上势力、自己那枚没带势力小字时用 drop 那枚');
});

test('mergeCharacters：drop 名下的关系并过去（已有的不加），经历与原文取并集', () => {
  const keep = { id: 'a', name: '甲', relationships: [{ name: '乙', relation: '儿子', id: 'yi' }], timeline: [{ chapter: 3, event: '出场' }] };
  const drop = { id: 'a2', name: '甲氏', relationships: [{ name: '乙', relation: '儿子', id: 'yi' }, { name: '丙', relation: '父亲', id: 'bing' }], timeline: [{ chapter: 1, event: '出生' }, { chapter: 3, event: '出场' }], evidence: ['【甲】原文一'] };
  mergeCharacters(keep, drop);
  assert.deepEqual(keep.relationships.map(r => r.name + r.relation), ['乙儿子', '丙父亲']);
  assert.deepEqual(keep.timeline.map(t => t.chapter), [3, 1]);
  assert.deepEqual(keep.evidence, ['【甲】原文一']);
});

test('mergeCharacters：统计——两边数的是同一份（提及数一样）时不加，否则相加；章数取大、起止取宽', () => {
  const same = mergeCharacters({ mentions: 28, chapterCount: 18, firstChapter: 8, lastChapter: 789 }, { mentions: 28, chapterCount: 18, firstChapter: 8, lastChapter: 789 });
  assert.deepEqual(same, [], '一模一样的统计不该有任何改动');
  const diff = mergeCharacters({ mentions: 46, chapterCount: 15, firstChapter: 275, lastChapter: 486 }, { mentions: 43, chapterCount: 18, firstChapter: 214, lastChapter: 751 });
  assert.equal(diff.join('｜'), '统计 46→89、15→18、275→214、486→751');
});

test('listCandidates：列出「名字正好是别的条目别名」的条目，不把别名主人自己算进去', () => {
  const book = { characters: [
    { id: 'a', name: '甲', aliases: ['甲氏', '小甲'] },
    { id: 'a2', name: '甲氏', mentions: 3, firstChapter: 1 },
    { id: 'b', name: '小甲', mentions: 5, firstChapter: 2 },
    { id: 'c', name: '丙', aliases: [] },
  ] };
  const rows = listCandidates(book).map(r => `${r.name}(${r.id})←→${r.other}(${r.otherId})`);
  assert.deepEqual(rows.sort(), ['小甲(b)←→甲(a)', '甲氏(a2)←→甲(a)'].sort());
});

test('renameKeep：显名后旧名收作别名，别人卡上指到它且写着旧名的条目跟着改口', () => {
  const book = { characters: [
    { id: 'a', name: '短名', aliases: ['别甲'], relationships: [{ name: '乙', relation: '友', id: 'b' }] },
    { id: 'b', name: '乙', relationships: [{ name: '短名', relation: '友', id: 'a' }, { name: '短名', relation: '弟子', id: 'a' }, { name: '丙', relation: '父', id: 'c' }] },
    { id: 'c', name: '丙', relationships: [] },
  ] };
  assert.equal(renameKeep(book, 'a', '全名'), '短名');
  const a = book.characters.find(c => c.id === 'a');
  assert.equal(a.name, '全名');
  assert.deepEqual(a.aliases, ['别甲', '短名']);
  const b = book.characters.find(c => c.id === 'b');
  assert.deepEqual(b.relationships.map(r => r.name), ['全名', '全名', '丙'], '写着旧名的改口，别的条目不动');
  assert.equal(renameKeep(book, 'a', '全名'), null, '同名不再改');
});

test('stripSelfRefs：并出来指向自己的关系条目清掉，别人的不动', () => {
  const book = { characters: [
    { id: 'a', name: '甲', relationships: [{ name: '甲氏', relation: '师父', id: 'a' }, { name: '乙', relation: '友', id: 'b' }] },
    { id: 'b', name: '乙', relationships: [{ name: '丙', relation: '子', id: 'c' }] },
    { id: 'c', name: '丙', relationships: [] },
  ] };
  assert.equal(stripSelfRefs(book), 1);
  assert.deepEqual(book.characters[0].relationships.map(r => r.name), ['乙']);
  assert.equal(stripSelfRefs(book), 0);
});

test('recountTiers：分层计数按人物表现状重算，不按格减（存量多记的也一并纠正）；没变不报', () => {
  const book = { stats: { tiers: { 1: 1, 2: 3, 3: 2 } }, characters: [{ tier: 1 }, { tier: 2 }, { tier: 2 }, { tier: 3 }, { tier: 3 }, {}] };
  assert.equal(recountTiers(book), '2层 3→2');
  assert.deepEqual(book.stats.tiers, { 1: 1, 2: 2, 3: 2 });
  assert.equal(recountTiers(book), null);
  assert.equal(recountTiers({ characters: [] }), null, '没有 stats 的书不动');
});

test('真库：两对已并干净——旧 id 不在书里、没人再指它，留着的条目带上了别名与笔记，注册表记着账', () => {
  const lock = JSON.parse(fs.readFileSync(new URL('../analysis/id-lock.json', import.meta.url), 'utf8'));
  for (const m of MERGES) {
    const book = JSON.parse(fs.readFileSync(bookFile(m.book), 'utf8'));
    const keep = book.characters.find(c => c.id === m.keep);
    const gone = book.characters.find(c => c.id === m.drop);
    assert.ok(keep, `${m.book}/${m.keep} 应该在`);
    assert.equal(gone, undefined, `${m.book}/${m.drop} 应该已并掉`);
    assert.equal(book.characters.some(c => (c.relationships || []).some(r => r.id === m.drop)), false, '不该还有关系指到并掉的 id');
    assert.equal(lock.merged[m.book][m.drop].into, m.keep, '注册表的归并账');
    assert.equal(lock.chars[m.book][m.drop], undefined, '并掉的 id 从冻结表挪进归并账');
    assert.ok(listCandidates(book).every(r => r.id !== m.drop && r.otherId !== m.drop));
  }
  const xj = JSON.parse(fs.readFileSync(bookFile('xuanjianxianzu'), 'utf8'));
  const ren = xj.characters.find(c => c.id === 'renpinger'), dou = xj.characters.find(c => c.id === 'doufuren');
  assert.ok(ren.aliases.includes('任氏') && ren.faction === '李家' && ren.seal.includes('李家'), '任屏儿：别名、势力、印章');
  assert.deepEqual(ren.rosterNotes.map(n => n.chunk), [0, 1]);
  assert.equal(ren.mentions, 28, '两边原本数的是同一份，提及数不加');
  assert.ok(dou.aliases.includes('窦氏') && dou.aliases.includes('主母'), '窦夫人：别名并进来');
  assert.deepEqual(dou.rosterNotes.map(n => n.chunk), [3, 4, 5, 6]);
  assert.equal(dou.mentions, 89, '两边各数各的，提及数相加');
  assert.deepEqual(xj.stats.tiers, { 1: 24, 2: 331, 3: 380 }, '分层计数与人物表一致');
  const pt = JSON.parse(fs.readFileSync(new URL('../plugin/data/books/xuanjianxianzu/portraits.json', import.meta.url), 'utf8'));
  for (const id of Object.keys(pt)) assert.ok(xj.characters.some(c => c.id === id), `立绘索引里挂着书里没有的人：${id}`);
  assert.deepEqual(verifyIds().errors, []);
});
