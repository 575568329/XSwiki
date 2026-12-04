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

test('round-trip：export-legacy 导出到临时目录，10 个文件与现存 10 个文件按台账规则等价——rev=1 积木逐条等价一条不差；rev>1 允许不一样但须逐条列出、每条能在台账找到对应 edit 事件、条数与台账 edit 过的积木数对得上（2026-12-04 起新库是源头，被改过的积木本就该和旧文件不一样）', () => {
  const out = inTemp('bank-rt-');
  try {
    const r = runTool('export-legacy.mjs', ['--out', out]);
    assert.equal(r.status, 0, `导出退出码 ${r.status}，stderr：${r.stderr.slice(0, 400)}`);
    assert.deepEqual(fs.readdirSync(out).sort(), LEGACY_FILES.map(f => f + '.json').sort(), '应导出与旧布局同名的 10 个文件');
    const again = runTool('export-legacy.mjs', ['--out', out]);
    assert.equal(again.status, 1, '目标目录非空时应拒绝（防覆盖）');
    assert.ok(again.stderr.includes('E: output dir not empty'), '拒绝信息应行首 E:');
    // 台账里 edit 过的积木集合（analysis/立绘成品/ledger/events-*.jsonl，type=edit 的 block.id，只读）
    const ledgerDir = path.join(ROOT, 'analysis', '立绘成品', 'ledger');
    const editIds = new Set();
    for (const lf of fs.readdirSync(ledgerDir)) {
      if (!/^events-\d{4}\.jsonl$/.test(lf)) continue;
      for (const line of fs.readFileSync(path.join(ledgerDir, lf), 'utf8').split('\n')) {
        if (!line.trim()) continue;
        const ev = JSON.parse(line);
        if (ev.type === 'edit' && ev.block?.kind === 'block') editIds.add(ev.block.id);
      }
    }
    // 逐文件、逐组、逐条比对（场景键折规范键、条目顺序一致）；差异条目按台账规则放行并记录
    const diffIds = new Set();
    const diffList = [];
    const groupsOf = d => Object.entries(d).filter(([, v]) => Array.isArray(v) && v[0] && typeof v[0] === 'object' && v[0].id);
    for (const f of LEGACY_FILES) {
      const oldNorm = foldEntryScenes(JSON.parse(fs.readFileSync(path.join(BANK_DIR, f + '.json'), 'utf8')));
      const expText = fs.readFileSync(path.join(out, f + '.json'), 'utf8');
      const expNorm = foldEntryScenes(JSON.parse(expText));
      for (const [g, arr] of groupsOf(oldNorm)) {
        const expArr = groupsOf(expNorm).find(([g2]) => g2 === g)?.[1];
        assert.ok(expArr, `${f}#${g} 导出缺该数组`);
        assert.equal(expArr.length, arr.length, `${f}#${g} 条目数应与旧文件一致`);
        for (let i = 0; i < arr.length; i++) {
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
    assert.equal(diffIds.size, editIds.size, `差异条目数 ${diffIds.size} 应与台账 edit 过的积木数 ${editIds.size} 对得上（改了没现差异、有差异没改账都算不对账）：差异=[${[...diffIds].join('、')}] 台账=[${[...editIds].join('、')}]`);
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

const setHemAttr = (mut, label) => {   // 临时库 hem.json 首条注入 attrs 字段，返回校验结果的 E 行
  const tmp = inTemp('bank-vocab-');
  try {
    copyDir(BANK_DIR, tmp);
    const f = path.join(tmp, 'blocks', 'hem.json');
    const hem = JSON.parse(fs.readFileSync(f, 'utf8'));
    hem.items[0].attrs = mut({ ...hem.items[0].attrs });
    fs.writeFileSync(f, JSON.stringify(hem, null, 2), 'utf8');
    const r = runTool('validate-bank.mjs', ['--bank', tmp]);
    const lines = r.stderr.split('\n').filter(l => l.startsWith('E: '));
    return { r, lines, label };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
};
const errLineFor = (lines, field) => lines.find(l => l.includes(`:${field} `));

test('词表修订：场合改 {min,max} 区间——合法区间零错误、逆序与越值按 词表越值 报错', () => {
  const ok = setHemAttr(a => ({ ...a, occasion: { min: 1, max: 4 } }), 'min1max4');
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
  assert.ok(bank.facets.dimensions.season.note.includes('任何季节'), '词表应写明 any 与任何季节求交成立');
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
  assert.ok(bank.schema.step2Pending.includes('attrs.exposure') && bank.schema.step2Pending.includes('attrs.figure'), 'exposure/figure 仍是待补必填');
  assert.ok(bank.schema.attireSlots.includes('footwear'), 'footwear 在 attireSlots 里→鞋履缺 exposure/figure 会计入待第二步补（--strict 升错误）');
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
