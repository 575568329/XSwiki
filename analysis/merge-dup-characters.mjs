#!/usr/bin/env node
// 同一人拆成两条目的归并（layout v2，2026-12-07）
// 背景：名册按名字合并、wiki 关系按名字与别名吸收，同一个人会各成一条——「任屏儿（别名任氏）」与「任氏」、
//       「窦夫人（别名窦氏）」与「窦氏」。人物 id 是全库主键（立绘、档案、读者本机的立绘库都按它存），归并要留账。
// 规则（MERGES 里每一对都是认定过才写进来的）：
//   keep 留、drop 并进 keep——drop 名下的关系条目并过去（已有的不加）；全书 relationships[].id 指到 drop 的改指 keep；
//   别名、拼音取并集（drop 的名字收作别名）；名册笔记按块取并集；keep 空着的字段用 drop 的补；
//   提及数相加（两边原本数的就是同一份时不加）、章数取大、起止章取宽；分层计数按人物表重算；
//   drop 名下有立绘的先不并（立绘与档案要人工搬）；
//   注册表 analysis/id-lock.json 记进 merged（drop 的 id → keep 的 id），verify-ids 认这本账。
// 用法：node analysis/merge-dup-characters.mjs --dry    只报告
//       node analysis/merge-dup-characters.mjs         改 plugin/data/books/<书id>/book.json 与注册表
//       node analysis/merge-dup-characters.mjs --list  列出「名字正好是别的条目的别名」的疑似重复（只报告，并不并要人定）
// 改完须跑：node analysis/sync-data.mjs → npm test
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BOOKS = path.join(ROOT, 'plugin', 'data', 'books');
const LOCK_FILE = path.join(ROOT, 'analysis', 'id-lock.json');

// 归并表：book／keep／drop 都是人物 id，note 写认定依据
export const MERGES = [
  { book: 'xuanjianxianzu', keep: 'renpinger', drop: 'renshi', note: '「任屏儿」（别名任氏）与「任氏」：两边的提及统计一模一样，「任氏」的名册笔记里写着「几年前刚送走自己的父亲任平安」' },
  { book: 'xuanjianxianzu', keep: 'doufuren', drop: 'doushi', note: '「窦夫人」（别名窦氏）与「窦氏」：两边的名册笔记都写她是李玄宣之妻、李渊修与李渊平之母，境界胎息五层→胎息巅峰→练气一层首尾相接' },
];

const readJSON = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const empty = v => v == null || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !!v && !Object.keys(v).length);
// 并集：a 在前，b 里键没见过的接在后面
const unionBy = (a, b, key) => { const out = [...(a || [])], seen = new Set(out.map(key)); for (const x of b || []) { const k = key(x); if (!seen.has(k)) { seen.add(k); out.push(x); } } return out; };

// 在 keep 上并（调用方要留原样就传副本）；返回补了哪些
export function mergeCharacters(keep, drop) {
  const notes = [];
  for (const k of ['faction', 'identity', 'cultivation', 'status', 'gender', 'generation', 'toProtagonist', 'role', 'visualLine', 'importance', 'oneLiner', 'oneLinerSafe', 'stages'])
    if (empty(keep[k]) && !empty(drop[k])) { keep[k] = drop[k]; notes.push(k); }
  if (!empty(drop.persona)) {
    keep.persona = keep.persona || {};
    for (const [k, v] of Object.entries(drop.persona)) if (empty(keep.persona[k]) && !empty(v)) { keep.persona[k] = v; notes.push('persona.' + k); }
  }
  for (const [k, key] of [['relationships', r => r.name + '：' + r.relation], ['timeline', t => t.chapter + '：' + t.event], ['evidence', e => String(e)], ['rosterNotes', n => n.chunk]]) {
    if (empty(drop[k])) continue;
    const had = (keep[k] || []).length;
    keep[k] = unionBy(keep[k], drop[k], key);
    if (k === 'rosterNotes') keep[k].sort((a, b) => a.chunk - b.chunk);
    if (keep[k].length > had) notes.push(`${{ relationships: '关系', timeline: '经历', evidence: '原文', rosterNotes: '名册笔记' }[k]} +${keep[k].length - had}`);
  }
  const names = new Set([keep.name, ...(keep.aliases || [])]);
  const add = [drop.name, ...(drop.aliases || [])].filter(n => n && !names.has(n) && names.add(n));
  if (add.length) { keep.aliases = [...(keep.aliases || []), ...add]; notes.push(`别名 +${add.length}（${add.join('、')}）`); }
  const py = [...new Set([...String(keep.pinyin || '').split(','), ...String(drop.pinyin || '').split(',')])].filter(Boolean);
  if (py.length && py.join(',') !== keep.pinyin) { keep.pinyin = py.join(','); notes.push('拼音'); }
  // 统计：两边数的是同一份（名字与别名各立了一条，数字一模一样）时提及数不加；缺的字段不动
  const num = k => [keep[k], drop[k]].filter(v => typeof v === 'number' && !Number.isNaN(v));
  const st = {}, st0 = {};
  if (drop.mentions !== keep.mentions && num('mentions').length) st.mentions = num('mentions').reduce((a, b) => a + b, 0);
  if (num('chapterCount').length) st.chapterCount = Math.max(...num('chapterCount'));
  const pos = num('firstChapter').filter(v => v > 0);
  if (pos.length) st.firstChapter = Math.min(...pos);
  if (num('lastChapter').length) st.lastChapter = Math.max(...num('lastChapter'));
  for (const k of Object.keys(st)) st0[k] = keep[k];
  Object.assign(keep, st);
  const diff = Object.keys(st).filter(k => st[k] !== st0[k]);
  if (diff.length) notes.push(`统计 ${diff.map(k => `${st0[k]}→${st[k]}`).join('、')}`);
  // 印章：keep 刚补上势力、自己那枚没带势力小字时，用 drop 那枚同姓的
  if (notes.includes('faction') && drop.seal && keep.seal && keep.seal !== drop.seal && !keep.seal.includes(keep.faction) && drop.seal.includes(keep.faction)) { keep.seal = drop.seal; notes.push('印章'); }
  return notes;
}

// 分层计数按人物表现状重算（不按格减：存量那一格本来就多记过，减一只是把旧偏差原样带走）；没变返回 null
export function recountTiers(book) {
  if (!book.stats) return null;
  const t = {};
  for (const c of book.characters) if (c.tier != null) t[c.tier] = (t[c.tier] || 0) + 1;
  const next = Object.keys(t).sort((a, b) => a - b).reduce((o, k) => (o[k] = t[k], o), {});
  const was = book.stats.tiers || {};
  book.stats.tiers = next;
  const changed = Object.keys(next).filter(k => next[k] !== was[k]);
  return changed.length ? changed.map(k => `${k}层 ${was[k] ?? 0}→${next[k]}`).join('、') : null;
}

export function listCandidates(book) {
  const byName = new Map(book.characters.map(c => [c.name, c]));
  const owner = new Map();
  for (const c of book.characters) for (const a of c.aliases || []) if (!owner.has(a)) owner.set(a, c);
  const out = [];
  for (const c of book.characters) {
    const o = owner.get(c.name);
    if (!o || o.id === c.id) continue;
    out.push({ name: c.name, id: c.id, other: o.name, otherId: o.id, mentions: c.mentions, otherMentions: o.mentions, first: c.firstChapter, otherFirst: o.firstChapter });
  }
  return out;
}

function main() {
  const dry = process.argv.includes('--dry'), list = process.argv.includes('--list');
  if (list) {
    for (const bid of fs.readdirSync(BOOKS)) {
      const f = path.join(BOOKS, bid, 'book.json');
      if (!fs.existsSync(f)) continue;
      const book = readJSON(f);
      const rows = listCandidates(book).sort((a, b) => Math.max(b.mentions, b.otherMentions) - Math.max(a.mentions, a.otherMentions));
      if (!rows.length) continue;
      console.log(`《${book.title}》名字正好是别的条目别名的：${rows.length} 对（只报告；已并掉的不会再出现，剩下的逐对看是不是同一个人）`);
      for (const r of rows) console.log(`  ·「${r.name}」(${r.id}，提及 ${r.mentions}，首现 ${r.first}) ←→ 「${r.other}」(${r.otherId}，提及 ${r.otherMentions}，首现 ${r.otherFirst})`);
    }
    return;
  }
  const lock = fs.existsSync(LOCK_FILE) ? readJSON(LOCK_FILE) : { version: 1, books: {}, chars: {} };
  lock.merged = lock.merged || {};
  const touched = new Map();                                   // 书 id → 改过的 book 对象
  let n = 0, bad = 0;
  for (const m of MERGES) {
    const file = path.join(BOOKS, m.book, 'book.json');
    if (!fs.existsSync(file)) { console.log(`✗ 没有 ${path.relative(ROOT, file)}`); bad++; continue; }
    const book = touched.get(m.book) || readJSON(file);
    const keep = book.characters.find(c => c.id === m.keep), drop = book.characters.find(c => c.id === m.drop);
    if (!drop) {
      if (((lock.merged[m.book] || {})[m.drop] || {}).into === m.keep) console.log(`· ${m.book}/${m.drop} 已并进 ${m.keep}，不用再并`);
      else { console.log(`✗ ${m.book}/${m.drop} 不在书里，注册表也没记过——先查 id`); bad++; }
      continue;
    }
    if (!keep) { console.log(`✗ ${m.book}/${m.keep} 不在书里，不能并`); bad++; continue; }
    const ptFile = path.join(BOOKS, m.book, 'portraits.json');
    const pt = fs.existsSync(ptFile) ? readJSON(ptFile) : {};
    if (pt[m.drop]) { console.log(`✗ ${m.book}/${m.drop}（${drop.name}）名下有立绘 ${pt[m.drop].file}——立绘与档案要先人工搬到 ${m.keep}`); bad++; continue; }
    const notes = dry ? mergeCharacters(JSON.parse(JSON.stringify(keep)), drop) : mergeCharacters(keep, drop);   // 只报告时在副本上并
    const refs = book.characters.filter(c => c.id !== m.drop && (c.relationships || []).some(r => r.id === m.drop)).map(c => c.name);
    console.log(`${dry ? '［只报告］' : '✓'} ${m.book}：「${drop.name}」(${m.drop}) 并进「${keep.name}」(${m.keep})｜补了 ${notes.join('、') || '没有要补的'}｜改指的关系在 ${refs.join('、') || '无人'} 名下｜依据：${m.note}`);
    if (dry) continue;
    book.characters = book.characters.filter(c => c.id !== m.drop);
    for (const c of book.characters) for (const r of c.relationships || []) if (r.id === m.drop) r.id = m.keep;
    lock.merged[m.book] = lock.merged[m.book] || {};
    lock.merged[m.book][m.drop] = { into: m.keep, name: drop.name, at: new Date().toISOString().slice(0, 10) };
    if (lock.chars && lock.chars[m.book]) delete lock.chars[m.book][m.drop];
    touched.set(m.book, book);
    n++;
  }
  if (bad) process.exitCode = 1;
  if (dry || !n) return;
  for (const [bid, book] of touched) {
    const t = recountTiers(book);
    if (t) console.log(`  《${book.title}》分层计数按人物表重算：${t}`);
    fs.writeFileSync(path.join(BOOKS, bid, 'book.json'), JSON.stringify(book));
  }
  fs.writeFileSync(LOCK_FILE, JSON.stringify(lock, null, 1) + '\n');
  console.log(`已落盘：${[...touched.keys()].join('、')} 的 book.json、${path.relative(ROOT, LOCK_FILE)}（归并账 merged）——接着跑 node analysis/sync-data.mjs → npm test`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
