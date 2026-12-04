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
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadBank, expandExtends, SCENES } from './lib/bank.mjs';

const USAGE = '用法：node validate-bank.mjs [--bank <dir>] [--strict] [--era-warn]';
const THIS_FILE = fileURLToPath(import.meta.url);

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
      if (at.season !== undefined) for (const v of at.season) if (!inVocab(v, dim.season.values)) err(rel, it.id, 'attrs.season', `词表越值：${v}`);
      if (at.exposure !== undefined && !inVocab(at.exposure, dim.exposure.values)) err(rel, it.id, 'attrs.exposure', `词表越值：${at.exposure}`);
      if (at.figure !== undefined && !inVocab(at.figure, dim.figure.values)) err(rel, it.id, 'attrs.figure', `词表越值：${at.figure}`);
      if (at.warmth !== undefined && !(at.warmth >= 0 && at.warmth <= 5)) err(rel, it.id, 'attrs.warmth', '须在 0–5');
      if (at.formality !== undefined && !(at.formality >= 1 && at.formality <= 5)) err(rel, it.id, 'attrs.formality', '须在 1–5');
      if (at.occasion !== undefined) {
        // 步 2 试点（2026-12-04）：occasion 为 {min,max} 区间（含端点，min≤max），单值仍兼容
        const occ = at.occasion;
        const isInt = n => dim.occasion.values.includes(n);
        const occOk = occ && typeof occ === 'object' && !Array.isArray(occ)
          ? isInt(occ.min) && isInt(occ.max) && occ.min <= occ.max
          : inVocab(occ, dim.occasion.values);
        if (!occOk) err(rel, it.id, 'attrs.occasion', `词表越值：${JSON.stringify(occ)}（应为 {min,max} 区间，端点取 ${dim.occasion.values.join('/')}，min≤max）`);
      }
      for (const b of at.binds || []) if (!bank.byId.has(b)) err(rel, it.id, 'attrs.binds', `引用不存在的积木 ${b}`);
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
      // 步 2 待补字段：按文件计数，一条警告汇总（保暖/正式度等只对衣饰类要求）
      const miss = f => {
        const [top, sub] = f.split('.');
        return sub === undefined ? it[top] === undefined : it[top]?.[sub] === undefined;
      };
      for (const f of schema.step2Pending) {
        if (!miss(f)) continue;
        if (f.startsWith('attrs.') && ['warmth', 'formality', 'layer', 'exposure', 'figure'].includes(f.slice(6)) && !schema.attireSlots.includes(slot)) continue;
        step2[rel][f] = (step2[rel][f] || 0) + 1;
      }
    }
  }
  return { errors, warns, step2, stats: { items: bank.byId.size, files: Object.keys(bank.files).length } };
}

function main(argv) {
  const bad = argv.filter(a => a !== '--strict' && a !== '--era-warn' && a !== '--bank' && argv[argv.indexOf(a) - 1] !== '--bank');
  if (bad.length) { console.error('U: ' + USAGE); return 2; }
  const bankDir = argv.includes('--bank') ? path.resolve(argv[argv.indexOf('--bank') + 1]) : undefined;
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
  if (!r.errors.length && !(strict && step2Total)) console.log(`\n✅ 校验通过${r.warns.length ? `（${r.warns.length} 条提醒）` : ''}`);
  else console.log(`\n✗ ${r.errors.length + (strict ? step2Total : 0)} 条错误`);
  return r.errors.length || (strict && step2Total) ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === THIS_FILE) {
  const argv = process.argv.slice(2);
  if (argv.includes('-h') || argv.includes('--help')) { console.log(USAGE); process.exitCode = 2; }
  else process.exitCode = main(argv);
}
