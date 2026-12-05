// 成套搭配层（设计稿第九节）：校验、有效状态、引擎可用的成套筛选、从已落账的配方起草。纯函数——读盘只在 lib/bank.mjs 的 loadBank 里做过。
// 口径：一套一文件；每个槽位引用积木 { kind, id, rev }；整套仍过 compatibility 的闸（引擎把成员当骨架，后面的闸照跑）；
// 有效状态＝成套自己的 status 与全部成员现状态里最保守的那个（成员 suspect 整套就 suspect），现算不写回文件；
// 成员改版后（积木 rev 变大）成套不再被引擎使用，先更新成套——免得换过文案的积木经由成套这条侧门继续进配方。
import { SCENES } from './bank.mjs';

const RANK = { verified: 0, candidate: 1, retired: 2, suspect: 3 };
const BY_RANK = ['verified', 'candidate', 'retired', 'suspect'];
// 从配方起草时锁住的骨干：衣饰与造型。机位／光影／留白／特效／配角跟场景走，不进成套；留白金标是每图必带的固定项，也不进
export const DRAFT_LOCK = ['garment', 'neckline', 'sleeve', 'hem', 'footwear', 'outerwear', 'body', 'hair', 'headwear', 'waist', 'accessories', 'fabric', 'motif'];
const VISUAL_SLOTS = new Set(['camera', 'light', 'vignette', 'fx', 'crowd']);

const rankOf = s => (s in RANK ? RANK[s] : RANK.suspect);
const isObject = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const asList = v => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);

// 多个状态里最保守的一个（查不到的按 suspect）
export const mostConservative = (...statuses) => BY_RANK[Math.max(-1, ...statuses.filter(s => s != null).map(rankOf))] || 'verified';

// 成套的有效状态：自己的 status 与全部成员现状态里最保守的；成员不在库里按 suspect
export function effectiveStatus(bank, ens) {
  const members = Object.values(ens?.slots || {}).map(ref => (ref?.id && bank.byId?.get(ref.id)?.status) || 'suspect');
  return mostConservative(ens?.status, ...members);
}

// 校验全部成套。错误行首带「文件:条目id:字段路径」（与 validate-bank 同一写法）；成员改版、成员可疑、指向已转正件这类只提醒
export function validateEnsembles(bank) {
  const errors = [], warnings = [];
  for (const p of bank.ensembleProblems || []) errors.push(`ensembles：${p}`);
  const schema = bank.ensembleSchema || {};
  const types = schema.types || ['outfit', 'formula'];
  const channels = schema.channels || ['original', 'work'];
  const statuses = schema.statuses || BY_RANK;
  const idRe = new RegExp(schema.idPattern || '^ens_[a-z0-9_]+$');
  const wildcard = Object.keys(bank.slots?.wildcard || {});
  const dim = bank.facets?.dimensions || {};
  const sceneCanon = dim.scene?.values || SCENES;
  const genderCanon = dim.gender?.values || ['female', 'male'];
  const vibeCanon = dim.vibe?.values || [];
  const books = Object.keys(bank.routing?.bookWorlds?.books || {});
  const stats = { ensembles: (bank.ensembles || []).length, byStatus: {}, byType: {} };
  for (const ens of bank.ensembles || []) {
    const at = f => `ensembles/${ens.file}:${ens.id}:${f}`;   // 与 validate-bank 同一写法：文件:条目id:字段路径
    for (const k of schema.required || ['id', 'book', 'gender', 'scenes', 'type', 'rev', 'slots', 'provenance', 'status']) {
      if (ens[k] === undefined || ens[k] === null || ens[k] === '') errors.push(`${at(k)} 缺必填字段`);
    }
    if (typeof ens.id !== 'string' || !idRe.test(ens.id)) errors.push(`${at('id')} 不合 id 写法（/${idRe.source}/）`);
    if (ens.file !== `${ens.id}.json`) errors.push(`ensembles/${ens.file}:${ens.id}:id 文件名须与 id 一致（应为 ${ens.id}.json）`);
    if (!books.includes(ens.book)) errors.push(`${at('book')} 不是词表里的书：${ens.book}`);
    const genders = asList(ens.gender);
    if (!genders.length || genders.some(g => !genderCanon.includes(g))) errors.push(`${at('gender')} 须为词表 gender 的值：${JSON.stringify(ens.gender)}`);
    if (!Array.isArray(ens.scenes) || !ens.scenes.length) errors.push(`${at('scenes')} 要是非空数组`);
    else for (const s of ens.scenes) if (!sceneCanon.includes(s)) errors.push(`${at('scenes')} 不是场景规范键：${s}`);
    if (ens.vibes !== undefined) {
      if (!Array.isArray(ens.vibes)) errors.push(`${at('vibes')} 要是数组`);
      else for (const v of ens.vibes) if (!vibeCanon.includes(v)) errors.push(`${at('vibes')} 不是词表 vibe 的值：${v}`);
    }
    if (!types.includes(ens.type)) errors.push(`${at('type')} 须为 ${types.join('／')}：${ens.type}`);
    if (!Number.isInteger(ens.rev) || ens.rev < 1) errors.push(`${at('rev')} 须为 ≥1 整数：${ens.rev}`);
    if (!isObject(ens.slots) || !Object.keys(ens.slots).length) errors.push(`${at('slots')} 要是非空对象`);
    else {
      for (const [slot, ref] of Object.entries(ens.slots)) {
        const f = `slots.${slot}`;
        if (!wildcard.includes(slot)) { errors.push(`${at(f)} 不是通配槽位名（规则 slots.json 的 wildcard）`); continue; }
        if (!isObject(ref) || typeof ref.id !== 'string') { errors.push(`${at(f)} 要写成 { kind, id, rev }`); continue; }
        if ((ref.kind || 'block') !== 'block') errors.push(`${at(f + '.kind')} 现在只支持 block：${ref.kind}`);
        if (!Number.isInteger(ref.rev) || ref.rev < 1) errors.push(`${at(f + '.rev')} 须为 ≥1 整数：${ref.rev}`);
        const it = bank.byId.get(ref.id);
        if (!it || bank.templates.has(ref.id)) { errors.push(`${at(f + '.id')} 引用了积木库里没有的积木：${ref.id}`); continue; }
        if (it.slot !== slot) errors.push(`${at(f + '.id')} 放错了槽位：${ref.id} 是 ${it.slot} 槽的积木`);
        if (Number.isInteger(ref.rev) && ref.rev !== it.rev) warnings.push(`${at(f + '.rev')} 记的是 rev ${ref.rev}，积木现在是 rev ${it.rev}（改过版）——引擎不再用这套，核对后更新成套`);
        if (it.status === 'suspect' || it.status === 'retired') warnings.push(`${at(f + '.id')} 的成员「${it.name}」已 ${it.status}，整套随之不可用`);
      }
      for (const slot of asList(ens.leaveEmpty)) {
        const f = `leaveEmpty.${slot}`;
        if (!wildcard.includes(slot)) errors.push(`${at(f)} 不是通配槽位名`);
        else if (slot in ens.slots) errors.push(`${at(f)} 同时出现在 slots 与 leaveEmpty`);
      }
      if (types.includes(ens.type) && ens.type === 'formula' && wildcard.every(s => s in ens.slots || asList(ens.leaveEmpty).includes(s))) errors.push(`${at('type')} 搭配公式要至少留一个槽位给轮换`);
    }
    if (!isObject(ens.provenance)) errors.push(`${at('provenance')} 缺 provenance（channel＋source）`);
    else {
      if (!channels.includes(ens.provenance.channel)) errors.push(`${at('provenance.channel')} 须为 ${channels.join('／')}：${ens.provenance.channel}`);
      if (typeof ens.provenance.source !== 'string' || !ens.provenance.source.trim()) errors.push(`${at('provenance.source')} 出处不能为空${ens.provenance.channel === 'original' ? '（原文写明的整套必附章节）' : '（过审立绘写编号或测试卡号）'}`);
    }
    if (!statuses.includes(ens.status)) errors.push(`${at('status')} 须为 ${statuses.join('／')}：${ens.status}`);
    if (ens.note !== undefined && typeof ens.note !== 'string') errors.push(`${at('note')} 要是字符串`);
    stats.byStatus[ens.status] = (stats.byStatus[ens.status] || 0) + 1;
    if (types.includes(ens.type)) stats.byType[ens.type] = (stats.byType[ens.type] || 0) + 1;
  }
  return { errors, warnings, stats };
}

// 这一套能不能给这个人物、这个场景用（引擎方式 2、5 的筛选；也是「为什么用不上」的说明）。
// admission(item, slot)＝引擎的单条准入（返回拒绝理由或 null）；ctx 至少带 book、gender、scene
export function ensembleUsable(bank, ens, ctx, admission) {
  const why = [];
  if (ens.book !== ctx.book) why.push('不是本书');
  if (!asList(ens.gender).includes(ctx.gender)) why.push('性别不合');
  if (!(ens.scenes || []).includes(ctx.scene)) why.push(`场景不合（成套只用于 ${(ens.scenes || []).join('／')}）`);
  const status = effectiveStatus(bank, ens);
  if (status !== 'verified' && status !== 'candidate') why.push(`整套${status === 'suspect' ? '可疑' : '已停用'}`);
  for (const [slot, ref] of Object.entries(ens.slots || {})) {
    const it = bank.byId.get(ref?.id);
    if (!it) { why.push(`成员 ${ref?.id} 不在库里`); continue; }
    if (ref.rev !== it.rev) why.push(`成员「${it.name}」已改版（成套记 rev ${ref.rev}，现在是 ${it.rev}）`);
    const r = admission ? admission(it, slot) : null;
    if (r) why.push(`成员「${it.name}」进不了这个人物的配方（${r}）`);
  }
  return { ok: !why.length, status, why };
}

// 从一份配方起草成套（设计稿第九节「过审立绘里认可的组合」、方式 6「候选整体升格为新成套」）。
// items＝配方的积木引用 [{ id, rev }]；lock＝要锁的槽位（缺省衣饰与造型骨干），withPose＝连姿势、兵器一起锁。
// 视觉槽与留白金标不进成套；不在 lock 里的成员丢掉，返回值里 dropped 列出来。status 一律 candidate，rev 1
export function ensembleFromRecipe(bank, { id, book, gender, scenes, vibes, type = 'outfit', items = [], provenance, note, lock = DRAFT_LOCK, withPose = false }) {
  const slots = {}, dropped = [];
  for (const ref of items) {
    const it = bank.byId.get(ref?.id);
    if (!it) { dropped.push({ id: ref?.id, why: '不在库里' }); continue; }
    if (VISUAL_SLOTS.has(it.slot) || it.id.startsWith('vm_xuanpaper') || it.id.startsWith('vm_parchment')) { dropped.push({ id: it.id, why: '视觉槽／留白金标不进成套' }); continue; }
    if (!lock.includes(it.slot) && !(withPose && (it.slot === 'pose' || it.slot === 'weapon'))) { dropped.push({ id: it.id, why: '不在锁定范围' }); continue; }
    if (slots[it.slot]) { dropped.push({ id: it.id, why: `同槽位已有 ${slots[it.slot].id}` }); continue; }
    slots[it.slot] = { kind: 'block', id: it.id, rev: Number.isInteger(ref.rev) ? ref.rev : it.rev };
  }
  const ens = { id, book, gender, scenes: [...scenes], ...(vibes?.length ? { vibes: [...vibes] } : {}), type, rev: 1, slots, provenance, status: 'candidate', ...(note ? { note } : {}) };
  return { ens, dropped };
}
