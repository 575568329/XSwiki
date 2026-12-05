// pick-recipe --character 的命令行实现（迁移步 3、4，设计稿第十四节）：读人物档案出配方。
// 只在这里读盘与打印；引擎 lib/engine.mjs 是纯函数，用量统计在 lib/usage.mjs。入口挂在 pick-recipe.mjs（命中 --character 即转来，其余参数面不变）。
// 用法：node pick-recipe.mjs --character <书id>/<人物id> [--scene <场景键>] [--stage <阶段标签>] [--count 1-6] [--strategy <六种之一>]
//        [--weapon <兵器词>] [--element <元素>] [--facts "a,b"] [--exclude id1,id2] [--full] [--json] [--out <文件>]
//        [--canvas <宽x高>]（画幅闸：默认 1344x1792 不够大、不加留白；长边 ≥ 2560 才带留白金标句与留白小景，见 engine.mjs 文件头）
//        [--ensemble <成套id>] [--allow-fallback] [--pin <json|"槽=id,…">] [--pin-empty a,b] [--outfit] [--validate-outfit <文件>]
// 退出码：0 成功；1 配方有拒绝级问题（档案不合规、主装束无候选、命中本书禁用词、候选超额、成套用不了、--validate-outfit 没过…）；2 用法错误；3 环境错误（档案读不出、库加载失败）
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadBank, SCENES } from './bank.mjs';
import { composeRecipe, outfitOf, validateOutfit, STRATEGIES, STRATEGY_ZH, canvasOf, ROOMY_MIN_LONG } from './engine.mjs';
import { loadUsage } from './usage.mjs';
import { SHEET_FILE } from './sheet.mjs';
import { WORK, ROOT } from './layout.mjs';
import { composeDrafts } from './compose.mjs';
import { ensembleFromRecipe, validateEnsembles, DRAFT_LOCK } from './ensembles.mjs';
import { serialize } from '../ser-bank.mjs';

export const USAGE = `用法：
  node analysis/立绘成品/pick-recipe.mjs --character <书id>/<人物id> [--scene <场景键>] [--stage <阶段标签>] [--count 1-6] [--strategy <六种之一>]
      [--weapon <兵器词>] [--element <元素>] [--facts "原文事实,逗号分隔"] [--exclude id1,id2] [--max-level 0-3] [--full] [--no-usage] [--json] [--out <文件>] [--work <dir>] [--record [--image-id <id>] [--ledger <dir>] [--force]]
      [--canvas <宽x高>]（出图像素，默认 1344x1792）

  读人物工作目录的 sheet.json（事实与固定项），其余槽位按档案约束去积木库轮换；配方与提醒打到 stdout。
  --canvas：这张图实际出多大的画幅。画幅不够大（长边不到 ${ROOMY_MIN_LONG}）不加留白提示词——不带留白金标句、不抽留白小景，盲审只查完整入画与头顶留白（用户 2026-12-05）
  --strategy：rotation 槽位轮换（默认）／context_first 上下文先行／ensemble_first 整套优先／formula 搭配公式／stylist_loop 造型师在环（默认出 3 套）／pair_scoring 成对打分（只跑两道硬闸）
      --ensemble <成套id>：方式 2、5 指定用哪一套      --allow-fallback：没有可用成套时退回槽位轮换（默认拒绝）
      --pin：钉死槽位不轮换，写 '{"garment":"fa_sil_01"}' 或 "garment=fa_sil_01,pose=ps_03"（造型师在环的校验、填空回归用）
      --pin-empty a,b：这些槽位留空不配      --outfit：只打统一输出的 outfit（{ strategy, slots, reasons, warnings }）
      --validate-outfit <文件>：校验造型师挑定或改写后的 outfit（文件内容是 --outfit 的形状），过了退出 0，不过带理由退出 1
      --as-ensemble <ens_id>：把第 1 套配方升格成成套草稿（设计稿第九节、方式 6「候选整体升格」），写进积木库 ensembles/，status=candidate；
          默认锁衣饰与造型骨干并连姿势、兵器一起锁，--ensemble-lock garment,footwear 改锁定范围；--ensemble-scenes a,b 指定适用场景（默认当前场景）；--ensemble-type outfit|formula
  --no-usage：不读用量统计（对账、测试用）      --full：精简档关闭（发饰印记照抽）      --json／--out：机器可读的完整结果
  --max-level 0-3：露肤档上限（旧入口的同名参数；对应新库的 exposure 档 T0–T3），与档案 exposureCap 取低
  --record：把第 1 套配方落账（台账 recipe 事件＋meta.json recipeIds）；imageId 默认 <人物id>-r<序号>；不带它一律只读
  --draft：把第 1 套配方拼成三件套草稿（prompt.txt／checklist.md／archive.md＋给写词人的 NOTES.md）并过设计闸；
          默认写到 _tmp/work/drafts/<书id>/<人物id>/，--out-dir <dir> 另指，--in-place 写进人物目录（已有文件不覆盖，除非 --force）；--name 中文名`;
const TARGET = /^[a-z0-9]+\/[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const VALUE_FLAGS = ['--character', '--work', '--image-id', '--ledger', '--out-dir', '--name', '--real-name', '--scene', '--stage', '--count', '--strategy', '--weapon', '--element', '--facts', '--exclude', '--out', '--bank', '--max-level', '--canvas',
  '--ensemble', '--pin', '--pin-empty', '--validate-outfit', '--as-ensemble', '--ensemble-scenes', '--ensemble-type', '--ensemble-lock'];
const FLAGS = ['--full', '--no-usage', '--json', '--record', '--force', '--draft', '--in-place', '--allow-fallback', '--outfit'];

// --pin 的两种写法：JSON 对象，或 "槽=id,槽=id"
function parsePin(raw) {
  const s = String(raw || '').trim();
  if (!s) return { errors: ['--pin 后面要带 { 槽位: 积木id } 或 "槽=id,…"'] };
  if (s.startsWith('{')) {
    try { const o = JSON.parse(s); if (o && typeof o === 'object' && !Array.isArray(o)) return { pin: o, errors: [] }; } catch { /* 落到下面报错 */ }
    return { errors: ['--pin 的 JSON 解析不了，或不是对象'] };
  }
  const pin = {};
  for (const part of s.split(',')) {
    const m = /^\s*([a-z_]+)\s*=\s*([A-Za-z0-9_]+)\s*$/.exec(part);
    if (!m) return { errors: [`--pin 的简写要是 "槽=id"：看不懂「${part}」`] };
    pin[m[1]] = m[2];
  }
  return { pin, errors: [] };
}

export function main(argv) {
  const get = flag => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);
  const has = flag => argv.includes(flag);
  const target = get('--character');
  const stray = [];
  for (let i = 0; i < argv.length; i++) {
    if (VALUE_FLAGS.includes(argv[i])) i++;                        // 带值的参数：跳过它的值
    else if (!FLAGS.includes(argv[i])) stray.push(argv[i]);
  }
  if (!target || !TARGET.test(target) || stray.length) { console.error(`U: ${!target ? '缺 --character <书id>/<人物id>' : !TARGET.test(target) ? `--character 须为 <书id>/<人物id>：${target}` : `不认识的参数：${stray.join(' ')}`}\n${USAGE}`); return 2; }
  for (let i = 0; i < argv.length; i++) {
    if ((VALUE_FLAGS.includes(argv[i]) && !FLAGS.includes(argv[i])) && (i + 1 >= argv.length || argv[i + 1].startsWith('--'))) { console.error(`U: ${argv[i]} 后面要带一个值\n${USAGE}`); return 2; }
  }
  const { pin, errors: pinErrors } = argv.includes('--pin') ? parsePin(get('--pin')) : { pin: {}, errors: [] };
  if (pinErrors.length) { console.error(`U: ${pinErrors.join('；')}\n${USAGE}`); return 2; }
  const pinEmpty = (get('--pin-empty') || '').split(',').map(s => s.trim()).filter(Boolean);
  if (argv.includes('--validate-outfit') && argv.includes('--outfit')) { console.error(`U: --validate-outfit 与 --outfit 不能同时用\n${USAGE}`); return 2; }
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
  // --count 不给就不传：方式 6 默认出 3 套候选，其余方式默认 1 套（由引擎定）
  const countArg = get('--count');
  const count = countArg === undefined ? undefined : Number(countArg);
  if (count !== undefined && (!Number.isInteger(count) || count < 1)) { console.error(`U: --count 须为 ≥1 整数\n${USAGE}`); return 2; }
  // --max-level：旧入口的同名参数，露肤档上限 0–3（新库的 T0–T3）
  const maxLevelArg = get('--max-level');
  const maxLevel = maxLevelArg === undefined ? undefined : Number(maxLevelArg);
  if (maxLevel !== undefined && (!Number.isInteger(maxLevel) || maxLevel < 0 || maxLevel > 3)) { console.error(`U: --max-level 须为 0–3 的整数\n${USAGE}`); return 2; }
  // --canvas：宽x高（像素）。不给按默认画幅（1344x1792，不够大、不留白）
  const canvasArg = get('--canvas');
  if (canvasArg !== undefined && !canvasOf(canvasArg)) { console.error(`U: --canvas 要写成 宽x高（像素），如 1344x1792（收到 ${canvasArg}）\n${USAGE}`); return 2; }
  // 本书设计锁：禁用词（generic_banned＋banned_template）提前拦在配方层；锚词与提示词键给轮换加分（带本书设计锚的积木优先）
  // 锁跟着书走、不跟库副本走：先找库旁边的 books/design-lock.json（正式库的位置），--bank 指临时副本时旁边没有锁，就用仓库里那份。
  // 原先是读不到就静默跳过——临时副本上抽出来的配方不拦禁用词、不加设计锚分，到拼草稿才被设计闸拦下（潮流包演练 2026-12-05 查出）
  let bannedWords = [], anchorWords = [], lock = null;
  const lockFiles = [path.join(bank.dir, '..', 'books', 'design-lock.json'), path.resolve(import.meta.dirname, '..', '..', '..', 'skills', 'dbst', 'books', 'design-lock.json')];
  const lockFile = lockFiles.find(f => fs.existsSync(f));
  if (!lockFile) console.error('W: 找不到设计锁 design-lock.json，这次不拦禁用词、不加设计锚分');
  else {
    try { lock = JSON.parse(fs.readFileSync(lockFile, 'utf8')); } catch { lock = null; console.error('W: 设计锁读不出来（JSON 损坏），这次不拦禁用词、不加设计锚分'); }
  }
  if (lock) {
    const b = lock.books?.[bid];
    bannedWords = [...(b?.banned_template || []), ...(b?.generic_banned || [])];
    anchorWords = [...(b?.prompt_keys || []), ...Object.values(b?.anchors || {}).flat()];
  }
  const opts = {
    strategy, scene: get('--scene'), stage: get('--stage'), count,
    weapon: get('--weapon'), element: get('--element'), facts: get('--facts'), maxLevel, canvas: canvasArg,
    exclude: (get('--exclude') || '').split(',').filter(Boolean), full: has('--full'), bannedWords, anchorWords, work,
    ensemble: get('--ensemble'), allowFallback: has('--allow-fallback'), pin, pinEmpty,
  };
  if (has('--no-usage')) opts.usageEmpty = true;
  else { try { opts.usage = loadUsage(bank, bid, { workRoot: work }); } catch (e) { console.error(`E: 用量统计读不出来：${e.message}`); return 3; } }
  // 方式 6 的校验器：造型师挑定或改写后的 outfit 交回来过一遍全部闸（设计稿 5.2「校验器把关」）。不过带理由退出 1，让它重试一次；再不过丢弃留痕
  if (has('--validate-outfit')) {
    let outfit;
    try { outfit = JSON.parse(fs.readFileSync(path.resolve(get('--validate-outfit')), 'utf8')); }
    catch (e) { console.error(`E: outfit 读不出来：${e.message}`); return 3; }
    const v = validateOutfit(bank, sheet, outfit, opts);
    if (has('--json')) console.log(JSON.stringify({ ok: v.ok, errors: v.errors, warnings: v.warnings, checks: v.checks, selfCheck: v.selfCheck, outfit: v.outfit }, null, 2));
    else {
      const name = id => bank.byId.get(id)?.name || id;
      console.log(`=== 校验 outfit：${bid}/${cid} · 场景 ${bank.routing.scenes?.[v.context?.scene]?.label || v.context?.scene || '—'} · ${v.ok ? '✓ 通过' : '✗ 未过'} ===`);
      for (const [slot, list] of Object.entries(v.outfit?.slots || {})) console.log(`  ${slot.padEnd(10)} ` + list.map(x => x.kind === 'text' ? `固定句：${x.text.zh}` : `${name(x.id)} (${x.id})`).join('、'));
      for (const e of v.errors) console.log('  ✗ ' + e);
      for (const w of v.warnings) console.log('  ⚠ ' + w);
      if (v.checks) console.log('  自检：' + v.checks.map(c => `${c.ok ? '✓' : '✗'}${c.name}${c.detail && c.detail !== '—' ? `（${c.detail}）` : ''}`).join('  '));
      if (!v.ok) console.log('  带着上面的理由重试一次；再不过就丢弃这套并在记录里留痕（设计稿 5.2 方式 6）');
    }
    return v.ok ? 0 : 1;
  }
  const r = composeRecipe(bank, sheet, opts);
  if (get('--out')) {
    const out = path.resolve(get('--out'));
    try { fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, JSON.stringify(r, null, 2) + '\n', 'utf8'); }
    catch (e) { console.error(`E: 写不出 --out 文件：${e.message}`); return 3; }
  }
  if (has('--outfit')) {                                              // 统一输出（设计稿 5.2）：给造型师、校验器与下游工具；拒绝的原因走 stderr
    if (!r.ok) console.error(r.errors.map(e => '  ✗ ' + e).join('\n'));
    console.log(JSON.stringify(r.recipes.map(outfitOf), null, 2));
  } else if (has('--json')) console.log(JSON.stringify(r, null, 2));
  else printHuman(bank, r, opts);
  // 先落账再拼草稿（2026-12-05 统一自测查出：原先 --draft 排在前面并直接返回，两个一起给时落账被跳过，草稿因待补占位判未就绪时更是落不了账）。
  // 配方本身有效就该入账；草稿就绪与否是另一回事，由 --draft 自己的退出码说
  if (has('--record')) {
    const recCode = record({ work, bid, cid, r, strategy, imageId: get('--image-id'), ledgerDir: get('--ledger') ? path.resolve(get('--ledger')) : path.join(work, 'ledger'), force: has('--force') });
    if (recCode) return recCode;
  }
  if (has('--draft')) return draft({ bank, r, sheet, work, bid, cid, lock, name: get('--name'), realName: get('--real-name'), outDir: get('--out-dir'), inPlace: has('--in-place'), force: has('--force') });
  if (has('--as-ensemble')) return asEnsemble({ bank, r, sheet, bid, cid, id: get('--as-ensemble'), scenes: get('--ensemble-scenes'), type: get('--ensemble-type'), lock: get('--ensemble-lock'), strategy, imageId: get('--image-id') });
  return r.ok ? 0 : 1;
}

// 把第 1 套配方升格成成套草稿（设计稿第九节「过审立绘里认可的组合」、方式 6「候选整体升格为新 ensemble」）：写进积木库 ensembles/<id>.json。
// status 一律 candidate（转正走台账 promote，人工点头）；出处记成引擎配方（人物、imageId、搭配方式、日期）。写之前先按成套骨架校验一遍。
// 退出码：0 写入；1 配方有拒绝级问题、id 不合规或已存在、骨架校验不过；3 写不出
function asEnsemble({ bank, r, sheet, bid, cid, id, scenes, type, lock, strategy, imageId }) {
  if (!r.ok || r.recipes.length !== 1) { console.error(`E: --as-ensemble 要拿第 1 套没有拒绝级问题的配方升格（配 --count 1）${r.errors.length ? `：\n${r.errors.map(e => '  ' + e).join('\n')}` : ''}`); return 1; }
  const schema = bank.ensembleSchema || {};
  const idRe = schema.idPattern || '^ens_[a-z0-9_]+$';
  if (!new RegExp(idRe).test(id || '')) { console.error(`E: 成套 id 不合写法（/${idRe}/）：${id}`); return 1; }
  if (bank.ensembleById?.has(id)) { console.error(`E: 成套库里已有 ${id}（ensembles/${id}.json）——要改它走台账 edit，别覆盖`); return 1; }
  const kind = type || 'outfit';
  if (!(schema.types || ['outfit', 'formula']).includes(kind)) { console.error(`E: --ensemble-type 须为 outfit 或 formula：${kind}`); return 1; }
  const sceneList = String(scenes || r.context.scene).split(',').map(s => s.trim()).filter(Boolean);
  const canon = bank.facets?.dimensions?.scene?.values || SCENES;
  for (const s of sceneList) if (!canon.includes(s)) { console.error(`E: --ensemble-scenes 不是场景规范键：${s}`); return 1; }
  const lockList = String(lock || '').split(',').map(s => s.trim()).filter(Boolean);
  if (lockList.some(s => !bank.slots?.wildcard?.[s])) { console.error(`E: --ensemble-lock 不是通配槽位名：${lockList.filter(s => !bank.slots?.wildcard?.[s]).join('、')}`); return 1; }
  const rc = r.recipes[0];
  const { ens, dropped } = ensembleFromRecipe(bank, {
    id, book: bid, gender: sheet.gender, scenes: sceneList, vibes: sheet.vibes || [], type: kind, items: rc.items, lock: lockList.length ? lockList : DRAFT_LOCK, withPose: true,
    provenance: { channel: 'work', source: `引擎配方：${bid}/${cid}${imageId ? `·${imageId}` : '（未落账）'}，搭配方式 ${strategy}，${new Date().toISOString().slice(0, 10)}` },
  });
  if (!Object.keys(ens.slots).length) { console.error('E: 这套配方里没有可锁定的成员（锁定范围内一件都没有），升不了成套'); return 1; }
  const withFile = { ...ens, file: `${id}.json` };
  const v = validateEnsembles({ ...bank, ensembles: [...(bank.ensembles || []), withFile], ensembleById: new Map([...(bank.ensembleById || new Map()), [id, withFile]]) });
  if (v.errors.length) { console.error(`E: 起草的成套过不了骨架校验，没写入：\n${v.errors.map(e => '  ' + e).join('\n')}`); return 1; }
  const file = path.join(bank.dir, 'ensembles', `${id}.json`);
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, serialize(ens), 'utf8'); }
  catch (e) { console.error(`E: 成套文件写不出：${e.message}`); return 3; }
  console.log(`✓ 成套草稿已写入：${path.relative(ROOT, file).replace(/\\/g, '/')}（${kind}，${Object.keys(ens.slots).length} 件成员：${Object.entries(ens.slots).map(([s, x]) => `${s}=${x.id}`).join('、')}；status=candidate，转正走台账 promote）`);
  if (dropped.length) console.log(`  没进成套：${dropped.map(d => `${d.id}（${d.why}）`).join('、')}`);
  for (const w of v.warnings) console.log('  ⚠ ' + w);
  return 0;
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
  const ensRef = rc.ensemble ? { kind: 'ensemble', id: rc.ensemble.id, rev: r.ensembles?.find(e => e.id === rc.ensemble.id)?.rev ?? 1 } : null;   // 以成套为骨架时连成套一起记（成套的使用次数从台账重算）
  const ts = new Date().toISOString();
  const ev = { type: 'recipe', ts, imageId: id, character: `${bid}/${cid}`, strategy, scene: r.context.scene, canvas: r.context.canvas?.label, items: rc.items.map(x => ({ kind: 'block', id: x.id, rev: x.rev })), ...(ensRef ? { ensemble: ensRef } : {}) };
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
  const strategy = opts.strategy || 'rotation';
  console.log(`=== 配方：${ctx.bookTitle || ctx.book}／${ctx.id} · 场景 ${sceneLabel}（${ctx.scene}）· ${ctx.climate}/${ctx.season} · 方式 ${STRATEGY_ZH[strategy]}（${strategy}）${ctx.canvas ? ` · 画幅 ${ctx.canvas.label}${ctx.canvas.roomy ? '（够大，带留白）' : '（不够大，不留白）'}` : ''} ===`);
  if (r.ensembles?.length) console.log(`可用成套：${r.ensembles.map(e => `${e.id}（${e.status}）`).join('、')}`);
  if (r.recipes.length > 1) console.log(`共 ${r.recipes.length} 套候选（各套槽位错开）`);
  for (const rc of r.recipes) {
    console.log(`\n【第 ${rc.index} 套${strategy === 'stylist_loop' ? '候选' : ''}】流派 ${rc.styleFamily} · 焦点 ${rc.focusAnchor} · 自检 ${rc.selfCheck.passed}/${rc.selfCheck.total}${rc.selfCheck.failed.length ? `（未过：${rc.selfCheck.failed.join('、')}）` : ''}`);
    if (rc.ensemble) console.log(`  成套骨架：${rc.ensemble.id}（整套 ${rc.ensemble.status}；没锁的槽照常轮换）`);
    else if (rc.strategyUsed !== strategy) console.log(`  （${STRATEGY_ZH[strategy]}用不上，本套按槽位轮换出）`);
    if (rc.pinned?.length) console.log(`  钉死不轮换：${rc.pinned.join('、')}`);
    if (rc.pinEmpty?.length) console.log(`  按指定留空：${rc.pinEmpty.join('、')}`);
    for (const [slot, list] of Object.entries(rc.slots)) {
      for (const x of list) {
        if (x.kind === 'text') { console.log(`  ${slot.padEnd(10)} 固定句（${x.confidence === 'stated' ? '原文' : '推定'}）：${x.text.zh}`); continue; }
        const tag = x.source === 'pin' ? '钉死' : x.source === 'ensemble' ? '成套' : x.fixed ? `固定·${x.confidence === 'stated' ? '原文' : '推定'}` : x.source === 'bind' ? '硬绑' : '轮换';
        const used = rc.usage.find(u => u.id === x.id)?.used || 0;
        console.log(`  ${slot.padEnd(10)} ${tag}  ${label(x.id)} (${x.id})${x.status === 'candidate' ? ' [候选]' : ''}${!x.fixed && used ? ` [已用 ${used} 次]` : ''}${x.text ? `  档案句「${x.text.zh}」` : ''}`);
        const why = (rc.reasons || []).find(t => t.slot === slot && t.id === x.id && t.source === 'rotation')?.why;
        if (why?.length) console.log(`      理由：${why.join('、')}`);
      }
    }
    for (const d of rc.dropped || []) console.log(`  （${d.slot}=${d.id} 被闸丢弃：${d.why}）`);
    if (rc.pose) console.log(`  ${'姿势'.padEnd(8)} ${rc.pose.fixed ? '档案固定（postureFixed 四轴）' : `轮换  ${label(rc.pose.id)} (${rc.pose.id})`}`);
    if (rc.weapon) console.log(`  ${'兵器'.padEnd(8)} ${label(rc.weapon.id)} (${rc.weapon.id})${rc.weapon.carryText ? `  免手形态：${rc.weapon.carryText}` : ''}`);
    if (rc.propContract) console.log(`  ${'持物形制'.padEnd(7)} ${rc.propContract.refId ? `${label(rc.propContract.refId)} (${rc.propContract.refId})` : `库外持物「${rc.propContract.name}」：${rc.propContract.note || ''}`}${rc.propContract.safetyNote ? `  安全合同：${rc.propContract.safetyNote}` : ''}`);
    if (rc.handContract) console.log(`  手位合同：${rc.handContract.sentence}`);
    const noMargin = rc.canvas && !rc.roomy;
    console.log(noMargin
      ? `  视觉：机位 ${label(rc.visual.camera)} · 光影 ${label(rc.visual.lighting)} · 留白 不抽（画幅 ${rc.canvas} 不够大：不带留白金标句、不抽留白小景）`
      : `  视觉：机位 ${label(rc.visual.camera)} · 光影 ${label(rc.visual.lighting)} · 留白 ${rc.visual.vignette ? label(rc.visual.vignette) : '（留空，只写金标句）'} · 金标 ${label(rc.visual.marginGuard)}`);
    console.log('  自检：' + rc.checks.map(c => `${c.ok ? '✓' : '✗'}${c.name}${c.detail && c.detail !== '—' ? `（${c.detail}）` : ''}`).join('  '));
    if (rc.warnings.length) { console.log('  提醒：'); for (const w of rc.warnings) console.log('    - ' + w); }
  }
  const shared = r.warnings.filter(w => !r.recipes.some(rc => rc.warnings.includes(w)));
  if (shared.length) { console.log('\n档案提醒：'); for (const w of shared) console.log('  - ' + w); }
  if (r.notes.length) { console.log('\n说明：'); for (const w of r.notes) console.log('  - ' + w); }
  if (r.errors.length) { console.log('\n拒绝：'); for (const w of r.errors) console.log('  ✗ ' + w); }
  if (r.coverage.length) {
    console.log(`\n槽位覆盖度（严格按场景打标、同一套准入${ctx.canvas && !ctx.canvas.roomy ? '；画幅闸不计入——留白槽在这个画幅上整槽不抽，不算库存缺口' : ''}）：✗ 不足 3 条同批必撞款　⚠ 不足 6 条几十人即重复　✓ 暂够用`);
    for (const c of r.coverage) {
      const mark = c.eligible < 3 ? '✗' : c.eligible < 6 ? '⚠' : '✓';
      console.log(`  ${mark} ${c.slot.padEnd(10)} 可选 ${String(c.eligible).padStart(3)} / 共 ${String(c.total).padStart(3)}${c.identityLocked ? `｜身份锁 ${c.identityLocked}（档案给出事实才放行）` : ''}`);
    }
  }
}
