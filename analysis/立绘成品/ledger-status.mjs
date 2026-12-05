#!/usr/bin/env node
// 评审台账的状态与体检（设计稿第七节）：从台账重算积木状态、候选件转正进度、待归因队列、降级后的受影响图，并对账本体与探索配额。
// 只读：不写台账、不改积木库（写台账只有 ledger-write 一个入口；状态机在 lib/ledger.mjs）。
// 用法：node ledger-status.mjs [--ledger <dir>] [--block <积木id>] [--image <imageId>] [--pending] [--ready] [--impact] [--check] [--json]
// 退出码：0 正常；1 --check 查出错误（E:）；2 用法错误；3 环境错误（台账或积木库读不出）
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadBank } from './lib/bank.mjs';
import { readLedger, recompute, healthCheck, blockKey, PROMOTE_PASS_IMAGES, PARTIAL_PER_FAIL } from './lib/ledger.mjs';
import { effectiveStatus } from './lib/ensembles.mjs';
import { WORK } from './lib/layout.mjs';

export const USAGE = `用法：
  node analysis/立绘成品/ledger-status.mjs [--ledger <dir>] [--block <积木id或成套id>] [--image <imageId>] [--pending] [--ready] [--impact] [--ensembles] [--check] [--json]

  默认打印总览：事件与积木状态计数、候选件转正进度、待归因队列、等人工点头的转正、降级后待处置的受影响图、成套库与潮流包。
  --block <id>  一件积木（或一套成套）的状态卡：时间线、按模型段的计数与逐款条款、用过它的图
  --image <id>  一张图的评审记录：配方里的积木、整图级条款逐条判定与整图裁定、各积木在这一张图上的计败
  --pending／--ready／--impact／--ensembles  只打其中一段
  --check   台账体检：行损坏、seq、孤儿引用、降级先归因确认、转正先满足口径、本体与台账对账、成套状态联动、成套与潮流包骨架、探索配额对账；有错误退出码 1
  --json    机器可读的完整重算结果`;
const FLAGS = ['--pending', '--ready', '--impact', '--ensembles', '--check', '--json'];
const VALUES = ['--ledger', '--block', '--image', '--bank'];
const STATUS_ZH = { candidate: '候选', verified: '已转正', suspect: '可疑（暂停使用）', retired: '已停用' };

// 人读输出。ledger＝readLedger 的结果，rc＝recompute 的结果
export function printHuman(bank, ledger, rc, { block, imageId, sections, check } = {}) {
  const name = id => bank.byId.get(id)?.name || id;
  const out = [];
  const p = s => out.push(s);
  const only = sections.length ? sections.map(s => String(s).replace(/^--/, '')) : ['pending', 'ready', 'impact', 'ensembles'];
  if (imageId) {                                                 // 一张图的评审记录
    const im = rc.images.get(imageId);
    if (!im) { p(`图 ${imageId}：台账里没有它的事件`); return out.join('\n'); }
    p(`=== 图 ${imageId}${im.character ? `（${im.character}）` : ''} ===`);
    p(`配方 ${im.recipes.length} 份${im.recipes.length ? `（${im.recipes.map(r => `${r.strategy || 'rotation'}·seq ${r.seq}`).join('、')}）` : '：台账里没有落配方事件'}；整图级评审 ${im.imageReviews.length} 条；人工终审 ${im.finalReviews.length ? im.finalReviews.slice().sort((a, b) => a.seq - b.seq).at(-1).accepted ? '收下' : '退回' : '无'}${im.overrides.length ? `；override ${im.overrides.length} 条` : ''}`);
    for (const r of im.recipes) p(`  配方（seq ${r.seq}）：${(r.items || []).filter(x => x?.id).map(x => `${name(x.id)}${x.rev != null && bank.byId.get(x.id)?.rev !== x.rev ? `（记 rev ${x.rev}）` : ''}`).join('、') || '没有积木'}`);
    p(`整图裁定（只看整图级条款，口径同清单判定规则：硬条款任一 fail 即 fail，partial 不否决）：${im.imageResult || '没有整图级评审'}${im.imagePartial ? `（${im.imagePartial} 条硬条款判了 partial）` : ''}`);
    const byClause = new Map();
    for (const r of im.imageReviews) byClause.set(r.clause, [...(byClause.get(r.clause) || []), r]);
    for (const [clause, list] of byClause) p(`  ${list[0].hard === false ? '[软]' : '[硬]'} ${clause.slice(0, 80)}${clause.length > 80 ? '…' : ''}：${list.map(r => `${r.reviewer || '评审员'} ${r.verdict}`).join('、')}`);
    const dirty = rc.pending.filter(x => x.imageId === imageId);
    p(`这一张图上的计败（待归因队列）：${dirty.length ? `${dirty.length} 项` : '无'}`);
    for (const x of dirty) p(`  - ${x.id}（${name(x.id)}）第 ${typeof x.clauseKey === 'number' ? x.clauseKey + 1 : '?'} 款「${x.clause}」${x.partialAsFail ? '（partial 折成 fail）' : ''}：${x.attribution ? `已归因 ${x.state === 'awaitingConfirm' ? '到积木，等人工确认' : x.attribution}` : '未归因'}`);
    return out.join('\n');
  }
  if (block) {
    const ens = bank.ensembleById?.get(block);
    const st = rc.blocks.get(blockKey(ens ? 'ensemble' : 'block', block));
    if (!st && !ens) { p(`${block}（${name(block)}）：台账里没有它的事件${bank.byId.has(block) ? `，本体 status=${bank.byId.get(block).status}、rev=${bank.byId.get(block).rev}` : '，积木库里也没有这件'}`); return out.join('\n'); }
    if (ens) {                                                   // 成套的状态卡：有效状态由成员现算（成员可疑整套就不可用）
      p(`=== 成套 ${block} · rev ${ens.rev} · 文件状态 ${STATUS_ZH[ens.status] || ens.status} · 整套 ${STATUS_ZH[effectiveStatus(bank, ens)] || effectiveStatus(bank, ens)} ===`);
      p(`${ens.type} · ${ens.book} · ${[ens.gender].flat().join('／')} · ${(ens.scenes || []).join('、')}${ens.vibes?.length ? ` · ${ens.vibes.join('、')}` : ''} · 出处：${ens.provenance?.channel === 'original' ? '原文' : '过审作品'}·${ens.provenance?.source || '未写'}`);
      p(`成员：${Object.entries(ens.slots || {}).map(([slot, x]) => `${slot} ${name(x.id)}（${STATUS_ZH[bank.byId.get(x.id)?.status] || '不在库里'}${x.rev !== bank.byId.get(x.id)?.rev ? `，成套记 rev ${x.rev}≠积木 ${bank.byId.get(x.id)?.rev}` : ''}）`).join('、')}`);
      p(`留空：${(ens.leaveEmpty || []).join('、') || '无'}　台账事件：${st ? st.history.length : 0} 条${st ? `；用过它的配方：${st.usageImages.length ? st.usageImages.join('、') : '无'}` : ''}`);
      return out.join('\n');
    }
    p(`=== ${block}（${name(block)}）· rev ${st.rev} · ${STATUS_ZH[st.status] || st.status}${st.fallback ? '（台账里没有状态事件，取本体现状）' : ''} ===`);
    if (st.timeline.length) {
      p('时间线：');
      for (const t of st.timeline) p(`  seq ${t.seq}  ${t.type}（rev ${t.rev}）→ ${STATUS_ZH[t.status] || t.status || '待 baseline'}`);
    }
    p(`按模型段的计数（只算当前 rev ${st.rev}；按图计数，${PROMOTE_PASS_IMAGES} 次 partial 按 1 次 fail）：`);
    for (const [model, seg] of Object.entries(st.segments)) {
      const promoted = st.promoted.some(x => x.model === model);
      p(`  模型 ${model}：评审 ${seg.reviews} 条；按图 pass ${seg.passImages.length}／fail ${seg.failImages.length}／partial ${seg.partialImages.length}／豁免 ${seg.exemptImages.length}；${promoted ? '已落 promote' : seg.promotable ? '满足转正口径' : `未达转正口径（要 ${PROMOTE_PASS_IMAGES} 张不同图各自 pass 且每款 0 计败）`}`);
      for (const c of seg.clauses) {
        const counts = `pass ${c.pass}／fail ${c.fail}／partial ${c.partial}${c.exemptFail || c.exemptPartial ? `／豁免 ${c.exemptFail + c.exemptPartial}（${[...new Set(c.exemptReasons)].map(x => x.replace(/^attributed:/, '')).join('、')}）` : ''}`;
        p(`    ${typeof c.key === 'number' ? `第 ${c.key + 1} 款` : '条款'}「${c.text}」${counts}${c.effectiveFail ? `　计败 ${c.effectiveFail}${c.partial >= PARTIAL_PER_FAIL ? '（含 partial 折算）' : ''}` : ''}`);
      }
    }
    p(`用过它的图：${st.usageImages.length ? st.usageImages.join('、') : '无'}`);
    return out.join('\n');
  }
  p(`=== 评审台账：${ledger.files.length ? ledger.files.join('、') : '（没有台账文件）'} ===`);
  p(`事件 ${ledger.events.length} 条：${Object.entries(rc.counts.byType).map(([k, v]) => `${k} ${v}`).join('、') || '无'}`);
  p(`台账里的积木 ${rc.blocks.size} 件：${['candidate', 'verified', 'suspect', 'retired'].map(s => `${STATUS_ZH[s]} ${rc.counts.byStatus[s] || 0}`).join('、')}`);
  for (const w of ledger.problems) p(`  ⚠ 台账行损坏：${w.file}:${w.line} ${w.message}`);
  if (ledger.dropped) p(`  ⚠ eventId 重复 ${ledger.dropped} 行，已去重`);
  if (only.includes('ready') || !sections.length) {
    const cands = [...rc.blocks.values()].filter(st => st.status === 'candidate' && st.kind === 'block');
    p(`\n候选件转正进度：${cands.length ? `${cands.length} 件候选` : '没有候选件'}`);
    for (const st of cands) for (const [model, seg] of Object.entries(st.segments)) {
      const done = rc.ready.some(r => r.id === st.id && r.model === model);
      p(`  ${done ? '✓' : seg.failImages.length ? '✗' : '…'} ${st.id}（${name(st.id)}）rev ${st.rev}·模型 ${model}：pass 图 ${seg.passImages.length}/${PROMOTE_PASS_IMAGES}（${[...new Set(seg.passImages.map(x => x.character))].filter(Boolean).length} 个人物）、计败 fail 图 ${seg.failImages.length}、partial 图 ${seg.partialImages.length}${done ? ' → 满足转正口径，等人工点头落 promote' : ''}`);
    }
  }
  if (only.includes('pending')) {
    p(`\n待归因队列：${rc.pending.length ? `${rc.pending.length} 项` : '空'}`);
    for (const x of rc.pending) p(`  - ${x.id}（${name(x.id)}）rev ${x.rev}·图 ${x.imageId}${x.character ? `（${x.character}）` : ''}·模型 ${x.model}·条款「${x.clause}」${x.partialAsFail ? `（${PARTIAL_PER_FAIL} 次 partial 折成 fail）` : ''}：${x.state === 'awaitingConfirm' ? '已初判归因到积木，等人工确认后才落 autoSuspect' : x.attribution ? `已归因 ${x.attribution}（不计败）` : '未归因'}${x.evidence ? `\n      证据：${x.evidence}` : ''}`);
  }
  if (only.includes('ready')) {
    p(`\n满足转正口径、等人工点头（落 promote）：${rc.ready.length ? `${rc.ready.length} 项` : '无'}`);
    for (const x of rc.ready) p(`  - ${x.id}（${name(x.id)}）rev ${x.rev}·模型 ${x.model}：pass 图 ${x.passImages.join('、')}${x.characters.length < PROMOTE_PASS_IMAGES ? '（注意：不到两个不同人物）' : ''}`);
  }
  if (only.includes('impact')) {
    p(`\n降级后待处置的受影响图（逐图落 impactReview：re-review／exempt／keep）：${rc.impacted.length ? `${rc.impacted.length} 张` : '无'}`);
    for (const x of rc.impacted) p(`  - ${x.id}（${name(x.id)}）rev ${x.rev}·图 ${x.imageId}${x.character ? `（${x.character}）` : ''}`);
  }
  if (only.includes('ensembles')) {
    const ens = bank.ensembles || [], trends = bank.trends || [];
    p(`\n成套库：${ens.length ? `${ens.length} 套` : '空'}；潮流包：${trends.length ? `${trends.length} 包（开着 ${trends.filter(t => t.enabled).length}）` : '空'}`);
    for (const e of ens) p(`  ${e.id}（${e.type}·整套 ${STATUS_ZH[effectiveStatus(bank, e)] || effectiveStatus(bank, e)}）${e.book}·${[e.gender].flat().join('／')}·${(e.scenes || []).join('、')}：${Object.values(e.slots || {}).map(x => name(x.id)).join('、')}`);
  }
  if (check) {
    p(`\n台账体检：${check.errors.length ? `✗ ${check.errors.length} 项错误` : '✓ 无错误'}${check.warnings.length ? `，${check.warnings.length} 项提醒` : ''}`);
    for (const w of check.warnings) p(`  ${w}`);
  }
  return out.join('\n');
}

export function main(argv) {
  const get = flag => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);
  const has = flag => argv.includes(flag);
  const stray = [];
  for (let i = 0; i < argv.length; i++) {
    if (VALUES.includes(argv[i])) { if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) { console.error(`U: ${argv[i]} 后面要带一个值\n${USAGE}`); return 2; } i++; }
    else if (!FLAGS.includes(argv[i])) stray.push(argv[i]);
  }
  if (stray.length) { console.error(`U: 不认识的参数：${stray.join(' ')}\n${USAGE}`); return 2; }
  let bank;
  try { bank = loadBank(get('--bank') ? path.resolve(get('--bank')) : undefined); } catch (e) { console.error(`E: 积木库加载失败：${e.message}`); return 3; }
  const dir = get('--ledger') ? path.resolve(get('--ledger')) : path.join(WORK, 'ledger');
  let ledger;
  try { ledger = readLedger(dir); } catch (e) { console.error(`E: 台账读不出来：${e.message}`); return 3; }
  if (!fs.existsSync(dir)) { console.error(`E: 台账目录不存在：${path.relative(process.cwd(), dir).replace(/\\/g, '/')}`); return 3; }
  const rc = recompute(ledger.events, { bank });
  const check = has('--check') ? healthCheck(ledger, { bank, quota: bank.compatibility?.exploration?.unverifiedPerImage ?? 1 }) : null;
  const block = get('--block'), imageId = get('--image');
  const sections = ['--pending', '--ready', '--impact', '--ensembles'].filter(has);
  if (has('--json')) {
    console.log(JSON.stringify({ ledger: { dir: ledger.dir, files: ledger.files, events: ledger.events.length, problems: ledger.problems, dropped: ledger.dropped },
      counts: rc.counts,
      blocks: block ? [rc.blocks.get(blockKey('block', block))] : [...rc.blocks.values()],
      image: imageId ? rc.images.get(imageId) || null : undefined,
      pending: rc.pending, ready: rc.ready, impacted: rc.impacted, check }, null, 2));
  } else {
    if (check) for (const e of check.errors) console.error(e);
    console.log(printHuman(bank, ledger, rc, { block, imageId, sections, check }));
  }
  return check && check.errors.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const argv = process.argv.slice(2);
  if (argv.includes('-h') || argv.includes('--help')) { console.log(USAGE); process.exitCode = 2; }
  else process.exitCode = main(argv);
}
