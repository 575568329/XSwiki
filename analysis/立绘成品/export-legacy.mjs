#!/usr/bin/env node
// 新库 → 旧格式导出（2026-12-04 设计稿第十四节）：与旧布局同名同构的 10 个文件，不覆盖现行文件。
// 映射规则：verified ↔ status（true→verified、candidate/suspect/retired→verified:false，决策 2/11）；
// level/identity/bodyFocus/conflicts/quotaPerBatch 等存量字段原名原值直出；条目顺序按 legacyGroups 登记还原；
// 场景键直出规范键（现行 pick 自带 sceneAliases 幂等归一）；文件头/redLines/slots/vocab 从登记段回吐。
// 用法：export-legacy.mjs [--bank <dir>] [--out <dir>]；默认导出到 _tmp/work/legacy-export/
// 退出码：0 成功；1 数据错误；2 用法错误；3 环境错误。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadBank } from './lib/bank.mjs';

const USAGE = '用法：node export-legacy.mjs [--bank <dir>] [--out <dir>]';
const THIS_FILE = fileURLToPath(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..', '..');
const DEFAULT_OUT = path.join(ROOT, '_tmp', 'work', 'legacy-export');   // 导出产物是生成物，不进 git

// ---------- 旧格式序列化（与现行 10 文件逐字节同构；移植自原 ser-bank 探针并经逐字节还原验证） ----------
const serCompact = v => {
  if (Array.isArray(v)) return '[' + v.map(serCompact).join(', ') + ']';
  if (v && typeof v === 'object') return '{ ' + Object.entries(v).map(([k, x]) => JSON.stringify(k) + ': ' + serCompact(x)).join(', ') + ' }';
  return JSON.stringify(v);
};
const isEntryArr = a => Array.isArray(a) && a.length && a[0] && typeof a[0] === 'object' && !Array.isArray(a[0]) && 'id' in a[0];
const isPrim = x => x === null || ['string', 'number', 'boolean'].includes(typeof x);
// profile A：除 scene-routing 外的 9 个文件（紧凑条目一行一条＋长句数组一行一条）
function serA(v, indent, compactEntries) {
  const pad = ' '.repeat(indent + 2);
  if (Array.isArray(v)) {
    if (!v.length) return '[]';
    if (isEntryArr(v)) {
      if (compactEntries) return '[\n' + v.map(x => pad + serCompact(x)).join(',\n') + '\n' + ' '.repeat(indent) + ']';
      return '[\n' + v.map(x => pad + serA(x, indent + 2, false)).join(',\n') + '\n' + ' '.repeat(indent) + ']';
    }
    if (v.some(x => x && typeof x === 'object')) {
      if (v.every(x => x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).length <= 4)) return '[\n' + v.map(x => pad + serCompact(x)).join(',\n') + '\n' + ' '.repeat(indent) + ']';
      return '[\n' + v.map(x => pad + serA(x, indent + 2, false)).join(',\n') + '\n' + ' '.repeat(indent) + ']';
    }
    if (v.some(x => String(x).length > 40)) return '[\n' + v.map(x => pad + JSON.stringify(x)).join(',\n') + '\n' + ' '.repeat(indent) + ']';   // 说明性长句数组：一句一行
    return '[' + v.map(x => JSON.stringify(x)).join(', ') + ']';
  }
  if (v && typeof v === 'object') {
    const keys = Object.keys(v);
    if (!keys.length) return '{}';
    return '{\n' + keys.map(k => pad + JSON.stringify(k) + ': ' + serA(v[k], indent + 2, compactEntries)).join(',\n') + '\n' + ' '.repeat(indent) + '}';
  }
  return JSON.stringify(v);
}
// profile B：scene-routing 专用（条目数组逐条多行；基元数组一律行内；crowdStaging/worldDefaults/books 的
// 小标量对象行内；vibeAliases 按目标值分组一行一组、vibeSynonyms 一行收全——均按现行文件原排版）
function serB(v, indent, parentKey) {
  const pad = ' '.repeat(indent + 2);
  if (Array.isArray(v)) {
    if (!v.length) return '[]';
    if (isEntryArr(v)) return '[\n' + v.map(x => pad + serB(x, indent + 2, null)).join(',\n') + '\n' + ' '.repeat(indent) + ']';
    if (v.some(x => x && typeof x === 'object')) {
      if (v.every(x => x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).length <= 4)) return '[\n' + v.map(x => pad + serCompact(x)).join(',\n') + '\n' + ' '.repeat(indent) + ']';
      return '[\n' + v.map(x => pad + serB(x, indent + 2, null)).join(',\n') + '\n' + ' '.repeat(indent) + ']';
    }
    return '[' + v.map(x => JSON.stringify(x)).join(', ') + ']';
  }
  if (v && typeof v === 'object') {
    const keys = Object.keys(v);
    if (!keys.length) return '{}';
    if (parentKey === 'vibeAliases' || parentKey === 'vibeSynonyms') {   // 词表别名：按现行文件排版
      const pairs = keys.map(k => [k, v[k]]);
      const line = pairs => pairs.map(([k, x]) => `${JSON.stringify(k)}: ${JSON.stringify(x)}`).join(', ');
      if (parentKey === 'vibeSynonyms') return '{\n' + pad + line(pairs) + '\n' + ' '.repeat(indent) + '}';
      const groups = [];
      for (const [k, x] of pairs) {
        const g = groups.at(-1);
        if (g && g.value === x) g.items.push(k);
        else groups.push({ value: x, items: [k] });
      }
      return '{\n' + groups.map((g, i) => pad + line(g.items.map(k => [k, g.value])) + (i < groups.length - 1 ? ',' : '')).join('\n') + '\n' + ' '.repeat(indent) + '}';
    }
    const inlineOk = (keys.length <= 3 && Object.values(v).every(isPrim)) && (parentKey === 'crowdStaging' || parentKey === 'worldDefaults' || parentKey === 'books');
    if (inlineOk) return '{ ' + keys.map(k => JSON.stringify(k) + ': ' + serCompact(v[k])).join(', ') + ' }';
    return '{\n' + keys.map(k => pad + JSON.stringify(k) + ': ' + serB(v[k], indent + 2, k)).join(',\n') + '\n' + ' '.repeat(indent) + '}';
  }
  return JSON.stringify(v);
}
const serializeLegacy = (data, file) => (file === 'scene-routing.json' ? serB(data, 0, null) : serA(data, 0, ['female-attire.json', 'hair-accessories.json', 'male-attire.json'].includes(file))) + '\n';
export { serializeLegacy };

// ---------- 每个旧分组的字段模板（条目内键序＝现行文件实际键序，可选字段按模板位置插回） ----------
const CROWD_KEYS = ['id', 'name', 'zh', 'en', 'worlds', 'scenes', 'separationRule', 'verified', 'identity'];
const FX_KEYS = ['id', 'name', 'element', 'zh', 'en', 'styleChannel', 'antiCG', 'scenes', 'verified', 'worlds', 'needsType', 'identity'];
const POSE_KEYS = ['id', 'name', 'poseClass', 'facing', 'gender', 'vibes', 'scenes', 'bodyFocus', 'zh', 'highKick', 'flexibility', 'en', 'verified', 'kind', 'handUse', 'left', 'right', 'held', 'needsSleeves', 'worlds'];
const WEAPON_KEYS = ['id', 'name', 'zh', 'en', 'worlds', 'grip', 'safetyNote', 'scenes', 'verified', 'hand', 'type', 'gripText', 'handsFree', 'element'];
// 每个旧分组回吐哪些字段（tests/bank.test.mjs 的 round-trip 也读它：改了账却不现差异的条目，只有改的字段全不在这一组的回吐表里才算对账）
export const GROUP_FIELDS = {
  camera_angles: ['id', 'name', 'zh', 'en', 'usage', 'scenes', 'worlds', 'styleChannel'],
  lighting_sculpt: ['id', 'name', 'zh', 'en', 'usage', 'scenes', 'worlds', 'books', 'verified', 'styleChannel', 'binds'],
  vignette_margins: ['id', 'name', 'zh', 'en', 'usage', 'scenes', 'verified', 'styleChannel', 'worlds'],
  duel_standoff: CROWD_KEYS, group_battle: CROWD_KEYS, escort_arrival: CROWD_KEYS, court_daily: CROWD_KEYS,
  eastern_ink_fx: FX_KEYS, western_engraving_fx: FX_KEYS, dynamic_atmosphere: FX_KEYS,
  // fabrics 补 worlds（2026-12-04 时代闸整改）：旧文件面料条目本无 worlds 键，"any" 仍按既有规则省键，
  // 改标成具体世界的条目（fb_victorian_lace 等）worlds 才随导出可见，round-trip 才能逐条对出来。
  fabrics: ['id', 'name', 'en', 'worlds', 'texture', 'books', 'note'],
  // motifs 的 identity（2026-12-05 登记归属词条）：旧文件纹样条目本无 identity 键，没有的仍省键；登记了的原名原值直出，
  // 旧入口读到它就按身份词条闸放行，round-trip 也能把改过账的纹样逐条对出来
  motifs: ['id', 'name', 'en', 'books', 'note', 'identity'],
  silhouettes: ['id', 'name', 'zh', 'en', 'worlds', 'scenes', 'vibes', 'bodyFocus', 'level', 'quotaPerBatch', 'books', 'verified', 'family', 'identity'],
  necklines_back: ['id', 'name', 'zh', 'en', 'worlds', 'scenes', 'vibes', 'bodyFocus', 'level', 'conflicts', 'books', 'verified', 'families', 'identity'],
  sleeves_layers: ['id', 'name', 'zh', 'en', 'worlds', 'scenes', 'vibes', 'bodyFocus', 'level', 'conflicts', 'books', 'verified', 'families', 'bareArm', 'identity'],
  hems_legs: ['id', 'name', 'zh', 'en', 'worlds', 'scenes', 'vibes', 'bodyFocus', 'level', 'conflicts', 'quotaPerBatch', 'books', 'verified', 'families', 'identity'],
  female_hair: ['id', 'name', 'zh', 'en', 'worlds', 'scenes', 'vibes', 'bodyFocus', 'books', 'verified', 'identity'],
  male_hair: ['id', 'name', 'zh', 'en', 'worlds', 'scenes', 'vibes', 'bodyFocus', 'books', 'verified', 'identity'],
  head_face_marks: ['id', 'name', 'zh', 'en', 'worlds', 'scenes', 'vibes', 'bodyFocus', 'quotaPerBatch', 'books', 'verified', 'identity'],
  waist_footwear: ['id', 'name', 'zh', 'en', 'worlds', 'scenes', 'vibes', 'bodyFocus', 'books', 'verified'],
  robes_literati: ['id', 'name', 'zh', 'en', 'worlds', 'scenes', 'vibes', 'roleTypes', 'level', 'books', 'verified', 'family', 'identity'],
  armor_martial: ['id', 'name', 'zh', 'en', 'worlds', 'scenes', 'vibes', 'roleTypes', 'level', 'books', 'verified', 'family', 'identity'],
  western_attire: ['id', 'name', 'zh', 'en', 'worlds', 'scenes', 'vibes', 'roleTypes', 'level', 'books', 'verified', 'family', 'identity'],
  body_bearing: ['id', 'name', 'zh', 'en', 'worlds', 'scenes', 'vibes', 'roleTypes', 'level', 'books', 'verified', 'identity'],
  combat_melee: POSE_KEYS, combat_spell_aerial: POSE_KEYS, agile_martial_female: POSE_KEYS, standoff_presence: POSE_KEYS, leisure_alluring: POSE_KEYS,
  eastern_cold_weapons: WEAPON_KEYS, xianxia_artifacts: WEAPON_KEYS, western_weapons: WEAPON_KEYS,
  holding_safety_rules: ['id', 'name', 'zh', 'en', 'worlds', 'grip', 'safetyNote', 'scenes', 'verified'],
};
// 模板键 → 取值来源（默认 attrs 同名回吐；facets 类单列）
const FACET_KEYS = new Set(['worlds', 'scenes', 'vibes', 'books', 'roleTypes', 'gender', 'level', 'family', 'families']);
// 一个改动字段（台账 edit 事件的 fields 写法，如 facets.books、attrs.covers、zh）落在旧条目的哪些键上；空数组＝旧格式不回吐这个字段
export function legacyKeysOf(field) {
  const [top, sub] = String(field).split('.');
  if (top === 'facets') return FACET_KEYS.has(sub) ? (sub === 'families' ? ['families', 'family'] : [sub]) : [];
  if (top === 'attrs') return [sub];
  return ['id', 'name', 'zh', 'en', 'note'].includes(top) ? [top] : top === 'status' ? ['verified'] : [];
}
const FROM_NOTE = new Set(['usage', 'note']);   // 相机三组的 usage 与面料组的 note 都存在新库顶层 note

// ---------- 条目回吐：新骨架 → 旧条目（按模板键序，缺的字段整键省略） ----------
function legacyItem(it, group, omitVerified) {
  const out = {};
  for (const k of GROUP_FIELDS[group] || []) {
    let v;
    if (k === 'id' || k === 'name' || k === 'zh' || k === 'en') v = it[k];
    else if (k === 'verified') {
      if (omitVerified.has(it.id)) continue;                          // 旧文件本无 verified 键：省键
      v = it.status === 'verified';
    } else if (FACET_KEYS.has(k)) {
      if (k === 'family') v = it.facets?.families?.length === 1 ? it.facets.families[0] : undefined;
      else if (k === 'families') v = it.facets?.families;
      else v = it.facets?.[k];
      if ((k === 'worlds' || k === 'scenes') && Array.isArray(v) && v.length === 1 && v[0] === 'any') v = undefined;   // ["any"]＝旧文件无此键
    } else if (FROM_NOTE.has(k)) v = it.note;
    else if (k === 'kind') v = it.attrs?.kind;                        // 仅 pose 模板含 kind（存量姿势类别原值）
    else v = it.attrs?.[k];
    if (v !== undefined) out[k] = v;
  }
  return out;
}

// ---------- 分组重组：segments（file/start/count＋拆槽原索引）→ 原顺序数组 ----------
function rebuildGroup(bank, groupsReg, legacyFile, group) {
  const segs = groupsReg[legacyFile][group];
  const pairs = [];
  for (const seg of segs) {
    const src = seg.file === 'rules/compatibility.json' ? bank.compatibility.globalConflicts
      : bank.files[seg.file.replace(/^blocks\/|\.json$/g, '')]?.items;
    if (!src) throw new Error(`legacyGroups.${legacyFile}.${group} 指向不存在的文件 ${seg.file}`);
    for (let k = 0; k < seg.count; k++) pairs.push([seg.indices ? seg.indices[k] : k, src[seg.start + k]]);
  }
  pairs.sort((a, b) => a[0] - b[0]);
  if (pairs.some((p, i) => p[0] !== i)) throw new Error(`legacyGroups.${legacyFile}.${group} 原索引不连续`);
  return pairs.map(p => p[1]);
}

// ---------- scene-routing 重组 ----------
function rebuildSceneRouting(bank) {
  const compat = bank.compatibility;
  const lh = compat.legacyHeaders['scene-routing.json'];
  const out = { ...lh.prefix };
  out.tierScale = bank.routing.tierScale;
  out.scenes = Object.fromEntries(Object.entries(bank.routing.scenes).map(([k, v]) => {
    const { climate, season, ...rest } = v;    // 导出时剔除新增的默认 climate/season 键
    return [k, rest];
  }));
  out.globalConflicts = compat.globalConflicts;
  const sh = lh.subHeaders;
  out.compatibilityRules = { version: sh.compatibilityRules.version, note: sh.compatibilityRules.note, focusBudget: compat.focusBudget, batchQuota: compat.batchQuota, styleFamilies: compat.styleFamilies, textConflictPairs: compat.textConflictPairs };
  out.vocab = { version: sh.vocab.version, note: sh.vocab.note, sceneAliases: bank.facets.dimensions.scene.aliases, vibeAliases: bank.facets.dimensions.vibe.aliases, vibeSynonyms: bank.facets.dimensions.vibe.synonyms, worldAliases: bank.facets.dimensions.world.aliases };
  out.slots = lh.slots;
  out.bookWorlds = bank.routing.bookWorlds;
  return out;
}

// ---------- 各旧文件的组装顺序 ----------
const FILE_GROUPS = {
  'camera-lighting.json': ['camera_angles', 'lighting_sculpt', 'vignette_margins'],
  'crowd-staging.json': ['duel_standoff', 'group_battle', 'escort_arrival', 'court_daily'],
  'fabrics-motifs.json': ['fabrics', 'motifs'],
  'female-attire.json': ['silhouettes', 'necklines_back', 'sleeves_layers', 'hems_legs'],
  'hair-accessories.json': ['female_hair', 'male_hair', 'head_face_marks', 'waist_footwear'],
  'male-attire.json': ['robes_literati', 'armor_martial', 'western_attire', 'body_bearing'],
  'poses-combat.json': ['combat_melee', 'combat_spell_aerial', 'agile_martial_female', 'standoff_presence', 'leisure_alluring'],
  'spell-fx.json': ['eastern_ink_fx', 'western_engraving_fx', 'dynamic_atmosphere'],
  'weapons-artifacts.json': ['eastern_cold_weapons', 'xianxia_artifacts', 'western_weapons', 'holding_safety_rules'],
};

export function exportLegacy(bankDir, outDir) {
  const bank = loadBank(bankDir);
  const compat = bank.compatibility;
  const groupsReg = compat.legacyGroups;
  const files = {};
  for (const [file, groups] of Object.entries(FILE_GROUPS)) {
    const lh = compat.legacyHeaders[file];
    const omitByGroup = new Map(Object.entries(lh.verifiedOmit || {}).map(([g, ids]) => [g, new Set(ids)]));
    const out = { ...lh.prefix };
    if (file === 'fabrics-motifs.json') out.usageRules = compat.usageRules;   // 面料使用规则随 compatibility 登记
    for (const g of groups) {
      const arr = rebuildGroup(bank, groupsReg, file, g).map(it => legacyItem(it, g, omitByGroup.get(g) || new Set()));
      out[g] = arr;
    }
    if (file === 'fabrics-motifs.json') out.palettes_by_book = bank.routing.palettesByBook;
    files[file] = out;
  }
  files['scene-routing.json'] = rebuildSceneRouting(bank);
  // sanity：条数与登记一致
  for (const [file, groups] of Object.entries(FILE_GROUPS)) {
    for (const g of groups) {
      const expect = groupsReg[file][g].reduce((n, s) => n + s.count, 0);
      if (files[file][g].length !== expect) throw new Error(`${file}#${g} 导出条数 ${files[file][g].length} ≠ 登记 ${expect}`);
    }
  }
  // 迁移后新增、旧格式回吐表（legacyGroups）里没登记的积木：导不出来是有意的（冻结的旧抽取器不认识它们），
  // 但要报出来，别让人对着旧文件以为库小了（2026-12-05 第一件潮流候选件入库时补）
  const byFile = Object.fromEntries(Object.values(bank.files).map(fd => [path.basename(fd.file), fd.items]));
  const covered = new Set();
  for (const [file, groups] of Object.entries(FILE_GROUPS)) for (const g of groups) for (const seg of groupsReg[file][g]) {
    const src = byFile[path.basename(seg.file)] || [];
    for (let k = 0; k < seg.count; k++) covered.add(src[seg.start + k]?.id);
  }
  const notExported = [...bank.byId.keys()].filter(id => !bank.templates.has(id) && !covered.has(id));
  return { bank, files, notExported };
}

function main(argv) {
  const bankArg = argv.includes('--bank');
  const outArg = argv.includes('--out');
  const rest = argv.filter(a => a !== '--bank' && a !== '--out' && argv[argv.indexOf(a) - 1] !== '--bank' && argv[argv.indexOf(a) - 1] !== '--out');
  if (rest.length) { console.error('U: ' + USAGE); return 2; }
  const bankDir = bankArg ? path.resolve(argv[argv.indexOf('--bank') + 1]) : undefined;
  const outDir = outArg ? path.resolve(argv[argv.indexOf('--out') + 1]) : DEFAULT_OUT;
  if (bankDir !== undefined && !fs.existsSync(bankDir)) { console.error(`E: 库目录不存在：${bankDir}`); return 3; }
  if (fs.existsSync(outDir) && fs.readdirSync(outDir).length) { console.error(`E: output dir not empty：${outDir}（防覆盖，先清空或换目录）`); return 1; }
  let files, notExported;
  try {
    ({ files, notExported } = exportLegacy(bankDir, outDir));
  } catch (e) {
    console.error(`E: ${e.message}`); return 1;
  }
  if (notExported.length) console.log(`旧格式不回吐的积木 ${notExported.length} 条（迁移后新增，回吐表里没登记；旧抽取器不认识它们）：${notExported.join('、')}`);
  fs.mkdirSync(outDir, { recursive: true });
  for (const [file, data] of Object.entries(files)) {
    const text = serializeLegacy(data, file);
    fs.writeFileSync(path.join(outDir, file), text, 'utf8');
    JSON.parse(text);   // 导出产物必须可解析
    console.log(`✓ ${file}（${Buffer.byteLength(text)} 字节，${text.split('\n').length - 1} 行）`);
  }
  console.log(`\n导出完成：${Object.keys(files).length} 个文件 → ${outDir}（生成物不进 git；现行文件未被触碰）`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === THIS_FILE) {
  const argv = process.argv.slice(2);
  if (argv.includes('-h') || argv.includes('--help')) { console.log(USAGE); process.exitCode = 2; }
  else process.exitCode = main(argv);
}
