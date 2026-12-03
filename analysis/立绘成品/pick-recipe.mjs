#!/usr/bin/env node
// 多维提示词积木库场景路由与全库防重复抽选脚本（2026-12-03）
// 依据：skills/dbst/prompt-bank/ 10 张结构化 JSON 积木库 + plugin/data/books/<书id>/portraits.json 历史频次统计
//
// 用法：
//   node analysis/立绘成品/pick-recipe.mjs --stats
//   node analysis/立绘成品/pick-recipe.mjs --book xuanjianxianzu --gender female --scene battle_spell --vibe 清冷 --candidates 3
//   node analysis/立绘成品/pick-recipe.mjs --book xuanjianxianzu --gender male --scene battle_melee --vibe 凶悍 --weapon 锤
//   node analysis/立绘成品/pick-recipe.mjs --book guimizhizhu --gender female --scene western_combat --vibe 妩媚 --json
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
export const BANK_DIR = path.join(ROOT, 'skills', 'dbst', 'prompt-bank');
const BOOKS_DATA_DIR = path.join(ROOT, 'plugin', 'data', 'books');
const WORK_BOOKS_DIR = path.join(import.meta.dirname, 'books');

const BANK_FILES = [
  'female-attire.json',
  'male-attire.json',
  'hair-accessories.json',
  'weapons-artifacts.json',
  'spell-fx.json',
  'poses-combat.json',
  'crowd-staging.json',
  'camera-lighting.json',
  'fabrics-motifs.json',
  'scene-routing.json',
];

const readJSON = p => JSON.parse(fs.readFileSync(p, 'utf8'));

export function loadBank(bankDir = BANK_DIR) {
  const bank = {};
  for (const f of BANK_FILES) {
    const key = f.replace(/\.json$/, '');
    bank[key] = readJSON(path.join(bankDir, f));
  }
  return bank;
}

export function bankStats(bank = loadBank()) {
  const files = {};
  let totalEntries = 0;
  let verifiedCount = 0;
  const allIds = [];
  for (const [k, data] of Object.entries(bank)) {
    const groups = {};
    let count = 0;
    for (const [gk, gv] of Object.entries(data)) {
      if (Array.isArray(gv) && gv.length && typeof gv[0] === 'object' && gv[0].id) {
        groups[gk] = gv.length;
        count += gv.length;
        totalEntries += gv.length;
        for (const item of gv) {
          allIds.push(item.id);
          if (item.verified === true) verifiedCount++;
        }
      }
    }
    files[k] = { count, groups };
  }
  const dupIds = allIds.filter((id, i) => allIds.indexOf(id) !== i);
  return {
    totalFiles: Object.keys(bank).length,
    totalEntries,
    verifiedCount,
    scenesCount: Object.keys(bank['scene-routing']?.scenes || {}).length,
    conflictsCount: (bank['scene-routing']?.globalConflicts || []).length,
    booksCount: Object.keys(bank['scene-routing']?.bookWorlds?.books || {}).length,
    duplicateIds: [...new Set(dupIds)],
    files,
  };
}

// 扫描指定书目已入库立绘（portraits.json）＋ 工作区在建批次（books/<书id>/*/{meta.json,prompt.txt}），计算高频降权表
export function scanBookUsage(bookId, opts = {}) {
  const pf = path.join(BOOKS_DATA_DIR, bookId, 'portraits.json');
  const ingestedIds = new Set();
  const corpus = [];
  if (fs.existsSync(pf)) {
    const data = readJSON(pf);
    for (const [cid, v] of Object.entries(data)) {
      ingestedIds.add(cid);
      corpus.push(`${v?.prompt || ''}\n${v?.archive || ''}`);
    }
  }
  const workDir = opts.workBookDir || path.join(WORK_BOOKS_DIR, bookId);
  const recipeIdHits = new Map();
  let inFlightCount = 0;
  if (fs.existsSync(workDir)) {
    for (const ent of fs.readdirSync(workDir, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const cid = ent.name;
      const cdir = path.join(workDir, cid);
      const mf = path.join(cdir, 'meta.json');
      if (fs.existsSync(mf)) {
        try {
          const meta = readJSON(mf);
          if (Array.isArray(meta?.recipeIds)) {
            for (const rid of meta.recipeIds) {
              recipeIdHits.set(rid, (recipeIdHits.get(rid) || 0) + 1);
            }
          }
        } catch { /* ignore malformed meta */ }
      }
      if (!ingestedIds.has(cid)) {
        const prf = path.join(cdir, 'prompt.txt');
        if (fs.existsSync(prf)) {
          inFlightCount++;
          corpus.push(fs.readFileSync(prf, 'utf8'));
        }
      }
    }
  }
  return { totalPortraits: ingestedIds.size, inFlightCount, corpus, recipeIdHits };
}

function itemUsageCount(item, corpus, recipeIdHits) {
  const exactHits = recipeIdHits?.get(item.id) || 0;
  if (!corpus.length) return exactHits;
  const keys = [];
  if (item.name) {
    // 拆出 2-6 字核心词作为历史频次探针
    const clean = item.name.replace(/[（(][^）)]*[）)]/g, '').trim();
    if (clean.length >= 2 && clean.length <= 8) keys.push(clean);
  }
  if (/高侧开衩|高开衩/.test(`${item.name || ''}${item.zh || ''}`)) keys.push('高侧开衩', '高开衩');
  if (/白玉桂花簪/.test(`${item.name || ''}${item.zh || ''}`)) keys.push('白玉桂花簪');
  let textHits = 0;
  if (keys.length) {
    for (const txt of corpus) {
      if (keys.some(k => txt.includes(k))) textHits++;
    }
  }
  return Math.max(textHits, exactHits);
}

// 统一世界观兼容判定（兼容 eastern_xianxia / eastern_wuxia / western_fantasy / eastern_general / book id）
function matchesWorld(item, bookId, world, styleRef) {
  if (Array.isArray(item.books) && item.books.length) {
    const okBook = item.books.some(b =>
      b === bookId ||
      b === 'all' ||
      (world.startsWith('eastern') && /shared_eastern|eastern/.test(b)) ||
      (world === 'western_fantasy' && /shared_western|western/.test(b))
    );
    if (!okBook) return false;
  }
  if (Array.isArray(item.worlds) && item.worlds.length) {
    const okW = item.worlds.some(w =>
      w === world ||
      w === 'all' ||
      w === 'both' ||
      (world.startsWith('eastern') && /eastern|xianxia|wuxia|xuanhuan|all/.test(w)) ||
      (world === 'western_fantasy' && /western|victorian|steampunk|all/.test(w))
    );
    if (!okW) return false;
  }
  if (item.styleChannel && item.styleChannel !== 'both') {
    const isInk = styleRef === 'FE-013';
    if (isInk && item.styleChannel !== 'ink_fe013') return false;
    if (!isInk && item.styleChannel !== 'pen_fh040_fd012') return false;
  }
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
  if (gender === 'male' && /钗|步摇|凤冠|霞帔|轻纱面纱|白色帷帽|眼影|腮红|蝶纹|桂花簪|眉心红痣|银白璎珞|素白软底绣履|花钗|蝴蝶结|娇柔/.test(txt)) {
    return false;
  }
  if (gender === 'female' && /光头|戒疤|僧侣|长须|短须|胡须|兜鍪|凤翅盔|乌纱高帽/.test(txt)) {
    return false;
  }
  return true;
}

function matchesContextGuards(item, opts) {
  const txt = `${item.name || ''} ${item.zh || ''}`;
  // 僧侣/佛门专属形制仅在明确指定 僧/佛/禅 气质时放行
  if (/僧侣|戒疤|光头/.test(txt) && !/僧|佛|禅/.test(opts.vibe || '')) return false;
  // 坐姿/玉台专属下摆不进入站立战斗场景
  if (/battle|combat|standoff/.test(opts.scene) && /玉台|垂落玉台|跪坐|端坐/.test(txt)) return false;
  return true;
}

function weaponFamilyOf(text) {
  if (!text) return null;
  if (/长剑|直刃|飞剑|剑锋|剑身|横剑|拔剑|剑诀/.test(text)) return 'sword';
  if (/长枪|矛|戟|枪杆/.test(text)) return 'polearm';
  if (/长刀|大刀|刀锋|斩刀|横刀/.test(text)) return 'blade';
  if (/瓜棱|金锤|战锤|短柄.*锤|挥锤|擎锤/.test(text)) return 'hammer';
  if (/长弓|弯弓|拉弓|箭/.test(text)) return 'bow';
  if (/短刃|匕首|刺出/.test(text)) return 'dagger';
  if (/左轮|火枪|步枪|手杖|怀表/.test(text)) return 'western';
  return null;
}

function isPoseCompatibleWithWeapon(pose, weaponItem) {
  const poseText = `${pose.name || ''} ${pose.zh || ''}`;
  const poseFam = weaponFamilyOf(poseText);
  if (!poseFam) return true; // 空手/施法/通用身法姿势兼容任意法宝或武器
  if (!weaponItem) return false; // 无武器场景不选强绑特定冷兵器的动作
  const wpText = `${weaponItem.name || ''} ${weaponItem.zh || ''}`;
  const wpFam = weaponFamilyOf(wpText);
  if (!wpFam) return false; // 法宝（钵/玉简/镜等）不配「横剑/挥锤/拉弓」等强绑冷兵器动作
  return poseFam === wpFam;
}

function isSideSlit(item) {
  return /高侧开衩|高开衩|侧开衩|side slit/i.test(`${item.id} ${item.name} ${item.zh || ''} ${item.en || ''}`);
}

function isOpenBack(item) {
  return /露背|open back|lace-up back|backless/i.test(`${item.id} ${item.name} ${item.zh || ''} ${item.en || ''}`);
}

function isSheer(item) {
  return /透纱|蝉翼|薄纱|sheer|gauze/i.test(`${item.id} ${item.name} ${item.zh || ''} ${item.en || ''}`);
}

// 确定性哈希，保证同参数可复现、跨候选有差异
function stableHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 1000;
}

function rankPool(pool, opts, usage, usedInBatch, seedOffset = 0) {
  const { bookId, world, styleRef, gender, scene, vibe, element, weapon, maxLevel, exclude } = opts;
  const { corpus, recipeIdHits } = usage;
  const filtered = pool.filter(it => {
    if (!it || !it.id) return false;
    if (exclude.has(it.id)) return false;
    if (!matchesWorld(it, bookId, world, styleRef)) return false;
    if (!matchesGender(it, gender)) return false;
    if (!matchesContextGuards(it, opts)) return false;
    if (maxLevel != null && typeof it.level === 'number' && it.level > maxLevel) return false;
    return true;
  });

  const scored = filtered.map(it => {
    let score = 0;
    if (Array.isArray(it.scenes) && it.scenes.includes(scene)) score += 30;
    if (vibe && Array.isArray(it.vibes) && it.vibes.some(v => v.includes(vibe) || vibe.includes(v))) score += 22;
    if (element && it.element && (it.element === element || it.element.includes(element))) score += 35;
    if (weapon && `${it.name}${it.zh || ''}${it.en || ''}`.includes(weapon)) score += 45;
    if (Array.isArray(it.books) && it.books.includes(bookId)) score += 18;
    if (it.verified === true) score += 8;
    // 历史频次降权：同书用过越多次越往后排，彻底防撞款；meta.json 精确命中的在建批次积木额外强降权
    const hist = itemUsageCount(it, corpus, recipeIdHits);
    const exactBatchHits = recipeIdHits?.get(it.id) || 0;
    score -= Math.min(hist * 2.5, 25);
    if (exactBatchHits > 0) score -= Math.min(exactBatchHits * 15, 45);
    // 配额项温和降权，确保优先展示非高开衩/非桂花簪的新鲜方案
    if (typeof it.quotaPerBatch === 'number' && it.quotaPerBatch <= 2) score -= 12;
    // 已在前面候选里抽过的直接强降权，保证 3 套候选互不重样
    if (usedInBatch.has(it.id)) score -= 80;
    // 轻微确定性扰动打破平分
    score += (stableHash(`${it.id}:${bookId}:${scene}:${vibe || ''}:${seedOffset}`) % 9) * 0.5;
    return { it, score, hist };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored;
}

function pickOne(pool, opts, usage, usedInBatch, extraFilter = null, seedOffset = 0) {
  const ranked = rankPool(pool, opts, usage, usedInBatch, seedOffset);
  for (const row of ranked) {
    if (extraFilter && !extraFilter(row.it)) continue;
    usedInBatch.add(row.it.id);
    return { ...row.it, _histHits: row.hist };
  }
  return null;
}

export function pickRecipes(rawOpts = {}, bank = loadBank()) {
  const routing = bank['scene-routing'];
  const bookId = rawOpts.book || 'xuanjianxianzu';
  const bookInfo = routing.bookWorlds.books[bookId];
  if (!bookInfo) {
    throw new Error(`未知书目 id: ${bookId}（支持：${Object.keys(routing.bookWorlds.books).join(', ')}）`);
  }
  const world = bookInfo.world;
  const styleRef = bookInfo.styleRef;
  const gender = rawOpts.gender === 'male' ? 'male' : 'female';
  const scene = rawOpts.scene || (world === 'western_fantasy' ? 'western_combat' : 'battle_spell');
  const sceneCfg = routing.scenes[scene];
  if (!sceneCfg) {
    throw new Error(`未知场景 id: ${scene}（支持：${Object.keys(routing.scenes).join(', ')}）`);
  }

  const count = Math.max(1, Math.min(Number(rawOpts.candidates || 3), 6));
  const exclude = new Set(Array.isArray(rawOpts.exclude) ? rawOpts.exclude : []);
  const opts = {
    bookId,
    world,
    styleRef,
    gender,
    scene,
    vibe: rawOpts.vibe || '',
    element: rawOpts.element || '',
    weapon: rawOpts.weapon || '',
    maxLevel: rawOpts.maxLevel != null ? Number(rawOpts.maxLevel) : null,
    exclude,
  };

  const usage = scanBookUsage(bookId, { workBookDir: rawOpts.workBookDir });
  const { totalPortraits, inFlightCount } = usage;
  const palette = bank['fabrics-motifs'].palettes_by_book[bookId];

  // 汇总各维度池
  const fa = bank['female-attire'];
  const ma = bank['male-attire'];
  const ha = bank['hair-accessories'];
  const wp = bank['weapons-artifacts'];
  const fx = bank['spell-fx'];
  const ps = bank['poses-combat'];
  const cr = bank['crowd-staging'];
  const cl = bank['camera-lighting'];
  const fm = bank['fabrics-motifs'];

  // 按场景精准分池：防战斗场景抽进朝堂/渡口配角，也防文戏抽进厮杀战阵
  const isCombatScene = /battle|combat|standoff/.test(scene);
  const posePool = (() => {
    if (scene === 'battle_melee') {
      return [...ps.combat_melee, ...(gender === 'female' ? ps.agile_martial_female : []), ...ps.standoff_presence];
    }
    if (scene === 'battle_spell' || scene === 'battle_aerial') {
      return [...ps.combat_spell_aerial, ...(gender === 'female' ? ps.agile_martial_female : []), ...ps.standoff_presence];
    }
    if (scene === 'western_combat') {
      return [...ps.combat_melee, ...ps.combat_spell_aerial, ...(gender === 'female' ? ps.agile_martial_female : []), ...ps.standoff_presence];
    }
    if (scene === 'standoff') {
      return [...ps.standoff_presence, ...(gender === 'female' ? ps.agile_martial_female : []), ...ps.combat_spell_aerial];
    }
    return [...ps.leisure_alluring, ...ps.standoff_presence, ...(gender === 'female' ? ps.agile_martial_female : [])];
  })();
  const weaponPool = world === 'western_fantasy'
    ? [...wp.western_weapons]
    : (scene === 'battle_melee'
      ? [...wp.eastern_cold_weapons]
      : (scene === 'battle_spell' ? [...wp.xianxia_artifacts, ...wp.eastern_cold_weapons] : [...wp.eastern_cold_weapons, ...wp.xianxia_artifacts]));
  const fxPool = world === 'western_fantasy'
    ? [...fx.western_engraving_fx, ...fx.dynamic_atmosphere]
    : [...fx.eastern_ink_fx, ...fx.dynamic_atmosphere];
  const crowdPool = (() => {
    if (isCombatScene) return [...cr.duel_standoff, ...cr.group_battle];
    if (scene === 'travel_water_wind') return [...cr.escort_arrival, ...cr.duel_standoff];
    return [...cr.court_daily, ...cr.escort_arrival];
  })();

  const usedInBatch = new Set();
  let sideSlitUsed = 0;
  const maxSideSlitInSuggestions = 1; // 每次推荐的 3 套里至多 1 套带高侧开衩，强推多元化！
  const recipes = [];

  for (let i = 0; i < count; i++) {
    const conflictsTriggered = [];
    const recipe = { index: i + 1, attire: {}, styling: {}, action: {}, visual: {}, warnings: conflictsTriggered };

    if (gender === 'female') {
      const sil = pickOne(fa.silhouettes, opts, usage, usedInBatch, null, i);
      const neck = pickOne(fa.necklines_back, opts, usage, usedInBatch, null, i + 3);
      const sleeve = pickOne(fa.sleeves_layers, opts, usage, usedInBatch, it => {
        // 避免「抹胸」与薄纱互斥（gc_bandeau_x_sheer）
        if (neck && /抹胸|bandeau/i.test(`${neck.name}${neck.zh}`) && isSheer(it)) return false;
        return true;
      }, i + 5);
      const hem = pickOne(fa.hems_legs, opts, usage, usedInBatch, it => {
        if (isSideSlit(it) && sideSlitUsed >= maxSideSlitInSuggestions) return false;
        // 防止同套里既写高腰束带又写露腰腹
        if (sil && /露腰|crop/i.test(`${sil.name}${sil.zh}`) && /高腰束带|腰封/.test(`${it.name}${it.zh}`)) return false;
        return true;
      }, i + 7);
      if (hem && isSideSlit(hem)) {
        sideSlitUsed++;
        conflictsTriggered.push('配额提醒：本套含高侧开衩（单批女角上限 ≤2 人，同批其余角色须走无开衩路线）');
      }
      if (hem && Array.isArray(hem.conflicts) && hem.conflicts.includes('petite_keyword')) {
        conflictsTriggered.push('风控提醒：本套含落地透纱透腿，严禁在提示词中出现「娇小/petite」等词（防豆包风控拒答）');
      }
      recipe.attire = { silhouette: sil, necklineBack: neck, sleevesLayers: sleeve, hemsLegs: hem };
    } else {
      const mainPool = world === 'western_fantasy'
        ? ma.western_attire
        : (/battle_melee|standoff/.test(scene) ? [...ma.armor_martial, ...ma.robes_literati] : [...ma.robes_literati, ...ma.armor_martial]);
      const mainAttire = pickOne(mainPool, opts, usage, usedInBatch, null, i);
      const bearing = pickOne(ma.body_bearing, opts, usage, usedInBatch, null, i + 4);
      recipe.attire = { mainAttire, bodyBearing: bearing };
    }

    // 发饰、配饰、面料与纹样
    const hair = pickOne(gender === 'female' ? ha.female_hair : ha.male_hair, opts, usage, usedInBatch, null, i);
    const mark = pickOne(ha.head_face_marks, opts, usage, usedInBatch, null, i + 2);
    const waistFoot = pickOne(ha.waist_footwear, opts, usage, usedInBatch, null, i + 4);
    const fabric = pickOne(fm.fabrics, opts, usage, usedInBatch, null, i);
    const motif = pickOne(fm.motifs, opts, usage, usedInBatch, null, i + 1);
    recipe.styling = { hair, headFaceMark: mark, waistFootwear: waistFoot, fabric, motif };

    // 动作、兵器、法术特效、配角填充（先选兵器/法宝，再按兵器兼容性抽选动作防「挥锤配长剑」「横剑配雷钵」）
    const needBackView = gender === 'female' && recipe.attire.necklineBack && isOpenBack(recipe.attire.necklineBack);
    const weaponItem = (isCombatScene || opts.weapon)
      ? pickOne(weaponPool, opts, usage, usedInBatch, null, i)
      : null;
    const pose = pickOne(posePool, opts, usage, usedInBatch, it => {
      if (needBackView && !/回眸|背|back/i.test(`${it.facing || ''}${it.name}${it.zh || ''}`)) return false;
      return isPoseCompatibleWithWeapon(it, weaponItem);
    }, i) || pickOne(posePool, opts, usage, usedInBatch, it => {
      if (needBackView) return /回眸|背|back/i.test(`${it.facing || ''}${it.name}${it.zh || ''}`);
      return true;
    }, i + 9) || pickOne(posePool, opts, usage, usedInBatch, null, i + 13);

    const fxItem = (isCombatScene || opts.element || scene === 'travel_water_wind')
      ? pickOne(fxPool, opts, usage, usedInBatch, null, i)
      : null;
    const crowdItem = pickOne(crowdPool, opts, usage, usedInBatch, null, i);

    if (weaponItem && weaponItem.safetyNote) {
      conflictsTriggered.push(`兵器安全合同：${weaponItem.safetyNote}`);
    }
    recipe.action = { pose, weapon: weaponItem, spellFx: fxItem, crowdStaging: crowdItem };

    // 机位、光影与孤岛留白（强绑冲突规则！）
    let camera;
    if (needBackView) {
      camera = cl.camera_angles.find(c => c.id === 'ca_back_34_glance') || cl.camera_angles[0];
      conflictsTriggered.push('强绑规则生效：已选露背剪裁 → 机位自动锁定为 ca_back_34_glance（3/4 侧背回眸）');
    } else {
      const recCamIds = (sceneCfg.recommendedDimensions?.[gender]?.cameraAngles || []).map(x => x.split('（')[0]);
      const recCams = cl.camera_angles.filter(c => recCamIds.includes(c.id));
      camera = pickOne(recCams.length ? recCams : cl.camera_angles, opts, usage, usedInBatch, null, i);
    }

    const hasSheer = gender === 'female' && (
      (recipe.attire.sleevesLayers && isSheer(recipe.attire.sleevesLayers)) ||
      (recipe.attire.hemsLegs && isSheer(recipe.attire.hemsLegs))
    );
    let lighting;
    const recLightIds = (sceneCfg.recommendedDimensions?.[gender]?.lighting || []).map(x => x.split('（')[0]);
    const recLights = cl.lighting_sculpt.filter(l => recLightIds.includes(l.id));
    if (hasSheer) {
      lighting = cl.lighting_sculpt.find(l => l.id === 'ls_backlight_sheer') || pickOne(recLights.length ? recLights : cl.lighting_sculpt, opts, usage, usedInBatch, null, i);
      conflictsTriggered.push('材质联动生效：已选薄纱层次 → 光影自动优先配 ls_backlight_sheer（微逆光透纱轮廓光）');
    } else {
      lighting = pickOne(recLights.length ? recLights : cl.lighting_sculpt, opts, usage, usedInBatch, null, i);
    }
    const recVigIds = (sceneCfg.vignette || []).map(x => x.split('（')[0]);
    const recVigs = cl.vignette_margins.filter(v => recVigIds.includes(v.id));
    const vignette = pickOne(recVigs.length ? recVigs : cl.vignette_margins, opts, usage, usedInBatch, null, i);
    recipe.visual = { camera, lighting, vignette };

    recipe.recipeIds = [
      ...Object.values(recipe.attire),
      ...Object.values(recipe.styling),
      ...Object.values(recipe.action),
      ...Object.values(recipe.visual),
    ].filter(x => x && x.id).map(x => x.id);

    recipes.push(recipe);
  }

  return {
    meta: {
      bookId,
      bookTitle: bookInfo.title,
      world,
      styleRef,
      gender,
      scene,
      sceneLabel: sceneCfg.label,
      scenePriority: sceneCfg.priority,
      vibe: opts.vibe || '不限',
      existingPortraitsInBook: totalPortraits,
      inFlightInBook: inFlightCount,
      paletteSentence: palette?.contractSentence || palette?.paletteSentence || '',
      paletteBase: palette?.base || [],
      paletteAccent: palette?.accent || [],
      auxTraditionalColors: palette?.auxTraditionalColors || [],
    },
    recipes,
  };
}

function fmtItem(label, it) {
  if (!it) return `  - ${label}：（无）`;
  const hitTag = typeof it._histHits === 'number' && it._histHits > 0 ? ` [本书已用 ${it._histHits} 次]` : '';
  return `  - ${label}：【${it.name}】(${it.id})${hitTag}\n    中：${it.zh || it.texture || it.note || ''}${it.en ? `\n    英：${it.en}` : ''}`;
}

function printHuman(result) {
  const m = result.meta;
  console.log(`\n====================================================================`);
  console.log(`📚 书目：${m.bookTitle}（${m.bookId}｜${m.world}｜垫图 ${m.styleRef}｜已入库 ${m.existingPortraitsInBook} 张${m.inFlightInBook ? `｜在建 ${m.inFlightInBook} 张` : ''}）`);
  console.log(`🎬 场景：${m.sceneLabel}（${m.scene}，优先级 P${m.scenePriority}）｜性别：${m.gender}｜气质：${m.vibe}`);
  if (m.paletteSentence) console.log(`🎨 色彩谱合同：${m.paletteSentence}`);
  if (m.auxTraditionalColors?.length) {
    console.log(`🖌 推荐辅助传统色：${m.auxTraditionalColors.map(c => `${c.name}(${c.usage})`).join('；')}`);
  }
  console.log(`====================================================================`);
  for (const r of result.recipes) {
    console.log(`\n【候选配方 #${r.index}】`);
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
    console.log(fmtItem('发饰/标记', r.styling.headFaceMark));
    console.log(fmtItem('腰饰/鞋履', r.styling.waistFootwear));
    console.log(fmtItem('面料质感', r.styling.fabric));
    console.log(fmtItem('专属纹样', r.styling.motif));
    console.log(fmtItem('动态姿态', r.action.pose));
    if (r.action.weapon) console.log(fmtItem('兵器/法宝', r.action.weapon));
    if (r.action.spellFx) console.log(fmtItem('水墨/非凡特效', r.action.spellFx));
    if (r.action.crowdStaging) console.log(fmtItem('远景配角填充', r.action.crowdStaging));
    console.log(fmtItem('镜头机位', r.visual.camera));
    console.log(fmtItem('光影塑形', r.visual.lighting));
    console.log(fmtItem('孤岛留白', r.visual.vignette));
    if (r.recipeIds?.length) {
      console.log(`  🔖 写入 meta.json.recipeIds：${JSON.stringify(r.recipeIds)}`);
    }
    if (r.warnings.length) {
      console.log(`  ⚠ 联动与冲突提醒：`);
      r.warnings.forEach(w => console.log(`    · ${w}`));
    }
  }
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--stats') out.stats = true;
    else if (a === '--json') out.json = true;
    else if (a === '--book') out.book = argv[++i];
    else if (a === '--gender') out.gender = argv[++i];
    else if (a === '--scene') out.scene = argv[++i];
    else if (a === '--vibe') out.vibe = argv[++i];
    else if (a === '--element') out.element = argv[++i];
    else if (a === '--weapon') out.weapon = argv[++i];
    else if (a === '--max-level') out.maxLevel = Number(argv[++i]);
    else if (a === '--candidates') out.candidates = Number(argv[++i]);
    else if (a === '--exclude') out.exclude = (argv[++i] || '').split(',').filter(Boolean);
    else if (a === '-h' || a === '--help') out.help = true;
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(`用法：
  node analysis/立绘成品/pick-recipe.mjs --stats
  node analysis/立绘成品/pick-recipe.mjs --book <书id> --gender <female|male> --scene <场景id> [--vibe 气质] [--element 元素] [--weapon 武器词] [--max-level 0-3] [--candidates 3] [--exclude id1,id2] [--json]`);
    process.exit(0);
  }
  const bank = loadBank();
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
