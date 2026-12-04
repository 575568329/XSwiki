// 用量统计（设计稿第五节方式 1 的 least-used 来源）：从工作区与台账读，不进积木本体。读盘只在这个文件里，引擎本身是纯函数。
// 三层来源取大：① 台账 recipe 事件（ledger/events-*.jsonl）与工作区 meta.json 的 recipeIds（新格式 {imageId,strategy,items:[{id,rev}]}，
// 并行期的旧格式 id 数组也认；同一 imageId 两边都有时只算台账一份）；② 没有 recipeIds 的老立绘——用积木名称核心词在存量提示词里
// 做文本探针估用量（并行期保留：老立绘不会重跑，全库 611 份 meta.json 现在一份都没有 recipeIds）；③ 全库合计（跨书共享的槽位按全书轮换）。
import fs from 'node:fs';
import path from 'node:path';
import { WORK } from './layout.mjs';

const idsOfRecipe = r => (Array.isArray(r) ? r : []).flatMap(x => typeof x === 'string' ? [x] : Array.isArray(x?.items) ? x.items.map(i => i?.id).filter(Boolean) : []);

// 文本探针（旧抽取器 itemUsageCount 平移）：老立绘没有 recipeIds，用条目名称核心词在存量提示词里的出现篇数估用量
export function probeKeys(item) {
  const keys = [];
  const clean = String(item.name || '').replace(/[（(][^）)]*[）)]/g, '').trim();
  if (clean.length >= 2 && clean.length <= 8) keys.push(clean);
  const t = `${item.name || ''}${item.zh || ''}`;
  if (/高侧开衩|高开衩/.test(t)) keys.push('高侧开衩', '高开衩');
  if (/白玉桂花簪/.test(t)) keys.push('白玉桂花簪');                 // 历史上「全员白玉桂花簪」撞车事故的残留探针
  return keys;
}

// bank＝loadBank()；bookId＝当前书（同书用量单独记）；返回给引擎的 opts.usage。
//   { exact: Map<id,同书次数>, global: Map<id,全库次数>, probe: Map<id,同书探针篇数>, inFlight: Set<id>, inFlightRecipes: Map<人物, [id]>, stats }
export function loadUsage(bank, bookId, { workRoot = WORK, ledgerDir = path.join(workRoot, 'ledger'), dataRoot = path.resolve(workRoot, '..', '..', 'plugin', 'data'), probe = true } = {}) {
  const exact = new Map(), global = new Map(), probeMap = new Map(), inFlight = new Set(), inFlightRecipes = new Map();
  const add = (m, id, n = 1) => m.set(id, (m.get(id) || 0) + n);
  const bump = (id, inBook) => { add(global, id); if (inBook) add(exact, id); };
  const stats = { ledgerRecipes: 0, metaRecipes: 0, inFlightCharacters: 0, probedCharacters: 0 };

  // ① 台账 recipe 事件
  const ledgerImages = new Set();
  if (fs.existsSync(ledgerDir)) {
    for (const f of fs.readdirSync(ledgerDir).filter(x => /^events-\d{4}\.jsonl$/.test(x)).sort()) {
      for (const line of fs.readFileSync(path.join(ledgerDir, f), 'utf8').split('\n')) {
        if (!line.trim()) continue;
        let ev; try { ev = JSON.parse(line); } catch { continue; }      // 断行容错：台账行损坏由 validate-bank 体检报告
        if (ev.type !== 'recipe') continue;
        stats.ledgerRecipes++;
        if (ev.imageId) ledgerImages.add(ev.imageId);
        const inBook = String(ev.character || '').split('/')[0] === bookId;
        for (const it of Array.isArray(ev.items) ? ev.items : []) if (it?.id) bump(it.id, inBook);
      }
    }
  }
  // ② 工作区 meta.json
  const unrecorded = [];                                            // 没有 recipeIds 的提示词（文本探针语料）
  const booksDir = path.join(workRoot, 'books');
  for (const bid of fs.existsSync(booksDir) ? fs.readdirSync(booksDir).sort() : []) {
    const dir = path.join(booksDir, bid);
    if (!fs.statSync(dir).isDirectory()) continue;
    const inBook = bid === bookId;
    for (const cid of fs.readdirSync(dir).sort()) {
      let meta = null;
      try { meta = JSON.parse(fs.readFileSync(path.join(dir, cid, 'meta.json'), 'utf8')); } catch { continue; }
      const r = Array.isArray(meta.recipeIds) ? meta.recipeIds : [];
      const counted = r.flatMap(x => typeof x === 'string' || x?.items ? [x] : []);
      let hasNew = false;
      for (const x of counted) {
        if (typeof x !== 'string' && x.imageId && ledgerImages.has(x.imageId)) continue;   // 台账已算过这份
        if (typeof x !== 'string') hasNew = true;
        stats.metaRecipes++;
        for (const id of idsOfRecipe([x])) bump(id, inBook);
      }
      if (!counted.length) {
        if (inBook) { try { const p = fs.readFileSync(path.join(dir, cid, 'prompt.txt'), 'utf8'); if (p) unrecorded.push(p); } catch { /* 没有 prompt.txt */ } }
      } else if (!hasNew && inBook) {                                // 旧格式只有 id：估不出文本用量以外的信息，照旧留语料
        try { const p = fs.readFileSync(path.join(dir, cid, 'prompt.txt'), 'utf8'); if (p) unrecorded.push(p); } catch { /* ignore */ }
      }
      if (meta.ingested === true) continue;                          // 在途＝meta.json 未 ingested 的角色
      const ids = idsOfRecipe(r);
      inFlightRecipes.set(`${bid}/${cid}`, ids);
      for (const id of ids) inFlight.add(id);
      stats.inFlightCharacters++;
    }
  }
  // ③ 文本探针：本书已入库 portraits.json（prompt＋archive）与上面收的提示词
  if (probe) {
    const corpus = [...unrecorded];
    stats.probedCharacters = unrecorded.length;
    const pf = path.join(dataRoot, 'books', bookId, 'portraits.json');
    if (fs.existsSync(pf)) {
      let data; try { data = JSON.parse(fs.readFileSync(pf, 'utf8')); } catch { data = {}; }
      for (const v of Object.values(data)) corpus.push(`${v?.prompt || ''}\n${v?.archive || ''}`);
    }
    for (const item of bank.byId.values()) {
      const keys = probeKeys(item);
      if (!keys.length) continue;
      let hits = 0;
      for (const t of corpus) if (keys.some(k => t.includes(k))) hits++;
      if (hits) probeMap.set(item.id, hits);
    }
  }
  return { exact, global, probe: probeMap, inFlight, inFlightRecipes, stats };
}
