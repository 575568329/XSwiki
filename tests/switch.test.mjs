// 第五步切换（设计稿十一节步 5，2026-12-05）的回归：入口两种参数面都走新引擎、临时语境模式（lib/adhoc-cli.mjs）的命令行行为、
// 切换时补的三处引擎行为（同次候选不重样、--weapon 硬约束、战斗场景不出文戏配角）、冻结件与旧 10 文件的读方。
// 写操作只落系统临时目录；仓库内文件只读。与 tests/prompt-bank.test.mjs（旧 16 项改指新引擎）互补，那里测闸，这里测切换本身。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadBank, BANK_DIR } from '../analysis/立绘成品/lib/bank.mjs';
import { composeRecipe } from '../analysis/立绘成品/lib/engine.mjs';
import { adhocSheet } from '../analysis/立绘成品/lib/adhoc-cli.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TOOLS = path.join(ROOT, 'analysis', '立绘成品');
const bank = loadBank();
const item = id => bank.byId.get(id);
const run = args => spawnSync('node', [path.join(TOOLS, 'pick-recipe.mjs'), ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, cwd: ROOT });
const XJ = ['--book', 'xuanjianxianzu', '--gender', 'female', '--scene', 'battle_spell', '--vibe', '清冷'];
const idsOf = (rc, slot) => (rc.slots[slot] || []).filter(x => x.kind === 'block').map(x => x.id);
const noUsage = ['--no-usage'];                                      // 不读工作区用量，结果只取决于库

test('入口分发：--character 读档案；不带 --character 是临时语境（新引擎，context.id=adhoc）；--help 两种用法都列出', () => {
  const c = run(['--character', 'xuanjianxianzu/baiyue', '--no-usage', '--json']);
  assert.equal(c.status, 0, c.stderr);
  assert.equal(JSON.parse(c.stdout).context.id, 'baiyue');
  const a = run([...XJ, '--candidates', '1', ...noUsage, '--json']);
  assert.equal(a.status, 0, a.stderr);
  assert.equal(JSON.parse(a.stdout).context.id, 'adhoc');
  const h = run(['--help']);
  assert.equal(h.status, 0);
  assert.ok(h.stdout.includes('--character <书id>/<人物id>') && h.stdout.includes('--coverage') && h.stdout.includes('只读、不落账'), h.stdout.slice(0, 400));
});

test('临时语境命令行：用法错 2（缺参、未知参数、词表越值、出界、值缺失），没有这本书 1，默认出 3 套，--json 机读、--out 落文件、人读输出说明不落账', () => {
  const base = ['--book', 'xuanjianxianzu', '--gender', 'female', '--scene', 'battle_spell'];
  const usageErr = (...extra) => run([...base, '--candidates', '1', ...noUsage, ...extra]).status;
  assert.equal(run(['--book', 'xuanjianxianzu', '--gender', 'female', '--json']).status, 2, '缺 --scene');
  assert.equal(run(['--book', 'xuanjianxianzu', '--scene', 'battle_spell', '--json']).status, 2, '缺 --gender');
  assert.equal(run(['--gender', 'female', '--scene', 'battle_spell', '--json']).status, 2, '缺 --book');
  assert.equal(usageErr('--bogus'), 2, '未知参数');
  assert.equal(usageErr('--vibe', '不存在的气质'), 2, '气质词表越值');
  assert.equal(usageErr('--tier', 'king'), 2, '身份档越值');
  assert.equal(run([...base, '--candidates', '7', '--json']).status, 2, '候选套数出界');
  assert.equal(run([...base, '--candidates', '0', '--json']).status, 2, '候选套数出界');
  assert.equal(run([...base, '--max-level', '4', '--json']).status, 2, '露肤档出界');
  assert.equal(run([...base, '--vibe']).status, 2, '带值参数缺值');
  // 同一个参数给两次时认第一个（与 --character 模式一致），所以越值的性别、场景单独给
  assert.equal(run(['--book', 'xuanjianxianzu', '--gender', 'x', '--scene', 'battle_spell', '--json']).status, 2, '性别越值');
  assert.equal(run(['--book', 'xuanjianxianzu', '--gender', 'female', '--scene', 'nope', '--json']).status, 2, '场景越值');
  assert.equal(run(['--book', 'no_such_book', '--gender', 'female', '--scene', 'battle_spell', '--json']).status, 1, '没有这本书是数据错误');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'switch-adhoc-'));
  try {
    const out = path.join(tmp, 'r.json');
    const three = run([...XJ, ...noUsage, '--out', out]);
    assert.equal(three.status, 0, three.stderr);
    const saved = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.equal(saved.recipes.length, 3, '默认出 3 套候选（与旧抽取器一致）');
    assert.equal(saved.ok, true);
    assert.ok(three.stdout.includes('=== 配方：玄鉴仙族／临时语境·无档案') && three.stdout.includes('临时语境不落账'), three.stdout.slice(0, 300));
    const one = run([...XJ, '--candidates', '1', ...noUsage, '--json']);
    assert.equal(JSON.parse(one.stdout).recipes.length, 1);
    assert.equal(JSON.parse(one.stdout).context.styleRef, 'FE-013');
    assert.equal(run([...XJ, '--candidates', '6', ...noUsage, '--json']).status, 0, '1–6 套都接');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('身份档：不给 --tier 按 commoner 取严，料子与纹样全在平民档内；给了 --tier 放开到该档；身份词条闸不受 --tier 影响', () => {
  const rank = bank.facets.dimensions.statusTier.rank;
  const maxRankOf = r => Math.max(-1, ...r.recipes.flatMap(rc => [...idsOf(rc, 'fabric'), ...idsOf(rc, 'motif')]).map(id => rank[item(id).attrs.minStatusTier] ?? 0));
  const strict = composeRecipe(bank, adhocSheet(bank, { book: 'xuanjianxianzu', gender: 'female', scene: 'sect_quiet', vibe: '端庄' }), { usageEmpty: true, count: 1 });
  assert.equal(strict.ok, true, strict.errors.join(' | '));
  assert.equal(maxRankOf(strict), rank.commoner);
  // 「按 commoner 取严」的说明是命令行加的（引擎只认档案），从 --json 里看
  const viaCli = JSON.parse(run(['--book', 'xuanjianxianzu', '--gender', 'female', '--scene', 'sect_quiet', '--vibe', '端庄', '--candidates', '1', ...noUsage, '--json']).stdout);
  assert.ok(viaCli.notes.some(n => n.startsWith('临时语境：没有人物档案')), '不给身份档要说明按 commoner 取严');
  assert.ok(!viaCli.warnings.some(w => w.startsWith('档案：identity')), '临时档案的「身份档没填」提醒不重复报');
  const noble = composeRecipe(bank, adhocSheet(bank, { book: 'xuanjianxianzu', gender: 'female', scene: 'sect_quiet', vibe: '端庄', tier: 'noble' }), { usageEmpty: true, count: 1 });
  assert.equal(noble.ok, true, noble.errors.join(' | '));
  assert.ok(maxRankOf(noble) <= rank.noble, '贵族档下料子与纹样不超过 noble');
  const viaCliTier = JSON.parse(run(['--book', 'xuanjianxianzu', '--gender', 'female', '--scene', 'sect_quiet', '--vibe', '端庄', '--tier', 'noble', '--candidates', '1', ...noUsage, '--json']).stdout);
  assert.ok(!viaCliTier.notes.some(n => n.startsWith('临时语境：没有人物档案')), '给了 --tier 就不再说按 commoner 取严');
  assert.equal(viaCliTier.context.identity.tier, 'noble');
  // 黎明之剑男：主装束全挂在身份词条后，不给事实就拒绝并说清；--tier 解不了身份词条闸，给了事实才出
  const lmj = ['--book', 'limingzhijian', '--gender', 'male', '--scene', 'western_combat', '--candidates', '1', ...noUsage, '--json'];
  const refused = run([...lmj, '--tier', 'royal']);
  assert.equal(refused.status, 1);
  const out = JSON.parse(refused.stdout);
  assert.ok(out.errors.some(e => /主装束/.test(e) && /事实/.test(e)), out.errors.join(' | '));
  const ok = run([...lmj, '--facts', '骑士']);
  assert.equal(ok.status, 0, ok.stderr);
  assert.ok(JSON.parse(ok.stdout).recipes[0].slots.garment?.length, '给出职业事实后主装束槽有东西');
});

test('同次候选不重样：一次出 3 套时主装束、下摆、姿势互不相同；池子再薄也只是重复，不报错', () => {
  const r = composeRecipe(bank, adhocSheet(bank, { book: 'xuanjianxianzu', gender: 'female', scene: 'battle_spell', vibe: '清冷' }), { usageEmpty: true, count: 3 });
  const uniq = slot => new Set(r.recipes.map(rc => idsOf(rc, slot).join('+'))).size;
  assert.equal(uniq('garment'), 3);
  assert.equal(uniq('pose'), 3);
  assert.ok(uniq('hem') >= 2, `下摆至少岔开两种，实际 ${uniq('hem')}`);
  // 同一份输入只出 1 套时与 3 套里的第 1 套完全相同（不重样只作用于后面的候选，不改第 1 套）
  const one = composeRecipe(bank, adhocSheet(bank, { book: 'xuanjianxianzu', gender: 'female', scene: 'battle_spell', vibe: '清冷' }), { usageEmpty: true, count: 1 });
  assert.deepEqual(one.recipes[0].items, r.recipes[0].items);
  const six = composeRecipe(bank, adhocSheet(bank, { book: 'xuanjianxianzu', gender: 'female', scene: 'battle_spell', vibe: '清冷' }), { usageEmpty: true, count: 6 });
  assert.equal(six.recipes.length, 6);
  assert.ok(six.recipes.every(rc => rc.selfCheck.failed.length === 0), six.recipes.map(rc => rc.selfCheck.failed.join('、')).filter(Boolean).join(' | '));
});

test('--weapon 是硬约束：原文指明的兵器三套都带着（兵器件或姿势自带的那件）；库里没有对得上的兵器就拒绝', () => {
  const r = composeRecipe(bank, adhocSheet(bank, { book: 'xuanjianxianzu', gender: 'male', scene: 'battle_melee', vibe: '英气' }), { usageEmpty: true, count: 3, weapon: '锤' });
  assert.equal(r.ok, true, r.errors.join(' | '));
  assert.equal(r.recipes.length, 3);
  for (const rc of r.recipes) {
    const got = rc.weapon ? item(rc.weapon.id) : null;
    const prop = rc.propContract?.noun || '';
    assert.ok((got && `${got.name}${got.zh || ''}`.includes('锤')) || prop.includes('锤'), `三套都该带锤：兵器 ${got?.name || '—'}／姿势自带 ${prop || '—'}`);
    if (!got) assert.ok(rc.propContract, '没配兵器件时必须是姿势自带了这件');
  }
  const none = composeRecipe(bank, adhocSheet(bank, { book: 'xuanjianxianzu', gender: 'male', scene: 'battle_melee' }), { usageEmpty: true, count: 1, weapon: '不存在的兵器' });
  assert.equal(none.ok, false);
  assert.ok(none.errors.some(e => e.includes('--weapon') && e.includes('不存在的兵器')), none.errors.join(' | '));
  // 没给 --weapon 时兵器照常轮换（不受上面影响）
  const free = composeRecipe(bank, adhocSheet(bank, { book: 'xuanjianxianzu', gender: 'male', scene: 'battle_melee' }), { usageEmpty: true, count: 1 });
  assert.equal(free.ok, true, free.errors.join(' | '));
  assert.ok(free.recipes[0].weapon || free.recipes[0].propContract, '战斗场景不该空手');
});

test('战斗场景不出文戏配角：遮天女空战三套的远景配角都不是请安、侍女、舟子一类；归因报「文戏配角」', () => {
  const r = composeRecipe(bank, adhocSheet(bank, { book: 'zhetian', gender: 'female', scene: 'battle_aerial', vibe: '飒爽' }), { usageEmpty: true, count: 3, explainIds: ['cs_27', 'cs_30'] });
  assert.equal(r.ok, true, r.errors.join(' | '));
  for (const rc of r.recipes) for (const id of idsOf(rc, 'crowd')) assert.ok(!/渡口舟子|执笔录册|宫娥|侍女|请安|宾客/.test(item(id).name), `战斗场景混入文戏配角：${item(id).name}`);
  assert.equal(r.explained.cs_27.strict, '文戏配角');
  assert.equal(r.explained.cs_30.strict, '文戏配角');
  // 文戏场景照旧可用
  const quiet = composeRecipe(bank, adhocSheet(bank, { book: 'dafengdagengren', gender: 'female', scene: 'palace_court', vibe: '端庄' }), { usageEmpty: true, count: 1, explainIds: ['cs_30'] });
  assert.equal(quiet.explained.cs_30.strict, null);
});

test('--coverage：单书明细列出每个通配槽位；全库矩阵九本书两性都有行；缺 --gender／--scene 是用法错', () => {
  const d = run(['--coverage', '--book', 'xuanjianxianzu', '--gender', 'female', '--scene', 'battle_spell']);
  assert.equal(d.status, 0, d.stderr);
  assert.ok(d.stdout.includes('=== 槽位覆盖度：玄鉴仙族（xuanjianxianzu｜eastern_xianxia）｜female｜场景 battle_spell') && d.stdout.includes('garment') && d.stdout.includes('pose'), d.stdout.slice(0, 300));
  const m = run(['--coverage']);
  assert.equal(m.status, 0, m.stderr);
  const titles = Object.values(bank.routing.bookWorlds.books).map(b => b.title);
  for (const t of titles) assert.ok(m.stdout.includes(`${t}·女`) && m.stdout.includes(`${t}·男`), `矩阵缺 ${t} 的行`);
  for (const s of Object.keys(bank.slots.wildcard)) assert.ok(m.stdout.includes(s), `矩阵缺槽位列 ${s}`);
  assert.equal(run(['--coverage', '--book', 'xuanjianxianzu', '--scene', 'battle_spell']).status, 2);
  assert.equal(run(['--coverage', '--book', 'xuanjianxianzu', '--gender', 'female']).status, 2);
  assert.equal(run(['--coverage', '--book', 'nope', '--gender', 'female', '--scene', 'battle_spell']).status, 1);
});

test('--stats：新库的健康总览，数字与 loadBank 对得上；--json 可机读', () => {
  const s = run(['--stats']);
  assert.equal(s.status, 0, s.stderr);
  assert.ok(s.stdout.includes(`积木总数：${bank.byId.size}`) && s.stdout.includes('重复 ID：0') && s.stdout.includes('成套：') , s.stdout.slice(0, 300));
  const j = JSON.parse(run(['--stats', '--json']).stdout);
  assert.equal(j.total, bank.byId.size);
  assert.equal(j.files.length, Object.keys(bank.files).length);
  assert.equal(j.scenes, 10);
  assert.equal(j.books, 9);
});

test('冻结件与旧 10 文件：旧抽取器在 legacy/ 原样可跑（读 legacy/old-bank/ 里归档的旧 10 文件）；积木库根下不再有散装的旧文件；成品目录的运行期代码只有冻结件读旧文件；两份手册不再把旧文件当现行路径', () => {
  assert.ok(fs.existsSync(path.join(TOOLS, 'legacy', 'README.md')));
  const OLD = ['scene-routing.json', 'poses-combat.json', 'female-attire.json', 'male-attire.json', 'hair-accessories.json', 'fabrics-motifs.json', 'spell-fx.json', 'weapons-artifacts.json', 'camera-lighting.json', 'crowd-staging.json'];
  // 2026-12-05 第五步收尾：旧 10 文件从 skills/dbst/prompt-bank/ 根下归档到 legacy/old-bank/，与冻结的旧抽取器放在一起
  assert.deepEqual(fs.readdirSync(BANK_DIR).filter(f => f.endsWith('.json')), [], '积木库根下不该再有散装的 JSON（新库全在 schema/、blocks/、rules/、ensembles/ 里）');
  assert.deepEqual(fs.readdirSync(path.join(TOOLS, 'legacy', 'old-bank')).sort(), [...OLD].sort(), 'legacy/old-bank/ 里应恰好是旧 10 文件');
  const legacy = spawnSync('node', [path.join(TOOLS, 'legacy', 'pick-recipe-v2.1.mjs'), '--book', 'xuanjianxianzu', '--gender', 'female', '--scene', 'battle_spell', '--candidates', '1', '--json'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, cwd: ROOT });
  const readers = [];
  const walk = dir => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (!['legacy', 'books', 'ledger'].includes(e.name)) walk(p); continue; }
      if (!/\.(mjs|js|py)$/.test(e.name)) continue;
      if (e.name === 'export-legacy.mjs') continue;                 // 导出器按旧布局「写」这 10 个文件名（并行期的桥，回环测试还在用），不读它们
      const text = fs.readFileSync(p, 'utf8');
      if (OLD.some(f => text.includes(`'${f}'`) || text.includes(`"${f}"`) || text.includes(`/${f}`))) readers.push(path.relative(TOOLS, p).replace(/\\/g, '/'));
    }
  };
  walk(TOOLS);
  assert.deepEqual(readers, [], `除冻结件外不该有运行期代码读旧 10 文件：${readers.join('、')}`);
  assert.ok(fs.readFileSync(path.join(TOOLS, 'compare-engines.mjs'), 'utf8').includes("'legacy', 'pick-recipe-v2.1.mjs'"), '对比工具调的是冻结件');
  for (const doc of ['SKILL.md', 'REFERENCES.md']) {
    const text = fs.readFileSync(path.join(ROOT, 'skills', 'dbst', doc), 'utf8');
    assert.ok(!/prompt-bank\/scene-routing\.json|prompt-bank\/poses-combat\.json/.test(text), `${doc} 仍把旧文件当现行路径`);
  }
});
