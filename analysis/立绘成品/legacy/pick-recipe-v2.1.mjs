#!/usr/bin/env node
// 旧抽取器 v2.1，冻结件（迁移步 5 切换，2026-12-05）：原文搬自 analysis/立绘成品/pick-recipe.mjs（并行期的旧引擎），只改了三处——
// 路径多退一层、去掉 --character 转发、加这段说明。读的仍是 skills/dbst/prompt-bank/ 根下那 10 张旧格式 JSON（冻结、不再维护）。
// 用途只有两个：compare-engines.mjs 的新旧对比，与统一自测时复跑旧配方。不接新功能、不改数据；正式出配方一律走 pick-recipe.mjs（新引擎）。
//
// 多维提示词积木库场景路由与全库防重复抽选脚本（2026-12-03，v2.1）
// 依据：skills/dbst/prompt-bank/ 10 张结构化 JSON 积木库 + plugin/data/books/<书id>/portraits.json + 工作区 meta.json.recipeIds
//
// 用法：
//   node analysis/立绘成品/legacy/pick-recipe-v2.1.mjs --stats
//   node analysis/立绘成品/legacy/pick-recipe-v2.1.mjs --coverage [--book <书id> --gender <female|male> --scene <场景id>]     槽位覆盖度：每个通配槽位真正可选几条
//   node analysis/立绘成品/legacy/pick-recipe-v2.1.mjs --book xuanjianxianzu --gender female --scene battle_spell --vibe 清冷 --facts "白发" --candidates 3
//   node analysis/立绘成品/legacy/pick-recipe-v2.1.mjs --book xuanjianxianzu --gender male --scene battle_melee --vibe 凶悍 --weapon 锤
//   node analysis/立绘成品/legacy/pick-recipe-v2.1.mjs --book guimizhizhu --gender female --scene western_combat --vibe 妩媚 --facts "银发,风暴教会" --json
//
// v2 要点（2026-12-03 复审后重写）：
//   1) 固定项不抽、通配项轮换：身份事实 / 书目锁 / 物理安全合同是固定项（由原文与机器锁决定，本脚本不抽）；
//      其余槽位是通配项，按「least-used 优先 + 批内硬去重 + 流派/姿势不重样 + 同次候选不重复」自动轮换，专防几千张立绘同质化
//   2) 手位合同：姿势与兵器联合选取——姿势自带器物（横戟/托珠…）时兵器槽不另抽（姿势文本已写全那件东西）；
//      否则只在「真正空着的手」上接兵器（free），接不住就改免手携行形态（handsfree），再合并成单份左右手合同
//   3) 身份词条闸：发色 / 年龄 / 族群 / 阵营 / 职业 / 印记类词条默认不抽，--facts 给出原文事实才放行；幼态事实强制 maxLevel=0
//   4) 流派锁用条目自带 family / families 标签，正则推断只给未标注条目兜底
//   5) 词表归一：各表 scenes / vibes / worlds 原值按 scene-routing.json 的 vocab 别名表归一到规范 id（测试守护，防再跑偏）
//   6) 世界观闸：books 白名单 → worlds 标签按「本书放行标签集」判（东方书放行全部 eastern_*，西幻三书只放行通用西幻＋本时代）
//      → styleChannel 管水墨/钢笔双通道 → 都没有标签的条目才落语义兜底正则
//   7) 槽位覆盖度：池子比候选数还少的槽位如实报「槽位过薄」（这是积木库存量问题，轮换救不了）
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..');          // 本文件在 legacy/ 下，比原位置多退一层
// 旧 10 张 JSON 在第五步收尾（2026-12-05）从 skills/dbst/prompt-bank/ 根下归档到本目录的 old-bank/，与冻结件放在一起；
// 这里改成读归档位置，其余逻辑一字未动
export const BANK_DIR = path.join(import.meta.dirname, 'old-bank');
const BOOKS_DATA_DIR = path.join(ROOT, 'plugin', 'data', 'books');
const WORK_BOOKS_DIR = path.join(import.meta.dirname, '..', 'books');

const BANK_FILES = [
  'female-attire.json', 'male-attire.json', 'hair-accessories.json', 'weapons-artifacts.json', 'spell-fx.json',
  'poses-combat.json', 'crowd-staging.json', 'camera-lighting.json', 'fabrics-motifs.json', 'scene-routing.json',
];
export const SCENES = ['battle_melee', 'battle_spell', 'battle_aerial', 'standoff', 'travel_water_wind', 'palace_court', 'sect_quiet', 'boudoir_leisure', 'western_combat', 'western_society'];
export const VIBES = ['清冷', '妩媚', '飒爽', '端庄', '妖异', '娇柔', '英气', '华贵'];
const COMBAT_SCENES = new Set(['battle_melee', 'battle_spell', 'battle_aerial', 'standoff', 'western_combat']);
const MIN_FRESH = 4;                       // 批内硬去重的安全余量：剔除在途已用后至少剩 4 个候选才硬剔除
const readJSON = p => JSON.parse(fs.readFileSync(p, 'utf8'));

// 词表归一：原值保留，另把别名对应的规范 id 追加进去
function expandVocab(values, aliases, canonical) {
  if (!Array.isArray(values)) return values;
  const out = [...values];
  for (const v of values) {
    if (canonical?.includes(v)) continue;
    const m = aliases[v];
    if (!m) continue;
    for (const c of (Array.isArray(m) ? m : [m])) if (!out.includes(c)) out.push(c);
  }
  return out;
}
const EASTERN_WORLD_TAGS = ['eastern_xianxia', 'eastern_wuxia', 'eastern_imperial', 'eastern_tribal'];

export function loadBank(bankDir = BANK_DIR) {
  const bank = {};
  for (const f of BANK_FILES) bank[f.replace(/\.json$/, '')] = readJSON(path.join(bankDir, f));
  const vocab = bank['scene-routing']?.vocab || {};
  for (const [fk, data] of Object.entries(bank)) {
    for (const [gk, arr] of Object.entries(data)) {
      if (!Array.isArray(arr) || !arr[0] || typeof arr[0] !== 'object' || !arr[0].id) continue;
      for (const it of arr) {
        it.scenes = expandVocab(it.scenes, vocab.sceneAliases || {}, SCENES);
        it.vibes = expandVocab(it.vibes, vocab.vibeAliases || {}, VIBES);
        it.worlds = expandVocab(it.worlds, vocab.worldAliases || {}, [...EASTERN_WORLD_TAGS, 'western_fantasy', 'victorian_gothic', 'edwardian_mystery']);   // 兵器/配角表旧写法归一
        it._group = gk; it._file = fk;                    // 内部字段：分组与来源表（判姿势类别、通配作用域用）
      }
    }
  }
  return bank;
}

export function bankStats(bank = loadBank()) {
  const files = {}; let totalEntries = 0, verifiedCount = 0; const allIds = [];
  for (const [k, data] of Object.entries(bank)) {
    const groups = {}; let count = 0;
    for (const [gk, gv] of Object.entries(data)) {
      if (Array.isArray(gv) && gv.length && typeof gv[0] === 'object' && gv[0].id) {
        groups[gk] = gv.length; count += gv.length; totalEntries += gv.length;
        for (const item of gv) { allIds.push(item.id); if (item.verified === true) verifiedCount++; }
      }
    }
    files[k] = { count, groups };
  }
  const dupIds = allIds.filter((id, i) => allIds.indexOf(id) !== i);
  return {
    totalFiles: Object.keys(bank).length, totalEntries, verifiedCount,
    scenesCount: Object.keys(bank['scene-routing']?.scenes || {}).length,
    conflictsCount: (bank['scene-routing']?.globalConflicts || []).length,
    booksCount: Object.keys(bank['scene-routing']?.bookWorlds?.books || {}).length,
    duplicateIds: [...new Set(dupIds)], files,
  };
}

// ---------- 历史用量扫描：已入库 portraits.json（文本探针）+ 工作区 meta.json.recipeIds（精确计数） ----------
const exactCache = new Map();              // 目录 → { stamp, exact }（同进程内免重复读 600 个 meta.json）
function scanExact(workDir) {
  if (!fs.existsSync(workDir)) return new Map();
  const st = fs.statSync(workDir);
  const c = exactCache.get(workDir);
  if (c && c.stamp === st.mtimeMs) return c.value;
  const exact = new Map();
  for (const ent of fs.readdirSync(workDir, { withFileTypes: true })) {
    if (!ent.isDirectory()) continue;
    let meta = null;
    try { meta = readJSON(path.join(workDir, ent.name, 'meta.json')); } catch { /* 无 meta 或损坏，忽略 */ }
    for (const id of (Array.isArray(meta?.recipeIds) ? meta.recipeIds : [])) exact.set(id, (exact.get(id) || 0) + 1);
  }
  exactCache.set(workDir, { stamp: st.mtimeMs, value: exact });
  return exact;
}

// 扫描指定书目：已入库立绘文本 + 工作区在建批次；同书用量与全库用量分开记（通配项按作用域轮换）
export function scanBookUsage(bookId, opts = {}) {
  const pf = path.join(BOOKS_DATA_DIR, bookId, 'portraits.json');
  const ingestedIds = new Set(); const corpus = [];
  if (fs.existsSync(pf)) {
    const data = readJSON(pf);
    for (const [cid, v] of Object.entries(data)) { ingestedIds.add(cid); corpus.push(`${v?.prompt || ''}\n${v?.archive || ''}`); }
  }
  const workDir = opts.workBookDir || path.join(WORK_BOOKS_DIR, bookId);
  const exact = scanExact(workDir);
  const inFlight = new Set(); const inFlightRecipes = new Map(); let inFlightCount = 0;
  if (fs.existsSync(workDir)) {
    for (const ent of fs.readdirSync(workDir, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      let meta = null;
      try { meta = readJSON(path.join(workDir, ent.name, 'meta.json')); } catch { /* ignore */ }
      if (ingestedIds.has(ent.name) || meta?.ingested === true) continue;
      inFlightCount++;
      const ids = Array.isArray(meta?.recipeIds) ? meta.recipeIds : [];
      inFlightRecipes.set(ent.name, ids);
      for (const id of ids) inFlight.add(id);
      try { const p = fs.readFileSync(path.join(workDir, ent.name, 'prompt.txt'), 'utf8'); if (p) corpus.push(p); } catch { /* ignore */ }
    }
  }
  // 全库精确用量：通配项里跨书共享的槽位（姿势/特效/配角/机位/光影/留白）按全书合计轮换
  const globalExact = new Map(exact);
  if (!opts.workBookDir && fs.existsSync(WORK_BOOKS_DIR)) {
    for (const bid of fs.readdirSync(WORK_BOOKS_DIR)) {
      if (bid === bookId) continue;
      const d = path.join(WORK_BOOKS_DIR, bid);
      if (!fs.statSync(d).isDirectory()) continue;
      for (const [id, n] of scanExact(d)) globalExact.set(id, (globalExact.get(id) || 0) + n);
    }
  }
  return { totalPortraits: ingestedIds.size, inFlightCount, corpus, exact, globalExact, inFlight, inFlightRecipes };
}

// 文本探针：老立绘没有 recipeIds，用条目名称核心词在存量提示词里的出现次数估用量
function itemUsageCount(item, corpus) {
  if (!corpus.length) return 0;
  const keys = [];
  if (item.name) {
    const clean = item.name.replace(/[（(][^）)]*[）)]/g, '').trim();
    if (clean.length >= 2 && clean.length <= 8) keys.push(clean);
  }
  const txt = `${item.name || ''}${item.zh || ''}`;
  if (/高侧开衩|高开衩/.test(txt)) keys.push('高侧开衩', '高开衩');
  if (/白玉桂花簪/.test(txt)) keys.push('白玉桂花簪');
  if (!keys.length) return 0;
  let hits = 0;
  for (const t of corpus) if (keys.some(k => t.includes(k))) hits++;
  return hits;
}

// ---------- 过滤器：世界观 / 性别 / 身份词条 / 语境守卫 ----------
// 世界观闸（2026-12-03）：books 白名单仍是硬约束；worlds 标签按「本书放行标签集」判——东方书放行全部 eastern_*，
// 西幻三书只放行「通用西幻 + 本时代」（bookWorlds.books[*].worldTags）；styleChannel 管水墨/钢笔双通道；
// 两者都没有的条目（多数姿势/机位）才落到语义兜底正则
function matchesWorld(item, bookId, opts) {
  const { world, styleRef, worldTags } = opts;
  if (Array.isArray(item.books) && item.books.length) {
    const okBook = item.books.some(b => b === bookId || b === 'all'
      || (world.startsWith('eastern') && /shared_eastern|eastern/.test(b))
      || (world === 'western_fantasy' && /shared_western|western/.test(b)));
    if (!okBook) return false;
  }
  if (Array.isArray(item.worlds) && item.worlds.length) {
    if (!item.worlds.some(w => w === 'all' || w === 'both' || worldTags.has(w))) return false;
  }
  if (item.styleChannel && item.styleChannel !== 'both') {
    const isInk = styleRef === 'FE-013';
    if (isInk && item.styleChannel !== 'ink_fe013') return false;
    if (!isInk && item.styleChannel !== 'pen_fh040_fd012') return false;
  }
  // 语义级世界观隔离：防止无 worlds 字段的纯东方仙侠姿势/道具串入西幻书
  if (world === 'western_fantasy' && /御云|御剑|御宝|御器|掐诀|结印|法诀|淡墨流云|素绢灵伞|龟甲盾|拂尘|飞白|生宣|宣纸|拱手|禅杖|灵舟|竹径|青铜小鼎/.test(`${item.name || ''} ${item.zh || ''}`)) return false;
  return true;
}

function matchesGender(item, gender) {
  const txt = `${item.name || ''} ${item.zh || ''} ${item.en || ''}`;
  if (item.gender) {
    const ok = Array.isArray(item.gender)
      ? (item.gender.includes(gender) || item.gender.includes('any') || item.gender.includes('both'))
      : (item.gender === gender || item.gender === 'any' || item.gender === 'both');
    if (!ok) return false;
  }
  // 语义级性别兜底：防女性专属妆饰/纹样串入男角，或僧侣胡须串入女角
  if (gender === 'male' && /钗|步摇|凤冠|凤簪|凰簪|霞帔|轻纱面纱|白色帷帽|纱帽|缎带|丝绸花朵|眼影|腮红|蝶纹|桂花簪|眉心红痣|银白璎珞|素白软底绣履|花钗|蝴蝶结|娇柔/.test(txt)) return false;
  if (gender === 'female' && /光头|戒疤|僧侣|长须|短须|胡须|兜鍪|凤翅盔|乌纱高帽/.test(txt)) return false;
  return true;
}

// 身份词条闸：发色/年龄/族群/阵营/职业/印记是角色事实（固定项），--facts 给出原文事实才放行
function identityAllowed(item, facts) {
  if (!Array.isArray(item.identity) || !item.identity.length) return true;
  return facts.some(f => item.identity.some(m => m.includes(f) || f.includes(m)));
}

function matchesContextGuards(item, opts) {
  const txt = `${item.name || ''} ${item.zh || ''}`;
  if (/僧侣|戒疤|光头/.test(txt) && !/僧|佛|禅/.test(opts.vibe || '') && !opts.facts.some(f => /僧|佛|禅/.test(f))) return false;
  // 坐姿/玉台专属下摆与器物不进入站立战斗场景
  if (/battle|combat/.test(opts.scene) && /玉台|垂落玉台|跪坐|端坐|盘坐|坐榻|凭案|地置/.test(txt)) return false;
  return true;
}

// ---------- 流派：条目自带标签优先，正则推断只兜底 ----------
export function styleFamilyOf(item) {
  if (!item) return 'neutral';
  if (item.family) return item.family;
  const txt = `${item.name || ''} ${item.zh || ''} ${item.en || ''}`;
  if (/轻甲|战裙|护肩|臂铠|护胫|战靴|束腿劲装|女侠短打|箭袖|乌金甲|战甲|灵甲|鳞片法衣|明光铠|山文甲|细鳞甲|札甲|鱼鳞甲|布面甲|皮甲|玄甲|锁子甲|劲装|燕尾摆|皮衣|飞鱼服/.test(txt)) return 'martial';
  if (/骑手服|骑装|猎装|马裤|女警|警察|风衣|及膝皮靴|海盗衬衣|刺客/.test(txt)) return 'western_combat';
  if (/鲸骨束腰|蛋糕裙|婚纱长拖|晚礼服|羊腿袖|夜宴裙|蕾丝荷叶边|宫廷长裙|魔女白袍|礼服大衣|燕尾服|礼帽/.test(txt)) return 'western_formal';
  if (/宋抹|抹胸|诃子|舞姬|薄纱外衫|蝉翼|单肩罗衫|五色纱衣|堕马|分离式广袖|透纱外裙|半褪广袖|羽衣法衣|大露背|交叉系带露背|蝴蝶骨镂空/.test(txt)) return 'ethereal_boudoir';
  if (/马面裙|明制袄裙|凤冠霞帔|云肩|琵琶袖|比甲|朝服|官服|襕衫|破裙|齐胸|襦裙|褙子|袄裙/.test(txt)) return 'formal_court';
  if (/鱼尾|束裙|宽腰封|合体.*裙|贴身.*长裙|玄黑束裙|白绸系腰|无开衩贴身/.test(txt)) return 'fitted_gown';
  if (/道袍|儒衫|长袍|氅|衮服|深衣|直裰|禅衣|黑袍|褶衣/.test(txt)) return 'robe';
  return 'neutral';
}
const WESTERN_FAMILIES = new Set(['western_combat', 'western_formal']);
const familyOf = item => item?.family || (item?.families ? 'multi' : 'neutral');
function familyAllowedInWorld(fam, world) {
  if (fam === 'neutral' || fam === 'multi') return true;
  return world === 'western_fantasy' ? WESTERN_FAMILIES.has(fam) : !WESTERN_FAMILIES.has(fam);
}
function isFamilyCompatible(mainFamily, subItem, familyRules = {}) {
  if (!mainFamily || mainFamily === 'neutral' || !subItem) return true;
  if (Array.isArray(subItem.families)) {
    if (subItem.families.includes(mainFamily)) return true;
    if (subItem.families.includes('any')) return !WESTERN_FAMILIES.has(mainFamily);     // any = 东方诸流派通用，不进西幻
    return false;
  }
  const subFam = styleFamilyOf(subItem);
  if (subFam === 'neutral' || subFam === mainFamily) return true;
  if ((familyRules[mainFamily]?.excludes || []).includes(subFam)) return false;
  if ((familyRules[subFam]?.excludes || []).includes(mainFamily)) return false;
  return true;
}

// ---------- 身体焦点 / 足部 / 袖型 ----------
export function bodyFocusAnchorOf(item) {
  if (!item) return null;
  const txt = `${item.name || ''} ${item.zh || ''} ${item.en || ''}`;
  if (/露背|蝴蝶骨镂空|open back|lace-up back/i.test(txt)) return 'open_back';
  if (/高侧开衩|高开衩|侧开衩|侧开至腿根|side slit|high side openings/i.test(txt)) return 'side_slit';
  if (/透纱外裙|隔纱透腿|透纱长裙|平口短内裙/i.test(txt)) return 'sheer_legs';
  if (/露腰|雪白蛮腰|露出一截腰|低腰贴身|侧腰镂空|crop/i.test(txt)) return 'waist_bare';
  if (/水滴.*镂空|菱形.*镂空|云纹.*镂空|交叉系带|深V|低胸|坦领|袒领|抹胸|宋抹/i.test(txt)) return 'chest_collarbone';
  if (/一字露肩|挂脖露肩|单肩罗衫|斜肩|挖肩|裸臂|分离式广袖/i.test(txt)) return 'shoulders_arms';
  if (/燕尾摆|齐腿短裙|南疆短裙|过膝袜|吊袜带|绝对领域/i.test(txt)) return 'legs_short_hem';
  if (/赤足踏波|双足赤裸|赤足踝/i.test(txt)) return 'barefoot';
  return null;
}
function isSideSlit(item) { return /高侧开衩|高开衩|侧开衩|side slit/i.test(`${item.id} ${item.name} ${item.zh || ''} ${item.en || ''}`); }
function isOpenBack(item) { return /露背|open back|lace-up back|backless/i.test(`${item.id} ${item.name} ${item.zh || ''} ${item.en || ''}`); }
function isSheer(item) {
  if (!item) return false;
  const name = `${item.name || ''} ${item.en || ''}`;
  if (/手套|gloves/i.test(name)) return false;                      // 纱手套不算「薄纱层次」，不触发逆光强绑
  return /透纱|蝉翼|薄纱|纱袖|纱裙|sheer|gauze/i.test(`${item.id} ${item.name} ${item.zh || ''} ${item.en || ''}`);
}
const isBarefoot = item => !!item && /赤足|光脚|bare feet|bare ankles/i.test(`${item.name || ''} ${item.zh || ''} ${item.en || ''}`);
const hasBootOrShoe = item => !!item && /靴|履|鞋|袜|屐|boots|shoes|stockings/i.test(`${item.name || ''} ${item.zh || ''} ${item.en || ''}`);
const isBareArm = item => !!item && (item.bareArm === true || /裸臂|肩臂线条裸露|bare arm/i.test(`${item.name || ''} ${item.zh || ''} ${item.en || ''}`));
// 面料自带色与衣色是否相容：廓形/主服写了衣色（玄黑、素白…）时，面料名里的色系要与之相交（金只作点睛，不算冲突）
// 起因：测试配方给出「玄黑束裙 × 素白细麻」。只看廓形/主服，不把靴履等下摆件算进衣色
const COLOR_FAMILIES = [
  ['黑', /玄黑|乌黑|墨黑|墨色|铁黑|漆黑|玄色|黑/], ['白', /素白|月白|牙白|缟白|纯白|乳白|银白|白/], ['青', /青玉|藏青|鸦青|黛蓝|缥碧|青灰|青色|黛|青/],
  ['蓝', /深蓝|藏蓝|靛蓝|海蓝|湛蓝|靛|蓝/], ['红', /绯红|赭红|榴红|朱红|朱砂|绛红|茜|赤|红|朱/], ['金', /乌金|暗金|鎏金|淡金|金/],
  ['黄', /秋香|米黄|鹅黄|杏黄|黄/], ['紫', /藕荷|藕色|紫/], ['灰', /银灰|铅灰|青灰|灰/], ['褐', /褐|棕|驼|栗色|赭/],
];
const colorFamiliesOf = text => COLOR_FAMILIES.filter(([, re]) => re.test(text)).map(([f]) => f);
function fabricColorOk(garmentTxt, fabric) {
  const G = new Set(colorFamiliesOf(garmentTxt));
  const F = colorFamiliesOf(`${fabric.name || ''}${fabric.zh || ''}`);
  if (!G.size || !F.length) return true;
  if (F.every(f => f === '金')) return true;                       // 金只作点睛
  return F.some(f => G.has(f));
}

// 面料 × 廓形：面料表里有几条本身就不是「料子」——甲片（只给武修流派），以及羽氅/裘皮斗篷/狐裘/兽皮大衣这类本身就是一件外披的。
// 实测「简简单单一身玄黑束裙」被配上「羽衣绒羽」：贴身束裙既没有外披可挂羽毛，也不是「简简单单」的样子（2026-12-04 第三轮配方测试）
function fabricShapeOk(mainFamily, attire, fabric) {
  const t = `${fabric.name || ''}${fabric.zh || ''}`;
  if (/甲片|明光甲|甲胄|符文甲/.test(t) && mainFamily !== 'martial') return false;
  const attireTxt = Object.values(attire || {}).filter(Boolean).map(it => `${it.name || ''}${it.zh || ''}`).join('；');
  if (/羽衣|羽氅|裘皮斗篷|兽皮大衣|狐裘/.test(t) && !/披风|斗篷|氅|外衫|罩衫|羽衣|狐裘|裘/.test(attireTxt)) return false;
  if (/短褐/.test(t) && !/短褐|布衣|麻衣/.test(attireTxt)) return false;
  return true;
}

// 整衣防叠穿：下摆项本身若是「另一套完整裙型/制服」，不能叠穿在已自带裙制的主廓形之上
function isConflictingSecondOutfitHem(sil, hem) {
  if (!sil || !hem) return false;
  const silTxt = `${sil.name || ''} ${sil.zh || ''}`;
  const hemTxt = `${hem.name || ''} ${hem.zh || ''}`;
  const silHasOwnSkirt = /战裙|白袍|长裙|束裙|襦裙|袄裙|套裙|旗袍|礼服|骑手服|骑装|婚纱|法衣|道袍|长袍/.test(silTxt);
  // 下摆项若本身是「另一件整套裙装/礼服」（锦缎拖尾礼服、连衣裙、旗袍、袄裙…），叠在自带裙制的主廓形上就是穿了两件衣服
  const hemIsOtherFullSkirt = /女警|制服裙|破裙|马面裙|蛋糕裙|月华裙|凤尾裙|南疆短裙|齐腿短裙|舞姬纱裙|象牙缎长拖裙|齐胸裙|拖尾|礼服|连衣裙|旗袍|袄裙|襦裙|衫裙|套裙|校服|法衣/.test(hemTxt);
  if (silHasOwnSkirt && hemIsOtherFullSkirt) return true;
  if (/魔女白袍/.test(silTxt) && /裙/.test(hemTxt) && !/白袍/.test(hemTxt)) return true;
  return false;
}

// ---------- 空间环境域：防「大漠沙丘配渡口舟子」「战场残甲配雾都石板街」 ----------
function envDomainOf(item) {
  if (!item) return 'any';
  const txt = `${item.name || ''} ${item.zh || ''}`;
  if (/高空|云海|浮云|御空|凌空|山巅|孤峰/.test(txt)) return 'sky_peak';
  if (/大漠|沙丘|荒原|战场|残甲|战尘|妖兽|荒草坡|野草/.test(txt)) return 'battlefield_wild';
  if (/海雾|海面|渡口|扁舟|踏波|水面|湖|江/.test(txt)) return 'water';
  if (/大殿|宫廷|石阶|法坛|宗门|廊|案几/.test(txt)) return 'hall_altar';
  if (/维多利亚|暗巷|石板街|石板路|蒸汽|教堂|红砖|雾都|巷/.test(txt)) return 'western_urban';
  return 'any';
}
function isEnvCompatible(a, b) {
  const ea = envDomainOf(a), eb = envDomainOf(b);
  if (ea === 'any' || eb === 'any' || ea === eb) return true;
  if ((ea === 'battlefield_wild' && eb === 'water') || (ea === 'water' && eb === 'battlefield_wild')) return false;
  if ((ea === 'western_urban') !== (eb === 'western_urban')) return false;
  return true;
}

// ---------- 手位：姿势占用 × 兵器需求 ----------
function inferHandUse(pose) {
  const t = `${pose?.zh || ''}`;
  const sides = new Set([...t.matchAll(/画面(左|右)侧的手/g)].map(m => m[1]));
  if (sides.size >= 2 || /双手|双臂|十指|两臂/.test(t)) return 2;
  if (sides.size === 1 || /单手|一手|另一手/.test(t)) return 1;
  return 0;
}
function inferWeaponHand(w) {
  const t = `${w?.zh || ''}${w?.name || ''}`;
  if (/腰系|挂腰|悬于腰|地置|背负|悬浮|悬停|不占手/.test(t)) return 0;
  if (/双手/.test(t)) return 2;
  if (/单手|握|持|托举|捏|举|提|拄|扶/.test(t)) return 1;
  return 0;
}
const poseHandUse = pose => (typeof pose?.handUse === 'number' ? pose.handUse : inferHandUse(pose));
const weaponHand = w => (typeof w?.hand === 'number' ? w.hand : inferWeaponHand(w));
const weaponType = w => w?.type || (/剑/.test(w?.name || '') ? '剑' : null);

// 判定某个姿势能不能接住某件兵器：同型 > 塞进空手 > 改免手携行形态 > 不兼容
const OTHER_TYPE_RE = /剑|刀|枪|戟|锤|弓|盾|伞|扇|拂尘|钵|箫|琴|珠|印|镜|鼎|环|圈|鞭|灯/;
// 器物名词（长词在前），取到后归并成大类：「方天画戟/画戟→戟、长枪→枪、灵珠→珠…」；念珠与灵珠是两件东西，不归并
const PROP_NOUNS = ['方天画戟', '画戟', '雁翎刀', '长柄大刀', '长枪', '长刀', '长剑', '短刃', '匕首', '禅杖', '拂尘', '念珠', '灵珠', '戟', '枪', '剑', '刀', '锤', '弓', '盾', '伞', '扇', '钵', '镜', '珠', '印', '箫', '琴', '环', '圈', '鼎', '鞭', '提灯', '灯笼', '食盒', '提盒', '小匣', '卷册', '册页', '诰书'];
const NOUN_NORM = { '方天画戟': '戟', '画戟': '戟', '雁翎刀': '刀', '长柄大刀': '刀', '长枪': '枪', '长刀': '刀', '长剑': '剑', '短刃': '匕首', '灵珠': '珠', '圈': '环', '提灯': '灯', '灯笼': '灯', '提盒': '盒', '食盒': '盒', '小匣': '盒', '卷册': '册', '册页': '册', '诰书': '册' };
// 同字但不是手持器物的词：弓步/弓身/弓背/弓线、环抱/环拢/环视、剑眉、露珠/眼珠、眼镜、扇形/一扇、脚印/印入、结印（手诀）…（否则「双臂环抱」会被当成握着环）
const NOT_PROP = /弓步|弓身|弓着|弓腰|弓背|弓线|腿弓|环抱|环拢|环视|环绕|环形|一环|环环|环佩|环境|剑眉|露珠|眼珠|泪珠|珠光|珠玉|眼镜|扇形|一扇|门扇|扇动|脚印|印入|印在|印痕|烙印|印证|结印|鼎沸|鼎立|琴键|刀削|剪刀/g;
const propNoun = text => { const t = String(text || '').replace(NOT_PROP, ''); for (const n of PROP_NOUNS) if (t.includes(n)) return NOUN_NORM[n] || n; return null; };
// 姿势自带的器物：文本里出现的器物名词（踩在脚下/握着/按着/横抱都算），没有名词时退回手位标注的 held
function posePropOf(pose) {
  if (!pose) return null;
  return propNoun(`${pose.name || ''}${pose.zh || ''}`) || pose.held || null;
}
const weaponPropOf = weapon => propNoun(`${weapon?.name || ''}${weapon?.zh || ''}`) || weaponType(weapon);
// 姿势真正空着的手数：有手位标注按「空」计数，没有标注按 handUse 推断
function freeHandsOf(pose) {
  if (typeof pose?.left === 'string' && typeof pose?.right === 'string') return [pose.left, pose.right].filter(s => s === '空').length;
  return Math.max(0, 2 - poseHandUse(pose));
}
function poseMentionsOtherType(pose, weapon) {
  const t = `${pose?.left || ''}${pose?.right || ''}`;
  const type = weaponPropOf(weapon);
  return Boolean(type) && OTHER_TYPE_RE.test(t.replace(new RegExp(type, 'g'), ''));
}
// 判定某个姿势能不能接住某件兵器：同一件东西 > 空手接住 > 改免手携行形态 > 不兼容
// （姿势自带器物时正常不再配兵器——姿势文本已把那件东西写全；这里只为直接调用保留「同一件东西」判定）
export function handFit(pose, weapon) {
  if (!weapon) return { ok: true, mode: 'none' };
  const prop = posePropOf(pose);
  if (prop && prop === weaponPropOf(weapon)) return { ok: true, mode: 'same' };
  if (prop) return { ok: false, poseHasProp: true };       // 姿势已有自己的器物（握着或踩着）：不叠第二件（单件核心器物上限）
  if (weaponHand(weapon) === 0) return { ok: true, mode: 'handsfree', text: weapon.zh || weapon.name };
  const need = Math.max(1, Math.min(2, weaponHand(weapon)));
  if (freeHandsOf(pose) >= need && !poseMentionsOtherType(pose, weapon)) return { ok: true, mode: 'free' };
  if (weapon.handsFree) return { ok: true, mode: 'handsfree', text: weapon.handsFree };
  return { ok: false };
}

// 「自然垂落或一手按于剑柄」这类二选一写法取最后一个、最具体的分句
const pickClause = t => (typeof t === 'string' && t.includes('或') ? t.split('或').pop().trim() : t);
// 手位标注只写了名词（「卷册」「剑柄」）没写动作时，拼出来的合同句读不通——退回「见姿势描述」
const HAND_ACTION = /持|握|托|举|按|扶|搭|垂|展|收|拢|负|背|抬|推|接|拈|捏|翻|递|奉|捧|压|勾|系|绑|勒|伸|摆|张|舒|曲|屈|贴|扣|执|抚|理|撩|挽|抱|叉|撑|点|揽|抄|合|交叠|自然|张开|后摆|蓄力|平衡|松|轻|自然舒展|搭落|垂落|拢于|虚|拢住|轻拢/;
const handText = (t, fallback) => {
  if (t == null || t === '空') return t ?? fallback;
  const s = String(t);
  // 「或」连接的是两件东西时（「双手于身前平举奉上素面小匣或卷册」），切出来的「卷册」只是个名词——
  // 切完仍是光杆名词的同样退回（2026-12-04 第三轮配方测试实测 ps_76：合同句成了「画面左侧的手卷册」）
  if (s.includes('或')) return HAND_ACTION.test(pickClause(s)) ? pickClause(s) : fallback;
  return (s.length >= 4 || HAND_ACTION.test(s)) ? s : fallback;
};

// 合并成单份手位合同（观者视角）：姿势手位 + 兵器持握唯一解
export function buildHandContract(pose, weapon, fit, preferLeft = false) {
  const left0 = pose?.left ?? (/画面左侧的手/.test(pose?.zh || '') ? '（见姿势描述）' : '空');
  const right0 = pose?.right ?? (/画面右侧的手/.test(pose?.zh || '') ? '（见姿势描述）' : '空');
  const SEE = '（见姿势描述）';
  let left = handText(pose?.left, SEE), right = handText(pose?.right, SEE);
  if (weapon && fit.mode === 'free') {
    const grip = weapon.gripText || weapon.name;
    if (weaponHand(weapon) >= 2) { left = `${grip}（双手同握）`; right = `与左手同握${weapon.name}`; }
    else if (left0 === '空' && right0 === '空') { if (preferLeft) left = grip; else right = grip; }
    else if (right0 === '空') right = grip;
    else if (left0 === '空') left = grip;
  }
  return {
    left, right, pose: pose?.id || null, weapon: weapon?.id || null, carry: fit.mode,
    weaponText: weapon && fit.mode === 'handsfree' ? fit.text : null,
    ok: !weapon || fit.ok,
    sentence: `画面左侧的手${left === '空' ? '自然舒展' : left}；画面右侧的手${right === '空' ? '自然舒展' : right}`
      + (weapon && fit.mode === 'handsfree' ? `；${weapon.name}${fit.text}` : ''),
  };
}

// 空中姿势 × 地面小景（2026-12-04 第三轮配方测试）：实测「踏云逐月斜升」脚下配了法坛石台——人站在云上，脚下却是一座台。
// 判定分两步：① 姿势原文命中空中词，且没有「踏定/踏稳/踏在/为轴」这类脚踩实地的线索
//   （「斜指左上高空」说的是箭的去向、「凌空横卷」说的是鞭子、「以一足为轴」是原地拧转——这几种人都站在地上）；
// ② 空中还分「悬停/御剑/踏云」这种脚下有立足点的，和跳跃/俯冲/凌空击技这种脚下什么都没有的——前者只配云朵立足点，后者只留纸面
const AIRBORNE_POSE = /踏云|凌空|半空|高空|悬停|腾空|御剑|悬空|倒悬|斜升|踏剑|踏伞|踏枝/;
const GROUNDED_CUE = /踏定|踏稳|踏在|为轴/;
const AIR_FOOTING = /悬停|半悬|御剑|御云|踏云|踏伞|踏剑|斜升/;
// 地面立足面：石台/法坛/街巷/坡漠…连同水面涟漪——人悬在半空时，脚下这些都不能有
const GROUND_VIG = /石台|石阶|法坛|大殿|廊|亭|案|街|巷|坡|漠|雪原|石板|船头|门框|妆楼|沙丘|残甲|木廊|砖|水波|涟漪/;
// 姿势自带的服饰件：实测「踏云逐月斜升」原文写了披帛、着装槽里却没有——照抄姿势原文时这件衣服凭空出现。泛称（衣袍/裙）不算，否则每套都报
const POSE_GARMENT = /披帛|披风|僧袍|道袍|大氅|斗篷|广袖|束袖|箭袖|长裙|纱裙|战裙/g;
// 机位 × 姿势（2026-12-04 第三轮配方测试）：机位文案里写死了姿态前提时，姿势原文得有对应的线索——
// 实测站姿「递物双手奉上」配了「凭栏或坐姿人物与前景栏杆、案几」机位，机位描述的景与人各说各话。每一行 = [机位文案里的前提, 姿势原文里该有的线索]
const CAMERA_POSE_NEED = [
  [/坐姿|跪坐|座具/, /坐|跪|踞/],
  [/凭栏|栏杆/, /凭栏|倚栏|扶栏|凭几/],
  [/踏波|舟行|贴水面/, /踏波|涉水|舟|船|水面/],
  [/起跳/, /跃|跳|蹬地|腾空/],
  [/回望|回眸/, /回眸|回望|回首/],
  [/行走|步态|前迈腿/, /步|行|走|迈/],
  [/转身/, /转身|拧转|旋身|回身|拧腰/],
  [/静立/, /静立|侧身而立|伫立/],
];
// 青铜/陶瓷小器物：兵器（或姿势自带器物的形制句）与腰饰同时命中就只留一件，参照兵器表里已有的「防双瓶合同：挂腰或手持二选一」
const VESSEL = /鼎|钵|瓶|炉|壶|罐|塔|钟/;
// 腰饰槽里的手持物：手杖/拐杖/提灯要占一只手，得回头和姿势手位核对
const HANDHELD_WAIST = /手杖|拐杖|提灯|灯笼/;

// ---------- 打分与抽取 ----------
function stableHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) % 1000;
}
function usageOf(item, usage, scope) {
  const probe = itemUsageCount(item, usage.corpus);
  const exact = usage.exact.get(item.id) || 0;
  const book = Math.max(exact, probe);
  return scope === 'global' ? Math.max(book, usage.globalExact.get(item.id) || 0) : book;
}

// 单条积木能不能进这本书/这个人/这个场景的候选（只管准入，不含打分）
function eligible(it, opts) {
  if (!it || !it.id) return false;
  if (opts.exclude.has(it.id)) return false;
  if (!matchesWorld(it, opts.bookId, opts)) return false;
  if (!matchesGender(it, opts.gender)) return false;
  if (!identityAllowed(it, opts.facts)) return false;
  if (!matchesContextGuards(it, opts)) return false;
  if (opts.maxLevel != null && typeof it.level === 'number' && it.level > opts.maxLevel) return false;
  return true;
}
// 「只因身份词条被挡住」的条目：原文事实给出即可放行，不算池子薄
const identityLocked = (it, opts) => it && it.id && !opts.exclude.has(it.id) && !!it.identity?.length
  && matchesWorld(it, opts.bookId, opts) && matchesGender(it, opts.gender)
  && matchesContextGuards(it, opts) && !(opts.maxLevel != null && typeof it.level === 'number' && it.level > opts.maxLevel);

function rankPool(pool, opts, usage, usedInBatch, seedOffset = 0, scope = 'book') {
  const scored = [];
  for (const it of pool) {
    if (!eligible(it, opts)) continue;
    let score = 0;
    if ((it.scenes || []).includes(opts.scene)) score += 30;
    if (opts.vibe && (it.vibes || []).includes(opts.vibe)) score += 22;
    if (opts.element && it.element === opts.element) score += 35;
    if (opts.weapon && `${it.name}${it.zh || ''}${it.en || ''}`.includes(opts.weapon)) score += 45;
    if (Array.isArray(it.books) && it.books.includes(opts.bookId)) score += 18;
    if (it.verified === true) score += 8;
    // least-used 轮换：同书/全库用过越多次越往后排（不设低上限，几千张也不饱和）
    const used = usageOf(it, usage, scope);
    score -= Math.min(used * 4, 60);
    if (typeof it.quotaPerBatch === 'number' && it.quotaPerBatch <= 2) score -= 12;
    if (usedInBatch.has(it.id)) score -= 80;
    if (opts.penaltyFamilies.has(it.family)) score -= 50;
    score += (stableHash(`${it.id}:${opts.bookId}:${opts.scene}:${opts.vibe || ''}:${seedOffset}`) % 9) * 0.5;
    scored.push({ it, score, used });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored;
}

// 抽一个：先按过滤条件排序；剔除同批在途已用后还剩足够候选就硬剔除（批内不重样）；
// 同一次调用的多套候选之间，也优先取本轮还没出现过的（挑不到才允许重复）
function pickOne(pool, opts, usage, usedInBatch, extraFilter = null, seedOffset = 0, scope = 'book') {
  const ranked = rankPool(pool, opts, usage, usedInBatch, seedOffset, scope).filter(r => !extraFilter || extraFilter(r.it));
  if (!ranked.length) return null;
  const fresh = ranked.filter(r => !usage.inFlight.has(r.it.id));
  const base = fresh.length >= MIN_FRESH ? fresh : ranked;
  const novelRows = base.filter(r => !usedInBatch.has(r.it.id));
  const row = (novelRows.length ? novelRows : base)[0];
  usedInBatch.add(row.it.id);
  return { ...row.it, _used: row.used, _scope: scope };
}

// 复用 scene-routing.json 的文本互斥对做最终自检
export function lintRecipeText(text, textConflictPairs = []) {
  const hits = [];
  for (const rule of textConflictPairs) {
    if (new RegExp(rule.a, 'i').test(text) && new RegExp(rule.b, 'i').test(text)) {
      hits.push({ id: rule.id, severity: rule.severity || 'warn', message: rule.message });
    }
  }
  return hits;
}

const KINDS_BY_SCENE = {
  battle_melee: ['combat'], battle_spell: ['combat'], battle_aerial: ['combat'], western_combat: ['combat'], standoff: ['presence', 'combat'],
  travel_water_wind: ['presence', 'leisure', 'combat'], palace_court: ['presence', 'leisure'], sect_quiet: ['presence', 'leisure'],
  boudoir_leisure: ['leisure', 'presence'], western_society: ['leisure', 'presence'],
};
const kindByGroup = { combat_melee: 'combat', combat_spell_aerial: 'combat', agile_martial_female: 'combat', standoff_presence: 'presence', leisure_alluring: 'leisure' };
const MINOR = /幼|童|孩|少年|少女|萝莉|正太/;

// 建档参数 → 候选池（pickRecipes 与 slotCoverage 共用同一套准入，口径一致）
function prepare(rawOpts = {}, bank = loadBank()) {
  const routing = bank['scene-routing'];
  const compat = routing.compatibilityRules || {};
  const familyRules = compat.styleFamilies || {};
  const textConflictPairs = compat.textConflictPairs || [];
  const vocab = routing.vocab || {};
  const bookId = rawOpts.book || 'xuanjianxianzu';
  const bookInfo = routing.bookWorlds.books[bookId];
  if (!bookInfo) throw new Error(`未知书目 id: ${bookId}（支持：${Object.keys(routing.bookWorlds.books).join(', ')}）`);
  const world = bookInfo.world, styleRef = bookInfo.styleRef;
  const gender = rawOpts.gender === 'male' ? 'male' : 'female';
  const scene = rawOpts.scene || (world === 'western_fantasy' ? 'western_combat' : 'battle_spell');
  const sceneCfg = routing.scenes[scene];
  if (!sceneCfg) throw new Error(`未知场景 id: ${scene}（支持：${Object.keys(routing.scenes).join(', ')}）`);

  const count = Math.max(1, Math.min(Number(rawOpts.candidates || 3), 6));
  const exclude = new Set(Array.isArray(rawOpts.exclude) ? rawOpts.exclude : []);
  const compact = rawOpts.full ? false : true;                 // 默认精简档（--full 看全槽位）
  const facts = (Array.isArray(rawOpts.facts) ? rawOpts.facts : String(rawOpts.facts || '').split(/[,，]/)).map(s => String(s).trim()).filter(Boolean);
  const minor = facts.some(f => MINOR.test(f));                // 幼态事实：全篇零身材曲线词、零媚态姿势
  const vibeRaw = String(rawOpts.vibe || '').trim();
  const vibe = VIBES.includes(vibeRaw) ? vibeRaw : (vocab.vibeSynonyms?.[vibeRaw] || vibeRaw);
  const isCombatScene = COMBAT_SCENES.has(scene);
  const usage = scanBookUsage(bookId, { workBookDir: rawOpts.workBookDir });

  // 批内流派配额：同批在途角色里某流派已 ≥3 人，主装束再选该流派就强降权（防流派锁带来新同质化）
  const mainGarments = new Map();
  for (const it of [...bank['female-attire'].silhouettes, ...bank['male-attire'].robes_literati, ...bank['male-attire'].armor_martial, ...bank['male-attire'].western_attire]) {
    if (it.family) mainGarments.set(it.id, it.family);
  }
  const inFlightFamilies = new Map();
  for (const ids of usage.inFlightRecipes.values()) {
    const fam = ids.map(id => mainGarments.get(id)).find(Boolean);
    if (fam) inFlightFamilies.set(fam, (inFlightFamilies.get(fam) || 0) + 1);
  }
  const penaltyFamilies = new Set([...inFlightFamilies].filter(([, n]) => n >= 3).map(([f]) => f));
  const batchSlitUsed = [...usage.inFlight].filter(id => /^fa_hem_(12|13)$|^fa_sil_(23|29)$/.test(id)).length;

  // 本书放行的 worlds 标签集：东方书放行全部 eastern_*；西幻书 = 通用西幻 + 本时代（worldTags）
  const worldTags = new Set(world.startsWith('eastern') ? [...EASTERN_WORLD_TAGS, ...(bookInfo.worldTags || [])] : ['western_fantasy', ...(bookInfo.worldTags || [])]);

  const opts = {
    bookId, world, styleRef, gender, scene, vibe, facts, minor, worldTags,
    element: rawOpts.element || '', weapon: rawOpts.weapon || '',
    maxLevel: minor ? 0 : (rawOpts.maxLevel != null ? Number(rawOpts.maxLevel) : null),
    exclude, compact, penaltyFamilies,
  };
  const palette = bank['fabrics-motifs'].palettes_by_book?.[bookId];
  const fa = bank['female-attire'], ma = bank['male-attire'], ha = bank['hair-accessories'], wp = bank['weapons-artifacts'];
  const fx = bank['spell-fx'], ps = bank['poses-combat'], cr = bank['crowd-staging'], cl = bank['camera-lighting'], fm = bank['fabrics-motifs'];

  const weaponPool = world === 'western_fantasy' ? [...wp.western_weapons]
    : (scene === 'battle_melee' ? [...wp.eastern_cold_weapons]
      : (scene === 'battle_spell' ? [...wp.xianxia_artifacts, ...wp.eastern_cold_weapons] : [...wp.eastern_cold_weapons, ...wp.xianxia_artifacts]));
  const fxPool = world === 'western_fantasy' ? [...fx.western_engraving_fx, ...fx.dynamic_atmosphere] : [...fx.eastern_ink_fx, ...fx.dynamic_atmosphere];
  const posePool = [...ps.combat_melee, ...ps.combat_spell_aerial, ...ps.agile_martial_female, ...ps.standoff_presence, ...ps.leisure_alluring]
    .filter(it => (KINDS_BY_SCENE[scene] || ['presence', 'leisure']).includes(it.kind || kindByGroup[it._group] || 'presence'))
    .filter(it => !(minor && (it._group === 'leisure_alluring' || (it.vibes || []).includes('妩媚'))));
  const crowdPool = isCombatScene ? [...cr.duel_standoff, ...cr.group_battle]
    : (scene === 'travel_water_wind' ? [...cr.escort_arrival, ...cr.duel_standoff] : [...cr.court_daily, ...cr.escort_arrival]);
  let mainPool = null;
  if (gender === 'male') {
    mainPool = world === 'western_fantasy' ? ma.western_attire
      : (/battle_melee|standoff/.test(scene) ? [...ma.armor_martial, ...ma.robes_literati] : [...ma.robes_literati, ...ma.armor_martial]);
  }
  return {
    routing, familyRules, textConflictPairs, bookId, bookInfo, world, styleRef, gender, scene, sceneCfg,
    count, facts, minor, vibe, isCombatScene, usage, penaltyFamilies, batchSlitUsed, opts, palette,
    fa, ma, ha, wp, fx, ps, cr, cl, fm, weaponPool, fxPool, posePool, crowdPool, mainPool,
  };
}

// 槽位覆盖度：这本书/这个性别/这个场景下，每个通配槽位真正可选的积木有几条——
// 轮换只能在不重复的范围内轮，池子本身就 2 条，再怎么 least-used 也必然撞款。几千张立绘防同质化先看这张表。
export function slotCoverage(rawOpts = {}, bank = loadBank()) {
  const c = prepare(rawOpts, bank);
  const { opts, world, gender } = c;
  const slots = [];
  const meas = (slot, pool, extra = null) => {
    const live = pool.filter(it => it && it.id && !opts.exclude.has(it.id));
    const ok = live.filter(it => eligible(it, opts) && (!extra || extra(it)));
    slots.push({
      slot, total: live.length, eligible: ok.length, identityLocked: live.filter(it => identityLocked(it, opts)).length,
      ids: ok.map(it => it.id),
    });
  };
  // 女装子件的流派标签：只按世界观筛（东方诸流派 / 西幻两流派），主装束定了之后再由 pickRecipes 做流派锁
  const subOk = it => {
    const f = it.families;
    if (!Array.isArray(f)) return true;
    return world === 'western_fantasy' ? f.some(x => WESTERN_FAMILIES.has(x)) : (f.includes('any') || f.some(x => !WESTERN_FAMILIES.has(x)));
  };
  if (gender === 'female') {
    meas('廓形', c.fa.silhouettes, it => familyAllowedInWorld(styleFamilyOf(it), world));
    meas('领口', c.fa.necklines_back, subOk);
    meas('袖型', c.fa.sleeves_layers, subOk);
    meas('下摆', c.fa.hems_legs, subOk);
  } else {
    meas('主装束', c.mainPool, it => familyAllowedInWorld(styleFamilyOf(it), world));
    meas('体型仪态', c.ma.body_bearing);
  }
  meas('发式', gender === 'female' ? c.ha.female_hair : c.ha.male_hair);
  meas('发饰印记', c.ha.head_face_marks);
  meas('腰饰鞋履', c.ha.waist_footwear);
  meas('面料', c.fm.fabrics);
  meas('纹样', c.fm.motifs);
  meas('兵器', c.weaponPool);
  meas('姿势', c.posePool);
  meas('特效', c.fxPool);
  meas('配角', c.crowdPool);
  meas('机位', c.cl.camera_angles);
  meas('光影', c.cl.lighting_sculpt);
  meas('留白', c.cl.vignette_margins);
  return { bookId: c.bookId, bookTitle: c.bookInfo.title, world, gender, scene: c.scene, minor: c.minor, facts: c.facts, slots };
}

export function pickRecipes(rawOpts = {}, bank = loadBank()) {
  const c = prepare(rawOpts, bank);
  const {
    familyRules, textConflictPairs, bookId, bookInfo, world, styleRef, gender, scene, sceneCfg,
    count, facts, minor, vibe, isCombatScene, usage, penaltyFamilies, batchSlitUsed, opts, palette,
    fa, ma, ha, wp, fx, ps, cr, cl, fm, weaponPool, fxPool, posePool, crowdPool, mainPool,
  } = c;
  const maxSideSlitInSuggestions = batchSlitUsed >= 2 ? 0 : 1;   // 同批在途已有 2 人高开衩则本批不再出

  // 池子比候选数还少的槽位如实报出来（这是积木库存量问题，轮换逻辑救不了）；只报本次真会抽的槽位
  const drawMarks = !opts.compact || /妖异|华贵/.test(vibe || '');
  const skipWarn = new Set([...(drawMarks ? [] : ['发饰印记']), ...(isCombatScene || opts.weapon ? [] : ['兵器']), ...(isCombatScene || opts.element ? [] : ['特效']),
    ...(world === 'western_fantasy' ? ['体型仪态'] : [])]);      // 西幻无「文修/武修体型」概念，该槽位本就不适用
  const thinSlots = slotCoverage(rawOpts, bank).slots.filter(s => !skipWarn.has(s.slot) && s.eligible < Math.max(count, 3));

  const usedInBatch = new Set();
  let sideSlitUsed = 0;
  const recipes = [];
  const backGlance = it => /回眸|背|back/i.test(`${it.facing || ''}${it.name}${it.zh || ''}`);

  for (let i = 0; i < count; i++) {
    const warnings = []; const checks = [];
    const recipe = { index: i + 1, styleFamily: 'neutral', focusAnchor: null, attire: {}, styling: {}, action: {}, visual: {}, handContract: null, warnings, checks, conflictCheck: [] };
    let mainFamily = 'neutral', focusAnchor = null, sleeveBare = false;

    if (gender === 'female') {
      const sil = pickOne(fa.silhouettes, opts, usage, usedInBatch, it => familyAllowedInWorld(styleFamilyOf(it), world), i);
      mainFamily = styleFamilyOf(sil);
      focusAnchor = bodyFocusAnchorOf(sil);
      const famOk = it => isFamilyCompatible(mainFamily, it, familyRules);
      const focusOk = it => { const f = bodyFocusAnchorOf(it); return !(focusAnchor && f && f !== focusAnchor); };
      const highWaistSil = sil && /高腰束带|宽腰封|齐胸/.test(`${sil.name}${sil.zh}`);
      const lowWaistSil = sil && /露腰|crop|低腰/i.test(`${sil.name}${sil.zh}`);

      const neck = pickOne(fa.necklines_back, opts, usage, usedInBatch, it => famOk(it) && focusOk(it) && !(highWaistSil && bodyFocusAnchorOf(it) === 'waist_bare'), i + 3)
        || pickOne(fa.necklines_back, opts, usage, usedInBatch, famOk, i + 11);
      if (!focusAnchor) focusAnchor = bodyFocusAnchorOf(neck);
      const bandeauNeck = neck && /抹胸|宋抹|bandeau/i.test(`${neck.name}${neck.zh}`);
      const openBackNeck = neck && isOpenBack(neck);

      const sleeve = pickOne(fa.sleeves_layers, opts, usage, usedInBatch, it => famOk(it) && focusOk(it) && !(bandeauNeck && isSheer(it)), i + 5)
        || pickOne(fa.sleeves_layers, opts, usage, usedInBatch, famOk, i + 13);
      if (!focusAnchor) focusAnchor = bodyFocusAnchorOf(sleeve);
      sleeveBare = isBareArm(sleeve);

      const hemStrict = it => famOk(it) && !isConflictingSecondOutfitHem(sil, it)
        && !(isSideSlit(it) && sideSlitUsed >= maxSideSlitInSuggestions) && !(openBackNeck && isSideSlit(it))
        && !(bandeauNeck && isSheer(it)) && !(lowWaistSil && /高腰束带|腰封|齐胸/.test(`${it.name}${it.zh}`)) && focusOk(it);
      const hem = pickOne(fa.hems_legs, opts, usage, usedInBatch, hemStrict, i + 7)
        // 兜底放宽的是流派锁与开衩配额；整衣叠穿是「穿了两件衣服」的硬伤，兜底也不能放（面板女下摆池只有 2 条、条条叠穿时宁可留空）
        || pickOne(fa.hems_legs, opts, usage, usedInBatch, it => famOk(it) && !isConflictingSecondOutfitHem(sil, it) && !(openBackNeck && isSideSlit(it)) && !(isSideSlit(it) && sideSlitUsed >= maxSideSlitInSuggestions), i + 15);
      if (!focusAnchor) focusAnchor = bodyFocusAnchorOf(hem);
      if (hem && isSideSlit(hem)) { sideSlitUsed++; warnings.push('配额提醒：本套含高侧开衩（单批女角上限 ≤2 人，同批其余角色须走无开衩路线）'); }
      if ((hem && Array.isArray(hem.conflicts) && hem.conflicts.includes('petite_keyword')) || (isSheer(hem) && /透腿|双腿隔/.test(hem.zh || ''))) {
        warnings.push('风控提醒：本套含落地透纱透腿，严禁在提示词中出现「娇小/petite」等词（防豆包风控拒答）');
      }
      recipe.attire = { silhouette: sil, necklineBack: neck, sleevesLayers: sleeve, hemsLegs: hem };
    } else {
      const mainAttire = pickOne(mainPool, opts, usage, usedInBatch, it => familyAllowedInWorld(styleFamilyOf(it), world), i);
      mainFamily = styleFamilyOf(mainAttire);
      recipe.attire = { mainAttire, bodyBearing: pickOne(ma.body_bearing, opts, usage, usedInBatch, null, i + 4) };
    }
    recipe.styleFamily = mainFamily;
    recipe.focusAnchor = focusAnchor || 'silhouette_only';

    // 发式 / 印记 / 腰饰鞋履 / 面料 / 纹样（身份词条已在过滤器里按 --facts 把关）
    // 胡须一致性：体型仪态写了络腮胡/短须，发式就不能再写「无须利落」，反过来也一样（CLI 目检抓到的打架）
    // 12-04 第三轮配方测试补：「络腮胡国字脸」与「青黑胡茬」是两种胡型，同样不能同时写；甲胄已自带「头盔」时，发式槽不再抽第二顶盔
    const bodyTxt = `${recipe.attire.bodyBearing?.name || ''}${recipe.attire.bodyBearing?.zh || ''}`;
    const beardType = t => (/络腮胡|长须|满髯|连鬓/.test(t) ? 'full' : /胡茬|短须/.test(t) ? 'stubble' : null);
    const attireHasHelm = Object.values(recipe.attire).some(it => it && /头盔|兜鍪|凤翅盔/.test(`${it.name || ''}${it.zh || ''}`));
    const beardOk = it => {
      const h = `${it.name || ''}${it.zh || ''}`;
      if (/胡|须/.test(bodyTxt) && /无须|净面|面颊干净/.test(h)) return false;
      if (/无须|净面|面颊干净/.test(bodyTxt) && /胡|须/.test(h)) return false;
      if (beardType(bodyTxt) && beardType(h) && beardType(bodyTxt) !== beardType(h)) return false;
      if (attireHasHelm && /盔|兜鍪/.test(h)) return false;
      return true;
    };
    const hairPool = gender === 'female' ? ha.female_hair : ha.male_hair;
    const hair = pickOne(hairPool, opts, usage, usedInBatch, it => beardOk(it) && !(mainFamily === 'martial' && /堕马髻|双螺髻|飞仙髻/.test(it.name || '')), i)
      || pickOne(hairPool, opts, usage, usedInBatch, beardOk, i + 7);
    const wantFaceMark = !opts.compact || /妖异|华贵/.test(vibe || '');    // 精简档默认不贴印记；印记词条本身须 --facts 给出事实才会出
    const mark = wantFaceMark ? pickOne(ha.head_face_marks, opts, usage, usedInBatch, it => !(mainFamily === 'martial' && /步摇|凤冠|霞帔|珍珠|桃花钗|小白花钗/.test(it.name || '')), i + 2) : null;
    const attireAll = Object.values(recipe.attire).filter(Boolean);
    const alreadyBarefoot = attireAll.some(isBarefoot);
    const alreadyHasFootwear = attireAll.some(hasBootOrShoe);
    const waistFoot = pickOne(ha.waist_footwear, opts, usage, usedInBatch, it => {
      if (alreadyBarefoot && hasBootOrShoe(it)) return false;
      if (alreadyHasFootwear && hasBootOrShoe(it)) return false;
      if (mainFamily === 'martial' && /绣履|云头|锦履|鲛绡|赤足/.test(it.name || '')) return false;
      if (mainFamily === 'ethereal_boudoir' && /乌金战靴|草履|木屐/.test(it.name || '')) return false;
      if (mainFamily === 'western_formal' && !/怀表|手杖|靴/.test(it.name || '')) return false;
      if (/甲/.test(`${recipe.attire.mainAttire?.name || ''}${recipe.attire.mainAttire?.zh || ''}`) && /手套/.test(it.name || '')) return false;   // 穿甲不配薄皮手套（手上是甲拳套）
      return true;
    }, i + 4);
    const cloth = recipe.attire.silhouette || recipe.attire.mainAttire || {};
    const garmentTxt = `${cloth.name || ''}${cloth.zh || ''}`;       // 衣色只看廓形/主服
    const fabric = pickOne(fm.fabrics, opts, usage, usedInBatch, it => {
      const t = `${it.name || ''} ${it.zh || ''}`;
      if ((mainFamily === 'martial' || (gender === 'male' && /英气|妖异/.test(vibe || ''))) && /妆花缎|蝉翼|鲛绡|薄纱|蕾丝|软缎|罗/.test(t)) return false;
      if (mainFamily === 'ethereal_boudoir' && /粗麻|厚呢|甲|革|皮/.test(t)) return false;
      if (mainFamily === 'formal_court' && /甲|革|皮/.test(t)) return false;
      if (mainFamily === 'western_formal' && /甲|麻/.test(t)) return false;
      if (mainFamily === 'robe' && /甲|皮|蕾丝/.test(t)) return false;
      if (!fabricShapeOk(mainFamily, recipe.attire, it)) return false;   // 甲片只给武修；羽氅/裘皮斗篷这类本身就是一件外披的面料，着装里得有外披可挂
      if (!fabricColorOk(garmentTxt, it)) return false;       // 玄黑束裙不能配「素白细麻」：面料自带色与衣色打架
      return true;
    }, i) || pickOne(fm.fabrics, opts, usage, usedInBatch, it => fabricShapeOk(mainFamily, recipe.attire, it) && fabricColorOk(garmentTxt, it), i + 9);
    const motif = pickOne(fm.motifs, opts, usage, usedInBatch, it => !(mainFamily === 'martial' && /蝶纹|莲|花|蕾丝/.test(`${it.name || ''} ${it.zh || ''}`)), i + 1)
      || pickOne(fm.motifs, opts, usage, usedInBatch, null, i + 11);
    recipe.styling = { hair, headFaceMark: mark, waistFootwear: waistFoot, fabric, motif };

    // 兵器 × 姿势联合选取：在手位接得住的（兵器, 姿势）组合里，优先「两件都没在本批在途用过」，
    // 其次兵器仍握在手里（same/free 而非免手形态），再按各自打分——这样通配轮换不会因为「先定了兵器、姿势只剩一个能接」而卡死。
    // 另一类组合：姿势自带器物（横戟/托珠/悬鼎/抱剑…）——姿势文本已把那件东西写全，兵器槽不再另抽，
    // 免得「托灵珠的姿势 + 念珠」「横戟的姿势 + 玄铁长枪」这种两件东西打架的配方（--weapon 明确点名兵器时不走这类）
    const needBackView = gender === 'female' && recipe.attire.necklineBack && isOpenBack(recipe.attire.necklineBack);
    const kindOk = it => (KINDS_BY_SCENE[scene] || ['presence', 'leisure']).includes(it.kind || kindByGroup[it._group] || 'presence');
    const baseOk = it => kindOk(it) && !(needBackView && !backGlance(it)) && !(it.needsSleeves && sleeveBare);
    const rankRows = (pool, filter, seed, scope, extraUsed = []) =>
      rankPool(pool, opts, usage, new Set([...usedInBatch, ...extraUsed]), seed, scope).filter(r => !filter || filter(r.it));
    const fromRow = (row, scope) => (row ? { ...row.it, _used: row.used, _scope: scope } : null);
    // 视觉槽位：本轮没出现过的优先，其中场景推荐项排最前；候选不够时自然放宽到全表
    const pickVisual = (all, recIds, seed, filter = null) => {
      const rows = rankRows(all, filter, seed, 'global');
      if (!rows.length) return null;
      const fresh = rows.filter(r => !usage.inFlight.has(r.it.id));
      const base = fresh.length >= MIN_FRESH ? fresh : rows;
      const novelRows = base.filter(r => !usedInBatch.has(r.it.id));
      const poolRows = novelRows.length ? novelRows : base;
      const row = poolRows.find(r => recIds.includes(r.it.id)) || poolRows[0];
      usedInBatch.add(row.it.id);
      return fromRow(row, 'global');
    };
    const pickPoseOnly = seed => rankRows(posePool, baseOk, seed, 'global')[0] || rankRows(posePool, kindOk, seed + 7, 'global')[0] || null;
    let weaponItem = null, pose = null;
    if (isCombatScene || opts.weapon) {
      // 同一次调用的 3 套候选之间：兵器与姿势都先在「本轮还没出现过」的里挑，挑不到才允许重复
      const novel = rows => { const n = rows.filter(r => !usedInBatch.has(r.it.id)); return n.length ? n : rows; };
      // 组合偏好：空手接住兵器（兵器条目的结构安全句最有用）> 姿势自带器物 > 改免手携行形态；同类里按 least-used 排序自然轮换
      const combos = [];
      if (!opts.weapon) {
        novel(rankRows(posePool, it => baseOk(it) && Boolean(posePropOf(it)), i, 'global')).slice(0, 4).forEach((pr, pi) =>
          combos.push({ wr: null, pr, cost: (usage.inFlight.has(pr.it.id) ? 10 : 0) + 0.5 + pi * 0.01 }));
      }
      const wRows = novel(rankRows(weaponPool, opts.element ? (it => !it.element || it.element === opts.element) : null, i, 'book')).slice(0, 8);
      wRows.forEach((wr, wi) => {
        const pRows = novel(rankRows(posePool, it => baseOk(it) && !posePropOf(it) && handFit(it, wr.it).ok, i, 'global', [wr.it.id])).slice(0, 4);
        pRows.forEach((pr, pi) => {
          const tier = (usage.inFlight.has(wr.it.id) ? 1 : 0) + (usage.inFlight.has(pr.it.id) ? 1 : 0);
          const cost = tier * 10 + (handFit(pr.it, wr.it).mode === 'handsfree' ? 2 : 0) + (wi + pi) * 0.01;
          combos.push({ wr, pr, cost });
        });
      });
      let best = null;
      for (const c of combos) if (!best || c.cost < best.cost) best = c;
      if (best) {
        weaponItem = best.wr ? fromRow(best.wr, 'book') : null; pose = fromRow(best.pr, 'global');
        usedInBatch.add(pose.id); if (weaponItem) usedInBatch.add(weaponItem.id);
      } else {
        pose = fromRow(pickPoseOnly(i), 'global');
        warnings.push('未找到手位接得住的兵器组合，本套改为空手姿势（原文明写兵器时须改写姿势手位）');
      }
    } else {
      pose = fromRow(pickPoseOnly(i), 'global');
    }
    if (pose) usedInBatch.add(pose.id);
    const poseTxt = `${pose?.name || ''}${pose?.zh || ''}`;       // 姿势原文（名称 + 正文）：服饰件、头部遮挡、空中判定、机位前提都拿它核对
    const poseProp = posePropOf(pose);                  // 姿势自带器物（有则兵器槽不再另抽，提示词只写姿势原文）
    const fit = weaponItem ? handFit(pose, weaponItem) : { ok: true, mode: poseProp ? 'same' : 'none' };
    if (weaponItem) usedInBatch.add(weaponItem.id);
    recipe.handContract = pose ? buildHandContract(pose, weaponItem, fit, i % 2 === 1) : null;
    if (weaponItem && fit.mode === 'handsfree') {
      // 免手形态：提示词里写携行短语，不写兵器条目自带的「单手握持…」原文（否则与姿势手位自相矛盾）
      weaponItem = weaponItem ? { ...weaponItem, _carryText: fit.text } : null;
      warnings.push(`手位合同：姿势双手已占，「${weaponItem.name}」改写为免手形态（${fit.text}）——提示词只写这句，不写它的握持原文`);
    }

    let fxItem = null;
    if (isCombatScene || opts.element || scene === 'travel_water_wind') {
      const el = opts.element || weaponItem?.element || null;
      const typeOk = it => !it.needsType || it.needsType === weaponType(weaponItem) || it.needsType === pose?.held;
      fxItem = pickOne(fxPool, opts, usage, usedInBatch, it => typeOk(it) && (!el || !it.element || it.element === el), i, 'global')
        || pickOne(fxPool, opts, usage, usedInBatch, typeOk, i + 3, 'global');
      if (weaponItem?.element && fxItem?.element && fxItem.element !== weaponItem.element) warnings.push(`元素不一致：兵器「${weaponItem.name}」属 ${weaponItem.element}，特效「${fxItem.name}」属 ${fxItem.element}——以原文本意为准备用`);
    }
    const crowdItem = pickOne(crowdPool, opts, usage, usedInBatch, null, i, 'global');
    if (weaponItem?.safetyNote) warnings.push(`兵器安全合同：${weaponItem.safetyNote}`);
    // 姿势自带器物时兵器槽不另抽，但兵器条目里的「结构安全句」（防双头/防穿颈/全长入画）不能跟着丢——
    // 冒烟实测只写姿势原文时画出了「一剑两个剑柄」：从兵器/法宝表里借同名词条目的形制句，提示词里仍然只有一件兵器
    let propContract = null;
    if (poseProp && pose) {
      const same = weaponPool.find(it => eligible(it, opts) && weaponPropOf(it) === poseProp);
      if (same) propContract = { noun: poseProp, refId: same.id, name: same.name, structureZh: same.zh, structureEn: same.en, safetyNote: same.safetyNote || null };
    }
    if (pose) {
      // 姿势自带服饰件：只提醒、不改槽位——原文事实有这件就补进着装描写，没有就改写姿势句把这件去掉
      const attireTxt = attireAll.map(it => `${it.name || ''}${it.zh || ''}`).join('；');
      const orphan = [...new Set(poseTxt.match(POSE_GARMENT) || [])].filter(w => !attireTxt.includes(w));
      if (orphan.length) warnings.push(`姿势自带服饰件：姿势「${pose.name}」原文写了${orphan.join('、')}，但着装槽里没有同一件——原文事实有就补进着装描写，没有就改写姿势句去掉${orphan.length > 1 ? '这几件' : '这件'}（只提醒，不改槽位）`);
    }
    // 头部遮挡：全覆盖式头盔（带面甲）把脸和胡须都遮住——本套却写了胡须、或姿势要目光时，提示词必须把面甲掀起，否则按字面出图是一张看不见脸的闭盔
    const fullHelm = attireAll.find(it => /全覆盖式头盔|面甲/.test(`${it.name || ''}${it.zh || ''}`));
    if (fullHelm && pose) {
      const hidden = [];
      if (/胡|须/.test(bodyTxt)) hidden.push(`体型仪态「${recipe.attire.bodyBearing.name}」`);
      if (recipe.styling.hair && /胡|须/.test(`${recipe.styling.hair.name || ''}${recipe.styling.hair.zh || ''}`)) hidden.push(`发式槽「${recipe.styling.hair.name}」`);
      if (/目光|眼神|目视|凝视|注视|锁定|直视/.test(poseTxt)) hidden.push('姿势里的眼神');
      if (hidden.length) warnings.push(`头部遮挡：主装束「${fullHelm.name}」是全覆盖式头盔（带面甲），但本套还写了${hidden.join('、')}——提示词里把面甲掀起（或写成头盔夹在臂弯），让脸、胡须与目光露出来`);
    }
    // 器物防复制（2026-12-04 第三轮配方测试）：实测「手持青铜雷钵 × 腰挂青鼎」——两件青铜小器物，出图端容易画成同一种东西的两份。
    // 腰饰在姿势之前抽，所以等兵器和姿势自带器物都定了再回头核对；命中就丢弃腰饰并提醒（只提醒提示词里不要再写它）
    const vesselSrc = weaponItem && VESSEL.test(weaponItem.zh || '') ? `兵器「${weaponItem.name}」`
      : (propContract && VESSEL.test(propContract.structureZh || '') ? `姿势自带器物的形制句「${propContract.name}」` : null);
    const vesselWaist = recipe.styling.waistFootwear;
    if (vesselSrc && vesselWaist && VESSEL.test(`${vesselWaist.name || ''}${vesselWaist.zh || ''}`)) {
      recipe.styling.waistFootwear = null;
      warnings.push(`器物防复制：${vesselSrc}与腰饰「${vesselWaist.name}」都是鼎/钵/瓶/炉/塔/钟类小器物——腰饰已丢弃，提示词里不要再写${vesselWaist.name}（同类器物只出现一件）`);
    }
    // 腰饰手持物要占手（2026-12-04 第三轮配方测试）：「金链怀表手杖」是腰饰槽抽的，可手杖得有一只手来拄——
    // 实测配了「双手捧匣」的姿势，等于多出一只手。同样放到姿势选定后回头核对：没有空着的手、或已有兵器/姿势自带器物，就丢弃并提醒
    const heldWaist = recipe.styling.waistFootwear;
    if (heldWaist && HANDHELD_WAIST.test(`${heldWaist.name || ''}${heldWaist.zh || ''}`)
      && !(freeHandsOf(pose) >= 1 && !weaponItem && !poseProp)) {
      recipe.styling.waistFootwear = null;
      warnings.push(`手位冲突：腰饰「${heldWaist.name}」是手持物（手杖/提灯要占一只手），但本套没有空着的手——腰饰已丢弃，提示词里不要再写${heldWaist.name}`);
    }
    recipe.action = { pose, poseProp, propContract, weapon: weaponItem, spellFx: fxItem, crowdStaging: crowdItem };

    // 机位 / 光影 / 孤岛留白（强绑规则 + 空间域对齐）：场景推荐项排前面，但候选不够 3 套不重样时自动放宽到全表
    let camera;
    if (needBackView) {
      camera = cl.camera_angles.find(c => c.id === 'ca_back_34_glance') || cl.camera_angles[0];
      warnings.push('强绑规则生效：已选露背剪裁 → 机位自动锁定为 ca_back_34_glance（3/4 侧背回眸）');
    } else {
      const recCamIds = (sceneCfg.recommendedDimensions?.[gender]?.cameraAngles || []).map(x => x.split('（')[0]);
      // 机位文案写死了姿态前提（坐姿/凭栏/踏波/起跳/回眸/行走/转身/静立）时姿势要对得上；半身机位与全身立绘相悖，不进配方（存量提示词 0 份用过）
      const camOk = it => !/半身构图/.test(`${it.name || ''}${it.zh || ''}`)
        && CAMERA_POSE_NEED.every(([need, cue]) => !need.test(`${it.name || ''}${it.zh || ''}`) || cue.test(poseTxt));
      camera = pickVisual(cl.camera_angles, recCamIds, i, camOk);
    }
    const hasSheer = gender === 'female' && [recipe.attire.sleevesLayers, recipe.attire.hemsLegs].some(isSheer);
    const recLightIds = (sceneCfg.recommendedDimensions?.[gender]?.lighting || []).map(x => x.split('（')[0]);
    let lighting;
    if (hasSheer) {
      lighting = cl.lighting_sculpt.find(l => l.id === 'ls_backlight_sheer') || pickVisual(cl.lighting_sculpt, recLightIds, i);
      warnings.push('材质联动生效：已选薄纱层次 → 光影自动优先配 ls_backlight_sheer（微逆光透纱轮廓光）');
    } else {
      lighting = pickVisual(cl.lighting_sculpt, recLightIds, i);
    }
    // 留白金标是固定项、每张必带（见下方 marginGuard），不参与「孤岛留白小景」槽的轮换——否则小景槽会把金标自己再抽一遍
    const isGoldMargin = it => it.id !== 'vm_xuanpaper_pure_margin' && it.id !== 'vm_parchment_blank_margin';
    const airborne = Boolean(pose) && AIRBORNE_POSE.test(poseTxt) && !GROUNDED_CUE.test(poseTxt);
    const airFooting = airborne && AIR_FOOTING.test(poseTxt);
    const vigOk = it => isGoldMargin(it) && (!airborne || (airFooting && !GROUND_VIG.test(`${it.name || ''}${it.zh || ''}`)));
    const recVigIds = (sceneCfg.vignette || []).map(x => x.split('（')[0]);
    const vignette = pickVisual(cl.vignette_margins, recVigIds, i, it => vigOk(it) && isEnvCompatible(crowdItem, it))
      || pickVisual(cl.vignette_margins, recVigIds, i + 7, vigOk);
    if (airborne && !vignette) {
      warnings.push(airFooting
        ? '空中姿势脚下不画地面小景，只留纸面留白：本书没有可用的云朵立足点，孤岛留白槽留空，提示词只写留白金标句'
        : '空中姿势（跳跃/俯冲/凌空击技）脚下不画任何立足物，只留纸面留白：孤岛留白槽留空，提示词只写留白金标句，人物悬在纸面留白之中');
    }
    // 留白金标是固定项（不参与轮换）：冒烟实测只写场景小景时四角必被墨团/排线吃掉，金标句必须与小景同写
    const marginGuard = styleRef === 'FE-013' ? cl.vignette_margins.find(v => v.id === 'vm_xuanpaper_pure_margin') : cl.vignette_margins.find(v => v.id === 'vm_parchment_blank_margin');
    recipe.visual = { camera, lighting, vignette, marginGuard };
    if (/高空|浮云|云隙|乌云|天光/.test(`${crowdItem?.name || ''}${crowdItem?.zh || ''}${lighting?.name || ''}${lighting?.zh || ''}`)) {
      warnings.push(styleRef === 'FE-013'
        ? '顶部留白护栏：含高空/云隙元素，写词须声明「云墨与天光仅收束于画面中上部孤岛云带，顶边与四角保持大片纯白生宣留白」'
        : '顶部留白护栏：含高空/云隙元素，写词须声明「云线与天光仅收束于画面中上部一小片，顶边与四角保持大片纸面本色留白」');
    }
    if (mainFamily === 'martial') warnings.push('流派锁生效（martial）：提示词里不要出现「长内袍」三个字——连「不出现长内袍」这种否定句也别写（冒烟实测否定句照样画出甲下长袍）；正向写「腰胯以下依次是短甲裙、护胫、战靴，甲面直接接到靴筒」');

    // 如实自检：逐项列出查了什么、过没过（留白金标是固定项，不计入 recipeIds 轮换凭证）
    const allItems = [...Object.values(recipe.attire), ...Object.values(recipe.styling), ...Object.values(recipe.action), ...Object.values(recipe.visual)].filter(x => x && x.id && x !== recipe.visual.marginGuard);
    recipe.recipeIds = allItems.map(x => x.id);
    recipe.conflictCheck = lintRecipeText(allItems.map(x => x._carryText || `${x.name || ''} ${x.zh || ''}`).join('；'), textConflictPairs);
    const subAttire = [recipe.attire.necklineBack, recipe.attire.sleevesLayers, recipe.attire.hemsLegs].filter(Boolean);
    const feetItems = [...attireAll, recipe.styling.waistFootwear].filter(Boolean);
    checks.push({ name: '手位合同', ok: !weaponItem || fit.ok, detail: weaponItem ? `${pose?.name || ''}×${weaponItem.name}（${fit.mode}）` : (poseProp ? `${pose?.name || ''}（姿势自带「${poseProp}」，兵器槽不另抽）` : '空手') });
    checks.push({ name: '流派一致', ok: subAttire.every(x => isFamilyCompatible(mainFamily, x, familyRules)), detail: mainFamily });
    checks.push({ name: '身份词条', ok: allItems.every(x => identityAllowed(x, facts)), detail: `${allItems.filter(x => x.identity?.length).map(x => x.name).join('、') || '无'}` });
    checks.push({ name: '足部合一', ok: !(feetItems.some(isBarefoot) && feetItems.some(hasBootOrShoe)), detail: feetItems.filter(isBarefoot).map(x => x.name).join('、') || '—' });
    checks.push({ name: '袖型兼容', ok: !(pose?.needsSleeves && sleeveBare), detail: pose?.needsSleeves ? '姿势依赖宽袖' : '—' });
    checks.push({ name: '文本互斥', ok: !recipe.conflictCheck.some(c => c.severity === 'error'), detail: `${recipe.conflictCheck.length} 条命中` });
    recipe.selfCheck = { passed: checks.filter(c => c.ok).length, total: checks.length, failed: checks.filter(c => !c.ok).map(c => c.name) };
    recipes.push(recipe);
  }

  return {
    meta: {
      bookId, bookTitle: bookInfo.title, world, styleRef, gender, scene, sceneLabel: sceneCfg.label, scenePriority: sceneCfg.priority,
      vibe: vibe || '不限', existingPortraitsInBook: usage.totalPortraits, inFlightInBook: usage.inFlightCount,
      batchFamiliesCapped: [...penaltyFamilies], minorMode: minor, facts,
      thinSlots: thinSlots.map(s => ({ slot: s.slot, eligible: s.eligible, identityLocked: s.identityLocked, ids: s.ids })),
      paletteSentence: palette?.contractSentence || palette?.paletteSentence || '',
      paletteBase: palette?.base || [], paletteAccent: palette?.accent || [], auxTraditionalColors: palette?.auxTraditionalColors || [],
    },
    recipes,
  };
}

function fmtItem(label, it) {
  if (!it) return `  - ${label}：（无）`;
  const used = it._used > 0 ? ` [${it._scope === 'global' ? '全库' : '本书'}已用 ${it._used} 次]` : ' [新]';
  const body = it._carryText ? `（免手形态，提示词只写这句）${it._carryText}` : (it.zh || it.texture || it.note || '');
  return `  - ${label}：【${it.name}】(${it.id})${used}\n    中：${body}${it.en && !it._carryText ? `\n    英：${it.en}` : ''}`;
}

function printHuman(result) {
  const m = result.meta;
  console.log(`\n====================================================================`);
  console.log(`📚 书目：${m.bookTitle}（${m.bookId}｜${m.world}｜垫图 ${m.styleRef}｜已入库 ${m.existingPortraitsInBook} 张${m.inFlightInBook ? `｜在建 ${m.inFlightInBook} 张` : ''}）`);
  console.log(`🎬 场景：${m.sceneLabel}（${m.scene}，优先级 P${m.scenePriority}）｜性别：${m.gender}｜气质：${m.vibe}${m.facts.length ? `｜原文事实：${m.facts.join('、')}` : ''}${m.minorMode ? '｜⚠ 幼态模式（maxLevel=0，零媚态姿势）' : ''}`);
  if (m.batchFamiliesCapped.length) console.log(`🎛 批内流派配额：在途批次里 ${m.batchFamiliesCapped.join('、')} 已满 3 人，本批主装束优先换别的流派`);
  if (m.thinSlots?.length) {
    console.log(`⚠ 槽位过薄（本书·本性别·本场景下可选积木少于候选数，同批角色必然撞款——这是库存问题，轮换救不了；该槽位以原文为准，或补积木）：`);
    for (const s of m.thinSlots) console.log(`    · ${s.slot}：可选 ${s.eligible} 条${s.identityLocked ? `（另有 ${s.identityLocked} 条须 --facts 给出原文事实才放行）` : ''} → ${s.ids.join(', ') || '无'}`);
  }
  if (m.paletteSentence) console.log(`🎨 色彩谱合同：${m.paletteSentence}`);
  if (m.auxTraditionalColors?.length) console.log(`🖌 推荐辅助传统色：${m.auxTraditionalColors.map(c => `${c.name}(${c.usage})`).join('；')}`);
  console.log(`🔒 固定项（本脚本不抽，由原文/档案与机器锁决定）：年龄·性别·发色瞳色·体型·族群阵营·标志器物｜原文明写的衣色衣型与成名场景招式｜书目垫图·色彩谱·专属锚｜手位合同与兵器安全握持｜留白金标句`);
  console.log(`🎲 通配项（原文没写细的部分，按 least-used + 批内去重自动轮换）：剪裁细节 / 发饰腰饰鞋履 / 面料纹样 / 姿势变体 / 兵器法宝形制 / 术法特效 / 远景配角 / 机位光影 / 孤岛留白小景`);
  console.log(`====================================================================`);
  for (const r of result.recipes) {
    const sc = r.selfCheck;
    console.log(`\n【候选配方 #${r.index}｜流派:${r.styleFamily}｜主焦点:${r.focusAnchor}｜自检 ${sc.passed}/${sc.total}${sc.failed.length ? ` 未过：${sc.failed.join('、')}` : ''}】`);
    if (r.handContract?.pose) {
      console.log(`  🤚 手位合同（观者视角，写进 prompt.txt 与 checklist.md）：${r.handContract.sentence}`);
    }
    if (m.gender === 'female') {
      console.log(fmtItem('廓形腰臀', r.attire.silhouette));
      console.log(fmtItem('领口/肩背', r.attire.necklineBack));
      console.log(fmtItem('袖型/外披', r.attire.sleevesLayers));
      console.log(fmtItem('下摆/腿部', r.attire.hemsLegs));
    } else {
      console.log(fmtItem('男装/战甲', r.attire.mainAttire));
      console.log(fmtItem('体型/仪态', r.attire.bodyBearing));
    }
    console.log(fmtItem('发式', r.styling.hair));
    if (r.styling.headFaceMark) console.log(fmtItem('发饰/标记', r.styling.headFaceMark));
    if (r.styling.waistFootwear) console.log(fmtItem('腰饰/鞋履', r.styling.waistFootwear));
    console.log(fmtItem('面料质感', r.styling.fabric));
    console.log(fmtItem('专属纹样', r.styling.motif));
    console.log(fmtItem('动态姿态', r.action.pose));
    if (r.action.weapon) console.log(fmtItem('兵器/法宝', r.action.weapon));
    else if (r.action.poseProp) {
      console.log(`  - 兵器/法宝：（姿势自带「${r.action.poseProp}」，提示词只写姿势原文，不另加兵器）`);
      const pc = r.action.propContract;
      if (pc) console.log(`  - 兵器结构合同（同一件${pc.noun}，只借形制句防双头/防穿颈；握持动作以姿势为准）：【${pc.name}】(${pc.refId})\n    中：${pc.structureZh}\n    英：${pc.structureEn}${pc.safetyNote ? `\n    ⚠ ${pc.safetyNote}` : ''}`);
      else console.log(`  - 兵器结构合同：兵器表里没有同名词条目，按 POSES/PLAYBOOK 兵器正向描述法手写每一端（只有一端有刃尖、另一端是握柄）`);
    }
    if (r.action.spellFx) console.log(fmtItem('水墨/非凡特效', r.action.spellFx));
    if (r.action.crowdStaging) console.log(fmtItem('远景配角填充', r.action.crowdStaging));
    console.log(fmtItem('镜头机位', r.visual.camera));
    console.log(fmtItem('光影塑形', r.visual.lighting));
    console.log(fmtItem('孤岛留白', r.visual.vignette));
    if (r.visual.marginGuard) console.log(fmtItem('留白金标（固定项，必带）', { ...r.visual.marginGuard, _used: 0 }));
    for (const c of r.checks) console.log(`  ${c.ok ? '✓' : '✗'} 自检·${c.name}：${c.detail}`);
    if (r.conflictCheck.length) { console.log(`  ✗ 互斥自检命中：`); r.conflictCheck.forEach(c => console.log(`    · [${c.severity}] ${c.message}`)); }
    if (r.recipeIds?.length) console.log(`  🔖 写入 meta.json.recipeIds：${JSON.stringify(r.recipeIds)}`);
    if (r.warnings.length) { console.log(`  ⚠ 联动与冲突提醒：`); r.warnings.forEach(w => console.log(`    · ${w}`)); }
  }
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--stats') out.stats = true;
    else if (a === '--coverage') out.coverage = true;
    else if (a === '--json') out.json = true;
    else if (a === '--full') out.full = true;
    else if (a === '--book') out.book = argv[++i];
    else if (a === '--gender') out.gender = argv[++i];
    else if (a === '--scene') out.scene = argv[++i];
    else if (a === '--vibe') out.vibe = argv[++i];
    else if (a === '--facts') out.facts = argv[++i];
    else if (a === '--element') out.element = argv[++i];
    else if (a === '--weapon') out.weapon = argv[++i];
    else if (a === '--max-level') out.maxLevel = Number(argv[++i]);
    else if (a === '--candidates') out.candidates = Number(argv[++i]);
    else if (a === '--exclude') out.exclude = (argv[++i] || '').split(',').filter(Boolean);
    else if (a === '-h' || a === '--help') out.help = true;
  }
  return out;
}

function printCoverage(args, bank) {
  const routing = bank['scene-routing'];
  const scenes = Object.keys(routing.scenes);
  if (args.book) {
    const cov = slotCoverage(args, bank);
    console.log(`=== 槽位覆盖度：${cov.bookTitle}（${cov.bookId}｜${cov.world}）｜${cov.gender}｜场景 ${cov.scene}${cov.facts.length ? `｜原文事实 ${cov.facts.join('、')}` : ''}${cov.minor ? '｜幼态模式' : ''} ===`);
    for (const s of cov.slots) {
      const mark = s.eligible < 3 ? '✗' : s.eligible < 6 ? '⚠' : '✓';
      console.log(`  ${mark} ${s.slot.padEnd(5, '　')} 可选 ${String(s.eligible).padStart(3)} / 共 ${String(s.total).padStart(3)}${s.identityLocked ? `｜身份锁 ${s.identityLocked}（--facts 放行）` : ''}　${s.ids.join(', ') || '—'}`);
    }
    console.log(`  （✗ 不足 3 条：同批必撞款　⚠ 不足 6 条：一本几十人就会重复　✓ 暂够用）`);
    return;
  }
  // 全库矩阵：每格 = 该书该性别在 10 个场景里「最薄」时候的可选条数（轮换的下限由最薄场景决定）；女/男槽位名不同，取并集，不适用的格子留 —
  const slotNames = [...new Set(['female', 'male'].flatMap(gender => slotCoverage({ book: 'xuanjianxianzu', gender }, bank).slots.map(s => s.slot)))];
  const lines = [];
  for (const bid of Object.keys(routing.bookWorlds.books)) for (const gender of ['female', 'male']) {
    const mins = Object.fromEntries(slotNames.map(n => [n, null]));
    for (const scene of scenes) {
      let cov; try { cov = slotCoverage({ book: bid, gender, scene }, bank); } catch { continue; }
      for (const s of cov.slots) mins[s.slot] = mins[s.slot] == null ? s.eligible : Math.min(mins[s.slot], s.eligible);
    }
    lines.push({ bid, gender, mins });
  }
  console.log(`=== 槽位覆盖度矩阵（可选积木数，取 10 个场景里的最小值；✗<3 同批必撞款　⚠<6 几十人即重复　— 不适用）===`);
  console.log(`${'书/性别'.padEnd(10, '　')}${slotNames.map(n => n.padEnd(5, '　')).join('')}`);
  for (const l of lines) {
    const cells = slotNames.map(n => { const v = l.mins[n]; if (v == null) return '—'.padEnd(5, '　'); const t = v < 3 ? `✗${v}` : v < 6 ? `⚠${v}` : `${v}`; return t.padEnd(5, '　'); });
    console.log(`${(routing.bookWorlds.books[l.bid].title + (l.gender === 'female' ? '·女' : '·男')).padEnd(10, '　')}${cells.join('')}`);
  }
  console.log(`\n看单书明细：node analysis/立绘成品/legacy/pick-recipe-v2.1.mjs --coverage --book <书id> --gender <female|male> [--scene 场景id] [--facts "原文事实"]`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  // 冻结件：--character 走新引擎，不在这里（正式入口 analysis/立绘成品/pick-recipe.mjs）
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(`用法（旧抽取器 v2.1，冻结件；正式出配方用 analysis/立绘成品/pick-recipe.mjs）：
  node analysis/立绘成品/legacy/pick-recipe-v2.1.mjs --stats
  node analysis/立绘成品/legacy/pick-recipe-v2.1.mjs --coverage [--book <书id> --gender <female|male> --scene <场景id>]   槽位覆盖度：每个通配槽位在本书真正可选几条
  node analysis/立绘成品/legacy/pick-recipe-v2.1.mjs --book <书id> --gender <female|male> --scene <场景id> [--vibe 气质] [--facts "原文事实,逗号分隔"] [--element 元素] [--weapon 兵器词] [--max-level 0-3] [--candidates 3] [--exclude id1,id2] [--full] [--json]

固定项不抽：年龄/性别/发色瞳色/体型/族群阵营/标志器物、原文明写的衣色衣型与成名场景招式、书目垫图色彩谱专属锚、手位合同与安全握持。
通配项自动轮换：剪裁细节、发饰腰饰鞋履、面料纹样、姿势变体、兵器法宝形制、术法特效、远景配角、机位光影、孤岛留白。
--facts：给出原文事实才会放行身份类词条（如 "白发,老者,僧侣,眉心朱砂"）；含幼/童/少年等事实自动进入幼态模式。`);
    process.exit(0);
  }
  const bank = loadBank();
  if (args.coverage) { printCoverage(args, bank); process.exit(0); }
  if (args.stats) {
    const s = bankStats(bank);
    if (args.json) console.log(JSON.stringify(s, null, 2));
    else {
      console.log(`=== DBST Prompt Bank 健康总览 ===`);
      console.log(`文件数：${s.totalFiles}｜结构化积木总数：${s.totalEntries}（已实证 verified=${s.verifiedCount}）`);
      console.log(`场景路由：${s.scenesCount} 类｜冲突规则：${s.conflictsCount} 条｜书目映射：${s.booksCount} 本｜重复 ID：${s.duplicateIds.length}`);
      for (const [f, info] of Object.entries(s.files)) {
        const g = Object.entries(info.groups).map(([k, v]) => `${k}=${v}`).join(', ');
        console.log(`  - ${f.padEnd(22)} ${String(info.count).padStart(4)} 条${g ? ` (${g})` : ''}`);
      }
    }
    process.exit(0);
  }
  const res = pickRecipes(args, bank);
  if (args.json) console.log(JSON.stringify(res, null, 2));
  else printHuman(res);
}
