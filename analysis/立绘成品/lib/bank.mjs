// 积木库共用内核（新库，2026-12-04 设计稿步 1 范围）：加载 / extends 展开 / 场景键折叠 / 索引。
// 供 validate-bank、query-bank、export-legacy 共用；拼配方与六种搭配方式在步 3/4，不在此处。
// 数据布局见 skills/dbst/prompt-bank/schema/、blocks/、rules/（设计稿第二节）。
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
export const BANK_DIR = path.join(ROOT, 'skills', 'dbst', 'prompt-bank');
const readJSON = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const readOptional = f => { try { return readJSON(f); } catch { return undefined; } };   // 旧副本可能没有的文件

// 10 个场景规范键（scene-routing 路由原键，决策 12：facets.scenes 只存这 10 个）
export const SCENES = ['battle_melee', 'battle_spell', 'battle_aerial', 'standoff', 'travel_water_wind', 'palace_court', 'sect_quiet', 'boudoir_leisure', 'western_combat', 'western_society'];
export const STATUS = ['candidate', 'verified', 'suspect', 'retired'];

// 加载新库：schema + rules + blocks（按槽位分文件）。缺文件/坏 JSON 抛错，由调用方转成退出码。
export function loadBank(bankDir = BANK_DIR) {
  const bank = {
    dir: bankDir,
    schema: readJSON(path.join(bankDir, 'schema', 'item.schema.json')),
    sheetSchema: readOptional(path.join(bankDir, 'schema', 'sheet.schema.json')),   // 人物档案骨架（步 3）；调用方缺了要自己兜底
    facets: readJSON(path.join(bankDir, 'schema', 'facets.json')),
    slots: readJSON(path.join(bankDir, 'rules', 'slots.json')),
    routing: readJSON(path.join(bankDir, 'rules', 'routing.json')),
    compatibility: readJSON(path.join(bankDir, 'rules', 'compatibility.json')),
    files: {},                                   // blocks/<slot>.json 的整文件（version/slot/note/items）
  };
  const blocksDir = path.join(bankDir, 'blocks');
  for (const f of fs.readdirSync(blocksDir)) {
    if (!f.endsWith('.json')) continue;
    const data = readJSON(path.join(blocksDir, f));
    bank.files[data.slot || f.replace(/\.json$/, '')] = { file: `blocks/${f}`, ...data };
  }
  // 索引：id → 条目（含来源文件）；模板件集合（被 extends 引用的 id）
  bank.byId = new Map();
  bank.templates = new Set();
  bank.duplicateIds = [];
  for (const [slot, fileData] of Object.entries(bank.files)) {
    for (const it of fileData.items || []) {
      if (bank.byId.has(it.id)) bank.duplicateIds.push(it.id);
      bank.byId.set(it.id, it);
    }
  }
  for (const it of bank.byId.values()) if (it.extends) bank.templates.add(it.extends);
  // 成套（设计稿第九节，一套一文件 ensembles/<id>.json）与潮流包（第十节，blocks/trend/<id>.json）：目录可缺（旧副本、沙箱副本），有就读；
  // 坏 JSON、缺 id、id 重复记进 problems，由校验器与体检报告。两份骨架旧副本可能没有，调用方缺了要自己兜底
  bank.ensembleSchema = readOptional(path.join(bankDir, 'schema', 'ensemble.schema.json'));
  bank.trendSchema = readOptional(path.join(bankDir, 'schema', 'trend.schema.json'));
  const ens = readPackDir(path.join(bankDir, 'ensembles'));
  const tr = readPackDir(path.join(bankDir, 'blocks', 'trend'));
  bank.ensembles = ens.list;
  bank.ensembleById = ens.byId;
  bank.ensembleProblems = ens.problems;
  bank.trends = tr.list;
  bank.trendById = tr.byId;
  bank.trendProblems = tr.problems;
  return bank;
}

// 读「一包一文件」的目录（成套、潮流包）：只认 .json；返回 { list, byId, problems }
function readPackDir(dir) {
  const out = { list: [], byId: new Map(), problems: [] };
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir).sort()) {
    if (!f.endsWith('.json')) continue;
    let data;
    try { data = readJSON(path.join(dir, f)); } catch (e) { out.problems.push(`${f}：JSON 解析失败（${e.message}）`); continue; }
    if (!data || typeof data.id !== 'string') { out.problems.push(`${f}：缺 id`); continue; }
    if (out.byId.has(data.id)) { out.problems.push(`${f}：id 重复（${data.id}）`); continue; }
    out.list.push({ file: f, ...data });
    out.byId.set(data.id, { file: f, ...data });
  }
  return out;
}

// 场景键折叠（决策 12 的等价口径）：原值经词表 sceneAliases 折成规范键，保序去重（首现位置）。
// 新库 facets.scenes 已是规范键，折叠幂等；与旧库 diff 时两边都过这一道再比。
export function foldScenes(values, facets) {
  const aliases = facets?.dimensions?.scene?.aliases || {};
  const canonical = facets?.dimensions?.scene?.values || SCENES;
  const out = [];
  for (const v of values || []) {
    const targets = canonical.includes(v) ? [v] : Array.isArray(aliases[v]) ? aliases[v] : aliases[v] ? [aliases[v]] : [];
    for (const t of targets) if (!out.includes(t)) out.push(t);
  }
  return out;
}

// 场合区间推导（步 2 试点第二轮，2026-12-04）：attrs.occasion 不再手打，由 facets.scenes 经
// routing.sceneOccasion.tiers 折成 1–5 档后取最小到最大。scenes 只有 any（或为空、键不在表里）时推不出，返回 null＝不限场合。
export function deriveOccasion(item, routing) {
  const table = routing?.sceneOccasion?.tiers || {};
  const tiers = (item?.facets?.scenes || []).map(s => table[s]).filter(n => Number.isInteger(n));
  return tiers.length ? { min: Math.min(...tiers), max: Math.max(...tiers) } : null;
}

// extends 展开（设计稿第十四节合并语义）：同槽位才可继承；对象深合并、数组与标量整字段覆盖；
// 必填字段不受豁免（子件必须自带）；模板件 status 必须 verified。返回 { items, errors }，errors 元素带 条目id:字段路径。
export function expandExtends(bank) {
  const errors = [];
  const merged = new Map();
  const visiting = new Set();
  const REQUIRED = bank.schema?.extendsNotInherited || ['id', 'name', 'zh', 'en', 'check', 'rev', 'status', 'provenance'];
  const deepMerge = (base, extra) => {
    const out = { ...base };
    for (const [k, v] of Object.entries(extra || {})) {
      out[k] = v && typeof v === 'object' && !Array.isArray(v) && base?.[k] && typeof base[k] === 'object' && !Array.isArray(base[k])
        ? deepMerge(base[k], v)
        : v;
    }
    return out;
  };
  const resolve = (it, chain = []) => {
    if (merged.has(it.id)) return merged.get(it.id);
    if (visiting.has(it.id)) { errors.push(`${it.id}:extends 循环继承（${[...chain, it.id].join(' → ')}）`); return it; }
    visiting.add(it.id);
    let out = it;
    if (it.extends) {
      const tpl = bank.byId.get(it.extends);
      if (!tpl) errors.push(`${it.id}:extends 引用不存在的积木 ${it.extends}`);
      else if (tpl.slot !== it.slot) errors.push(`${it.id}:extends 模板 ${it.extends} 槽位不同（${tpl.slot} ≠ ${it.slot}）`);
      else if (tpl.status !== 'verified') errors.push(`${it.id}:extends 模板 ${it.extends} status=${tpl.status}，必须是 verified 才可被继承`);
      else {
        const base = resolve(tpl, [...chain, it.id]);
        const missing = REQUIRED.filter(f => it[f] === undefined);
        if (missing.length) errors.push(`${it.id}:extends 子件缺必填字段 ${missing.join('、')}（必填不受继承豁免）`);
        out = deepMerge(base, it);
      }
    }
    visiting.delete(it.id);
    merged.set(it.id, out);
    return out;
  };
  const items = {};
  for (const [slot, fileData] of Object.entries(bank.files)) {
    items[slot] = (fileData.items || []).map(it => resolve(it));
  }
  return { items, errors };
}
