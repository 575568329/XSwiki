// 人物档案 sheet.json（迁移步 3，设计稿第六节）：加载、按骨架与词表校验、换成引擎要的 context。纯函数。
// 与 lib/bank.mjs 同一层：validate-sheet、compose-recipe、audit 共用。事实只存 sheet.json；流程状态在 meta.json，不在这里。
import fs from 'node:fs';
import path from 'node:path';
import { foldScenes } from './bank.mjs';

export const SHEET_FILE = 'sheet.json';
export const CHAR_ID_RE = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
// 不能出现在 attireFixed 里的槽位：姿势由 postureFixed 管，其余不是衣饰
export const NON_ATTIRE_SLOTS = ['pose', 'fx', 'crowd', 'camera', 'light', 'vignette', 'environment', 'staging', 'composition', 'narrative'];

export function parseSheet(text, label = SHEET_FILE) {
  let sheet;
  try { sheet = JSON.parse(text); } catch (e) { throw new Error(`${label} 不是合法 JSON：${e.message}`); }
  if (!sheet || typeof sheet !== 'object' || Array.isArray(sheet)) throw new Error(`${label} 须是 JSON 对象`);
  return sheet;
}
export const readSheet = file => parseSheet(fs.readFileSync(file, 'utf8'), file);

// 气质别名折叠：规范值原样；别名与同义词折成规范值；都不认得返回 null
export function foldVibe(v, facets) {
  const d = facets?.dimensions?.vibe || {};
  if ((d.values || []).includes(v)) return v;
  return (d.aliases || {})[v] || (d.synonyms || {})[v] || null;
}

// 按 schema/sheet.schema.json 与词表校验一份档案。bank 用来核对 blockId／heldBlockId 与槽位；bid／cid 用来核对归属。
// 返回 { errors, warnings }；错误＝不能拿去出配方，警告＝能用但要人看一眼。
export function validateSheet(sheet, { schema, facets, bank, bid, cid } = {}) {
  const errors = [], warnings = [];
  const E = (p, m) => errors.push(`${p}：${m}`);
  const W = (p, m) => warnings.push(`${p}：${m}`);
  const dim = facets?.dimensions || {};
  const has = (list, v) => Array.isArray(list) && list.includes(v);
  const isStr = v => typeof v === 'string' && v.trim() !== '';
  // 词表取值：多数维度是 { values }，appearance 下的子维度（hairColor／build…）直接是数组
  const valuesOf = name => Array.isArray(dim[name]) ? dim[name] : (dim[name]?.values || (Array.isArray(dim.appearance?.[name]) ? dim.appearance[name] : []));
  const vocab = (p, v, name) => {
    const values = valuesOf(name);
    if (!has(values, v)) E(p, `词表越值：${v}（${name}：${values.join(' / ')}）`);
  };
  const unknownKeys = (p, obj, allowed) => { for (const k of Object.keys(obj || {})) if (!allowed.includes(k)) W(p ? `${p}.${k}` : k, '骨架里没有定义的字段（不影响使用）'); };
  const checkFact = (p, f) => {
    if (!has(schema?.confidenceValues, f.confidence)) { E(`${p}.confidence`, `须为 stated／inferred：${f.confidence}`); return; }
    if (f.confidence === 'stated' && !isStr(f.evidence)) E(`${p}.evidence`, 'stated（原文直写）必须附章节出处');
    if (f.confidence === 'inferred' && !isStr(f.basis)) E(`${p}.basis`, 'inferred（按惯例推定）必须附推定依据');
  };
  const strFields = (p, obj, names) => { for (const k of names) if (obj[k] !== undefined && !isStr(obj[k])) E(`${p}.${k}`, `须为非空字符串：${JSON.stringify(obj[k])}`); };
  // 会拼进提示词的开放文本（发式、发饰、容貌、身份注记、固定句、场景、姿势四轴）：必须是中文短语，不是蛇形标签——标签没有词表可翻译，拼不进中文句
  const openText = (p, obj, names) => {
    for (const k of names) if (obj[k] !== undefined) {
      if (!isStr(obj[k])) E(`${p}.${k}`, `须为非空字符串：${JSON.stringify(obj[k])}`);
      else if (!/[\u4e00-\u9fff]/.test(obj[k])) E(`${p}.${k}`, `开放文本要写成中文短语（会原样拼进提示词），不是标签：${obj[k]}`);
    }
  };

  for (const k of schema?.required || []) if (sheet[k] === undefined) E(k, '必填字段缺失');
  unknownKeys('', sheet, schema?.keyOrder || []);
  if (!isStr(sheet.id) || !CHAR_ID_RE.test(sheet.id)) E('id', `须为纯 ASCII 小写的人物 id：${sheet.id}`);
  if (cid && sheet.id !== cid) E('id', `与目录名不一致：${sheet.id} ≠ ${cid}`);
  const books = (dim.book?.values || []).filter(b => !String(b).startsWith('shared_'));
  if (!has(books, sheet.book)) E('book', `词表越值：${sheet.book}（须是一本具体的书：${books.join(' / ')}）`);
  if (bid && sheet.book !== bid) E('book', `与所属书目不一致：${sheet.book} ≠ ${bid}`);
  vocab('gender', sheet.gender, 'gender');
  vocab('ageStage', sheet.ageStage, 'ageStage');
  if (sheet.vibes !== undefined) {
    if (!Array.isArray(sheet.vibes)) E('vibes', '须为数组');
    else for (const v of sheet.vibes) if (!foldVibe(v, facets)) E('vibes', `词表越值：${v}（vibe：${(dim.vibe?.values || []).join(' / ')}，别名见词表）`);
  }
  if (sheet.exposureCap !== undefined) vocab('exposureCap', sheet.exposureCap, 'exposure');
  if (sheet.notes !== undefined && !isStr(sheet.notes)) E('notes', '须为非空字符串');

  if (sheet.appearance !== undefined) {
    if (typeof sheet.appearance !== 'object' || Array.isArray(sheet.appearance)) E('appearance', '须为对象');
    else {
      const a = sheet.appearance;
      unknownKeys('appearance', a, schema?.appearanceFields?.optional || []);
      if (a.hair !== undefined) {
        if (typeof a.hair !== 'object' || Array.isArray(a.hair)) E('appearance.hair', '须为对象');
        else {
          unknownKeys('appearance.hair', a.hair, schema?.appearanceFields?.hairFields?.optional || []);
          if (a.hair.color !== undefined) vocab('appearance.hair.color', a.hair.color, 'hairColor');
          if (a.hair.length !== undefined) vocab('appearance.hair.length', a.hair.length, 'hairLength');
          openText('appearance.hair', a.hair, ['style', 'ornament']);
        }
      }
      if (a.eyes !== undefined) vocab('appearance.eyes', a.eyes, 'eyeColor');
      if (a.skin !== undefined) vocab('appearance.skin', a.skin, 'skin');
      if (a.build !== undefined) vocab('appearance.build', a.build, 'build');
      openText('appearance', a, ['face', 'makeup']);
    }
  }

  if (sheet.identity !== undefined) {
    if (typeof sheet.identity !== 'object' || Array.isArray(sheet.identity)) E('identity', '须为对象');
    else {
      const i = sheet.identity;
      if (!Object.keys(i).length) W('identity', '没有任何身份事实：引擎按 commoner 取严（高档料子与限档纹样不配）');
      unknownKeys('identity', i, schema?.identityFields?.optional || []);
      openText('identity', i, ['faction', 'rank', 'role']);
      strFields('identity', i, ['tierEvidence']);
      if (i.tier !== undefined) vocab('identity.tier', i.tier, 'statusTier');
      else W('identity.tier', '没填身份档：引擎按 commoner 取严（高档料子与限档纹样不配），要放开就补上');
      if (i.wealth !== undefined) vocab('identity.wealth', i.wealth, 'wealth');
      if (i.realm !== undefined) {
        if (typeof i.realm !== 'object' || Array.isArray(i.realm)) E('identity.realm', '须为对象 { system, value }');
        else {
          unknownKeys('identity.realm', i.realm, ['system', 'value']);
          strFields('identity.realm', i.realm, ['system', 'value']);
          if (isStr(i.realm.system) && !has(books, i.realm.system)) E('identity.realm.system', `词表越值：${i.realm.system}（须是一本具体的书）`);
        }
      }
      if (i.zeroDescription !== undefined && typeof i.zeroDescription !== 'boolean') E('identity.zeroDescription', '须为 true／false');
      if (i.zeroDescription === true && i.zeroDescriptionScope === undefined) E('identity.zeroDescriptionScope', 'zeroDescription 为 true 时必须列出范围（fabric／motif 至少一项）');
      if (i.zeroDescriptionScope !== undefined) {
        const allowed = schema?.identityFields?.zeroDescriptionScopes || ['fabric', 'motif'];
        const scopes = i.zeroDescriptionScope;
        if (i.zeroDescription !== true) W('identity.zeroDescriptionScope', 'zeroDescription 不是 true，这个范围不起作用');
        else if (!Array.isArray(scopes) || !scopes.length) E('identity.zeroDescriptionScope', 'zeroDescription 为 true 时必须列出范围（fabric／motif 至少一项）');
        else {
          for (const s of scopes) if (!allowed.includes(s)) E('identity.zeroDescriptionScope', `取值只能是 ${allowed.join(' / ')}：${s}`);
          // 原文写明了的料子／纹样是固定项，不能再标「没写」
          if (Array.isArray(sheet.attireFixed)) for (const s of scopes) {
            if (sheet.attireFixed.some(f => f && f.slot === s)) E('identity.zeroDescriptionScope', `标了 ${s}「原著没写」，attireFixed 里却又固定了 ${s} 槽，两处矛盾`);
          }
        }
      }
      if (i.signatureItems !== undefined && !(Array.isArray(i.signatureItems) && i.signatureItems.every(isStr))) E('identity.signatureItems', '须为字符串数组');
    }
  } else W('identity', '没有身份事实：引擎按 commoner 取严（高档料子与限档纹样不配）');

  const slots = Object.keys(bank?.files || {});
  if (sheet.attireFixed !== undefined) {
    if (!Array.isArray(sheet.attireFixed)) E('attireFixed', '须为数组');
    else sheet.attireFixed.forEach((f, n) => {
      const p = `attireFixed[${n}]`;
      const spec = schema?.attireFixedFields || { required: [], optional: [] };
      for (const k of spec.required) if (f[k] === undefined) E(`${p}.${k}`, '必填字段缺失');
      unknownKeys(p, f, [...spec.required, ...spec.optional]);
      if (!has(slots, f.slot)) E(`${p}.slot`, `不是积木库的槽位：${f.slot}（现有：${slots.join(' ')}）`);
      else if (NON_ATTIRE_SLOTS.includes(f.slot)) E(`${p}.slot`, `${f.slot} 不是衣饰槽位，不能写在 attireFixed 里`);
      if (f.blockId !== undefined) {
        const it = bank?.byId?.get(f.blockId);
        if (!it) E(`${p}.blockId`, `积木不存在：${f.blockId}`);
        else if (it.slot !== f.slot) E(`${p}.blockId`, `积木 ${f.blockId} 在 ${it.slot} 槽，与 slot=${f.slot} 不符`);
      } else if (!isStr(f.type)) E(`${p}.type`, '没有 blockId 时必须写 type（开放文本）');
      openText(p, f, ['type', 'color', 'pattern', 'trim']);
      strFields(p, f, ['stage', 'note']);
      checkFact(p, f);
    });
  }

  if (sheet.sceneFixed !== undefined) {
    if (!Array.isArray(sheet.sceneFixed) || !sheet.sceneFixed.length) E('sceneFixed', '须为非空数组');
    else sheet.sceneFixed.forEach((f, n) => {
      const p = `sceneFixed[${n}]`;
      const spec = schema?.sceneFixedFields || { required: [], optional: [] };
      for (const k of spec.required) if (f[k] === undefined) E(`${p}.${k}`, '必填字段缺失');
      unknownKeys(p, f, [...spec.required, ...spec.optional]);
      if (f.sceneKey !== undefined && !foldScenes([f.sceneKey], facets).length) E(`${p}.sceneKey`, `词表越值：${f.sceneKey}（scene：${(dim.scene?.values || []).join(' / ')}）`);
      if (f.climate !== undefined) vocab(`${p}.climate`, f.climate, 'climate');
      if (f.season !== undefined) vocab(`${p}.season`, f.season, 'season');
      openText(p, f, ['name', 'place', 'action']);
      strFields(p, f, ['stage', 'note']);
      checkFact(p, f);
    });
  }

  if (sheet.postureFixed !== undefined) {
    if (typeof sheet.postureFixed !== 'object' || Array.isArray(sheet.postureFixed)) E('postureFixed', '须为对象');
    else {
      const f = sheet.postureFixed;
      const spec = schema?.postureFixedFields || { required: [], optional: [] };
      for (const k of spec.required) if (f[k] === undefined) E(`postureFixed.${k}`, '必填字段缺失');
      unknownKeys('postureFixed', f, [...spec.required, ...spec.optional]);
      // 四轴须为字符串；held 没有持物时写空串，其余三轴非空；写了的都要是中文短语（拼进提示词）
      for (const k of schema?.postureAxes || []) {
        if (f[k] === undefined) continue;
        if (!(k === 'held' ? typeof f[k] === 'string' : isStr(f[k]))) E(`postureFixed.${k}`, k === 'held' ? '须为字符串（没有持物写空串）' : '须为非空字符串');
        else if (f[k] !== '' && !/[\u4e00-\u9fff]/.test(f[k])) E(`postureFixed.${k}`, `开放文本要写成中文短语（会原样拼进提示词），不是标签：${f[k]}`);
      }
      if (f.heldBlockId !== undefined && !bank?.byId?.has(f.heldBlockId)) E('postureFixed.heldBlockId', `积木不存在：${f.heldBlockId}`);
      checkFact('postureFixed', f);
    }
  }
  return { errors, warnings };
}

// 档案 → 引擎的 context（设计稿 5.2 的输入）。opts.scene／opts.stage 不给时，场景取 sceneFixed 的 sceneKey，阶段取第一个带 stage 标签的；
// 都没有就返回 null，由调用方报错或让用户用参数指定。climate／season：档案覆盖 > 路由里该场景的默认值 > temperate／any（给 warning）。
export function sheetContext(sheet, { bank, routing, scene, stage } = {}) {
  const facets = bank?.facets, dim = facets?.dimensions || {};
  const warnings = [];
  const attire = Array.isArray(sheet.attireFixed) ? sheet.attireFixed : [];
  const scenesF = Array.isArray(sheet.sceneFixed) ? sheet.sceneFixed : [];
  const stages = [...new Set([...attire, ...scenesF].map(f => f.stage).filter(Boolean))];
  const useStage = stage || stages[0] || null;
  if (!stage && stages.length > 1) warnings.push(`档案有 ${stages.length} 个阶段（${stages.join('、')}），没指定 stage，按第一个「${useStage}」出`);
  const inStage = f => !f.stage || f.stage === useStage;
  const attireSel = attire.filter(inStage), scenesSel = scenesF.filter(inStage);

  const sceneWanted = scene ? foldScenes([scene], facets)[0] : null;
  const sceneEntry = (sceneWanted ? scenesSel.find(f => foldScenes([f.sceneKey], facets)[0] === sceneWanted) : null) || scenesSel[0] || null;
  const sceneKey = sceneWanted || (sceneEntry ? foldScenes([sceneEntry.sceneKey], facets)[0] : null) || null;
  const sceneCfg = sceneKey ? routing?.scenes?.[sceneKey] : null;
  const climate = sceneEntry?.climate || sceneCfg?.climate || 'temperate';
  if (!sceneEntry?.climate && !sceneCfg?.climate) warnings.push('场景没有气候默认值，按 temperate 处理');
  // 路由里的季节是「适用季节」数组；只有一个就是它，多个（四季）等于不限
  const defaultSeason = Array.isArray(sceneCfg?.season) ? (sceneCfg.season.length === 1 ? sceneCfg.season[0] : 'any') : sceneCfg?.season;
  const season = sceneEntry?.season || defaultSeason || 'any';
  const tier = sceneKey ? routing?.sceneOccasion?.tiers?.[sceneKey] : undefined;
  // bookWorlds 的书表在 .books 下；worldTags 是本书放行的积木 worlds 标签（西幻三书分时代，东方书缺省放行全部 eastern_*）
  const bw = routing?.bookWorlds?.books?.[sheet.book] || null;
  const world = bw?.world || null;
  const styleRef = bw?.styleRef || routing?.bookWorlds?.worldDefaults?.[world]?.defaultStyleRef || null;
  const rank = dim.statusTier?.rank || {};
  const idn = sheet.identity || {};
  // 身份档折成 0–3：n/a 不设闸（null）；没填按 commoner(0) 取严，并留给引擎提示
  const tierRank = idn.tier === 'n/a' ? null : (rank[idn.tier] ?? 0);
  const zero = idn.zeroDescription === true;
  return {
    id: sheet.id, book: sheet.book, world, worldTags: bw?.worldTags || null, styleRef,
    bookTitle: bw?.title || null, realmGate: routing?.realmDressGate?.books?.[sheet.book]?.gate === true,
    gender: sheet.gender, ageStage: sheet.ageStage,
    vibes: (sheet.vibes || []).map(v => foldVibe(v, facets)).filter(Boolean),
    exposureCap: sheet.exposureCap || null,
    scene: sceneKey, sceneFixed: sceneEntry, climate, season,
    occasion: Number.isInteger(tier) ? { min: tier, max: tier } : null,
    stage: useStage,
    identity: {
      faction: idn.faction || null, rank: idn.rank || null, role: idn.role || null,
      realm: idn.realm && typeof idn.realm === 'object' ? idn.realm : null,
      tier: idn.tier || null, tierRank, tierMissing: idn.tier === undefined,
      tierEvidence: idn.tierEvidence || null,
      wealth: idn.wealth || null, signatureItems: idn.signatureItems || [],
      zeroDescription: zero, zeroScope: zero ? (idn.zeroDescriptionScope || []) : [],
    },
    appearance: sheet.appearance || {},
    attireFixed: attireSel, postureFixed: sheet.postureFixed || null, notes: sheet.notes || null,
    warnings,
  };
}
