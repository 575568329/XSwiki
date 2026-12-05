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
import { loadBank, foldScenes, deriveOccasion, BANK_DIR } from '../analysis/立绘成品/lib/bank.mjs';
import { exportLegacy, serializeLegacy, GROUP_FIELDS, legacyKeysOf } from '../analysis/立绘成品/export-legacy.mjs';
import { serialize } from '../analysis/立绘成品/ser-bank.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TOOLS = path.join(ROOT, 'analysis', '立绘成品');
const LEGACY_FILES = ['camera-lighting', 'crowd-staging', 'fabrics-motifs', 'female-attire', 'hair-accessories', 'male-attire', 'poses-combat', 'scene-routing', 'spell-fx', 'weapons-artifacts'];
const OLD_BANK_DIR = path.join(TOOLS, 'legacy', 'old-bank');                  // 旧 10 文件的归档位置（2026-12-05 第五步收尾从 prompt-bank/ 根下搬来，与冻结的旧抽取器放在一起）
const oldFile = f => path.join(OLD_BANK_DIR, f + '.json');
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

test('validate-bank：仓库里的新库退出码 0，第二步打标已完成、不再有待补字段，--strict 也过；「待补只警告、--strict 升为错误」在临时副本上测', () => {
  const r = runTool('validate-bank.mjs', []);
  assert.equal(r.status, 0, `退出码 ${r.status}，stderr：${r.stderr.slice(0, 400)}`);
  assert.ok(r.stdout.includes('✅ 校验通过'), '应有校验通过结论');
  assert.ok(r.stdout.includes('待第二步补'), '报告里应有待第二步补这一节（实施口径）');
  // 2026-12-04 晚第二步打标完成（788 条属性与条款齐全）。此前这里断言真库 --strict 退出码 1，那是打标进行到一半时的状态；
  // 现在反过来：真库不该再有待第二步补的字段，--strict 必须过——新增积木要带齐属性与条款。
  const pending = r.stdout.split('\n').filter(l => l.includes('待第二步补：'));
  const strict = runTool('validate-bank.mjs', ['--strict']);
  assert.equal(strict.status, pending.length ? 1 : 0, `--strict 的退出码应随有无待补字段而定（现有待补 ${pending.length} 行），stderr：${strict.stderr.slice(0, 400)}`);
  assert.deepEqual(pending, [], `第二步打标已完成，真库不该再有待第二步补的字段：${pending.join(' | ')}`);
  // 临时副本：追加一条剥掉必填属性与条款的探针 → 默认只警告（退出码 0、列出待补），--strict 升为错误（退出码 1）
  const tmp = inTemp('bank-strict-');
  try {
    copyDir(BANK_DIR, tmp);
    const f = path.join(tmp, 'blocks', 'garment.json');
    const data = JSON.parse(fs.readFileSync(f, 'utf8'));
    const it = JSON.parse(JSON.stringify(data.items[0]));
    it.id = 'zz_strict_probe';
    for (const k of ['warmth', 'formality', 'layer', 'season', 'exposure', 'figure']) delete it.attrs?.[k];
    delete it.check;
    data.items.push(it);
    fs.writeFileSync(f, JSON.stringify(data, null, 2), 'utf8');
    const warn = runTool('validate-bank.mjs', ['--bank', tmp]);
    assert.equal(warn.status, 0, `待补只是警告，默认应退出码 0：${warn.stderr.slice(0, 400)}`);
    assert.ok(warn.stdout.includes('blocks/garment.json 待第二步补'), '应把探针缺的字段列进待补');
    const strictT = runTool('validate-bank.mjs', ['--bank', tmp, '--strict']);
    assert.equal(strictT.status, 1, '--strict 应把待第二步补的缺失升为错误');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('新库积木 id 集合：旧 10 文件的条目一条不少；多出来的（迁移后新增的候选件）每条都要有台账 baseline 事件，且旧格式导出只漏掉它们', () => {
  const oldIds = [];
  for (const f of LEGACY_FILES) {
    const d = JSON.parse(fs.readFileSync(oldFile(f), 'utf8'));
    for (const [, arr] of entryGroups(d)) for (const it of arr) oldIds.push(it.id);
  }
  const blockIds = [];
  for (const [, fileData] of Object.entries(bank.files)) for (const it of fileData.items || []) blockIds.push(it.id);
  const gcIds = bank.compatibility.globalConflicts.map(x => x.id);   // 14 条冲突规则随 compatibility 迁移，也算旧数组条目
  assert.equal(new Set(blockIds).size, blockIds.length, '新库内部有重复 id');
  const oldSet = new Set(oldIds.filter(id => !gcIds.includes(id))), newSet = new Set(blockIds);
  assert.deepEqual([...oldSet].filter(id => !newSet.has(id)), [], '旧库里有、新库里没有的积木（丢了或改名）');
  // 2026-12-04 迁移时这里是「788 条一条不多一条不少」；迁移完成后新库是源头，按设计稿第八节「持续长大」会进候选件，
  // 所以改成：旧库迁来的仍须 788 条；多出来的每条都要经台账单一写入口进的库（baseline 事件）
  const added = blockIds.filter(id => !oldSet.has(id));
  assert.equal(blockIds.length - added.length, 788, `旧库迁来的积木应为 788 条，实际 ${blockIds.length - added.length}`);
  const ledgerDir = path.join(ROOT, 'analysis', '立绘成品', 'ledger');
  const baselineIds = new Set();
  for (const lf of fs.readdirSync(ledgerDir)) {
    if (!/^events-\d{4}\.jsonl$/.test(lf)) continue;
    for (const line of fs.readFileSync(path.join(ledgerDir, lf), 'utf8').split('\n')) { if (!line.trim()) continue; const ev = JSON.parse(line); if (ev.type === 'baseline' && ev.block?.kind === 'block') baselineIds.add(ev.block.id); }
  }
  for (const id of added) assert.ok(baselineIds.has(id), `迁移后新增的积木 ${id} 在台账里没有 baseline 事件`);
  // 旧格式导出漏掉的应当恰好是这些新增件：回吐表（legacyGroups）里没登记是有意的，但要报出来
  assert.deepEqual(exportLegacy(BANK_DIR, '').notExported.sort(), added.slice().sort(), '旧格式导出漏掉的应当恰好是迁移后新增的这些');
  assert.deepEqual(gcIds.slice().sort(), oldIds.filter(id => id.startsWith('gc_')).sort(), 'globalConflicts 14 条应原样随 compatibility 迁移');
  if (added.length) console.log('  迁移后新增的积木（各有台账 baseline 事件，旧格式不回吐）：' + added.join('、'));
});

test('round-trip：export-legacy 导出到临时目录，10 个文件与现存 10 个文件按台账规则等价——rev=1 积木逐条等价一条不差；rev>1 允许不一样但须逐条列出、每条能在台账找到对应 edit 事件；改过账的积木要么现差异、要么改的字段全不在旧格式回吐表里（2026-12-04 起新库是源头，被改过的积木本就该和旧文件不一样）', () => {
  const out = inTemp('bank-rt-');
  try {
    const r = runTool('export-legacy.mjs', ['--out', out]);
    assert.equal(r.status, 0, `导出退出码 ${r.status}，stderr：${r.stderr.slice(0, 400)}`);
    assert.deepEqual(fs.readdirSync(out).sort(), LEGACY_FILES.map(f => f + '.json').sort(), '应导出与旧布局同名的 10 个文件');
    const again = runTool('export-legacy.mjs', ['--out', out]);
    assert.equal(again.status, 1, '目标目录非空时应拒绝（防覆盖）');
    assert.ok(again.stderr.includes('E: output dir not empty'), '拒绝信息应行首 E:');
    // 台账里 edit 过的积木集合与其每次改动的字段（analysis/立绘成品/ledger/events-*.jsonl，只读）
    const ledgerDir = path.join(ROOT, 'analysis', '立绘成品', 'ledger');
    const editIds = new Set();
    const editFields = new Map();                             // 积木 id → [每次 edit 事件的 fields]
    for (const lf of fs.readdirSync(ledgerDir)) {
      if (!/^events-\d{4}\.jsonl$/.test(lf)) continue;
      for (const line of fs.readFileSync(path.join(ledgerDir, lf), 'utf8').split('\n')) {
        if (!line.trim()) continue;
        const ev = JSON.parse(line);
        if (ev.type === 'edit' && ev.block?.kind === 'block') {
          editIds.add(ev.block.id);
          if (!editFields.has(ev.block.id)) editFields.set(ev.block.id, []);
          editFields.get(ev.block.id).push(ev.fields);
        }
      }
    }
    // 逐文件、逐组、逐条比对（场景键折规范键、条目顺序一致）；差异条目按台账规则放行并记录
    const diffIds = new Set();
    const diffList = [];
    const groupOf = new Map();                                // 积木 id → 旧分组（f#g），给下面「改了账却不现差异」的核对用
    const groupsOf = d => Object.entries(d).filter(([, v]) => Array.isArray(v) && v[0] && typeof v[0] === 'object' && v[0].id);
    for (const f of LEGACY_FILES) {
      const oldNorm = foldEntryScenes(JSON.parse(fs.readFileSync(oldFile(f), 'utf8')));
      const expText = fs.readFileSync(path.join(out, f + '.json'), 'utf8');
      const expNorm = foldEntryScenes(JSON.parse(expText));
      for (const [g, arr] of groupsOf(oldNorm)) {
        const expArr = groupsOf(expNorm).find(([g2]) => g2 === g)?.[1];
        assert.ok(expArr, `${f}#${g} 导出缺该数组`);
        assert.equal(expArr.length, arr.length, `${f}#${g} 条目数应与旧文件一致`);
        for (let i = 0; i < arr.length; i++) {
          if (arr[i]?.id) groupOf.set(arr[i].id, `${f}#${g}`);
          if (JSON.stringify(arr[i]) === JSON.stringify(expArr[i])) continue;
          const id = arr[i]?.id;
          diffList.push(`${f}#${g}[${i}] ${id}`);
          const rev = bank.byId.get(id)?.rev;
          assert.ok(rev > 1, `${f}#${g}[${i}] ${id} rev=${rev} 与旧文件有差异——rev=1 的积木必须与旧文件等价，一条都不能差（要改就走台账 edit、rev+1）`);
          diffIds.add(id);
          arr[i] = expArr[i];   // 差异条目用导出值补回，给下面的字节级证明用
        }
      }
      // 字节级证明：把列出的差异条目用导出值补回后走同一序列化器，应与导出逐字节一致——
      // 即除列出的条目外全文件逐字节一致（原始字节差异只剩场景归一处＋列出的条目）
      assert.equal(serializeLegacy(oldNorm, f + '.json'), expText, `${f} 除列出的 rev>1 条目外应与导出逐字节一致`);
    }
    if (diffList.length) console.log('  round-trip 差异条目（rev>1，须与台账 edit 事件对账）：' + diffList.join('；'));
    for (const id of diffIds) assert.ok(editIds.has(id), `差异条目 ${id} 在台账里没有对应 edit 事件（${ledgerDir}）——rev>1 的每条差异都必须有账`);
    // 改过账却不现差异的积木：新库里有、旧格式不回吐的字段（组合件占槽 attrs.covers、槽位 slot、hems_legs 组没有的 gender……）。
    // 每一次 edit 事件列出的字段都得落在这个积木所属旧分组的回吐表之外，才算「改了账、旧文件本就该看不出」；有一个字段在回吐表里却没现差异，仍是「改了没现差异」
    const group = g => GROUP_FIELDS[g.split('#')[1]] || [];
    const hiddenIds = [...editIds].filter(id => !diffIds.has(id));
    if (hiddenIds.length) console.log('  round-trip 改过账而导出不显差异的积木（改的字段不在旧格式回吐表里）：' + hiddenIds.map(id => `${id}（${(editFields.get(id) || []).map(fs_ => fs_.join('+')).join('；')}）`).join('、'));
    for (const id of hiddenIds) {
      const g = groupOf.get(id);
      assert.ok(g, `改过账的积木 ${id} 不在旧 10 文件的任何分组里`);
      for (const fields of editFields.get(id) || []) {
        assert.ok(Array.isArray(fields) && fields.length, `${id} 的 edit 事件没列 fields——改了账却不现差异的，要靠 fields 逐个核对是不是旧格式不回吐的字段`);
        const shown = fields.flatMap(fld => legacyKeysOf(fld)).filter(k => group(g).includes(k));
        assert.deepEqual(shown, [], `${id}（${g}）改过账却没有现差异，而改动的字段里有旧格式回吐的：${shown.join('、')}——改了没现差异算不对账`);
      }
    }
    assert.equal(diffIds.size + hiddenIds.length, editIds.size, `差异条目数 ${diffIds.size}＋导出不显差异 ${hiddenIds.length} 应与台账 edit 过的积木数 ${editIds.size} 对得上：差异=[${[...diffIds].join('、')}] 不显=[${hiddenIds.join('、')}] 台账=[${[...editIds].join('、')}]`);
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

// ---------- 2026-12-04 步 2 试点词表修订（场合区间/季节 any/鞋袜判据/保暖上限/时代闸） ----------

const setHemAttr = (mut, label, mutFacets) => {   // 临时库 hem.json 首条注入 attrs 字段（可顺带改 facets），返回校验结果的 E 行
  const tmp = inTemp('bank-vocab-');
  try {
    copyDir(BANK_DIR, tmp);
    const f = path.join(tmp, 'blocks', 'hem.json');
    const hem = JSON.parse(fs.readFileSync(f, 'utf8'));
    hem.items[0].attrs = mut({ ...hem.items[0].attrs });
    if (mutFacets) hem.items[0].facets = mutFacets({ ...hem.items[0].facets });
    fs.writeFileSync(f, JSON.stringify(hem, null, 2), 'utf8');
    const r = runTool('validate-bank.mjs', ['--bank', tmp]);
    const lines = r.stderr.split('\n').filter(l => l.startsWith('E: '));
    return { r, lines, label };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
};
const errLineFor = (lines, field) => lines.find(l => l.includes(`:${field} `));

test('词表修订：场合改 {min,max} 区间——合法区间零错误、逆序与越值按 词表越值 报错', () => {
  // 第二轮起场合由 scenes 推导，合法区间要把 scenes 一并对上（私居 1 ＋ 宫廷 4 → 1–4）
  const boudoirCourt = f => ({ ...f, scenes: ['boudoir_leisure', 'palace_court'] });
  const ok = setHemAttr(a => ({ ...a, occasion: { min: 1, max: 4 } }), 'min1max4', boudoirCourt);
  assert.equal(ok.r.status, 0, `合法区间不该报错：${ok.lines.join(' | ')}`);
  assert.ok(!errLineFor(ok.lines, 'attrs.occasion'), '不应有 attrs.occasion 错误行');
  const inv = setHemAttr(a => ({ ...a, occasion: { min: 4, max: 1 } }), 'min4max1');
  assert.equal(inv.r.status, 1, '逆序区间应报错');
  assert.ok(errLineFor(inv.lines, 'attrs.occasion')?.includes('词表越值'), `逆序区间错误行应有词表越值：${inv.lines.join(' | ')}`);
  const oob = setHemAttr(a => ({ ...a, occasion: { min: 2, max: 6 } }), 'max6');
  assert.equal(oob.r.status, 1, '端点越 1–5 应报错');
  assert.ok(errLineFor(oob.lines, 'attrs.occasion'), '越值端点应有 attrs.occasion 错误行');
});

test('词表修订：季节加「any」不限档——词表有值、条目写 any 零错误、any 之外混入非法值仍报错', () => {
  assert.ok(bank.facets.dimensions.season.values.includes('any'), 'season 词表应含 any');
  assert.ok(bank.facets.dimensions.season.note.includes('与任何场景季节相交都成立'), '词表应写明 any 与任何场景季节求交成立');
  const ok = setHemAttr(a => ({ ...a, season: ['any'] }), 'any');
  assert.ok(!errLineFor(ok.lines, 'attrs.season'), `season=["any"] 不该报错：${ok.lines.join(' | ')}`);
  const bad = setHemAttr(a => ({ ...a, season: ['any', '雨季'] }), 'any+雨季');
  assert.equal(bad.r.status, 1, 'any 不豁免其它元素过词表');
  assert.ok(errLineFor(bad.lines, 'attrs.season'), '非法季节值应有 attrs.season 错误行');
});

test('词表修订：tags/parts 不再列入待补与必填，鞋履的 exposure/figure 仍必填', () => {
  assert.ok(!bank.schema.step2Pending.includes('attrs.tags') && !bank.schema.step2Pending.includes('attrs.parts'), 'tags/parts 不应在 step2Pending');
  assert.ok(!bank.schema.required.includes('tags') && !bank.schema.required.includes('parts'), 'tags/parts 不应在 required');
  assert.ok(bank.schema.attrsOrder.includes('parts') && bank.schema.attrsOrder.includes('tags'), '字段本身保留在 attrsOrder');
  // 铺开修订（2026-12-04 晚）：属性的必填改由 slotAttrs 按槽位管，step2Pending 只剩顶层字段
  assert.ok(['exposure', 'figure'].every(k => bank.schema.slotAttrs.footwear.required.includes(k)), 'exposure/figure 对鞋履仍是必填（slotAttrs）');
  assert.ok(!bank.schema.step2Pending.some(f => f.startsWith('attrs.')), 'step2Pending 不该再列属性');
  assert.ok(bank.schema.attireSlots.includes('footwear'), 'footwear 仍在 attireSlots 里');
});

// 临时库：改一个槽位文件后跑校验，返回 { r, lines(E 行), wlines(W 行) }
const withTmpBlock = (slot, mutate, label) => {
  const tmp = inTemp('bank-slot-');
  try {
    copyDir(BANK_DIR, tmp);
    const f = path.join(tmp, 'blocks', `${slot}.json`);
    const data = JSON.parse(fs.readFileSync(f, 'utf8'));
    mutate(data);
    fs.writeFileSync(f, JSON.stringify(data, null, 2), 'utf8');
    const r = runTool('validate-bank.mjs', ['--bank', tmp]);
    return { r, label, lines: r.stderr.split('\n').filter(l => l.startsWith('E: ')), wlines: r.stdout.split('\n').filter(l => l.startsWith('  W ')) };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
};

// ---------- 2026-12-04 晚 铺开修订与服饰纹理规则（按槽位定必填、身份档、境界不落衣、体纹不得 any） ----------

test('铺开修订：属性按槽位定必填——鞋履六项全必填、发型只要正式度与层位、下摆重点是露肤；给发型填保暖算错误', () => {
  const sa = bank.schema.slotAttrs;
  assert.deepEqual(sa.footwear.required, ['warmth', 'formality', 'layer', 'exposure', 'figure', 'season'], '鞋履六项全必填');
  assert.deepEqual(sa.hair.required, ['formality', 'layer'], '发型只要正式度与层位');
  assert.ok(sa.hem.required.includes('exposure') && sa.neckline.required.includes('exposure') && sa.sleeve.required.includes('exposure'), '领口、袖、下摆必填露肤');
  assert.ok(sa.hem.required.includes('figure') && !sa.hem.required.includes('formality') === false, '下摆必填身材与正式度');
  assert.ok(!sa.waist.required.includes('warmth') && !sa.body.required.includes('warmth'), '腰饰、体态不要保暖');
  assert.deepEqual(sa.fabric.required.filter(k => ['minStatusTier', 'materialClass'].includes(k)), ['minStatusTier', 'materialClass'], '衣料必填最低身份与料子类别');
  assert.deepEqual(sa.motif.required, ['meaningClass', 'minStatusTier', 'scope', 'sourceKind'], '纹样四项必填');
  const bad = withTmpBlock('hair', (d) => { d.items[0].attrs = { ...d.items[0].attrs, warmth: 3 }; }, 'hair+warmth');
  assert.equal(bad.r.status, 1, '给发型填保暖应报错');
  assert.ok(bad.lines.some(l => l.includes('hair 槽位不适用 attrs.warmth')), `错误行应说明该槽位不适用：${bad.lines.join(' | ')}`);
  // 待补清单按槽位只列该槽位的必填属性。铺开在推进，真库的条数会变（原先写死的 ×65、×125 在打标中途就过时了，2026-12-04 晚改）：
  // 语义在临时副本上测死，真库只断言不变量。
  const counts = line => Object.fromEntries([...line.matchAll(/([\w.]+)×(\d+)/g)].map(m => [m[1], Number(m[2])]));
  const pendingLine = (r, slot) => r.stdout.split('\n').find(l => l.includes(`blocks/${slot}.json 待第二步补`)) || '';
  const real = runTool('validate-bank.mjs', []);
  const hairBase = counts(pendingLine(real, 'hair'));
  const garBase = counts(pendingLine(real, 'garment'));
  // 临时副本：追加一条剥掉必填属性与条款的探针条目（不管真库打到哪一步，待补都会各多 1）——发型只多正式度、层位、check，不出现保暖
  const probe = (d, stripKeys) => { const it = JSON.parse(JSON.stringify(d.items[0])); it.id = `zz_pending_probe_${Math.random().toString(36).slice(2, 8)}`; for (const k of stripKeys) delete it.attrs?.[k]; delete it.check; d.items.push(it); };
  const hairT = withTmpBlock('hair', (d) => probe(d, ['formality', 'layer']), 'hair 待补');
  {
    const c = counts(pendingLine(hairT.r, 'hair'));
    assert.equal(hairT.r.status, 0, '待补只是警告，不升错误');
    assert.ok(c['attrs.formality'] === (hairBase['attrs.formality'] || 0) + 1 && c['attrs.layer'] === (hairBase['attrs.layer'] || 0) + 1 && c.check === (hairBase.check || 0) + 1 && !('attrs.warmth' in c), `发型待补只列正式度与层位：${JSON.stringify(c)}`);
  }
  // 临时副本：探针条目抹掉季节 → 主衣那行季节多 1
  const garT = withTmpBlock('garment', (d) => probe(d, ['season']), '主衣待补季节');
  {
    const c = counts(pendingLine(garT.r, 'garment'));
    assert.ok(c['attrs.season'] === (garBase['attrs.season'] || 0) + 1, `主衣应把季节计入待补：${JSON.stringify(c)}`);
  }
  // 真库：发型若还有待补，不得出现保暖且正式度与层位同数；主衣若还有待补，季节与保暖同数
  if (Object.keys(hairBase).length) assert.ok(!('attrs.warmth' in hairBase) && hairBase['attrs.formality'] === hairBase['attrs.layer'], `发型待补只列正式度与层位且同数：${JSON.stringify(hairBase)}`);
  if (Object.keys(garBase).length) assert.ok(garBase['attrs.season'] === garBase['attrs.warmth'], `主衣待补里季节与保暖同数：${JSON.stringify(garBase)}`);
});

test('服饰纹理规则：身份档、料子类别、寓意类别、范围、来源六个维度进词表；越值与来源渠道不符报错', () => {
  const d = bank.facets.dimensions;
  assert.deepEqual(d.statusTier.values, ['commoner', 'merchant', 'noble', 'royal', 'n/a'], '身份档五值（富户独立一档）');
  assert.deepEqual(d.wealth.values, ['poor', 'modest', 'wealthy', 'lavish'], '贫富四档');
  assert.ok(d.materialClass.values.includes('silk') && d.materialClass.values.includes('gilded_silk'), '料子类别含素色丝织物与织金类');
  assert.ok(d.meaningClass.values.includes('power_reserved') && d.meaningClass.scale.power_reserved.includes('蟒、飞鱼、斗牛、麒麟同属此类'), '权力纹样四者同类不分高低');
  const badTier = withTmpBlock('motif', (d) => { d.items[0].attrs = { ...d.items[0].attrs, minStatusTier: 'king' }; }, 'tier=king');
  assert.ok(badTier.lines.some(l => l.includes('attrs.minStatusTier') && l.includes('词表越值')), `身份档越值应报错：${badTier.lines.join(' | ')}`);
  const badSrc = withTmpBlock('motif', (d) => { d.items[0].attrs = { ...d.items[0].attrs, sourceKind: 'external' }; }, 'external+work');
  assert.ok(badSrc.lines.some(l => l.includes('attrs.sourceKind') && l.includes('provenance.channel 须为 external')), `来源记外部资料而出处渠道不是 external 应报错：${badSrc.lines.join(' | ')}`);
  const okSrc = withTmpBlock('motif', (d) => { d.items[0].attrs = { ...d.items[0].attrs, sourceKind: 'bibliography' }; }, 'bibliography');
  assert.ok(!okSrc.lines.some(l => l.includes('attrs.sourceKind')), `书目来源不该报错：${okSrc.lines.join(' | ')}`);
  // 寓意未定必须同时 suspect
  const undecided = withTmpBlock('motif', (d) => { d.items[0].attrs = { ...d.items[0].attrs, meaningClass: 'undetermined' }; }, 'undetermined+verified');
  assert.ok(undecided.lines.some(l => l.includes('attrs.meaningClass') && l.includes('必须是 suspect')), `寓意未定而 status 不是 suspect 应报错：${undecided.lines.join(' | ')}`);
  const suspectOk = withTmpBlock('motif', (d) => { d.items[0].attrs = { ...d.items[0].attrs, meaningClass: 'undetermined' }; d.items[0].status = 'suspect'; }, 'undetermined+suspect');
  assert.ok(!suspectOk.lines.some(l => l.includes('attrs.meaningClass')), `寓意未定且 suspect 不该报错：${suspectOk.lines.join(' | ')}`);
});

test('境界对应衣着：玄鉴照原著（服色对不上只提醒）；其余书自由发挥但要标明是设定——没写 realmNote 报错、写了不报、来源不能记 original；真库零命中', () => {
  const rg = bank.routing.realmDressGate;
  assert.equal(Object.keys(rg.books).length, 9, '九本书都有条目');
  assert.deepEqual(Object.entries(rg.books).filter(([, b]) => b.gate).map(([id]) => id), ['xuanjianxianzu'], '只有玄鉴仙族是原著明文');
  const mk = (id, zh, books, attrs) => (d) => d.items.push({
    id, slot: 'garment', name: '境界闸测试', zh, en: 'a robe', facets: { worlds: ['eastern_xianxia'], scenes: ['sect_quiet'], books }, attrs,
    rev: 1, status: 'candidate', provenance: { channel: 'work', source: '境界闸测试条目（临时目录，非真实积木）' },
  });
  const off = withTmpBlock('garment', mk('zz_test_realm_01', '筑基修士常穿的青色道袍', []), '未限书目');
  assert.ok(off.lines.some(l => l.includes('zz_test_realm_01') && l.includes('标明是设定')), `未限书目带境界词而没标设定应报错：${off.lines.join(' | ')}`);
  const fanren = withTmpBlock('garment', mk('zz_test_realm_02', '筑基修士常穿的青色道袍', ['fanrenxiuxianzhuan']), '限凡人·未标');
  assert.ok(fanren.lines.some(l => l.includes('zz_test_realm_02') && l.includes('标明是设定') && l.includes('凡人修仙传')), `限凡人带境界词而没标设定应报错并点名书：${fanren.lines.join(' | ')}`);
  const designed = withTmpBlock('garment', mk('zz_test_realm_05', '筑基修士常穿的青色道袍', ['fanrenxiuxianzhuan'], { realmNote: '设定：筑基着青绢袍，取「青衫」意象' }), '限凡人·标了设定');
  assert.ok(!designed.lines.some(l => l.includes('zz_test_realm_05')), `标了 realmNote 的自由设计不该报错：${designed.lines.join(' | ')}`);
  const mkMotif = (id, sourceKind) => (d) => d.items.push({
    id, slot: 'motif', name: '境界纹测试', zh: '筑基修士袖口的青色火焰纹', en: 'a cuff motif', facets: { worlds: ['eastern_xianxia'], scenes: ['sect_quiet'], books: ['fanrenxiuxianzhuan'] },
    attrs: { meaningClass: 'sect_identity', minStatusTier: 'commoner', scope: 'book_exclusive', sourceKind, realmNote: '设定' },
    rev: 1, status: 'candidate', provenance: { channel: 'external', source: '境界闸测试条目（临时目录，非真实积木）' },
  });
  const asOriginal = withTmpBlock('motif', mkMotif('zz_test_realm_06', 'original'), '自由设计却记原著');
  assert.ok(asOriginal.lines.some(l => l.includes('zz_test_realm_06') && l.includes('来源不能记 original')), `自由设计的境界纹记成原著应报错：${asOriginal.lines.join(' | ')}`);
  const asConvention = withTmpBlock('motif', mkMotif('zz_test_realm_07', 'convention'), '自由设计记惯例');
  assert.ok(!asConvention.lines.some(l => l.includes('zz_test_realm_07')), `自由设计记 convention 不该报错：${asConvention.lines.join(' | ')}`);
  const xjOk = withTmpBlock('garment', mk('zz_test_realm_03', '筑基修士常穿的青色道袍', ['xuanjianxianzu']), '限玄鉴·青');
  assert.ok(!xjOk.lines.some(l => l.includes('zz_test_realm_03')), `限玄鉴且服色对得上不该报错：${xjOk.lines.join(' | ')}`);
  assert.ok(!xjOk.wlines.some(l => l.includes('zz_test_realm_03')), `服色对得上不该提醒：${xjOk.wlines.join(' | ')}`);
  const xjWarn = withTmpBlock('garment', mk('zz_test_realm_04', '紫府真人的青袍', ['xuanjianxianzu']), '限玄鉴·服色不符');
  assert.ok(!xjWarn.lines.some(l => l.includes('zz_test_realm_04')), `限玄鉴不报错：${xjWarn.lines.join(' | ')}`);
  assert.ok(xjWarn.wlines.some(l => l.includes('zz_test_realm_04') && l.includes('境界服色核对')), `紫府写了青袍应提醒服色：${xjWarn.wlines.join(' | ')}`);
  const real = runTool('validate-bank.mjs', []);
  assert.ok(!real.stderr.includes('标明是设定') && !real.stderr.includes('来源不能记 original'), `真库不该有境界设定未标的错误（「合体剪裁」不算境界词）：${real.stderr.slice(0, 300)}`);
});

test('体纹积木不得 any：把眉心朱砂的 worlds 改成 any 应报错；真库体纹都写明了世界', () => {
  const bad = withTmpBlock('headwear', (d) => { d.items.find(it => it.id === 'ha_hed_10').facets.worlds = ['any']; }, 'face_mark any');
  assert.ok(bad.lines.some(l => l.includes('ha_hed_10') && l.includes('体纹积木的 worlds 不得是 any')), `体纹 worlds=any 应报错：${bad.lines.join(' | ')}`);
  const marks = [...bank.byId.values()].filter(it => it.slot === 'headwear' && it.attrs?.kind === 'face_mark');
  assert.ok(marks.length >= 8, `真库应有体纹积木：${marks.length}`);
  assert.ok(marks.every(it => !(it.facets.worlds || []).some(w => ['any', 'all', 'both'].includes(w))), '真库体纹积木都写明了世界');
});

test('鞋履保暖上限闸：白绒鹿皮靴（warmth 5）喂常温默认气候应被转正条款 reject，example- 条款已不存在', () => {
  const w = bank.compatibility.warmthWindows.byClimate;
  assert.equal(w.temperate.footwearWarmthMax, 3, 'temperate 鞋履上限应与 garmentWarmthMax 对齐为 3');
  assert.equal(w.hot.footwearWarmthMax, 2, 'hot 鞋履上限应与 garmentWarmthMax 对齐为 2');
  assert.equal(w.cold.footwearWarmthMax, 5, 'cold 鞋履上限＝词表满值（不封顶）');
  assert.ok(!bank.compatibility.attrConflicts.some(c => String(c.id).startsWith('example-')), 'attrConflicts 不应再有 example- 前缀条款');
  // 判定逻辑等价喂入：fa_hem_24 试点一致属性 warmth=5（fleece 蕴含也要求 ≥4）× sect_quiet 默认 climate=temperate
  const scene = bank.routing.scenes.sect_quiet;
  assert.equal(scene.climate, 'temperate', '常温场景默认气候');
  const warmth = 5;
  const gates = bank.compatibility.attrConflicts.filter(c =>
    c.type === 'value_cap' && c.action === 'reject'
    && c.when?.slotIn?.includes('footwear') && warmth >= (c.when?.min ?? -Infinity)
    && c.context?.climateIn?.includes(scene.climate));
  assert.equal(gates.length, 1, `应恰好命中转正后的 ac_warmfoot_coldscene：${JSON.stringify(gates)}`);
  assert.equal(gates[0].id, 'ac_warmfoot_coldscene');
  assert.equal(bank.byId.get('fa_hem_24').name, '白绒鹿皮靴', 'fa_hem_24 应为白绒鹿皮靴');
});

test('时代闸：worlds 含 eastern_xianxia 的高跟鞋积木默认报错（时代不符），--era-warn 降为警告退出 0', () => {
  const tmp = inTemp('bank-era-');
  try {
    copyDir(BANK_DIR, tmp);
    const f = path.join(tmp, 'blocks', 'footwear.json');
    const fw = JSON.parse(fs.readFileSync(f, 'utf8'));
    fw.items.push({
      id: 'zz_test_era_gate_01', slot: 'footwear', name: '测试高跟鞋', zh: '足蹬一双红色高跟鞋', en: 'a pair of red high-heel shoes',
      facets: { worlds: ['eastern_xianxia'], scenes: ['sect_quiet'] },
      rev: 1, status: 'candidate', provenance: { channel: 'work', source: '时代闸测试条目（临时目录，非真实积木）' },
    });
    fs.writeFileSync(f, JSON.stringify(fw, null, 2), 'utf8');
    const strict = runTool('validate-bank.mjs', ['--bank', tmp]);
    assert.equal(strict.status, 1, '默认时代闸应为错误，退出码 1');
    const lines = strict.stderr.split('\n').filter(l => l.startsWith('E: '));
    const hit = lines.find(l => l.includes('zz_test_era_gate_01') && l.includes('时代不符'));
    assert.ok(hit, `应有时代不符错误行：\n${lines.join('\n')}`);
    assert.ok(hit.includes('eastern_xianxia 不该出现「高跟」'), `错误行应写明世界与命中词：${hit}`);
    assert.ok(hit.includes('blocks/footwear.json'), '错误行应带文件路径');
    const soft = runTool('validate-bank.mjs', ['--bank', tmp, '--era-warn']);
    assert.equal(soft.status, 0, '--era-warn 时降为警告，退出码 0');
    assert.ok(soft.stdout.split('\n').some(l => l.startsWith('  W ') && l.includes('时代不符')), '--era-warn 应输出 W 警告行');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('时代闸：仓库存量积木按正式词表零命中（否则 validate 默认退出码会被时代闸顶翻）', () => {
  const r = runTool('validate-bank.mjs', []);
  assert.equal(r.status, 0, `存量库应零命中：${r.stderr.slice(0, 300)}`);
  assert.ok(!r.stderr.includes('时代不符') && !r.stdout.includes('时代不符'), '存量库不应有任何时代不符记录');
});

// ---------- 2026-12-04 步 2 试点第二轮词表修订（保暖/正式度锚点、季节按料子词、场合改推导、蕴含规则接进校验器） ----------

test('词表修订二：warmth 与 formality 不再只有数值域——有定义、有鞋履锚点；season 有料子词表；occasion 写明改推导', () => {
  const d = bank.facets.dimensions;
  assert.deepEqual(d.warmth.values, [0, 1, 2, 3, 4, 5], 'warmth 词表 0–5');
  assert.deepEqual(Object.keys(d.warmth.footwear.tiers).map(Number), [0, 1, 2, 3, 4, 5], 'warmth 鞋履锚点六档齐全');
  assert.deepEqual(d.formality.values, [1, 2, 3, 4, 5], 'formality 词表 1–5');
  assert.deepEqual(Object.keys(d.formality.footwear.tiers).map(Number), [1, 2, 3, 4, 5], 'formality 鞋履锚点五档齐全');
  assert.ok(Array.isArray(d.season.markers.winter) && d.season.markers.winter.includes('绒'), 'season 冬季料子词（白绒鹿皮靴靠它判 winter）');
  assert.ok(Array.isArray(d.season.markers.summer) && d.season.markers.summer.includes('草'), 'season 夏季料子词');
  assert.ok(d.occasion.note.includes('推导') && d.occasion.note.includes('不再手打'), 'occasion 应写明不再手打、由 scenes 推导');
});

test('词表修订二：季节 any 与具体季节混写报错，单写 any 或单写具体季节不报', () => {
  const mixed = setHemAttr(a => ({ ...a, season: ['any', 'winter'] }), 'any+winter');
  assert.equal(mixed.r.status, 1, '混写应报错');
  assert.ok(errLineFor(mixed.lines, 'attrs.season')?.includes('混写'), `混写错误行应写明原因：${mixed.lines.join(' | ')}`);
  for (const okVal of [['any'], ['winter'], ['spring', 'autumn']]) {
    const ok = setHemAttr(a => ({ ...a, season: okVal }), JSON.stringify(okVal));
    assert.ok(!errLineFor(ok.lines, 'attrs.season'), `season=${JSON.stringify(okVal)} 不该报错：${ok.lines.join(' | ')}`);
  }
});

test('词表修订二：场合由 facets.scenes 推导——推导表覆盖 10 个场景键；手写值与推导一致零错误、不一致报错', () => {
  const table = bank.routing.sceneOccasion.tiers;
  for (const s of Object.keys(bank.routing.scenes)) assert.ok(Number.isInteger(table[s]), `场景 ${s} 应有场合档`);
  assert.deepEqual(deriveOccasion(bank.byId.get('fa_hem_10'), bank.routing), { min: 1, max: 5 }, '赤足踏波：私居 1、行旅 3、空战 5 → 1–5');
  assert.deepEqual(deriveOccasion(bank.byId.get('ha_wai_24'), bank.routing), { min: 4, max: 4 }, '织金锦履：只宫廷 → 4–4');
  const anyOnly = [...bank.byId.values()].find(it => (it.facets?.scenes || []).every(s => s === 'any'));
  assert.ok(anyOnly && deriveOccasion(anyOnly, bank.routing) === null, 'scenes 只有 any 的积木推不出场合（null＝不限）');
  // 临时库把 hem 首条的 scenes 定成 宗门 2 ＋ 宫廷 4，手写 2–4 应零错误，手写 1–5 应报不一致
  const tryOcc = (occasion, label) => {
    const tmp = inTemp('bank-occ-');
    try {
      copyDir(BANK_DIR, tmp);
      const f = path.join(tmp, 'blocks', 'hem.json');
      const hem = JSON.parse(fs.readFileSync(f, 'utf8'));
      hem.items[0].facets.scenes = ['sect_quiet', 'palace_court'];
      hem.items[0].attrs = { ...(hem.items[0].attrs || {}), occasion };
      fs.writeFileSync(f, JSON.stringify(hem, null, 2), 'utf8');
      const r = runTool('validate-bank.mjs', ['--bank', tmp]);
      const lines = r.stderr.split('\n').filter(l => l.startsWith('E: '));
      return { r, lines, label };
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  };
  const same = tryOcc({ min: 2, max: 4 }, '2-4');
  assert.ok(!errLineFor(same.lines, 'attrs.occasion'), `与推导一致不该报错：${same.lines.join(' | ')}`);
  const wide = tryOcc({ min: 1, max: 5 }, '1-5');
  assert.equal(wide.r.status, 1, '与推导不一致应报错');
  assert.ok(errLineFor(wide.lines, 'attrs.occasion')?.includes('推导的区间 2–4 不一致'), `错误行应给出推导值：${wide.lines.join(' | ')}`);
});

test('词表修订二：蕴含规则接进校验器——tags 含 fleece 而 warmth 低于 4 报错；≥4 或还没打 warmth 不报', () => {
  assert.ok(bank.facets.implications.length >= 1, '词表里应有蕴含规则');
  const bad = setHemAttr(a => ({ ...a, tags: ['fleece'], warmth: 1 }), 'fleece+warmth1');
  assert.equal(bad.r.status, 1, '含绒而保暖 1 应报错');
  assert.ok(errLineFor(bad.lines, 'attrs')?.includes('蕴含规则'), `应有蕴含规则错误行：${bad.lines.join(' | ')}`);
  const good = setHemAttr(a => ({ ...a, tags: ['fleece'], warmth: 4 }), 'fleece+warmth4');
  assert.ok(!good.lines.some(l => l.includes('蕴含规则')), `保暖 4 不该报蕴含：${good.lines.join(' | ')}`);
  const pending = setHemAttr(a => ({ ...a, tags: ['fleece'] }), 'fleece 未打 warmth');
  assert.ok(!pending.lines.some(l => l.includes('蕴含规则')), `warmth 还没打不算违反（归待第二步补管）：${pending.lines.join(' | ')}`);
});

// ---------- 2026-12-04 晚 项目评审后的适配：盲审条款的结构进校验器 ----------

test('盲审条款的结构：不足 2 款、超过 4 款、空款、重复款、不是数组各报错；缺 check 仍只算待补；真库每条都是 2–4 款的非空不重复字符串', () => {
  const E = (lines, kw) => lines.some(l => l.includes(kw));
  const one = withTmpBlock('hair', (d) => { d.items[0].check = ['只有一款']; }, '一款');
  assert.equal(one.r.status, 1, '只有一款应报错');
  assert.ok(E(one.lines, '盲审条款应 2–4 款'), `错误行应说明款数：${one.lines.join(' | ')}`);
  const five = withTmpBlock('hair', (d) => { d.items[0].check = ['一', '二', '三', '四', '五']; }, '五款');
  assert.ok(E(five.lines, '盲审条款应 2–4 款'), `五款应报错：${five.lines.join(' | ')}`);
  const empty = withTmpBlock('hair', (d) => { d.items[0].check = ['一', '  ']; }, '空款');
  assert.ok(E(empty.lines, '第 2 款不是非空字符串'), `空款应报错：${empty.lines.join(' | ')}`);
  const dup = withTmpBlock('hair', (d) => { d.items[0].check = ['同一款', '同一款', '第三款']; }, '重复款');
  assert.ok(E(dup.lines, '盲审条款有重复款'), `重复款应报错：${dup.lines.join(' | ')}`);
  const str = withTmpBlock('hair', (d) => { d.items[0].check = '不是数组'; }, '字符串');
  assert.ok(E(str.lines, '应是字符串数组'), `不是数组应报错：${str.lines.join(' | ')}`);
  const okFour = withTmpBlock('hair', (d) => { d.items[0].check = ['一', '二', '三', '四']; }, '四款');
  assert.ok(!okFour.lines.some(l => l.includes(':check ')), `四款合规不该报错：${okFour.lines.join(' | ')}`);
  // 真库：写死在 2–4 款内，存量一条不落
  const items = [...bank.byId.values()].filter(it => it.slot);
  assert.ok(items.length >= 788, `积木条数应不少于 788（现在 ${items.length}）`);
  for (const it of items) {
    assert.ok(Array.isArray(it.check), `${it.id} 应有条款`);
    assert.ok(it.check.length >= 2 && it.check.length <= 4, `${it.id} 的条款应在 2–4 款（现在 ${it.check.length} 款）`);
    assert.ok(it.check.every(c => typeof c === 'string' && c.trim()), `${it.id} 的条款有空款`);
    assert.equal(new Set(it.check.map(c => c.trim())).size, it.check.length, `${it.id} 的条款有重复`);
  }
});
