#!/usr/bin/env node
// 积木库校验器（2026-12-04 设计稿第十四节）：schema 违例 / 词表越值 / 重复 id / 孤儿引用 / 槽位与文件一致 /
// extends 合法性 / 规则文件结构 / 回吐登记完整性。校验基于 extends 展开后的结果。
// 用法：node validate-bank.mjs [--bank <dir>] [--strict] [--era-warn]
// 退出码：0 全绿；1 数据错误（stderr 行首 E:，每条带 文件:条目id:字段路径）；2 用法错误；3 环境错误。
// 迁移步 2 待补字段（zh/check/warmth/formality/layer/exposure/figure）在此步只警告，
// 按文件汇总成一条「待第二步补」计数；--strict 时升为错误。
// 时代闸（2026-12-04 步 2 试点新增）：按 rules/routing.json worldAnachronisms 逐世界子串匹配
// name/zh/en（facets.worlds 的 any/all/both＝全部世界），命中默认算错误；--era-warn 降为警告
// （存量 worlds 打标未完成前可先用警告跑；当前库按正式词表 0 命中，故默认错误不碍事）。
// 步 2 试点第二轮（2026-12-04）新增四查：季节 any 不得与具体季节混写；attrs.occasion 手写值须与按 facets.scenes
// 推导的区间一致（场合不再手打，推导表 rules/routing.json sceneOccasion，必须覆盖 10 个场景键）；
// facets.implications 蕴含规则此前没有代码查，现接进来；warmth/formality 按词表取值。
// 铺开修订与服饰纹理规则（2026-12-04 晚）：属性必填改看 item.schema.json slotAttrs（按槽位，不再对衣饰槽位一刀切）；
// 身份档、料子类别、寓意类别、范围、来源过词表；境界对应衣着——玄鉴照原著、其余书自由发挥但须标明是设定（rules/routing.json realmDressGate）；体纹积木不得 any。
// 台账对账（2026-12-05 接线，设计稿第七节 5、第十节、十四节）：命令行在库校验之后跑一遍台账体检（lib/ledger.mjs healthCheck，
// 与 ledger-status --check、audit 第 10 节是同一个函数）——本体与台账对平（rev、status）、配方配额（每图最多 N 件候选、
// 可疑与停用件不得进配方）、成套与潮流包骨架。只对默认库默认开：--bank 指的是临时副本时没有自己的台账，不带；
// --ledger <dir> 另指台账目录；--no-ledger 跳过。validateBank() 本身只管库，不读台账。
// 组合件占槽（2026-12-05 第五步收尾）：attrs.covers 只能列衣饰类槽位与 weapon、不列自己的槽、不重复，且只有衣饰类槽位的条目能登记。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadBank, expandExtends, deriveOccasion, SCENES } from './lib/bank.mjs';
import { readLedger, healthCheck } from './lib/ledger.mjs';
import { WORK } from './lib/layout.mjs';

const USAGE = '用法：node validate-bank.mjs [--bank <dir>] [--strict] [--era-warn] [--ledger <dir> | --no-ledger]（台账对账只对默认库默认开）';
const THIS_FILE = fileURLToPath(import.meta.url);
// 步 2 打的属性全家（slotAttrs 按，槽位列必填与选填；没列的槽位写了算错）
const ATTR_FAMILY = ['warmth', 'formality', 'layer', 'season', 'exposure', 'figure', 'minStatusTier', 'materialClass', 'meaningClass', 'scope', 'sourceKind', 'wealthMin', 'realmNote'];

export function validateBank(bankDir, opts = {}) {
  const errors = [];    // { file, id, path, msg }
  const warns = [];
  const err = (file, id, p, msg) => errors.push({ file, id, path: p, msg });
  const warn = (file, id, p, msg) => warns.push({ file, id, path: p, msg });

  let bank;
  try {
    bank = loadBank(bankDir);
  } catch (e) {
    return { errors: [{ file: String(bankDir), id: '-', path: '-', msg: `库加载失败：${e.message}` }], warns: [], step2: {}, stats: {} };
  }
  const { schema, facets } = bank;
  const dim = facets.dimensions;
  const inVocab = (v, values, aliases = {}) => values.includes(v) || v in aliases;
  const expanded = expandExtends(bank);
  for (const e of expanded.errors) err('blocks/', '-', 'extends', e);

  // ---------- 规则与登记文件 ----------
  for (const s of bank.slots.order) if (!(s in bank.slots.wildcard) && !(s in bank.slots.fixed)) err('rules/slots.json', '-', 'order', `order 里的槽位 ${s} 既非 fixed 也非 wildcard`);
  for (const k of Object.keys(bank.routing.scenes)) if (!SCENES.includes(k)) err('rules/routing.json', '-', `scenes.${k}`, '场景键不在 10 个规范键里');
  for (const [k, v] of Object.entries(bank.routing.scenes)) {
    for (const need of ['label', 'priority', 'recommendedDimensions', 'vignette']) if (v[need] === undefined) err('rules/routing.json', '-', `scenes.${k}.${need}`, '场景配置缺字段');
    if (v.climate !== undefined && !dim.climate.values.includes(v.climate)) err('rules/routing.json', '-', `scenes.${k}.climate`, '词表越值');
  }
  const fams = Object.keys(bank.compatibility.styleFamilies || {});
  for (const [f, rule] of Object.entries(bank.compatibility.styleFamilies || {})) {
    for (const x of rule.excludes || []) if (!fams.includes(x)) err('rules/compatibility.json', '-', `styleFamilies.${f}.excludes`, `互斥对象 ${x} 不在流派表`);
  }
  for (const w of Object.keys(bank.routing.worldAnachronisms?.worlds || {})) if (!dim.world.values.includes(w)) err('rules/routing.json', '-', `worldAnachronisms.worlds.${w}`, '世界键不在词表');
  // 场合推导表（步 2 试点第二轮）：必须恰好覆盖 10 个场景规范键，档值取 occasion 词表值
  for (const s of SCENES) if (!dim.occasion.values.includes(bank.routing.sceneOccasion?.tiers?.[s])) err('rules/routing.json', '-', `sceneOccasion.tiers.${s}`, `场景 ${s} 没有场合档（或不在 ${dim.occasion.values.join('/')}）`);
  for (const s of Object.keys(bank.routing.sceneOccasion?.tiers || {})) if (!SCENES.includes(s)) err('rules/routing.json', '-', `sceneOccasion.tiers.${s}`, '不是场景规范键');
  if (bank.compatibility.globalConflicts?.length !== 14) err('rules/compatibility.json', '-', 'globalConflicts', `应为 14 条，实际 ${bank.compatibility.globalConflicts?.length}`);
  // 回吐登记完整性：legacyGroups 每组原索引并集恰为 0..N-1，segments 指向存在的文件区间
  // （segments 也可指向 rules/compatibility.json——globalConflicts 14 条随 compatibility 原文回吐）
  const blockItems = Object.fromEntries(Object.entries(bank.files).map(([s, f]) => [f.file, f.items]));
  blockItems['rules/compatibility.json'] = bank.compatibility.globalConflicts || [];
  for (const [lf, groups] of Object.entries(bank.compatibility.legacyGroups || {})) {
    for (const [g, segs] of Object.entries(groups)) {
      const idx = segs.flatMap(s => s.indices ?? Array.from({ length: s.count }, (_, i) => i));
      const expect = Array.from({ length: idx.length ? Math.max(...idx) + 1 : 0 }, (_, i) => i);
      if (JSON.stringify([...idx].sort((a, b) => a - b)) !== JSON.stringify(expect)) err('rules/compatibility.json', '-', `legacyGroups.${lf}.${g}`, '原索引并集不连续');
      for (const s of segs) {
        const items = blockItems[s.file];
        if (!items) { err('rules/compatibility.json', '-', `legacyGroups.${lf}.${g}.file`, `指向不存在的文件 ${s.file}`); continue; }
        if (s.start + s.count > items.length) err('rules/compatibility.json', '-', `legacyGroups.${lf}.${g}`, `segments 越界（${s.file}#${s.start}+${s.count} > ${items.length}）`);
      }
    }
  }

  // ---------- 积木条目 ----------
  const step2 = {};   // 文件 → { 字段: 缺失数 }（待第二步补，只警告）
  const slotsSeen = new Map();   // id → 首见文件（跨文件重复 id）
  for (const [slot, fileData] of Object.entries(bank.files)) {
    const rel = fileData.file;
    if (fileData.slot !== slot) err(rel, '-', 'slot', `文件内 slot=${fileData.slot} 与文件名不符`);
    step2[rel] ??= {};
    for (const it0 of fileData.items || []) {
      const it = expanded.items[slot]?.find(x => x.id === it0.id) || it0;
      const first = slotsSeen.get(it.id);
      if (first) err(rel, it.id, 'id', `重复 id（首次见于 ${first}）`);
      else slotsSeen.set(it.id, rel);
      if (it.slot !== slot) err(rel, it.id, 'slot', `条目 slot=${it.slot} 与所属文件（${slot}）不符`);
      for (const f of schema.required) if (it[f] === undefined) err(rel, it.id, f, '必填字段缺失');
      if (it.rev !== undefined && (!Number.isInteger(it.rev) || it.rev < schema.revStart)) err(rel, it.id, 'rev', `rev 须为 ≥${schema.revStart} 的整数`);
      if (it.status !== undefined && !schema.statusValues.includes(it.status)) err(rel, it.id, 'status', `词表越值：${it.status}`);
      if (it.provenance !== undefined) {
        if (!schema.provenanceChannels.includes(it.provenance.channel)) err(rel, it.id, 'provenance.channel', `词表越值：${it.provenance.channel}`);
        if (!it.provenance.source) err(rel, it.id, 'provenance.source', '缺 source 出处');
      }
      // facets（词表校验按 3.1 对照表取值）
      const fa = it.facets || {};
      if (!Array.isArray(fa.worlds) || !fa.worlds.length) err(rel, it.id, 'facets.worlds', '缺失（给值或 ["any"]）');
      else for (const v of fa.worlds) if (!inVocab(v, dim.world.values, dim.world.aliases) && !schema.facetsRules.worldsAny.includes(v) && !(v === 'all' || v === 'both')) err(rel, it.id, 'facets.worlds', `词表越值：${v}`);   // all/both＝旧库在用的全通用标记（步 2 归一）
      if (!Array.isArray(fa.scenes) || !fa.scenes.length) err(rel, it.id, 'facets.scenes', '缺失（给值或 ["any"]）');
      else for (const v of fa.scenes) if (!inVocab(v, dim.scene.values) && !schema.facetsRules.scenesAny.includes(v)) err(rel, it.id, 'facets.scenes', `非规范键（决策 12）：${v}`);
      for (const v of fa.vibes || []) if (!inVocab(v, dim.vibe.values, { ...dim.vibe.aliases, ...dim.vibe.synonyms })) err(rel, it.id, 'facets.vibes', `词表越值：${v}`);
      for (const v of fa.books || []) if (!inVocab(v, dim.book.values)) err(rel, it.id, 'facets.books', `词表越值：${v}`);
      for (const v of fa.families || []) if (!inVocab(v, dim.styleFamily.values) && !schema.facetsRules.familiesAny.includes(v)) err(rel, it.id, 'facets.families', `词表越值：${v}`);
      for (const v of fa.roleTypes || []) if (!inVocab(v, dim.roleType.values)) warn(rel, it.id, 'facets.roleTypes', `开放集新值（走 3.3 加值流程）：${v}`);
      for (const v of fa.gender || []) if (!schema.facetsRules.genderValues.includes(v)) err(rel, it.id, 'facets.gender', `词表越值：${v}`);
      if (fa.level !== undefined && !dim.level.values.includes(fa.level)) err(rel, it.id, 'facets.level', `词表越值：${fa.level}`);
      // attrs
      const at = it.attrs || {};
      if (at.kind !== undefined && !inVocab(at.kind, dim.kind.values)) err(rel, it.id, 'attrs.kind', `词表越值：${at.kind}`);
      if (at.layer !== undefined && !inVocab(at.layer, dim.layer.values)) err(rel, it.id, 'attrs.layer', `词表越值：${at.layer}`);
      if (at.season !== undefined) {
        for (const v of at.season) if (!inVocab(v, dim.season.values)) err(rel, it.id, 'attrs.season', `词表越值：${v}`);
        // 步 2 试点第二轮（2026-12-04）：any 与具体季节混写没有意义（any 视为全集，混写不收窄交集），直接报错
        if (Array.isArray(at.season) && at.season.includes('any') && at.season.length > 1) err(rel, it.id, 'attrs.season', `any 不得与具体季节混写（料子自带季节属性就单写具体季节，否则单写 any）：${JSON.stringify(at.season)}`);
      }
      if (at.exposure !== undefined && !inVocab(at.exposure, dim.exposure.values)) err(rel, it.id, 'attrs.exposure', `词表越值：${at.exposure}`);
      if (at.figure !== undefined && !inVocab(at.figure, dim.figure.values)) err(rel, it.id, 'attrs.figure', `词表越值：${at.figure}`);
      if (at.warmth !== undefined && !dim.warmth.values.includes(at.warmth)) err(rel, it.id, 'attrs.warmth', `须在 0–5：${at.warmth}`);
      if (at.formality !== undefined && !dim.formality.values.includes(at.formality)) err(rel, it.id, 'attrs.formality', `须在 1–5：${at.formality}`);
      if (at.occasion !== undefined) {
        // 步 2 试点（2026-12-04）：occasion 为 {min,max} 区间（含端点，min≤max），单值仍兼容
        const occ = at.occasion;
        const isInt = n => dim.occasion.values.includes(n);
        const occOk = occ && typeof occ === 'object' && !Array.isArray(occ)
          ? isInt(occ.min) && isInt(occ.max) && occ.min <= occ.max
          : inVocab(occ, dim.occasion.values);
        if (!occOk) err(rel, it.id, 'attrs.occasion', `词表越值：${JSON.stringify(occ)}（应为 {min,max} 区间，端点取 ${dim.occasion.values.join('/')}，min≤max）`);
        else {
          // 步 2 试点第二轮（2026-12-04）：场合不再手打，由 facets.scenes 推导；手写值写了就必须与推导值一致（推不出时随它）
          const dv = deriveOccasion(it, bank.routing);
          const [lo, hi] = occ && typeof occ === 'object' ? [occ.min, occ.max] : [occ, occ];
          if (dv && (lo !== dv.min || hi !== dv.max)) err(rel, it.id, 'attrs.occasion', `与按 facets.scenes 推导的区间 ${dv.min}–${dv.max} 不一致（场合不手打：删掉手写值，或改 scenes）`);
        }
      }
      for (const b of at.binds || []) if (!bank.byId.has(b)) err(rel, it.id, 'attrs.binds', `引用不存在的积木 ${b}`);
      // 组合件占槽（设计稿第五节 attrs.covers；2026-12-05 第五步收尾补校验）：只能占衣饰类槽位或 weapon，不能列自己的槽，不重复；
      // 只有衣饰类槽位的条目能登记（姿势、兵器、镜头这类槽位的东西不是「一件占了几个槽」）
      if (at.covers !== undefined) {
        if (!schema.slotAttrs?.[slot]) err(rel, it.id, 'attrs.covers', `${slot} 槽不是衣饰类槽位，不能登记组合件占槽`);
        if (!Array.isArray(at.covers) || !at.covers.length) err(rel, it.id, 'attrs.covers', '应是至少一项的字符串数组');
        else {
          if (new Set(at.covers).size !== at.covers.length) err(rel, it.id, 'attrs.covers', '同一个槽重复列了');
          for (const s of at.covers) {
            if (typeof s !== 'string' || !(s in (schema.slotAttrs || {})) && s !== 'weapon') err(rel, it.id, 'attrs.covers', `不能占 ${JSON.stringify(s)} 槽（能占的是衣饰类槽位与 weapon）`);
            else if (s === slot) err(rel, it.id, 'attrs.covers', `不能列自己的槽 ${s}`);
          }
        }
      }
      // 时代闸（2026-12-04 步 2 试点）：worlds 里每个世界的禁用表对 name/zh/en 子串匹配；any/all/both＝全部世界
      if (Array.isArray(fa.worlds)) {
        const worldsEff = new Set();
        for (const v of fa.worlds) {
          if (v === 'any' || v === 'all' || v === 'both') { for (const w of dim.world.values) worldsEff.add(w); continue; }
          const t = dim.world.aliases?.[v] ?? v;
          if (dim.world.values.includes(t)) worldsEff.add(t);
        }
        const eraTexts = [['name', it.name], ['zh', it.zh], ['en', it.en]].filter(([, t]) => typeof t === 'string' && t);
        for (const w of worldsEff) {
          for (const p of bank.routing.worldAnachronisms?.worlds?.[w]?.patterns || []) {
            for (const [field, text] of eraTexts) {
              if (text.toLowerCase().includes(String(p).toLowerCase())) {
                const msg = `时代不符：${w} 不该出现「${p}」（${field}=${text.slice(0, 30)}…）；改写该条或按 facets.worlds 收窄其世界，词表依据见 rules/routing.json worldAnachronisms`;
                (opts.eraWarn ? warn : err)(rel, it.id, 'facets.worlds', msg);
              }
            }
          }
        }
      }
      // 蕴含规则（facets.implications；步 2 试点第二轮 2026-12-04 接进校验器——此前只有数据，没有代码查它）：
      // when 全部成立时 require 必须全部成立。条件键＝字段路径＋算子后缀：以 .contains 结尾的是「数组含值」（attrs.tags.contains），
      // 以 AtLeast 结尾的是「数值下限」（attrs.warmthAtLeast＝attrs.warmth ≥ 值）。
      // require 指的字段还没打（undefined）时不算违反——缺字段归「待第二步补」警告管。
      const condHolds = (cond, missingOk) => {
        for (const [key, val] of Object.entries(cond || {})) {
          let fieldPath, op;
          if (key.endsWith('.contains')) { fieldPath = key.slice(0, -'.contains'.length); op = 'contains'; }
          else if (key.endsWith('AtLeast')) { fieldPath = key.slice(0, -'AtLeast'.length); op = 'AtLeast'; }
          else { err(rel, it.id, 'implications', `算子不认识：${key}`); return false; }
          const cur = fieldPath.split('.').reduce((o, k) => (o == null ? undefined : o[k]), it);
          if (cur === undefined && missingOk) continue;
          const ok = op === 'contains' ? Array.isArray(cur) && cur.includes(val) : typeof cur === 'number' && cur >= val;
          if (!ok) return false;
        }
        return true;
      };
      for (const rule of facets.implications || []) {
        if (condHolds(rule.when, false) && !condHolds(rule.require, true)) err(rel, it.id, 'attrs', `违反蕴含规则：${JSON.stringify(rule.when)} 时须 ${JSON.stringify(rule.require)}`);
      }
      // 步 2 待补字段：按文件计数，一条警告汇总。顶层字段（zh、check）看 step2Pending；属性看 slotAttrs（铺开修订 2026-12-04）：
      // required 缺失计入待补，optional 可空，两样都不是的属性写上去算错误（该槽位不适用）；没有 slotAttrs 条目的槽位一律不适用
      const miss = f => {
        const [top, sub] = f.split('.');
        return sub === undefined ? it[top] === undefined : it[top]?.[sub] === undefined;
      };
      for (const f of schema.step2Pending) {
        if (f.startsWith('attrs.')) err(rel, it.id, '-', `step2Pending 不该再列属性（${f}）：属性的必填改由 slotAttrs 管`);
        else if (miss(f)) step2[rel][f] = (step2[rel][f] || 0) + 1;
      }
      // 盲审条款的结构（2026-12-04 晚复核式抽查后补）：每条积木 2–4 款、每款是非空字符串、不重复。
      // 缺 check 归上面的「待第二步补」管，不算结构错。条款写什么（事实只取自 name／zh／en）机器查不了，靠复核式抽查。
      if (it.check !== undefined) {
        const cl = it.check;
        if (!Array.isArray(cl)) err(rel, it.id, 'check', `应是字符串数组（现在是 ${typeof cl}）`);
        else {
          if (cl.length < 2 || cl.length > 4) err(rel, it.id, 'check', `盲审条款应 2–4 款（现在 ${cl.length} 款）`);
          cl.forEach((c, i) => { if (typeof c !== 'string' || !c.trim()) err(rel, it.id, 'check', `第 ${i + 1} 款不是非空字符串`); });
          const texts = cl.filter(c => typeof c === 'string').map(c => c.trim());
          if (new Set(texts).size !== texts.length) err(rel, it.id, 'check', '盲审条款有重复款');
        }
      }
      const sa = schema.slotAttrs?.[slot];
      const applicable = new Set(sa ? [...(sa.required || []), ...(sa.optional || []), 'realmNote'] : []);   // realmNote 任何衣饰与纹样槽位都可标（自由设计的境界对应依据）
      for (const k of ATTR_FAMILY) {
        if (!applicable.has(k)) {
          if (at[k] !== undefined) err(rel, it.id, `attrs.${k}`, sa ? `${slot} 槽位不适用 attrs.${k}（必填与选填见 item.schema.json 的 slotAttrs）` : `${slot} 不是衣饰类槽位，不适用 attrs.${k}`);
        } else if (at[k] === undefined && (sa.required || []).includes(k)) {
          step2[rel][`attrs.${k}`] = (step2[rel][`attrs.${k}`] || 0) + 1;
        }
      }
      // 服饰纹理与身份（用户 2026-12-04 定）：身份档、料子类别、寓意类别、范围、来源的取值过词表
      const TIER = dim.statusTier.values.filter(v => v !== 'n/a');
      if (at.minStatusTier !== undefined && !TIER.includes(at.minStatusTier)) err(rel, it.id, 'attrs.minStatusTier', `词表越值：${at.minStatusTier}（${TIER.join('/')}）`);
      for (const [k, dimName] of [['wealthMin', 'wealth'], ['materialClass', 'materialClass'], ['meaningClass', 'meaningClass'], ['scope', 'scope'], ['sourceKind', 'sourceKind']]) {
        if (at[k] !== undefined && !dim[dimName].values.includes(at[k])) err(rel, it.id, `attrs.${k}`, `词表越值：${at[k]}`);
      }
      if (at.sourceKind !== undefined && ['external', 'convention'].includes(at.sourceKind) && it.provenance?.channel !== 'external') err(rel, it.id, 'attrs.sourceKind', `来源记 external 或 convention 时，provenance.channel 须为 external（现在是 ${it.provenance?.channel ?? '缺'}）`);
      // 寓意未定（没读到可靠正文）的纹样必须同时是 suspect：复核前不进配方，不猜寓意（用户 2026-12-04 晚定）
      if (at.meaningClass === 'undetermined' && it.status !== 'suspect') err(rel, it.id, 'attrs.meaningClass', `寓意记 undetermined 的纹样 status 必须是 suspect（现在是 ${it.status ?? '缺'}）`);
      // 境界对应衣着（用户 2026-12-04 晚定：「其他小说的纹理布料寓意不是说就没有，这部分自由发挥」）：
      // 只有玄鉴仙族有「境界→服色」的原著明文，必须照办；其余书原著没写明，可以自由设计，但要标明是设定、不得写成原著。
      // 文案出现境界词：只限玄鉴的按 colorRules 核对服色（对不上只提醒）；其余必须有 attrs.realmNote 写设计依据，且 sourceKind 不得记 original
      const rg = bank.routing.realmDressGate;
      if (Array.isArray(rg?.patterns) && rg.patterns.length) {
        const low = [['name', it.name], ['zh', it.zh], ['en', it.en]].filter(([, t]) => typeof t === 'string' && t).map(([f, t]) => [f, t.toLowerCase()]);
        const hit = rg.patterns.filter(w => low.some(([, t]) => t.includes(String(w).toLowerCase())));
        if (hit.length) {
          const books = Array.isArray(fa.books) ? fa.books : [];
          const canonOnly = books.length > 0 && books.every(b => rg.books?.[b]?.gate === true);
          if (canonOnly) {
            const cn = `${it.name ?? ''}${it.zh ?? ''}`;
            for (const rule of rg.colorRules || []) {
              if (fa.books.includes(rule.book) && rule.patterns.some(w => hit.includes(w)) && !rule.colors.some(c => cn.includes(c))) warn(rel, it.id, 'zh', `境界服色核对：${rule.basis}，本条写了「${rule.patterns.filter(w => hit.includes(w)).join('、')}」却没见 ${rule.colors.join('/')}（${rule.book}）`);
            }
          } else {
            const who = books.length ? books.filter(b => rg.books?.[b]?.gate !== true).map(b => rg.books?.[b]?.title ?? b).join('、') : '未限定书目';
            if (typeof at.realmNote !== 'string' || !at.realmNote.trim()) err(rel, it.id, 'attrs.realmNote', `文案带「${hit.join('、')}」：${who}没有境界对应衣着的原著明文，自由发挥要标明是设定——加 attrs.realmNote 写一句设计依据（只有玄鉴仙族是书目明文，不必标）`);
            if (at.sourceKind === 'original') err(rel, it.id, 'attrs.sourceKind', `来源不能记 original：${who}原著里没有「${hit.join('、')}」对应衣着的明文，自由设计的记 convention`);
          }
        }
      }
      // 体纹按世界观呈现（闸 8 的块级部分）：体纹积木必须写明世界，不得 any
      if (at.kind === 'face_mark' && Array.isArray(fa.worlds) && fa.worlds.some(v => ['any', 'all', 'both'].includes(v))) err(rel, it.id, 'facets.worlds', '体纹积木的 worlds 不得是 any：体纹按世界观呈现（东方点印、西幻戴铸、维多利亚不配），必须写明世界');
    }
  }
  return { errors, warns, step2, stats: { items: bank.byId.size, files: Object.keys(bank.files).length } };
}

// 台账对账（设计稿第七节 5「配额对账」「全库体检」、第十节探索配额、十四节「validate-bank 同时承担配额对账与 baseline 核对」）。
// 读 ledgerDir 的台账，对着 bankDir 的积木库跑 lib/ledger.mjs 的 healthCheck；errors 非空即数据错误。
// 返回 { missing, dir, errors, warnings, stats }：missing＝台账目录不存在（环境错误，由调用方定退出码）。
export function checkLedger(bankDir, { ledgerDir, quota } = {}) {
  const dir = ledgerDir ?? path.join(WORK, 'ledger');
  if (!fs.existsSync(dir)) return { missing: true, dir, errors: [], warnings: [], stats: {} };
  const bank = loadBank(bankDir);
  const h = healthCheck(readLedger(dir), { bank, quota: quota ?? bank.compatibility?.exploration?.unverifiedPerImage ?? 1 });
  return { missing: false, dir, errors: h.errors, warnings: h.warnings, stats: h.stats };
}

function main(argv) {
  const VALUES = ['--bank', '--ledger'];
  const FLAGS = ['--strict', '--era-warn', '--no-ledger'];
  const bad = argv.filter((a, i) => !FLAGS.includes(a) && !VALUES.includes(a) && !VALUES.includes(argv[i - 1]));
  if (bad.length) { console.error('U: ' + USAGE); return 2; }
  const get = flag => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);
  const bankDir = get('--bank') !== undefined ? path.resolve(get('--bank')) : undefined;
  const strict = argv.includes('--strict');
  const eraWarn = argv.includes('--era-warn');
  if (bankDir !== undefined && !fs.existsSync(bankDir)) { console.error(`E: 库目录不存在：${bankDir}`); return 3; }
  const r = validateBank(bankDir, { eraWarn });
  const byFile = new Map();
  for (const e of r.errors) (byFile.get(e.file) ?? byFile.set(e.file, { e: [], w: [] }).get(e.file)).e.push(e);
  for (const w of r.warns) (byFile.get(w.file) ?? byFile.set(w.file, { e: [], w: [] }).get(w.file)).w.push(w);
  console.log(`=== 积木库校验（${r.stats.files} 个槽位文件，${r.stats.items} 条积木）===`);
  for (const [f, list] of byFile) {
    console.log(`\n${f}`);
    for (const e of list.e) console.error(`E: ${f}:${e.id}:${e.path} ${e.msg}`);
    for (const w of list.w) console.log(`  W ${f}:${w.id}:${w.path} ${w.msg}`);
  }
  if (r.step2) {
    console.log('\n—— 待第二步补（警告，--strict 升为错误）——');
    for (const [f, counts] of Object.entries(r.step2)) {
      const items = Object.entries(counts);
      if (items.length) console.log(`  ${f} 待第二步补：${items.map(([k, n]) => `${k}×${n}`).join('、')}`);
    }
  }
  const step2Total = Object.values(r.step2 || {}).flatMap(c => Object.values(c)).reduce((a, b) => a + b, 0);
  if (strict && step2Total) console.error(`E: --strict：待第二步补的缺失字段 ${step2Total} 处已升为错误`);
  const bankBad = r.errors.length + (strict ? step2Total : 0);
  if (!bankBad) console.log(`\n✅ 校验通过${r.warns.length ? `（${r.warns.length} 条提醒）` : ''}`);
  else console.log(`\n✗ ${bankBad} 条错误`);
  // 台账对账：只对默认库默认开（--bank 指临时副本时没有自己的台账）；--ledger 另指目录；--no-ledger 跳过
  const ledgerDir = argv.includes('--ledger') ? path.resolve(get('--ledger')) : (bankDir === undefined ? path.join(WORK, 'ledger') : undefined);
  if (argv.includes('--no-ledger') || ledgerDir === undefined) return bankBad ? 1 : 0;
  if (!fs.existsSync(ledgerDir)) { console.error(`E: 台账目录不存在：${ledgerDir}`); return 3; }
  const h = checkLedger(bankDir, { ledgerDir });
  console.log(`\n—— 台账对账（${path.relative(process.cwd(), ledgerDir).replace(/\\/g, '/')}）——`);
  for (const e of h.errors) console.error(e);
  for (const w of h.warnings) console.log(`  ${w}`);
  const s = h.stats;
  if (h.errors.length) console.log(`✗ 台账对账 ${h.errors.length} 条错误`);
  else console.log(`✅ 台账对账通过（${s.events} 条事件、${s.blocks} 件积木、${s.ensembles} 份成套、${s.trends} 个潮流包、核对配方 ${s.recipesChecked} 份${h.warnings.length ? `，${h.warnings.length} 条提醒` : ''}）`);
  return bankBad || h.errors.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === THIS_FILE) {
  const argv = process.argv.slice(2);
  if (argv.includes('-h') || argv.includes('--help')) { console.log(USAGE); process.exitCode = 2; }
  else process.exitCode = main(argv);
}
