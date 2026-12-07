// id 注册表测试（数据结构重设计步骤 A，2026-12-01；设计见 docs/plans/2026-12-01-数据结构重设计-design.md §二）
// 守护两件事：①全库书/人物 id 已冻结且无 error；②校验器本身能抓出脏 id、撞车、冻结漂移（反向测试，防校验器形同虚设）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyIds, CHAR_ID_RE } from '../analysis/verify-ids.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

test('id 注册表：全部书与人物已冻结，校验无 error', () => {
  const r = verifyIds();
  assert.deepEqual(r.errors, [], 'id 校验有 error');
  assert.equal(r.stats.unlocked, 0, '有未冻结的人物——书目重建后须跑 node analysis/verify-ids.mjs --lock');
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'analysis', 'id-lock.json'), 'utf8'));
  const locked = Object.values(lock.chars).reduce((n, m) => n + Object.keys(m).length, 0);
  assert.equal(locked, r.stats.characters, '注册表人数应与全库人物数一致');
  assert.equal(Object.keys(lock.books).length, r.stats.books);
});

test('id 格式：人物 id 只允许纯 ASCII 小写（ü、?、生僻字、大写一律不合规）', () => {
  for (const ok of ['wangquwan', 'gaijiuyou-xiajiuyou', 'feiqingyi2', 'licheng-u4889']) assert.match(ok, CHAR_ID_RE);
  for (const bad of ['nüxiao', 'licheng?', 'licheng䢑', 'xuanguShangren', 'Wangquwan', '-wang', 'wang_quwan', '']) assert.doesNotMatch(bad, CHAR_ID_RE);
});

// 反向测试：在隔离目录里造一份坏数据，校验器必须逐项报出来
test('id 校验器：脏 id / 书内重复 / 跨书撞车 / 悬空引用 / 冻结漂移 全部能抓到', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-wiki-ids-'));
  const lockFile = path.join(dir, 'id-lock.json');
  const mk = (id, chars) => {
    fs.mkdirSync(path.join(dir, 'books', id), { recursive: true });
    fs.writeFileSync(path.join(dir, 'books', id, 'book.json'), JSON.stringify({ id, title: id, characters: chars }));
  };
  const ch = (id, name, relationships = []) => ({ id, name, relationships });
  mk('booka', [ch('jia', '甲'), ch('yi', '乙', [{ name: '不存在', relation: '敌', id: 'ghost' }]), ch('nü', '女')]);
  mk('bookb', [ch('jia', '佳'), ch('jia', '加')]);
  // 注册表：booka/jia 冻结为「甲」；booka/gone 已冻结但书里没有（漂移）
  fs.writeFileSync(lockFile, JSON.stringify({ version: 1, books: { booka: { title: 'booka' }, gone: { title: '消失的书' } }, chars: { booka: { jia: '甲', yi: '乙', gone: '没了' }, gone: { x: '某' } } }));
  const r = verifyIds({ dataDir: dir, lockFile });
  const all = r.errors.join('\n');
  assert.match(all, /人物 id 不合规[^\n]*booka\/nü/);
  assert.match(all, /书内人物 id 重复：bookb\/jia/);
  assert.match(all, /跨书人物 id 撞车：jia/);
  assert.match(all, /悬空关系引用：booka\/yi → ghost/);
  assert.match(all, /注册表里的书已不存在：gone/);
  assert.match(all, /冻结的人物 id 已消失：booka\/gone/);
  // 冻结只增不改：已有条目保持原值，新人物被补进 nextLock
  assert.equal(r.nextLock.chars.booka.jia, '甲');
  assert.equal(r.nextLock.chars.booka.yi, '乙');
  fs.rmSync(dir, { recursive: true, force: true });
});

// 归并账：同一人拆成两条目、认定后并掉一条，旧 id 记在 lock.merged——这是唯一允许冻结 id 消失的方式
test('id 校验器：认归并账（merged）；目标没了、或并掉的 id 又回来，都要报', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-wiki-ids-'));
  const lockFile = path.join(dir, 'id-lock.json');
  const write = chars => {
    fs.mkdirSync(path.join(dir, 'books', 'booka'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'books', 'booka', 'book.json'), JSON.stringify({ id: 'booka', title: 'booka', characters: chars.map(([id, name]) => ({ id, name })) }));
  };
  const merged = { booka: { old: { into: 'jia', name: '老', at: '2026-12-07' } } };
  fs.writeFileSync(lockFile, JSON.stringify({ version: 1, books: { booka: { title: 'booka' } }, chars: { booka: { jia: '甲', yi: '乙' } }, merged }));
  write([['jia', '甲'], ['yi', '乙']]);
  let r = verifyIds({ dataDir: dir, lockFile });
  assert.deepEqual(r.errors, [], '账记得对就不该有 error');
  assert.deepEqual(r.nextLock.merged, merged, '下一版注册表要把归并账原样带上');
  write([['jia', '甲'], ['yi', '乙'], ['old', '老']]);
  r = verifyIds({ dataDir: dir, lockFile });
  assert.match(r.errors.join('\n'), /已并入 jia 的 id 又出现了：booka\/old/);
  write([['yi', '乙']]);
  r = verifyIds({ dataDir: dir, lockFile });
  assert.match(r.errors.join('\n'), /归并的目标已不存在：booka\/old → jia/);
  fs.rmSync(dir, { recursive: true, force: true });
});
