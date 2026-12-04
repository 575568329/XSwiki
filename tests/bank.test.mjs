// 积木库新库（skills/dbst/prompt-bank/{schema,blocks,rules}/）与六个工具的回归测试
// 2026-12-04 步 1（迁移五步之一）：validate-bank 校验、旧↔新 id 集合守卫、export-legacy round-trip、
// ser-bank 幂等、抓错能力、query-bank 过滤与模板件、ledger-write 追加/seq/幂等。
// 依据：docs/积木库设计稿-20261204.md 第十一节（步 1 做完的标志）与第十四节（工具规格）。
// 写操作全部落在系统临时目录；仓库内文件只读。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadBank, foldScenes, BANK_DIR } from '../analysis/立绘成品/lib/bank.mjs';
import { serializeLegacy } from '../analysis/立绘成品/export-legacy.mjs';
import { serialize } from '../analysis/立绘成品/ser-bank.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TOOLS = path.join(ROOT, 'analysis', '立绘成品');
const LEGACY_FILES = ['camera-lighting', 'crowd-staging', 'fabrics-motifs', 'female-attire', 'hair-accessories', 'male-attire', 'poses-combat', 'scene-routing', 'spell-fx', 'weapons-artifacts'];
const bank = loadBank();                                   // 新库（blocks/rules/schema）
const runTool = (tool, args) => spawnSync('node', [path.join(TOOLS, tool), ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const entryGroups = d => Object.entries(d).filter(([, v]) => Array.isArray(v) && v[0] && typeof v[0] === 'object' && v[0].id);
const copyDir = (src, dst) => {                            // 手工递归复制（本机 cpSync 撞中文路径会硬崩）
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
};
const inTemp = label => fs.mkdtempSync(path.join(os.tmpdir(), label));
// 场景键折叠（决策 12 口径，照 compare-banks 探针）：条目（有 id）的 scenes 数组折成规范键，其余不动
const foldEntryScenes = x => {
  if (Array.isArray(x)) return x.map(foldEntryScenes);
  if (x && typeof x === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(x)) out[k] = k === 'scenes' && Array.isArray(v) && x.id ? foldScenes(v, bank.facets) : foldEntryScenes(v);
    return out;
  }
  return x;
};

test('validate-bank：仓库里的新库退出码 0（待第二步补字段只警告），--strict 时升为错误退出码 1', () => {
  const r = runTool('validate-bank.mjs', []);
  assert.equal(r.status, 0, `退出码 ${r.status}，stderr：${r.stderr.slice(0, 400)}`);
  assert.ok(r.stdout.includes('✅ 校验通过'), '应有校验通过结论');
  assert.ok(r.stdout.includes('待第二步补'), '第二步才补的字段应以警告列出（实施口径）');
  const strict = runTool('validate-bank.mjs', ['--strict']);
  assert.equal(strict.status, 1, '--strict 应把待第二步补的缺失升为错误');
});

test('新库积木 id 集合与旧 10 文件条目 id 集合完全相同（788 条积木 + 14 条 globalConflicts，一条不多一条不少）', () => {
  const oldIds = [];
  for (const f of LEGACY_FILES) {
    const d = JSON.parse(fs.readFileSync(path.join(BANK_DIR, f + '.json'), 'utf8'));
    for (const [, arr] of entryGroups(d)) for (const it of arr) oldIds.push(it.id);
  }
  const blockIds = [];
  for (const [, fileData] of Object.entries(bank.files)) for (const it of fileData.items || []) blockIds.push(it.id);
  const gcIds = bank.compatibility.globalConflicts.map(x => x.id);   // 14 条冲突规则随 compatibility 迁移，也算旧数组条目
  assert.equal(blockIds.length, 788, `新库积木应为 788 条，实际 ${blockIds.length}`);
  assert.equal(new Set(blockIds).size, blockIds.length, '新库内部有重复 id');
  assert.deepEqual([...new Set(blockIds)].sort(), [...new Set(oldIds)].filter(id => !gcIds.includes(id)).sort(), '积木 id 集合与旧库不等（多了或改名）');
  assert.deepEqual(gcIds.slice().sort(), oldIds.filter(id => id.startsWith('gc_')).sort(), 'globalConflicts 14 条应原样随 compatibility 迁移');
});

test('round-trip：export-legacy 导出到临时目录，10 个文件与现存 10 个文件结构等价（场景键折规范键、条目顺序一致），归一后逐字节一致', () => {
  const out = inTemp('bank-rt-');
  try {
    const r = runTool('export-legacy.mjs', ['--out', out]);
    assert.equal(r.status, 0, `导出退出码 ${r.status}，stderr：${r.stderr.slice(0, 400)}`);
    assert.deepEqual(fs.readdirSync(out).sort(), LEGACY_FILES.map(f => f + '.json').sort(), '应导出与旧布局同名的 10 个文件');
    const again = runTool('export-legacy.mjs', ['--out', out]);
    assert.equal(again.status, 1, '目标目录非空时应拒绝（防覆盖）');
    assert.ok(again.stderr.includes('E: output dir not empty'), '拒绝信息应行首 E:');
    for (const f of LEGACY_FILES) {
      const oldText = fs.readFileSync(path.join(BANK_DIR, f + '.json'), 'utf8');
      const expText = fs.readFileSync(path.join(out, f + '.json'), 'utf8');
      const oldNorm = foldEntryScenes(JSON.parse(oldText));
      assert.deepEqual(oldNorm, foldEntryScenes(JSON.parse(expText)), `${f} 折规范键后应深度相等（含数组内条目顺序）`);
      // 字节级证明：旧文件按同规则归一后走同一序列化器，应与导出逐字节一致（原始字节差异只剩场景归一处）
      assert.equal(serializeLegacy(oldNorm, f + '.json'), expText, `${f} 归一后应逐字节一致`);
    }
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('ser-bank 幂等：新库全部 JSON 再序列化一遍字节不变（缩进、骨架键序、尾单换行都稳定）', () => {
  const relDirs = [['schema', 'item.schema.json'], ['schema', 'facets.json'], ['rules', 'slots.json'], ['rules', 'routing.json'], ['rules', 'compatibility.json']];
  for (const f of fs.readdirSync(path.join(BANK_DIR, 'blocks'))) if (f.endsWith('.json')) relDirs.push(['blocks', f]);
  assert.ok(relDirs.length >= 29, `应至少覆盖 29 个库文件，实际 ${relDirs.length}`);
  for (const [dir, f] of relDirs) {
    const raw = fs.readFileSync(path.join(BANK_DIR, dir, f), 'utf8');
    const once = serialize(JSON.parse(raw));
    assert.equal(once, raw, `${dir}/${f} 已落盘内容偏离保格式（先跑 ser-bank.mjs 修正再提交）`);
    assert.equal(serialize(JSON.parse(once)), once, `${dir}/${f} 序列化不幂等`);
  }
});

test('validate-bank 能抓错：重复 id、词表越值、引用不存在的积木、引用不存在的槽位 → 退出码 1、行首 E: 带 文件:条目id:字段路径', () => {
  const tmp = inTemp('bank-bad-');
  try {
    copyDir(BANK_DIR, tmp);
    const hemFile = path.join(tmp, 'blocks', 'hem.json');
    const hem = JSON.parse(fs.readFileSync(hemFile, 'utf8'));
    const [d0, d1, d2, d3] = hem.items;
    hem.items.push({ ...d0 });                                          // ① 重复 id
    d1.facets = { ...d1.facets, vibes: ['__词表外_测试__'] };            // ② 词表越值
    d2.attrs = { ...d2.attrs, binds: ['no_such_block_id'] };            // ③ 引用不存在的积木
    d3.slot = 'no_such_slot';                                           // ④ 引用不存在的槽位
    fs.writeFileSync(hemFile, JSON.stringify(hem, null, 2), 'utf8');
    const r = runTool('validate-bank.mjs', ['--bank', tmp]);
    assert.equal(r.status, 1, `注入坏数据后退出码应为 1，实际 ${r.status}`);
    const lines = r.stderr.split('\n').filter(l => l.startsWith('E: '));
    const hit = re => lines.some(l => re.test(l));
    assert.ok(hit(new RegExp(`^E: blocks/hem\\.json:${d0.id}:id `)), `缺重复 id 错误行：\n${lines.join('\n')}`);
    assert.ok(hit(new RegExp(`^E: blocks/hem\\.json:${d1.id}:facets\\.vibes `)), '缺词表越值错误行（文件:条目id:facets.vibes）');
    assert.ok(hit(new RegExp(`^E: blocks/hem\\.json:${d2.id}:attrs\\.binds `)), '缺孤儿引用错误行（文件:条目id:attrs.binds）');
    assert.ok(hit(new RegExp(`^E: blocks/hem\\.json:${d3.id}:slot `)), '缺槽位不符错误行（文件:条目id:slot）');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('query-bank：--json 按维度过滤、无命中输出空列表退出码 0、模板件默认不返回（--templates 才返回）', () => {
  // 过滤：scene 过滤结果必为全集子集，且每条都满足场景谓词（必要条件）
  const all = JSON.parse(runTool('query-bank.mjs', ['--slot', 'pose', '--json']).stdout);
  const allIds = (bank.files.pose.items || []).filter(x => !bank.templates.has(x.id)).map(x => x.id).sort();
  assert.deepEqual(all.map(x => x.id).sort(), allIds, '--json 全量应等于非模板件全集');
  const want = JSON.parse(runTool('query-bank.mjs', ['--slot', 'pose', '--scene', 'battle_spell', '--json']).stdout);
  assert.ok(want.length > 0 && want.length <= all.length, '过滤结果应为非空真子集');
  assert.deepEqual(want.filter(x => allIds.includes(x.id)).map(x => x.id).sort(), want.map(x => x.id).sort(), '过滤结果应都是已知积木');
  for (const it of want) {
    const scenes = it.facets?.scenes || [];
    const folded = foldScenes(scenes, bank.facets);
    assert.ok(!scenes.length || scenes[0] === 'any' || scenes.includes('battle_spell') || folded.includes('battle_spell'), `${it.id} scenes=${JSON.stringify(scenes)} 不该命中 battle_spell`);
  }
  // status 过滤：库内无 suspect（迁移映射只有 verified/candidate），应得空列表且退出码 0
  const none = runTool('query-bank.mjs', ['--slot', 'vignette', '--status', 'suspect', '--json']);
  assert.equal(none.status, 0, '无命中不算错误，退出码应 0');
  assert.deepEqual(JSON.parse(none.stdout), [], '无命中应输出空列表');
  // 模板件：临时库里造一个 extends 子件后，被引用的模板件默认不再返回
  const tmp = inTemp('bank-tpl-');
  try {
    copyDir(BANK_DIR, tmp);
    const tplFile = path.join(tmp, 'blocks', 'hem.json');
    const hem = JSON.parse(fs.readFileSync(tplFile, 'utf8'));
    const tpl = hem.items.find(x => x.status === 'verified');
    assert.ok(tpl, 'hem 里应有 verified 条目可当模板件');
    hem.items.push({ ...tpl, id: 'zz_test_tpl_child_01', extends: tpl.id });   // 子件必填字段照抄模板（id 除外）
    fs.writeFileSync(tplFile, JSON.stringify(hem, null, 2), 'utf8');
    const q = JSON.parse(runTool('query-bank.mjs', ['--bank', tmp, '--slot', 'hem', '--json']).stdout);
    assert.ok(q.some(x => x.id === 'zz_test_tpl_child_01'), 'extends 子件应返回');
    assert.ok(!q.some(x => x.id === tpl.id), `被 extends 引用的模板件 ${tpl.id} 默认不应返回`);
    const qt = JSON.parse(runTool('query-bank.mjs', ['--bank', tmp, '--slot', 'hem', '--json', '--templates']).stdout);
    assert.ok(qt.some(x => x.id === tpl.id), '--templates 时模板件应返回');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('ledger-write：追加落账、seq 单调递增、eventId 重复时跳过（幂等）', () => {
  const dir = inTemp('bank-ledger-');
  try {
    const ev = (id, ts) => ({ type: 'baseline', ts, block: { kind: 'block', id, rev: 1 }, status: 'verified', basis: '测试事件（临时目录）' });
    const write = e => {
      const f = path.join(dir, `ev-${e.block.id}.json`);
      fs.writeFileSync(f, JSON.stringify(e), 'utf8');
      return runTool('ledger-write.mjs', ['--event', f, '--ledger', dir]);
    };
    const lines = () => fs.readFileSync(path.join(dir, 'events-2026.jsonl'), 'utf8').split('\n').filter(l => l.trim());
    const r1 = write(ev('test_blk_a', '2026-12-04T21:00:00+08:00'));
    assert.equal(r1.status, 0, `首写退出码 ${r1.status}：${r1.stderr.slice(0, 200)}`);
    let ls = lines();
    assert.equal(ls.length, 1, '应恰好追加一行');
    assert.equal(JSON.parse(ls[0]).seq, 1, '首条 seq 应为 1（写入口分配）');
    const r2 = write(ev('test_blk_b', '2026-12-04T21:01:00+08:00'));
    assert.equal(r2.status, 0);
    ls = lines();
    assert.equal(ls.length, 2, '第二条应追加为第二行');
    assert.deepEqual(ls.map(l => JSON.parse(l).seq), [1, 2], 'seq 应单调递增');
    assert.ok(ls.every(l => JSON.parse(l).eventId), '每条事件都应有 eventId 去重键');
    // 幂等：同一事件重放（eventId 相同）→ 跳过、退出码 0、账本不变
    const r3 = write(ev('test_blk_a', '2026-12-04T21:00:00+08:00'));
    assert.equal(r3.status, 0, '跳过重复也算成功');
    assert.ok(/重复.*跳过|跳过.*重复/.test(r3.stdout), `应提示幂等跳过：${r3.stdout.slice(0, 200)}`);
    assert.equal(lines().length, 2, '重放后账本行数不变');
    assert.deepEqual(lines().map(l => JSON.parse(l).seq), [1, 2], '重放不应消耗新 seq');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ser-bank 按骨架定义序排列条目键，未定义键按字母序排尾（2026-12-04 修复：旧实现把有定义的键都算成同一名次，条目键序其实没排）', () => {
  const data = { version: 1, slot: 'garment', note: '示意', items: [
    { zz_extra: 1, note: 'n', status: 'verified', id: 'example-order', rev: 1, zh: '中', aa_extra: 2, slot: 'garment', name: '名', check: ['一款'] },
  ] };
  const out = JSON.parse(serialize(data));
  assert.deepEqual(Object.keys(out.items[0]), ['id', 'slot', 'name', 'zh', 'check', 'rev', 'status', 'note', 'aa_extra', 'zz_extra']);
  assert.equal(serialize(out), serialize(data), '再序列化一次字节一致');
});
