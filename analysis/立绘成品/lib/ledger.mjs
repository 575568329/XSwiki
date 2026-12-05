// 评审台账的状态机（设计稿第七节）：从台账重算的纯函数——按 (id, rev, model) 分段算通过／失败，转正口径、待归因队列、
// 降级与恢复、受影响图、配额对账、台账与积木本体的对账都在这里。读盘只有 readLedger 与 collectRecipes 两处。
// 口径（设计稿第七节 1–5）：转正＝2 个不同 imageId 各自 pass 且每条 check 条款 0 fail；按图计数不按条款计数；
// partial 不计 pass、单独累计，2 次按 1 次 fail；归因为 prior／artifact／nonBlock 的 fail、人工终审收下的图、override 都不计败；
// edit（rev+1）与 reinstate 清零；归因到积木（block）的要人工确认落 autoSuspect 才降 suspect。
// 整图级条款（书目辨识度、构图留白、零文字、姿势粗类…）没有积木可归属：review 事件不带 block、标 scope=image，只记在图上（images.get(imageId).imageReviews），
// 不进任何积木的计数；整图裁定只看这些条款，[软] 条款不否决。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { effectiveStatus } from './ensembles.mjs';
import { validateEnsembles } from './ensembles.mjs';
import { validateTrends } from './trends.mjs';

export const EVENT_TYPES = ['baseline', 'recipe', 'review', 'finalReview', 'override', 'attributed', 'promote', 'autoSuspect', 'verdict', 'reinstate', 'impactReview', 'edit', 'retire'];
export const STATUS = ['candidate', 'verified', 'suspect', 'retired'];
export const EXEMPT_ATTRIBUTIONS = ['prior', 'artifact', 'nonBlock'];
export const PROMOTE_PASS_IMAGES = 2;      // 转正口径：2 个不同 imageId 各自 pass
export const PARTIAL_PER_FAIL = 2;         // 2 次 partial 按 1 次 fail 处理
const LIFECYCLE = new Set(['baseline', 'edit', 'promote', 'autoSuspect', 'retire', 'reinstate']);

export const blockKey = (kind, id) => `${kind || 'block'}:${id}`;
const bySeq = (a, b) => (a.seq ?? Infinity) - (b.seq ?? Infinity) || String(a.ts || '').localeCompare(String(b.ts || ''));
const modelOf = ev => ev.model || '_';
const VERDICT_KEY = { pass: 'pass', fail: 'fail', partial: 'partial' };

// 条款指纹：该 rev 版 check 数组的稳定索引＋条款原文的 sha256 前 4 位（设计稿第七节 review 行）；条款不在数组里返回 null
export function clauseHashOf(check, clause) {
  const i = Array.isArray(check) ? check.indexOf(clause) : -1;
  return i < 0 ? null : `chk${i}:${crypto.createHash('sha256').update(String(clause)).digest('hex').slice(0, 4)}`;
}
// 评审事件对应 check 数组的第几款。check 数组已知（积木库的 rev 与这一段相同）：原文精确匹配才算对得上，对不上的按原文当键
// （旧版条款或抄录有出入，体检会提醒）——不信 clauseHash 的索引，免得指纹指错款把计数记到别的款上。数组未知时才用指纹的索引。
function clauseKeyOf(ev, check) {
  if (Array.isArray(check)) {
    const i = check.indexOf(ev.clause);
    return i >= 0 ? i : `t:${ev.clause ?? ''}`;
  }
  const m = /^chk(\d+)/.exec(String(ev.clauseHash || ''));
  return m ? Number(m[1]) : `t:${ev.clause ?? ''}`;
}
const isTextKey = k => typeof k === 'string' && k.startsWith('t:');

// 读台账：按年文件逐行读，坏的行记进 problems 不抛；按 eventId 去重（留 seq 最小的），再按 seq 排序。
// 返回 { dir, files, events, problems, dropped（重复 eventId 丢掉的行数）, missingSeq, seqConflicts }
export function readLedger(ledgerDir) {
  const events = [], problems = [], files = [];
  if (ledgerDir && fs.existsSync(ledgerDir)) {
    for (const f of fs.readdirSync(ledgerDir).filter(x => /^events-\d{4}\.jsonl$/.test(x)).sort()) {
      files.push(f);
      fs.readFileSync(path.join(ledgerDir, f), 'utf8').split('\n').forEach((line, n) => {
        if (!line.trim()) return;
        let ev;
        try { ev = JSON.parse(line); } catch (e) { problems.push({ file: f, line: n + 1, message: `不是合法 JSON：${e.message}` }); return; }
        if (!ev || typeof ev !== 'object' || Array.isArray(ev)) { problems.push({ file: f, line: n + 1, message: '不是 JSON 对象' }); return; }
        ev._where = `${f}:${n + 1}`;
        ev._i = events.length;
        events.push(ev);
      });
    }
  }
  const first = new Map();                                   // eventId → seq 最小的那条
  for (const ev of events) {
    if (!ev.eventId) continue;
    const old = first.get(ev.eventId);
    if (!old || bySeq(ev, old) < 0) first.set(ev.eventId, ev);
  }
  const kept = events.filter(ev => !ev.eventId || first.get(ev.eventId) === ev);
  const dropped = events.length - kept.length;
  kept.sort((a, b) => bySeq(a, b) || a._i - b._i);
  const seqs = kept.filter(e => Number.isInteger(e.seq)).map(e => e.seq);
  const seqConflicts = seqs.length !== new Set(seqs).size || seqs.some((s, i) => i > 0 && s < seqs[i - 1]);
  return { dir: ledgerDir, files, events: kept, problems, dropped, missingSeq: kept.filter(e => !Number.isInteger(e.seq)).length, seqConflicts };
}

// 一个 (id, rev, model) 段的计数。reviews＝该段的评审事件（同一图同款多位评审员时取最严：有 fail 记 fail，否则有 partial 记 partial）；
// exemptOf(review) 返回豁免理由或 null。checkKnown＝积木库里的 rev 与这一段相同（check 数组当条款全集：没审到的款不算过）。
function tally(reviews, { check, checkKnown, exemptOf }) {
  const perImage = new Map();                                // imageId → { character, clauses: Map(款 → {pass,fail,partial,exempt}) }
  for (const rv of reviews) {
    const key = clauseKeyOf(rv, check);
    const im = perImage.get(rv.imageId) || { character: rv.character || null, clauses: new Map() };
    const c = im.clauses.get(key) || { pass: 0, fail: 0, partial: 0, exempt: null };
    c[VERDICT_KEY[rv.verdict] || 'partial']++;
    if (rv.verdict !== 'pass' && !c.exempt) c.exempt = exemptOf(rv);
    im.clauses.set(key, c);
    perImage.set(rv.imageId, im);
  }
  const images = [];
  for (const [imageId, im] of perImage) {
    let fail = false, partial = false, allPass = true;
    for (const c of im.clauses.values()) {
      if (c.fail) { if (!c.exempt) fail = true; allPass = false; }
      else if (c.partial) { if (!c.exempt) partial = true; allPass = false; }
    }
    if (checkKnown) for (let i = 0; i < check.length; i++) if (!im.clauses.has(i)) allPass = false;
    images.push({ imageId, character: im.character, result: fail ? 'fail' : partial ? 'partial' : allPass ? 'pass' : 'exempt' });   // exempt＝有 fail／partial 但都不计败，也不算过
  }
  const clauseMap = new Map();
  for (const [imageId, im] of perImage) for (const [key, c] of im.clauses) {
    const s = clauseMap.get(key) || { key, text: typeof key === 'number' ? (check?.[key] ?? null) : String(key).slice(2), pass: 0, fail: 0, partial: 0, exemptFail: 0, exemptPartial: 0, failImages: [], partialImages: [], exemptReasons: [] };
    if (c.fail) { if (c.exempt) { s.exemptFail++; s.exemptReasons.push(c.exempt); } else { s.fail++; s.failImages.push(imageId); } }
    else if (c.partial) { if (c.exempt) { s.exemptPartial++; s.exemptReasons.push(c.exempt); } else { s.partial++; s.partialImages.push(imageId); } }
    else if (c.pass) s.pass++;
    clauseMap.set(key, s);
  }
  if (checkKnown) for (let i = 0; i < check.length; i++) if (!clauseMap.has(i)) clauseMap.set(i, { key: i, text: check[i], pass: 0, fail: 0, partial: 0, exemptFail: 0, exemptPartial: 0, failImages: [], partialImages: [], exemptReasons: [] });
  const clauses = [...clauseMap.values()].sort((a, b) => (isTextKey(a.key) || isTextKey(b.key) ? String(a.key).localeCompare(String(b.key)) : a.key - b.key))
    .map(c => ({ ...c, effectiveFail: c.fail + Math.floor(c.partial / PARTIAL_PER_FAIL) }));
  const of = r => images.filter(x => x.result === r);
  const passImages = of('pass'), failImages = of('fail'), partialImages = of('partial'), exemptImages = of('exempt');
  return {
    reviews: reviews.length, clauses, passImages, failImages, partialImages, exemptImages,
    characters: [...new Set(passImages.map(x => x.character).filter(Boolean))],
    promotable: passImages.length >= PROMOTE_PASS_IMAGES && clauses.every(c => c.effectiveFail === 0),
  };
}

// 从台账重算。events＝readLedger().events（或调用方自己排好序的事件数组）；bank 用来取 check 数组当条款全集（可缺省）。
// 返回 { blocks: Map(key → 状态), pending（待归因队列）, ready（满足转正口径、等人工点头）, impacted（降级后还没处置的受影响图）,
//       images: Map(imageId → 配方与终审), counts: { byType, byStatus } }
export function recompute(events, { bank } = {}) {
  const raw = new Map(), images = new Map();
  const state = (key, kind, id) => { let s = raw.get(key); if (!s) { s = { events: [], revs: new Set(), usages: [], impactReviews: [], kind: kind || 'block', id }; raw.set(key, s); } return s; };
  const image = id => { let im = images.get(id); if (!im) { im = { imageId: id, character: null, recipes: [], finalReviews: [], overrides: [], imageReviews: [] }; images.set(id, im); } return im; };
  for (const ev of events) {
    if (ev.type === 'recipe') {
      const im = image(ev.imageId);
      im.character ||= ev.character || null;
      im.recipes.push(ev);
      for (const it of Array.isArray(ev.items) ? ev.items : []) if (it?.id) state(blockKey(it.kind, it.id), it.kind, it.id).usages.push({ imageId: ev.imageId, character: ev.character || null, rev: it.rev ?? null, seq: ev.seq, strategy: ev.strategy });
      if (ev.ensemble?.id) state(blockKey('ensemble', ev.ensemble.id), 'ensemble', ev.ensemble.id).usages.push({ imageId: ev.imageId, character: ev.character || null, rev: ev.ensemble.rev ?? null, seq: ev.seq, strategy: ev.strategy });   // 以成套为骨架的配方：成套的使用也记一笔
      continue;
    }
    if (ev.type === 'finalReview') { const im = image(ev.imageId); im.character ||= ev.character || null; im.finalReviews.push(ev); continue; }
    if (ev.type === 'review' && !ev.block?.id) {             // 整图级条款（书目辨识度、构图留白、零文字、姿势粗类…）：没有积木可归属，记在图上，不进任何积木的计数
      if (ev.scope === 'image') { const im = image(ev.imageId); im.character ||= ev.character || null; im.imageReviews.push(ev); }
      continue;
    }
    if (ev.type === 'impactReview') { if (ev.block?.id) state(blockKey(ev.block.kind, ev.block.id), ev.block.kind, ev.block.id).impactReviews.push(ev); continue; }
    const b = ev.block;
    if (!b?.id) continue;                                    // 其余类型都挂在某件积木上
    const st = state(blockKey(b.kind, b.id), b.kind, b.id);
    st.kind = b.kind || 'block';
    st.events.push(ev);
    if (Number.isInteger(b.rev)) st.revs.add(b.rev);
    if (ev.type === 'override' && ev.imageId) image(ev.imageId).overrides.push(ev);
  }
  for (const im of images.values()) im.accepted = im.finalReviews.length ? im.finalReviews.slice().sort(bySeq).at(-1).accepted : null;
  // 整图裁定（只看整图级条款，口径同清单判定规则「[硬] 条款任一 fail 即整图 reject，partial 不否决」）：同一图同一条有多位评审员时取最严；
  // [软] 条款只提示不否决（hard !== false 的都当硬条款）。imageResult ∈ fail｜pass，没有整图级评审的是 null；imagePartial＝判了 partial 的硬条款数
  const WORST = { pass: 1, partial: 2, fail: 3 };
  for (const im of images.values()) {
    const worst = new Map();
    for (const r of im.imageReviews) worst.set(r.clause, Math.max(worst.get(r.clause) || 0, WORST[r.verdict] || 0));
    const hardOf = clause => im.imageReviews.some(r => r.clause === clause && r.hard !== false);
    const hard = [...worst.entries()].filter(([clause]) => hardOf(clause)).map(([, w]) => w);
    im.imageResult = !worst.size ? null : hard.includes(3) ? 'fail' : 'pass';
    im.imagePartial = hard.filter(w => w === 2).length;
  }

  const blocks = new Map(), pending = [], ready = [], impacted = [];
  const counts = { byType: {}, byStatus: {} };
  for (const ev of events) counts.byType[ev.type] = (counts.byType[ev.type] || 0) + 1;
  for (const [key, st] of raw) {
    if (!st.events.length && !st.usages.length) continue;    // 只在配方里出现过的 id（台账里没有它的事件）不建状态
    const item = bank?.byId?.get(st.id);
    const history = st.events.slice().sort(bySeq);
    const revs = [...st.revs].sort((a, b) => a - b);
    const rev = revs.length ? revs[revs.length - 1] : (item?.rev ?? 1);
    // ---- 状态时间线：baseline 定初态；edit 新版清零（可疑件改版后回候选）；promote 转正；autoSuspect／retire 挂起；reinstate 恢复挂起前的状态 ----
    const timeline = [];
    let status = null, suspendedFrom = null;
    for (const e of history.filter(x => LIFECYCLE.has(x.type))) {
      switch (e.type) {
        case 'baseline': status = STATUS.includes(e.status) ? e.status : null; suspendedFrom = null; break;
        case 'edit': if (status === 'suspect') status = 'candidate'; suspendedFrom = null; break;
        case 'promote': status = 'verified'; break;
        case 'autoSuspect': if (status && status !== 'suspect' && status !== 'retired') suspendedFrom = status; status = 'suspect'; break;
        case 'retire': if (status && status !== 'retired') suspendedFrom = status; status = 'retired'; break;
        case 'reinstate': status = suspendedFrom && suspendedFrom !== 'suspect' && suspendedFrom !== 'retired' ? suspendedFrom : 'candidate'; suspendedFrom = null; break;
      }
      timeline.push({ seq: e.seq, rev: e.block.rev, type: e.type, status });
    }
    const fallback = !timeline.length;
    const finalStatus = timeline.length ? timeline.at(-1).status : (item?.status || 'candidate');
    const statusAt = seq => { let s = null; for (const t of timeline) { if (seq != null && t.seq > seq) break; s = t.status; } return s; };

    // ---- 当前 rev 的分段计数 ----
    const cur = history.filter(e => e.block?.rev === rev);
    const check = Array.isArray(item?.check) && item.check.length ? item.check : null;
    const checkKnown = Boolean(check) && Boolean(item) && item.rev === rev;
    const overrides = cur.filter(e => e.type === 'override');
    const attributed = cur.filter(e => e.type === 'attributed');
    const sameClause = (a, rv) => (a.reviewRef != null && String(a.reviewRef) === String(rv.seq)) || Boolean(a.clause && a.clause === rv.clause) || Boolean(a.clauseHash && a.clauseHash === rv.clauseHash);
    const exemptOf = (rv, uptoSeq = Infinity) => {           // 不计败的三种情形：人工终审收下、override、归因为 prior／artifact／nonBlock
      const fr = images.get(rv.imageId)?.finalReviews.filter(f => f.seq <= uptoSeq).sort(bySeq).at(-1);
      if (fr?.accepted === true) return 'finalReview';
      if (overrides.some(o => o.seq <= uptoSeq && o.imageId === rv.imageId && (!o.clause || o.clause === rv.clause))) return 'override';
      const a = attributed.find(x => x.seq <= uptoSeq && EXEMPT_ATTRIBUTIONS.includes(x.attribution) && x.imageId === rv.imageId && sameClause(x, rv));
      return a ? `attributed:${a.attribution}` : null;
    };
    // 计数窗口（设计稿第七节 2）：只统计当前 (id, rev, model) 段、且在最近一次清零点之后的事件——清零点＝该 rev 的 baseline／edit／reinstate
    const seqOf = e => (Number.isInteger(e.seq) ? e.seq : 0);
    const clearSeqOf = (revN, uptoSeq = Infinity) => history.reduce((m, e) => (e.block?.rev === revN && ['baseline', 'edit', 'reinstate'].includes(e.type) && seqOf(e) <= uptoSeq) ? Math.max(m, seqOf(e)) : m, -1);
    const reviewsOf = (revN, model, uptoSeq = Infinity) => { const c = clearSeqOf(revN, uptoSeq); return history.filter(e => e.type === 'review' && e.block?.rev === revN && modelOf(e) === model && seqOf(e) <= uptoSeq && seqOf(e) > c); };
    const tallyAt = (revN, model, uptoSeq) => {
      const it = item && item.rev === revN ? item : null;
      return tally(reviewsOf(revN, model, uptoSeq), { check: it?.check || null, checkKnown: Array.isArray(it?.check) && it.check.length > 0, exemptOf: rv => exemptOf(rv, uptoSeq) });
    };
    const models = [...new Set(history.filter(e => e.type === 'review' && e.block?.rev === rev).map(modelOf))];
    if (!models.length) models.push('_');
    const segments = Object.fromEntries(models.map(m => [m, tallyAt(rev, m)]));
    const promoted = cur.filter(e => e.type === 'promote').map(e => ({ model: modelOf(e), seq: e.seq }));
    // 转正事件落下的那一刻是否满足口径（体检用）
    const promoteChecks = history.filter(e => e.type === 'promote').map(e => {
      const seg = tallyAt(e.block.rev, modelOf(e), e.seq);
      return { model: modelOf(e), seq: e.seq, rev: e.block.rev, ok: seg.promotable, passImages: seg.passImages.length, dirtyClauses: seg.clauses.filter(c => c.effectiveFail).length };
    });
    // ---- 待归因队列：计败的 fail，与 2 次 partial 折成的 fail ----
    for (const [model, seg] of Object.entries(segments)) for (const c of seg.clauses) {
      const hitImages = [...new Set([...c.failImages, ...(c.effectiveFail > c.fail ? c.partialImages : [])])];
      for (const imageId of hitImages) {
        const rvSeqs = reviewsOf(rev, model).filter(e => e.imageId === imageId && clauseKeyOf(e, check) === c.key).map(e => e.seq);
        const at = attributed.find(a => a.imageId === imageId && rvSeqs.some(s => a.reviewRef != null && String(a.reviewRef) === String(s)));
        // 归因的人看什么：计败那几条评审的评审员与证据（同图同款多位评审员时并列，各截一段）
        const dirty = reviewsOf(rev, model).filter(e => e.imageId === imageId && clauseKeyOf(e, check) === c.key && e.verdict !== 'pass');
        pending.push({ key, kind: st.kind, id: st.id, rev, model, imageId, character: images.get(imageId)?.character || null, clause: c.text, clauseKey: c.key, reviewSeqs: rvSeqs,
          partialAsFail: !c.failImages.includes(imageId), attribution: at?.attribution || null, state: at?.attribution === 'block' ? 'awaitingConfirm' : 'unattributed',
          reviewer: [...new Set(dirty.map(e => e.reviewer).filter(Boolean))], evidence: [...new Set(dirty.map(e => String(e.evidence || '').trim()).filter(Boolean))].map(x => x.length > 120 ? x.slice(0, 120) + '…' : x).join('／') });
      }
    }
    // ---- 转正进度：候选件里已有模型段满足口径、还没落 promote 的 ----
    if (finalStatus === 'candidate') for (const [model, seg] of Object.entries(segments)) {
      if (!seg.promotable || promoted.some(p => p.model === model)) continue;
      ready.push({ kind: st.kind, id: st.id, rev, model, passImages: seg.passImages.map(x => x.imageId), characters: seg.characters });
    }
    // ---- 降级后的受影响图：用过这一版积木的配方，逐图等 impactReview ----
    const demoted = cur.some(e => e.type === 'autoSuspect');
    if (demoted && finalStatus === 'suspect') for (const u of st.usages.filter(x => x.rev == null || x.rev === rev)) {
      if (!st.impactReviews.some(e => e.imageId === u.imageId)) impacted.push({ kind: st.kind, id: st.id, rev, imageId: u.imageId, character: u.character });
    }
    blocks.set(key, {
      kind: st.kind || 'block', id: st.id, rev, status: finalStatus, fallback, inBank: Boolean(item), timeline, statusAt, history,
      segments, promoted, promoteChecks, usages: st.usages, usageImages: [...new Set(st.usages.map(u => u.imageId))], impactReviews: st.impactReviews,
      autoSuspect: cur.filter(e => e.type === 'autoSuspect'), retired: cur.some(e => e.type === 'retire'),
    });
    counts.byStatus[finalStatus] = (counts.byStatus[finalStatus] || 0) + 1;
  }
  return { blocks, pending, ready, impacted, images, counts };
}

// 配额对账（设计稿第七节 5、第十节）：每张图的配方最多含 quota 件 candidate；suspect／retired 不得进配方。
// 状态取「配方落账那一刻」的台账状态（之后才转正的候选件，落账时仍是候选）；台账里没有这件时退回积木本体现状。
export function reconcileQuota(rc, { bank, quota = 1 } = {}) {
  const errors = [], warnings = [];
  let checked = 0;
  for (const [imageId, im] of rc.images) {
    for (const r of im.recipes) {
      checked++;
      const items = (Array.isArray(r.items) ? r.items : []).filter(x => x?.id);
      if (!items.length) warnings.push(`配方 ${imageId}（seq ${r.seq}）没有积木`);
      const candidates = [], banned = [], unknown = [], noRev = [], unknownStatus = [];
      for (const it of items) {
        const st = rc.blocks.get(blockKey(it.kind, it.id));
        const live = bank?.byId?.get(it.id);
        if (bank && !st?.inBank && !live) { unknown.push(it.id); continue; }
        if (st?.fallback && !st.inBank) { unknownStatus.push(it.id); continue; }   // 台账与库（或没给库）都查不到状态：判不了，只提醒
        const s = st ? (st.statusAt(r.seq) ?? st.status) : live.status;
        if (s === 'candidate') candidates.push(it.id);
        else if (s === 'suspect' || s === 'retired') banned.push(`${it.id}（${s}）`);
        if (!Number.isInteger(it.rev)) noRev.push(it.id);
      }
      if (unknownStatus.length) warnings.push(`配方 ${imageId}（seq ${r.seq}）里这些积木查不到状态（台账没有它的事件，也没给积木库）：${unknownStatus.join('、')}`);
      if (candidates.length > quota) errors.push(`E: exploration quota：配方 ${imageId}（seq ${r.seq}）含 ${candidates.length} 件候选积木，超过每图上限 ${quota}（${candidates.join('、')}）`);
      if (banned.length) errors.push(`配方 ${imageId}（seq ${r.seq}）用了不可进配方的积木：${banned.join('、')}`);
      if (unknown.length) errors.push(`配方 ${imageId}（seq ${r.seq}）引用了积木库里没有的积木：${unknown.join('、')}`);
      if (noRev.length) warnings.push(`配方 ${imageId}（seq ${r.seq}）里有积木没记 rev：${noRev.join('、')}（按当时状态对账会不准）`);
    }
  }
  return { errors, warnings, checked };
}

// 台账体检（设计稿第七节 5「全库体检」里属于台账的部分）：行损坏、seq、孤儿引用、流程（降级先归因确认、转正先满足口径）、
// 本体与台账对账（rev、status）、配额对账。errors 非空即该退出码 1。
export function healthCheck(ledger, { bank, quota = 1 } = {}) {
  const errors = [], warnings = [];
  const E = m => errors.push(`E: ${m}`), W = m => warnings.push(`⚠ ${m}`);
  for (const p of ledger.problems || []) E(`台账行损坏：${p.file}:${p.line} ${p.message}`);
  if (ledger.seqConflicts) E('台账 seq 重复或乱序（seq 由写入口分配，应单调递增）');
  if (ledger.missingSeq) W(`台账里有 ${ledger.missingSeq} 条事件没有 seq，重算时排在最后`);
  if (ledger.dropped) W(`台账里有 ${ledger.dropped} 行 eventId 重复，重算时已去重`);
  for (const ev of ledger.events) {
    if (!EVENT_TYPES.includes(ev.type)) E(`未知事件类型 ${ev.type}（seq ${ev.seq}）`);
    if (ev.type === 'review' && !ev.block?.id && ev.scope !== 'image') E(`review（seq ${ev.seq}）没有积木，也没标 scope=image——整图级条款才不带积木`);
    if (ev.type === 'review' && ev.scope === 'image' && ev.block?.id) E(`review（seq ${ev.seq}）既带积木又标 scope=image，二者只能有其一`);
    if (ev.block?.id && bank) {
      const kind = ev.block.kind || 'block';
      const known = kind === 'block' ? bank.byId.has(ev.block.id) : kind === 'ensemble' ? Boolean(bank.ensembleById?.has(ev.block.id)) : false;
      if (!known) E(`${ev.type}（seq ${ev.seq}）引用了积木库里没有的 ${kind}：${ev.block.id}`);
    }
  }
  const rc = recompute(ledger.events, { bank });
  for (const st of rc.blocks.values()) {
    // 流程：降级先有归因到积木的初判（人工确认后才落 autoSuspect）；转正先满足口径
    for (const e of st.autoSuspect) {
      if (!st.history.some(x => x.type === 'attributed' && x.attribution === 'block' && x.block?.rev === e.block.rev && x.seq < e.seq)) E(`${label(st)} rev ${e.block.rev}：autoSuspect（seq ${e.seq}）之前没有归因到积木的 attributed 事件——降级须先归因、人工确认`);
    }
    for (const p of st.promoteChecks) if (!p.ok) E(`${label(st)} rev ${p.rev}：promote（seq ${p.seq}，模型 ${p.model}）落下时不满足转正口径——按图 pass ${p.passImages} 个（要 ${PROMOTE_PASS_IMAGES} 个）${p.dirtyClauses ? `，${p.dirtyClauses} 款有计败` : ''}`);
    // 条款对不上积木 check 数组（旧版条款或抄录出入）：只提醒
    if (bank && st.segments) for (const seg of Object.values(st.segments)) for (const c of seg.clauses) if (isTextKey(c.key)) W(`${label(st)} rev ${st.rev}：评审条款不在这一版的 check 数组里，按原文当键计数：「${c.text}」`);
  }
  // 本体 vs 台账
  if (bank) for (const it of bank.byId.values()) {
    if (bank.templates.has(it.id)) continue;
    const st = rc.blocks.get(blockKey('block', it.id));
    if (!st) { if (it.status === 'verified') W(`${it.id}：本体是 verified，台账里没有它的 baseline 事件`); continue; }
    if (st.rev !== it.rev) E(`${it.id}：rev 对不上——本体 ${it.rev}，台账最新 ${st.rev}`);
    if (st.status !== it.status) E(`${it.id}：status 对不上——本体 ${it.status}，台账重算 ${st.status}`);
  }
  // 成套的状态联动（设计稿第九节）：台账里记了成套事件的，台账重算的状态与 rev 要和成套文件对平；
  // 有效状态（成套自己的 status 与成员现状态里最保守的）由 lib/ensembles.mjs 现算，成员可疑或停用时整套不可用，这里提醒
  if (bank?.ensembleById) for (const ens of bank.ensembles || []) {
    const st = rc.blocks.get(blockKey('ensemble', ens.id));
    if (!st) continue;
    if (st.rev !== ens.rev) E(`${label(st)}：rev 对不上——成套文件 ${ens.rev}，台账最新 ${st.rev}`);
    if (st.status !== ens.status) E(`${label(st)}：status 对不上——成套文件 ${ens.status}，台账重算 ${st.status}`);
    const eff = effectiveStatus(bank, ens);
    if (eff === 'suspect' || eff === 'retired') W(`${label(st)}：成员里有${eff === 'suspect' ? '可疑' : '停用'}的，整套不可用（有效状态 ${eff}）`);
  }
  // 成套与潮流包的骨架校验：设计稿把它归给 validate-bank（孤儿引用那一类）。2026-12-05 接线后由 validate-bank 命令行的台账对账
  // （checkLedger）调到这里；ledger-status --check 与 audit 第 10 节调的也是同一个 healthCheck——规则只在这份文件里写一份。
  if (bank && (bank.ensembles || bank.trends)) {
    for (const [name, v] of [['成套', validateEnsembles(bank)], ['潮流包', validateTrends(bank)]]) {
      for (const e of v.errors) E(`${name}：${e}`);
      for (const w of v.warnings) W(`${name}：${w}`);
    }
  }
  const q = reconcileQuota(rc, { bank, quota });
  errors.push(...q.errors);
  warnings.push(...q.warnings);
  return { errors, warnings, rc, stats: { events: ledger.events.length, blocks: rc.blocks.size, ensembles: bank?.ensembles?.length ?? 0, trends: bank?.trends?.length ?? 0, recipesChecked: q.checked } };
}
const label = st => `${st.kind === 'block' ? '' : st.kind + ':'}${st.id}`;

// 配方汇总（给索引、用量、成套挖掘用）：台账 recipe 事件优先，其次工作区 meta.json 的 recipeIds（新格式 {imageId,strategy,items}；
// 并行期的旧格式 id 数组也认，一个人一份）；同一 imageId 两边都有只算台账那份。
// 返回 [{ imageId, character, book, items:[{id,rev}], source: ledger|meta, seq }]
export function collectRecipes(ledgerOrEvents, { workRoot } = {}) {
  const events = Array.isArray(ledgerOrEvents) ? ledgerOrEvents : (ledgerOrEvents?.events || []);
  const out = [], seen = new Set();
  for (const ev of events) {
    if (ev.type !== 'recipe' || !ev.imageId) continue;
    const key = `${ev.character || ''}#${ev.imageId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ imageId: ev.imageId, character: ev.character || null, book: String(ev.character || '').split('/')[0] || null, source: 'ledger', seq: ev.seq ?? null, accepted: null,
      items: (Array.isArray(ev.items) ? ev.items : []).filter(x => x?.id).map(x => ({ id: x.id, rev: x.rev ?? null })) });
  }
  const booksDir = workRoot ? path.join(workRoot, 'books') : null;
  for (const bid of booksDir && fs.existsSync(booksDir) ? fs.readdirSync(booksDir).sort() : []) {
    const dir = path.join(booksDir, bid);
    if (!fs.statSync(dir).isDirectory()) continue;
    for (const cid of fs.readdirSync(dir).sort()) {
      let meta;
      try { meta = JSON.parse(fs.readFileSync(path.join(dir, cid, 'meta.json'), 'utf8')); } catch { continue; }
      const list = Array.isArray(meta.recipeIds) ? meta.recipeIds : [];
      const entries = list.length && list.every(x => typeof x === 'string') ? [{ imageId: 'legacy', items: list.map(id => ({ id, rev: null })) }] : list.filter(x => x && typeof x === 'object' && x.imageId);
      for (const x of entries) {
        const key = `${bid}/${cid}#${x.imageId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ imageId: x.imageId, character: `${bid}/${cid}`, book: bid, source: 'meta', seq: null, accepted: meta.ingested === true ? true : null,
          items: (Array.isArray(x.items) ? x.items : []).filter(i => i?.id).map(i => ({ id: i.id, rev: i.rev ?? null })) });
      }
    }
  }
  return out;
}
