// pick-recipe --character 的命令行实现（迁移步 3，设计稿第十四节）：读人物档案出配方。
// 只在这里读盘与打印；引擎 lib/engine.mjs 是纯函数，用量统计在 lib/usage.mjs。入口挂在 pick-recipe.mjs（命中 --character 即转来，其余参数面不变）。
// 用法：node pick-recipe.mjs --character <书id>/<人物id> [--scene <场景键>] [--stage <阶段标签>] [--count 1-6] [--strategy <六种之一>]
//        [--weapon <兵器词>] [--element <元素>] [--facts "a,b"] [--exclude id1,id2] [--full] [--no-usage] [--json] [--out <文件>]
// 退出码：0 成功；1 配方有拒绝级问题（档案不合规、主装束无候选、命中本书禁用词、候选超额…）；2 用法错误；3 环境错误（档案读不出、库加载失败）
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadBank } from './bank.mjs';
import { composeRecipe, STRATEGIES } from './engine.mjs';
import { loadUsage } from './usage.mjs';
import { SHEET_FILE } from './sheet.mjs';
import { WORK, ROOT } from './layout.mjs';
import { composeDrafts } from './compose.mjs';

export const USAGE = `用法：
  node analysis/立绘成品/pick-recipe.mjs --character <书id>/<人物id> [--scene <场景键>] [--stage <阶段标签>] [--count 1-6] [--strategy <六种之一>]
      [--weapon <兵器词>] [--element <元素>] [--facts "原文事实,逗号分隔"] [--exclude id1,id2] [--full] [--no-usage] [--json] [--out <文件>] [--work <dir>] [--record [--image-id <id>] [--ledger <dir>] [--force]]

  读人物工作目录的 sheet.json（事实与固定项），其余槽位按档案约束去积木库轮换；配方与提醒打到 stdout。
  --strategy：rotation 槽位轮换／context_first 上下文先行（其余四种第四步接入）      --no-usage：不读用量统计（对账、测试用）
  --full：精简档关闭（发饰印记照抽）      --json／--out：机器可读的完整结果
  --record：把第 1 套配方落账（台账 recipe 事件＋meta.json recipeIds）；imageId 默认 <人物id>-r<序号>；不带它一律只读
  --draft：把第 1 套配方拼成三件套草稿（prompt.txt／checklist.md／archive.md＋给写词人的 NOTES.md）并过设计闸；
          默认写到 _tmp/work/drafts/<书id>/<人物id>/，--out-dir <dir> 另指，--in-place 写进人物目录（已有文件不覆盖，除非 --force）；--name 中文名`;
const TARGET = /^[a-z0-9]+\/[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const VALUE_FLAGS = ['--character', '--work', '--image-id', '--ledger', '--out-dir', '--name', '--real-name', '--scene', '--stage', '--count', '--strategy', '--weapon', '--element', '--facts', '--exclude', '--out', '--bank'];

export function main(argv) {
  const get = flag => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);
  const has = flag => argv.includes(flag);
  const target = get('--character');
  const stray = [];
  for (let i = 0; i < argv.length; i++) {
    if (VALUE_FLAGS.includes(argv[i])) i++;                        // 带值的参数：跳过它的值
    else if (!['--full', '--no-usage', '--json', '--record', '--force', '--draft', '--in-place'].includes(argv[i])) stray.push(argv[i]);
  }
  if (!target || !TARGET.test(target) || stray.length) { console.error(`U: ${!target ? '缺 --character <书id>/<人物id>' : !TARGET.test(target) ? `--character 须为 <书id>/<人物id>：${target}` : `不认识的参数：${stray.join(' ')}`}\n${USAGE}`); return 2; }
  const [bid, cid] = target.split('/');
  const work = path.resolve(get('--work') || WORK);                 // --work 指工作区根（测试用），默认 analysis/立绘成品
  const file = path.join(work, 'books', bid, cid, SHEET_FILE);
  if (!fs.existsSync(file)) { console.error(`E: 人物档案不存在：${path.relative(work, file).replace(/\\/g, '/')}（存量人物先转成 sheet.json，见设计稿第六节）`); return 1; }
  let sheet;
  try { sheet = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { console.error(`E: 档案读不出来：${e.message}`); return 3; }
  let bank;
  try { bank = loadBank(get('--bank') ? path.resolve(get('--bank')) : undefined); } catch (e) { console.error(`E: 库加载失败：${e.message}`); return 3; }
  const strategy = get('--strategy') || 'rotation';
  if (!STRATEGIES.includes(strategy)) { console.error(`U: --strategy 须为六种之一：${STRATEGIES.join(' / ')}\n${USAGE}`); return 2; }
  const count = Number(get('--count') || 1);
  if (!Number.isInteger(count) || count < 1) { console.error(`U: --count 须为 ≥1 整数\n${USAGE}`); return 2; }
  // 本书设计锁的禁用词（generic_banned＋banned_template）：提前拦在配方层；check-design 仍是对提示词成稿的闸
  // 本书设计锁：禁用词（generic_banned＋banned_template）提前拦在配方层；锚词与提示词键给轮换加分（带本书设计锚的积木优先）
  let bannedWords = [], anchorWords = [], lock = null;
  try {
    lock = JSON.parse(fs.readFileSync(path.join(bank.dir, '..', 'books', 'design-lock.json'), 'utf8'));
    const b = lock.books?.[bid];
    bannedWords = [...(b?.banned_template || []), ...(b?.generic_banned || [])];
    anchorWords = [...(b?.prompt_keys || []), ...Object.values(b?.anchors || {}).flat()];
  } catch { /* 没有设计锁就不拦 */ }
  const opts = {
    strategy, scene: get('--scene'), stage: get('--stage'), count,
    weapon: get('--weapon'), element: get('--element'), facts: get('--facts'),
    exclude: (get('--exclude') || '').split(',').filter(Boolean), full: has('--full'), bannedWords, anchorWords, work,
  };
  if (has('--no-usage')) opts.usageEmpty = true;
  else { try { opts.usage = loadUsage(bank, bid, { workRoot: work }); } catch (e) { console.error(`E: 用量统计读不出来：${e.message}`); return 3; } }
  const r = composeRecipe(bank, sheet, opts);
  if (get('--out')) {
    const out = path.resolve(get('--out'));
    try { fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, JSON.stringify(r, null, 2) + '\n', 'utf8'); }
    catch (e) { console.error(`E: 写不出 --out 文件：${e.message}`); return 3; }
  }
  if (has('--json')) console.log(JSON.stringify(r, null, 2));
  else printHuman(bank, r, opts);
  if (has('--draft')) return draft({ bank, r, sheet, work, bid, cid, lock, name: get('--name'), realName: get('--real-name'), outDir: get('--out-dir'), inPlace: has('--in-place'), force: has('--force') });
  if (has('--record')) return record({ work, bid, cid, r, strategy, imageId: get('--image-id'), ledgerDir: get('--ledger') ? path.resolve(get('--ledger')) : path.join(work, 'ledger'), force: has('--force') });
  return r.ok ? 0 : 1;
}

// 拼三件套草稿（设计稿第六节）：草稿是产物不是源头——写词的人再改。设计闸（check-design）在这里复核，不过就如实报，不替草稿凑词。
// 退出码：配方无拒绝级问题、设计闸通过、没有待补占位 → 0；否则 1（文件照写，供写词的人改）；写不出文件 3。
function draft({ bank, r, sheet, work, bid, cid, lock, name, realName, outDir, inPlace, force }) {
  if (r.recipes.length !== 1) { console.error('E: --draft 只拼第 1 套配方（配 --count 1）'); return 1; }
  let metaName = null;
  try { metaName = JSON.parse(fs.readFileSync(path.join(work, 'books', bid, cid, 'meta.json'), 'utf8')).name; } catch { /* 没有 meta.json 就用人物 id */ }
  const d = composeDrafts(bank, r, { sheet, name: name || metaName || cid, realName, index: 1, lock });
  const dir = inPlace ? path.join(work, 'books', bid, cid) : path.resolve(outDir || path.join(ROOT, '_tmp', 'work', 'drafts', bid, cid));
  const gateLines = !d.gate ? ['- （未复核）']
    : d.gate.pass ? ['- ✓ 通过']
      : [...d.gate.problems.map(w => '- ✗ ' + w), ...d.gate.notes.map(w => '- ⚠ ' + w), `- 命中的本书设计词：${d.gate.hits.join('、') || '无'}；其中专属锚词：${d.gate.specificHits.join('、') || '无'}`];
  const notes = ['# 三件套草稿说明（给写词的人）', '', '## 引擎提醒', ...r.warnings.map(w => '- ' + w), '', '## 拼草稿说明', ...d.notes.map(w => '- ' + w), '', '## 设计闸复核', ...gateLines, ''].join('\n');
  const files = { 'prompt.txt': d.prompt, 'checklist.md': d.checklist, 'archive.md': d.archive, 'NOTES.md': notes };
  const existing = Object.keys(files).filter(f => fs.existsSync(path.join(dir, f)));
  if (existing.length && !force) { console.error(`E: 目标目录已有 ${existing.join('、')}，不覆盖——换 --out-dir，或确认要覆盖加 --force：${dir}`); return 1; }
  try { fs.mkdirSync(dir, { recursive: true }); for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), text, 'utf8'); }
  catch (e) { console.error(`E: 草稿写不出：${e.message}`); return 3; }
  console.log(`
三件套草稿 → ${dir}`);
  for (const n of d.notes) console.log('  - ' + n);
  if (d.gate) {
    console.log(d.gate.pass ? '设计闸复核：✓ 通过' : `设计闸复核：✗ 未过——${d.gate.problems.join('；')}`);
    for (const n of d.gate.notes) console.log('  ⚠ ' + n);
  }
  if (d.placeholders) console.log(`  ⚠ 提示词里还有 ${d.placeholders} 处待补占位，补完才能生图`);
  const ok = r.ok && d.gate?.pass && !d.placeholders;
  console.log(ok ? '✓ 配方与草稿都过了' : `✗ 草稿未就绪：${[!r.ok && '配方有拒绝级问题', !d.gate?.pass && '设计闸未过', d.placeholders && `提示词里还有 ${d.placeholders} 处待补占位`].filter(Boolean).join('；')}`);
  return ok ? 0 : 1;
}

// 落账（设计稿第六、七节）：配方写台账 recipe 事件（经单一写入口 ledger-write）＋ meta.json.recipeIds 追加一条（新格式，存量不回填）。
// imageId 默认 <人物id>-r<序号>，序号接在该人物现有 recipeIds 之后（与评审文件 r1.md／r2.md 的轮次对齐）。
// 有拒绝级问题不落账；同一 imageId 已有配方不重复落（要重出就换 --image-id）。退出码同主命令：1 数据错误、3 环境错误。
function record({ work, bid, cid, r, strategy, imageId, ledgerDir, force }) {
  if (!r.ok && !force) { console.error(`E: 配方有拒绝级问题，不落账——修好再 --record（确实要强落加 --force）：\n${r.errors.map(e => '  ' + e).join('\n')}`); return 1; }
  if (r.recipes.length !== 1) { console.error('E: --record 一次只落一套配方（配 --count 1）'); return 1; }
  const dir = path.join(work, 'books', bid, cid);
  const metaFile = path.join(dir, 'meta.json');
  let raw = null, meta = null;
  try { raw = fs.readFileSync(metaFile, 'utf8'); meta = JSON.parse(raw); } catch (e) { if (e.code !== 'ENOENT') { console.error(`E: meta.json 读不出来：${e.message}`); return 3; } }
  meta = meta && typeof meta === 'object' ? meta : { book: bid, name: cid };
  const list = Array.isArray(meta.recipeIds) ? meta.recipeIds : [];
  const id = imageId || `${cid}-r${list.filter(x => x && typeof x === 'object' && x.imageId).length + 1}`;
  if (list.some(x => x && typeof x === 'object' && x.imageId === id)) { console.error(`E: meta.json 里已有同一 imageId 的配方：${id}（重出请换 --image-id）`); return 1; }
  const rc = r.recipes[0];
  const ts = new Date().toISOString();
  const ev = { type: 'recipe', ts, imageId: id, character: `${bid}/${cid}`, strategy, scene: r.context.scene, items: rc.items.map(x => ({ kind: 'block', id: x.id, rev: x.rev })) };
  const w = spawnSync(process.execPath, [path.join(WORK, 'ledger-write.mjs'), '--stdin', '--ledger', ledgerDir], { input: JSON.stringify(ev), encoding: 'utf8' });
  if (w.status !== 0) { console.error(`E: 台账写入失败：${(w.stderr || w.stdout || '').trim()}`); return 3; }
  const indent = raw ? ((raw.split('\n')[1] || '').match(/^\s+/) || ['  '])[0].length : 2;   // 沿用 meta.json 原有的缩进（存量是 1 空格）
  meta.recipeIds = [...list, { imageId: id, strategy, items: rc.items.map(x => ({ id: x.id, rev: x.rev })) }];
  meta.updated = ts.slice(0, 16);
  try { fs.writeFileSync(metaFile, JSON.stringify(meta, null, indent) + '\n', 'utf8'); }
  catch (e) { console.error(`E: meta.json 写不进去：${e.message}`); return 3; }
  console.log(`✓ 已落账：${id}（${rc.items.length} 件）→ 台账 recipe 事件（${(w.stdout || '').trim()}）＋ ${path.relative(work, metaFile).replace(/\\/g, '/')}.recipeIds`);
  return r.ok ? 0 : 1;
}

// 人读输出：配方逐槽、手位合同、自检、提醒、覆盖度
export function printHuman(bank, r, opts = {}) {
  const it = id => bank.byId.get(id);
  const ctx = r.context;
  const label = x => it(x)?.name || x;
  if (!ctx) { for (const e of r.errors) console.log('  ✗ ' + e); return; }
  const sceneLabel = bank.routing.scenes?.[ctx.scene]?.label || ctx.scene;
  console.log(`=== 配方：${ctx.bookTitle || ctx.book}／${ctx.id} · 场景 ${sceneLabel}（${ctx.scene}）· ${ctx.climate}/${ctx.season} · 方式 ${opts.strategy || 'rotation'} ===`);
  if (r.recipes.length > 1) console.log(`共 ${r.recipes.length} 套候选（各套槽位错开）`);
  for (const rc of r.recipes) {
    console.log(`\n【第 ${rc.index} 套】流派 ${rc.styleFamily} · 焦点 ${rc.focusAnchor} · 自检 ${rc.selfCheck.passed}/${rc.selfCheck.total}${rc.selfCheck.failed.length ? `（未过：${rc.selfCheck.failed.join('、')}）` : ''}`);
    for (const [slot, list] of Object.entries(rc.slots)) {
      for (const x of list) {
        if (x.kind === 'text') { console.log(`  ${slot.padEnd(10)} 固定句（${x.confidence === 'stated' ? '原文' : '推定'}）：${x.text.zh}`); continue; }
        const tag = x.fixed ? `固定·${x.confidence === 'stated' ? '原文' : '推定'}` : x.source === 'bind' ? '硬绑' : '轮换';
        const used = rc.usage.find(u => u.id === x.id)?.used || 0;
        console.log(`  ${slot.padEnd(10)} ${tag}  ${label(x.id)} (${x.id})${x.status === 'candidate' ? ' [候选]' : ''}${!x.fixed && used ? ` [已用 ${used} 次]` : ''}${x.text ? `  档案句「${x.text.zh}」` : ''}`);
      }
    }
    if (rc.pose) console.log(`  ${'姿势'.padEnd(8)} ${rc.pose.fixed ? '档案固定（postureFixed 四轴）' : `轮换  ${label(rc.pose.id)} (${rc.pose.id})`}`);
    if (rc.weapon) console.log(`  ${'兵器'.padEnd(8)} ${label(rc.weapon.id)} (${rc.weapon.id})${rc.weapon.carryText ? `  免手形态：${rc.weapon.carryText}` : ''}`);
    if (rc.propContract) console.log(`  ${'持物形制'.padEnd(7)} ${rc.propContract.refId ? `${label(rc.propContract.refId)} (${rc.propContract.refId})` : `库外持物「${rc.propContract.name}」：${rc.propContract.note || ''}`}${rc.propContract.safetyNote ? `  安全合同：${rc.propContract.safetyNote}` : ''}`);
    if (rc.handContract) console.log(`  手位合同：${rc.handContract.sentence}`);
    console.log(`  视觉：机位 ${label(rc.visual.camera)} · 光影 ${label(rc.visual.lighting)} · 留白 ${rc.visual.vignette ? label(rc.visual.vignette) : '（留空，只写金标句）'} · 金标 ${label(rc.visual.marginGuard)}`);
    console.log('  自检：' + rc.checks.map(c => `${c.ok ? '✓' : '✗'}${c.name}${c.detail && c.detail !== '—' ? `（${c.detail}）` : ''}`).join('  '));
    if (rc.warnings.length) { console.log('  提醒：'); for (const w of rc.warnings) console.log('    - ' + w); }
  }
  const shared = r.warnings.filter(w => !r.recipes.some(rc => rc.warnings.includes(w)));
  if (shared.length) { console.log('\n档案提醒：'); for (const w of shared) console.log('  - ' + w); }
  if (r.notes.length) { console.log('\n说明：'); for (const w of r.notes) console.log('  - ' + w); }
  if (r.errors.length) { console.log('\n拒绝：'); for (const w of r.errors) console.log('  ✗ ' + w); }
  if (r.coverage.length) {
    console.log(`\n槽位覆盖度（严格按场景打标、同一套准入）：✗ 不足 3 条同批必撞款　⚠ 不足 6 条几十人即重复　✓ 暂够用`);
    for (const c of r.coverage) {
      const mark = c.eligible < 3 ? '✗' : c.eligible < 6 ? '⚠' : '✓';
      console.log(`  ${mark} ${c.slot.padEnd(10)} 可选 ${String(c.eligible).padStart(3)} / 共 ${String(c.total).padStart(3)}${c.identityLocked ? `｜身份锁 ${c.identityLocked}（档案给出事实才放行）` : ''}`);
    }
  }
}
