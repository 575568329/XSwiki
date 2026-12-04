// 每书一份紧凑索引（设计稿第八节）：生成物，不手改，随时可由积木库＋台账重建。纯函数，不读盘不写盘。
// 三样东西：①查询索引——这本书每个槽位可用的积木（按场景分列），与②覆盖度矩阵用的是引擎同一套准入
// （拿一份「没有身份事实、成年」的探针档案过 composeRecipe 的 coverageOnly：身份闸取严，只因身份词条被挡的另列）；
// ③共现统计——已落账的配方里，哪些积木在同一张图里一起出现过。
import { composeRecipe } from './engine.mjs';
import { SCENES } from './bank.mjs';

export const INDEX_VERSION = 1;
export const THIN = { min: 3, ok: 6 };          // 与 pick-recipe 覆盖度口径相同：不足 3 条同批必撞款，不足 6 条几十人即重复
export const GENDERS = ['female', 'male'];

const probeSheet = (book, gender, scene) => ({ id: 'index', book, gender, ageStage: 'young_adult', identity: {}, sceneFixed: [{ name: '索引覆盖度', confidence: 'inferred', basis: '索引生成', sceneKey: scene }] });

// 某书、某性别、某场景下各通配槽位的覆盖度（与引擎同一套准入）。返回 { context, coverage } 或 { error }
export function coverageOf(bank, { book, gender, scene }) {
  const r = composeRecipe(bank, probeSheet(book, gender, scene), { usageEmpty: true, coverageOnly: true });
  if (!r.ok) return { error: r.errors.join('；') };
  return { context: r.context, coverage: r.coverage };
}

// 共现统计：recipes＝collectRecipes 的结果（或同构的数组）。同一张图里出现过的积木对，按图计数（同一 imageId 只算一次）；
// book 给了就只算这本书的配方。accepted＝人工终审收下（meta.json 已入库）的图数。
export function cooccurrence(recipes, { book = null } = {}) {
  const pairs = new Map();
  for (const r of recipes || []) {
    if (book && r.book !== book) continue;
    const ids = [...new Set((r.items || []).map(i => i.id).filter(Boolean))].sort();
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const k = `${ids[i]}+${ids[j]}`;
      const p = pairs.get(k) || { a: ids[i], b: ids[j], images: new Set(), accepted: new Set(), books: new Set() };
      p.images.add(r.imageId);
      if (r.accepted === true) p.accepted.add(r.imageId);
      if (r.book) p.books.add(r.book);
      pairs.set(k, p);
    }
  }
  return [...pairs.values()].map(p => ({ a: p.a, b: p.b, images: p.images.size, accepted: p.accepted.size, books: [...p.books].sort() }))
    .sort((x, y) => y.images - x.images || y.accepted - x.accepted || (x.a + x.b).localeCompare(y.a + y.b));
}

// 出一本书的索引。slots＝该书可用的积木（按槽位；ids＝至少一个场景×性别下严格准入，locked＝只因身份词条被挡的，candidates＝其中还是候选的）；
// byScene＝按场景分列的可用积木（两性合并）；coverage＝场景×性别下各槽严格准入的条数；log10Outfits＝能搭出的不重样套数的上限估计
// （各轮换槽可选条数相乘，取 10 为底的对数；不扣互斥与批内配额）；thin＝严格准入不足 3 条的槽位清单；cooccurrence＝这本书配方里的共现对。
export function buildBookIndex(bank, book, { recipes = [], scenes = SCENES, genders = GENDERS, ledgerSeq = null } = {}) {
  const slots = {}, byScene = {}, byGender = {}, coverage = {}, log10Outfits = {}, thin = [];
  let header = null;
  for (const scene of scenes) {
    const perSlot = {};
    for (const gender of genders) {
      const r = coverageOf(bank, { book, gender, scene });
      if (r.error) return { book, error: r.error };
      header ||= r.context;
      const key = `${scene}|${gender}`, row = {};
      let logSum = 0;
      for (const c of r.coverage) {
        row[c.slot] = { n: c.eligible, locked: c.identityLocked };
        const s = slots[c.slot] ||= { ids: new Set(), locked: new Set() };
        for (const id of c.ids) { s.ids.add(id); (perSlot[c.slot] ||= new Set()).add(id); (byGender[gender] ||= {})[c.slot] ||= new Set(); byGender[gender][c.slot].add(id); }
        for (const id of c.lockedIds || []) s.locked.add(id);
        logSum += Math.log10(Math.max(1, c.eligible));
        if (c.eligible < THIN.min) thin.push({ book, scene, gender, slot: c.slot, eligible: c.eligible, total: c.total });
      }
      coverage[key] = row;
      log10Outfits[key] = Number(logSum.toFixed(2));
    }
    byScene[scene] = Object.fromEntries(Object.entries(perSlot).map(([slot, ids]) => [slot, [...ids].sort()]));
  }
  const slotOut = {};
  for (const [slot, s] of Object.entries(slots).sort((a, b) => a[0].localeCompare(b[0]))) {
    const ids = [...s.ids].sort();
    slotOut[slot] = { n: ids.length, lockedN: s.locked.size, candidates: ids.filter(id => bank.byId.get(id)?.status === 'candidate'), ids, locked: [...s.locked].sort() };
  }
  const mine = (recipes || []).filter(r => r.book === book);
  return {
    version: INDEX_VERSION,
    book, title: header?.bookTitle || book, world: header?.world || null, worldTags: header?.worldTags || [], styleRef: header?.styleRef || null,
    builtFrom: { ledgerSeq, blocks: bank.byId.size - bank.templates.size, recipes: mine.length, scenes: scenes.length, genders: genders.length },
    note: '生成物，不手改（node analysis/立绘成品/build-index.mjs 重建）。slots.ids＝至少一个场景×性别下严格准入的积木；locked＝只因身份词条被挡、档案给出事实就放行的；byGender＝不限场景（各场景取并集）时该性别可用的条数；coverage 的键是「场景|性别」，按没有身份事实的成年人物算（身份闸取严），与引擎同一套准入；log10Outfits 是不重样套数的上限估计（10 的多少次方），不扣互斥与批内配额。',
    slots: slotOut, byGender: Object.fromEntries(Object.entries(byGender).map(([g, m]) => [g, Object.fromEntries(Object.entries(m).map(([slot, ids]) => [slot, ids.size]))])),
    byScene, coverage, log10Outfits, thin, cooccurrence: cooccurrence(mine),
  };
}

// 全库汇总（给总览用）：每书的可用积木数、候选数、按槽位汇总的薄槽位（哪个槽位在多少个「场景×性别」组合里不足 3 条）、全库共现对
export function buildSummary(bank, indexes, { recipes = [], ledgerSeq = null } = {}) {
  const bySlot = {};
  let combos = 0;
  for (const ix of indexes) for (const [key, row] of Object.entries(ix.coverage)) {
    combos++;
    for (const [slot, c] of Object.entries(row)) {
      const s = bySlot[slot] ||= { slot, combos: 0, thin: 0, zero: 0, min: Infinity, max: 0 };
      s.combos++; if (c.n < THIN.min) s.thin++; if (c.n === 0) s.zero++; s.min = Math.min(s.min, c.n); s.max = Math.max(s.max, c.n);
    }
  }
  return {
    version: INDEX_VERSION, builtFrom: { ledgerSeq, recipes: (recipes || []).length, combos },
    books: indexes.map(ix => ({ book: ix.book, title: ix.title, world: ix.world, styleRef: ix.styleRef, blocks: Object.values(ix.slots).reduce((n, s) => n + s.n, 0),
      candidates: Object.values(ix.slots).reduce((n, s) => n + s.candidates.length, 0), thinSlots: ix.thin.length, minLog10Outfits: Math.min(...Object.values(ix.log10Outfits)) })),
    thinBySlot: Object.values(bySlot).sort((a, b) => b.thin - a.thin || b.zero - a.zero || a.max - b.max || a.slot.localeCompare(b.slot)),
    thinnest: indexes.flatMap(ix => ix.thin).sort((a, b) => a.eligible - b.eligible || a.scene.localeCompare(b.scene) || a.slot.localeCompare(b.slot)),
    cooccurrence: cooccurrence(recipes),
  };
}
