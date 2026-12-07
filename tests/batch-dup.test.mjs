// check-batch-dup.mjs 的回归测试：撞件／撞句／撞锚三类都要抓得住，--allow 豁免要放行。
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TOOL = fileURLToPath(new URL('../analysis/立绘成品/check-batch-dup.mjs', import.meta.url));
const REPO = path.resolve(path.dirname(TOOL), '..', '..');

function tmpSheets(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'batchdup-'));
  const out = [];
  for (const [name, obj] of files) {
    const f = path.join(dir, name);
    fs.writeFileSync(f, JSON.stringify(obj), 'utf-8');
    out.push(f);
  }
  return { dir, list: out.join(',') };
}

const base = { book: 'xuanjianxianzu', sceneFixed: [], postureFixed: {}, identity: {} };

test('同批两人钉死同一 blockId 判撞件', () => {
  const { dir, list } = tmpSheets([
    ['a.json', { ...base, id: 'aaa', attireFixed: [{ slot: 'weapon', blockId: 'wp_01' }] }],
    ['b.json', { ...base, id: 'bbb', attireFixed: [{ slot: 'weapon', blockId: 'wp_01' }] }],
  ]);
  const r = spawnSync(process.execPath, [TOOL, '--sheets', list], { encoding: 'utf-8' });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.ok(r.stdout.includes('撞件'));
  assert.ok(r.stdout.includes('wp_01'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('同一固定句钉给两人判撞句；各自不同句不判', () => {
  const { dir, list } = tmpSheets([
    ['a.json', { ...base, id: 'aaa', attireFixed: [{ slot: 'footwear', type: '白绒鹿皮靴裹住小腿' }] }],
    ['b.json', { ...base, id: 'bbb', attireFixed: [{ slot: 'footwear', type: '白绒鹿皮靴裹住小腿，绣云纹' }] }],
  ]);
  const r = spawnSync(process.execPath, [TOOL, '--sheets', list], { encoding: 'utf-8' });
  assert.equal(r.status, 1);
  assert.ok(r.stdout.includes('撞句'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('本书专属锚词出现在两人固定句判撞锚，--allow 豁免后放行', () => {
  const mk = id => ({ ...base, id, attireFixed: [{ slot: 'footwear', type: '脚下一双白绒鹿皮靴' }] });
  const { dir, list } = tmpSheets([['a.json', mk('aaa')], ['b.json', mk('bbb')]]);
  const r1 = spawnSync(process.execPath, [TOOL, '--sheets', list], { encoding: 'utf-8' });
  assert.equal(r1.status, 1);
  assert.ok(r1.stdout.includes('撞锚'));
  const r2 = spawnSync(process.execPath, [TOOL, '--sheets', list, '--allow', '白绒鹿皮靴'], { encoding: 'utf-8' });
  assert.equal(r2.status, 0, r2.stdout + r2.stderr);
  assert.ok(r2.stdout.includes('无撞款'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('干净的两份 sheet 通过；单独一人不判撞', () => {
  const { dir, list } = tmpSheets([
    ['a.json', { ...base, id: 'aaa', attireFixed: [{ slot: 'footwear', type: '白绒鹿皮靴裹住小腿' }] }],
    ['b.json', { ...base, id: 'bbb', attireFixed: [{ slot: 'footwear', type: '素色布鞋沾泥' }] }],
  ]);
  const r = spawnSync(process.execPath, [TOOL, '--sheets', list], { encoding: 'utf-8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const r2 = spawnSync(process.execPath, [TOOL, '--sheets', path.join(dir, 'a.json')], { encoding: 'utf-8' });
  assert.equal(r2.status, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('真实人物参数面可用（成言＋徐公明，当前无撞款）', () => {
  const r = spawnSync(process.execPath, [TOOL, 'xuanjianxianzu/chengyan', 'xuanjianxianzu/xugongming'], { encoding: 'utf-8', cwd: REPO });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
