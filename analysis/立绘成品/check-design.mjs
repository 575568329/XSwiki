#!/usr/bin/env node
// 书目设计语言机器闸（SKILL 规则 42，2026-12-01）：逐人核对「提示词 + 盲审清单」是否按该书的设计锁来写，并出跨书同质化普查
// 用法：node check-design.mjs <人物id | 书id/人物id> ...   核对指定人物（建档交付后、出图前必跑；任一不过 exit 1）
//       node check-design.mjs --all                       全工作区：各书普查 + 跨书「通用件画像」相似度 + 新流程未过闸名单
//       node check-design.mjs --lock                      只校验设计锁本身（锁词是否在条目里有据、是否跨书通用）
// 设计锁 = skills/dbst/books/design-lock.json（要点取自 BOOKS.md §0.3 与 books/<书id>.md 原文；改设计语言先改条目，再同步锁）
// 四道检查：A 清单有 [硬]「书目辨识度」且 ≥3 锚、其中 ≥2 个用本书专属锚词；B 提示词落实 ≥3 个本书设计词；
//           C 没带进本书禁用的通用件（否定句里的「不出现发髻」不算；露肤尺度不归这里管）；D 风格合同句按本书色彩谱（基调词命中）。
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fs, bookTitle, parseTarget, charDir, readText, readJSON, exists, WORK } from './lib/layout.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const LOCK_FILE = path.join(ROOT, 'skills', 'dbst', 'books', 'design-lock.json');
const ROUTING_FILE = path.join(ROOT, 'skills', 'dbst', 'prompt-bank', 'rules', 'compatibility.json');   // 第五步切换：互斥对落点从旧 scene-routing.json 改到新库规则层
const ENTRY_DIR = path.join(ROOT, 'skills', 'dbst', 'books');
export const CIRCLED = /[①②③④⑤⑥⑦⑧⑨⑩]/;

export const loadLock = () => readJSON(LOCK_FILE);
let RULES_CACHE = null;
export const loadConflictRules = () => {
  if (RULES_CACHE) return RULES_CACHE;
  try { RULES_CACHE = readJSON(ROUTING_FILE)?.textConflictPairs || []; } catch { RULES_CACHE = []; }
  return RULES_CACHE;
};

// 「不出现发髻、发簪」这类否定句不算带进通用件：按逗号/分号/句号断句（顿号不断——并列项共享否定），看从句开头到命中处有没有否定词
const CLAUSE_END = /[，,；;。：:\n—]/;
const NEG = /(不出现|不画|不绘|不写|不用|不再|不取|不做|不戴|不带|不佩|不绾|不束|不簪|不得|不许|不要|不可|没有|禁|避免|排除|远离|无|非|\bno\b|\bnot\b|\bwithout\b|\bnever\b|\bnothing\b|\bnone\b|\bunpinned\b)/i;
function negatedAt(text, idx) {
  let s = idx; while (s > 0 && !CLAUSE_END.test(text[s - 1])) s--;
  return NEG.test(text.slice(s, idx));
}
export function positiveHits(text, term) {
  let n = 0, i = -1;
  while ((i = text.indexOf(term, i + 1)) !== -1) if (!negatedAt(text, i)) n++;
  return n;
}
function positiveRegex(text, re) {
  let n = 0;
  for (const m of text.matchAll(re)) if (!negatedAt(text, m.index)) n++;
  return n;
}

// 静态防打架校验（一表两用：复用新库 rules/compatibility.json 的 textConflictPairs，带否定句豁免与原文豁免）
// 原文豁免：原文确系如此着装时，在 checklist.md 写一行「[原文豁免: <规则id>]」（或 all），对应规则不再计入——
// 标记只认 checklist.md（不进提示词，免得被模型画成文字）
export function checkConflicts(prompt, rules = loadConflictRules(), checklist = '') {
  if (!prompt || !rules?.length) return [];
  const exempt = new Set();
  for (const m of String(checklist || '').matchAll(/\[原文豁免[：:]\s*([^\]]+)\]/g)) {
    for (const tok of m[1].split(/[,，\s]+/)) if (tok.trim()) exempt.add(tok.trim());
  }
  const hits = [];
  for (const rule of rules) {
    if (exempt.has('all') || exempt.has(rule.id)) continue;
    const reA = new RegExp(rule.a, 'gi');
    const reB = new RegExp(rule.b, 'gi');
    if (positiveRegex(prompt, reA) > 0 && positiveRegex(prompt, reB) > 0) {
      hits.push({ id: rule.id, severity: rule.severity || 'warn', message: rule.message });
    }
  }
  return hits;
}

// 跨书通用件：中文模式（普查用）+ 英文合同写法（只对本书明令禁用者查）
const GENERIC = [
  { name: '交领', zh: /交领/g, en: /\b(?:cross(?:ed)?[- ]?collar|crossed lapel|left-over-right collar|overlapping collar)/gi },
  { name: '腰带类', zh: /腰束带|腰束一条|腰束素色|腰间束|腰带|腰封|丝绦|束带|布带/g, en: /\b(?:waist[- ]?(?:band|sash|belt|wrap)|cloth (?:belt|sash)|(?:silk|satin) (?:sash|ribbon|belt)|sash|belt|waist tie)\b/gi },
  { name: '发髻束发类', zh: /发髻|束发|高马尾|绾发|挽发|高挽|头发束起|束着发/g, en: /\b(?:hair[- ]?bun|topknot|coiled hair|high ponytail|ponytail|hair (?:tied|bound|gathered|put) up|pinned[- ]up hair)\b/gi },
  { name: '冠簪类', zh: /玉冠|发冠|金冠|玉簪|发簪|道簪|木簪|步摇|凤冠/g, en: /\b(?:(?:jade|golden|gold) (?:hair[- ]?)?crown|jade hairpin|hairpin|hair pin|buyao|dangling (?:gold |jade )?hair (?:ornament|pin))\b/gi },
  { name: '广袖大袖类', zh: /广袖|大袖|宽袖/g, en: /\b(?:wide|broad|flowing|large) sleeves?\b/gi },
  { name: '模板合同句', zh: /青绿淡彩|一线蓝金/g, en: /blue[- ]and[- ]gold|blue[- ]gold|(?:green|teal|verdant|celadon) (?:wash|tints?|tones?)/gi },
];
const TEMPLATE = /青绿淡彩|一线蓝金/g;
// 妩媚型＝清单「类型标签」行里带「妩媚」（SKILL 规则 41 由建档代理打标），只用于在结果里标注；露肤尺度不归机器闸管
const MEI_TAG = /类型标签[^\n]*妩媚|妩媚[^\n]*类型标签/;
// 各书条目全文：用来动态判定「专属」——一个锚词若在另外 ≥2 本书的条目里也出现（素白/玄黑/披散这类），就不算本书专属
const ENTRIES = Object.fromEntries(fs.readdirSync(ENTRY_DIR).filter(f => /^[a-z]+\.md$/.test(f)).map(f => [f.slice(0, -3), fs.readFileSync(path.join(ENTRY_DIR, f), 'utf8')]));
const GENERIC_ACROSS = 2;
const othersWith = (bid, t) => Object.keys(ENTRIES).filter(o => o !== bid && ENTRIES[o].includes(t)).length;
const isSpecific = (bid, t) => othersWith(bid, t) < GENERIC_ACROSS;

export function validateLock(lock) {
  const errors = [], warnings = [];
  if (!lock || !lock.books) return { errors: ['设计锁格式不对（缺 books）'], warnings };
  const entries = {};
  for (const bid of Object.keys(lock.books)) {
    if (ENTRIES[bid]) entries[bid] = ENTRIES[bid]; else errors.push(`${bid}：找不到条目 books/${bid}.md`);
  }
  for (const [bid, L] of Object.entries(lock.books)) {
    const e = entries[bid];
    if (!e) continue;
    const need = [['palette.base', L.palette?.base, 3], ['palette.accent', L.palette?.accent, 2], ['anchors.costume', L.anchors?.costume, 4], ['anchors.scene', L.anchors?.scene, 4], ['anchors.motif', L.anchors?.motif, 3], ['prompt_keys', L.prompt_keys, 8]];
    for (const [k, list, min] of need) if (!Array.isArray(list) || list.length < min) errors.push(`${bid}：${k} 至少 ${min} 个（现 ${list?.length || 0}）`);
    const groups = { ...L.palette, ...L.anchors, banned: [...(L.banned_template || []), ...(L.generic_banned || [])], prompt_keys: L.prompt_keys };
    for (const [g, list] of Object.entries(groups)) for (const t of list || []) {
      if (!/^[\u4e00-\u9fff]{2,8}$/.test(t)) errors.push(`${bid}：锁词「${t}」须为 2-8 个汉字`);
      else if (!e.includes(t)) errors.push(`${bid}：锁词无据「${t}」（books/${bid}.md 里找不到）`);
      else if (/^prompt_keys$|^costume$|^scene$|^motif$/.test(g) && !isSpecific(bid, t)) warnings.push(`${bid}：「${t}」另见 ${othersWith(bid, t)} 书，不计专属（建议换更专的词）`);
    }
  }
  return { errors, warnings };
}

export function checkChar(bid, cid, lock = loadLock()) {
  const dir = charDir(bid, cid);
  const r = checkTexts(bid, readText(path.join(dir, 'prompt.txt')), readText(path.join(dir, 'checklist.md')), lock);
  r.cid = cid; return r;
}
// 核对逻辑本体（不碰文件系统，便于测试）：prompt / checklist 为文本，缺则传 null
export function checkTexts(bid, prompt, checklist, lock = loadLock()) {
  const L = lock?.books?.[bid];
  const r = { bid, cid: null, pass: false, problems: [], notes: [], hits: [], specificHits: [], anchors: { total: 0, specific: 0 }, generic: [], template: 0, newFlow: false, mei: false };
  if (!L) { r.problems.push(`设计锁缺本书：${bid}`); return r; }
  if (!prompt) { r.problems.push('缺 prompt.txt'); return r; }
  if (!checklist) r.problems.push('缺 checklist.md');
  const anchors = [...new Set([...L.anchors.costume, ...L.anchors.scene, ...L.anchors.motif])];
  const spec = anchors.filter(t => isSpecific(bid, t));                      // 只认本书专属的
  const pal = [...L.palette.base, ...L.palette.accent];
  // A 清单锚
  if (checklist) {
    const lines = checklist.split('\n').filter(l => /\[硬\]/.test(l) && /书目辨识度/.test(l));   // 规则 42 定名「书目辨识度」；旧清单里的「为其辨识度」是人物识别锚，不算
    r.newFlow = lines.length > 0;
    for (const l of lines) {
      let parts = l.split(CIRCLED).slice(1);
      if (parts.length <= 1) parts = l.split(/[；;]/).filter(s => /锚/.test(s));
      for (const p of parts) { r.anchors.total++; if (spec.some(t => p.includes(t)) || pal.some(t => p.includes(t))) r.anchors.specific++; }
    }
    if (!lines.length) r.problems.push('清单无 [硬]「书目辨识度」条款');
    else if (r.anchors.total < 3) r.problems.push(`书目辨识度只有 ${r.anchors.total} 锚（须 ≥3）`);
    else if (r.anchors.specific < 2) r.problems.push(`书目辨识度 ${r.anchors.total} 锚里只有 ${r.anchors.specific} 个用了本书专属锚词（须 ≥2）`);
  }
  // B 提示词落实：≥3 个本书设计词，且其中 ≥1 个是专属锚词（光靠「玄黑/素白」这类各书通用的色词不算）
  const keys = [...new Set([...L.prompt_keys, ...anchors, ...pal])];
  r.hits = keys.filter(t => positiveHits(prompt, t));
  r.specificHits = r.hits.filter(t => spec.includes(t));
  if (r.hits.length < 3) r.problems.push(`提示词只落实 ${r.hits.length} 个本书设计词（须 ≥3）：${r.hits.join('、') || '无'}`);
  else if (!r.specificHits.length) r.problems.push(`提示词命中的 ${r.hits.length} 个词全是各书通用词，没有本书专属锚词（如 ${spec.slice(0, 5).join('/')}）`);
  // C 通用件（中文原词 + 英文合同）；「青绿淡彩一线蓝金」模板句对每本书都禁。
  //   露肤尺度不归这里管（用户 2026-12-02：跟受众走、不跟书走，BOOKS.md §0.7）——低胸/露肩/开衩/抹胸/透纱等词不查；
  //   「大面积裸露」这类露骨边界对全库 9 书全局生效。妩媚型标签只用来在结果里标注
  r.mei = !!checklist && MEI_TAG.test(checklist);
  const banned = [...new Set([...(L.generic_banned || []), ...(L.banned_template || []), '青绿淡彩', '一线蓝金', '大面积裸露'])];
  for (const t of banned) { const n = positiveHits(prompt, t); if (n) r.generic.push(`${t}×${n}`); }
  for (const g of GENERIC) {
    if (!(L.generic_banned || []).some(t => g.zh.test(t))) continue;
    const n = positiveRegex(prompt, g.en); if (n) r.generic.push(`${g.name}(英文合同)×${n}`);
  }
  if (r.generic.length) r.problems.push(`带进本书禁用项：${r.generic.join('、')}`);
  // D 色彩谱
  const baseHit = L.palette.base.filter(t => positiveHits(prompt, t)), accHit = L.palette.accent.filter(t => positiveHits(prompt, t));
  if (!baseHit.length) r.problems.push(`风格合同句未按本书色彩谱（基调词 0 命中，应含 ${L.palette.base.slice(0, 4).join('/')} 之一）`);
  else if (!accHit.length && baseHit.length < 2) r.notes.push('点睛色未命中且基调词仅 1 个——确认场景是否真无点睛光源');
  // E 防打架静态自检（复用 prompt-bank 互斥规则，带否定句豁免与 [原文豁免: id]；物理/风控类阻断，审美口味类只提醒）
  r.conflicts = checkConflicts(prompt, loadConflictRules(), checklist);
  for (const c of r.conflicts) {
    if (c.severity === 'error') r.problems.push(`防打架互斥[${c.id}]：${c.message}`);
    else r.notes.push(`防打架提醒[${c.id}]：${c.message}`);
  }
  r.template = positiveRegex(prompt, TEMPLATE);
  r.pass = r.problems.length === 0;
  return r;
}

// 全工作区普查：各书一行 + 跨书相似度 + 新流程未过闸名单
export function census(lock, log = console.log) {
  const rows = [], fails = [];
  for (const bid of Object.keys(lock.books)) {
    const dir = path.join(WORK, 'books', bid);
    if (!exists(dir)) continue;
    const row = { bid, n: 0, pass: 0, newFlow: 0, newPass: 0, tpl: 0, hits: 0, gen: GENERIC.map(() => 0) };
    for (const cid of fs.readdirSync(dir)) {
      const pf = path.join(dir, cid, 'prompt.txt');
      if (!exists(pf)) continue;
      const r = checkChar(bid, cid, lock);
      row.n++; if (r.pass) row.pass++; if (r.newFlow) { row.newFlow++; if (r.pass) row.newPass++; else fails.push(r); }
      row.hits += r.hits.length;
      const p = readText(pf);
      GENERIC.forEach((g, i) => { if (positiveRegex(p, g.zh)) row.gen[i]++; });
      if (r.template) row.tpl++;
    }
    if (row.n) rows.push(row);
  }
  const pct = (a, b) => b ? Math.round(100 * a / b) + '%' : '–';
  log('\n=== 各书设计语言普查（工作区全部提示词；「新流程」= 清单已有书目辨识度条款）===');
  log('书\t提示词\t过闸\t新流程/过闸\t模板句\t' + GENERIC.slice(0, 5).map(g => g.name).join('\t') + '\t均本书词');
  for (const r of rows) log([bookTitle[r.bid] || r.bid, r.n, pct(r.pass, r.n), `${r.newFlow}/${r.newPass}`, pct(r.tpl, r.n), ...r.gen.slice(0, 5).map(n => pct(n, r.n)), (r.hits / r.n).toFixed(1)].join('\t'));
  // 跨书相似度：东方通用件画像（各项出现率）的 L1 距离；东方通用件出现率不到 30% 的书（西幻书）没有信号，不参与
  const sims = [];
  const signal = r => Math.max(...r.gen.slice(0, 5), r.tpl) / r.n;
  for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) {
    const a = rows[i], b = rows[j];
    if (signal(a) < 0.3 || signal(b) < 0.3) continue;
    let d = Math.abs(a.tpl / a.n - b.tpl / b.n); for (let k = 0; k < 5; k++) d += Math.abs(a.gen[k] / a.n - b.gen[k] / b.n);
    sims.push({ pair: `${bookTitle[a.bid] || a.bid}～${bookTitle[b.bid] || b.bid}`, sim: 1 - d / 6 });
  }
  sims.sort((x, y) => y.sim - x.sim);
  log('\n=== 跨书「东方通用件画像」相似度（越高越像同一本书；≥0.80 标 ⚠；西幻书之间无信号不计）===');
  for (const s of sims.slice(0, 8)) log(`  ${s.sim >= 0.8 ? '⚠' : ' '} ${s.pair}  ${s.sim.toFixed(2)}`);
  log(`\n新流程未过闸 ${fails.length} 人：`);
  for (const r of fails) log(`  ✗ ${r.bid}/${r.cid}：${r.problems.join('；')}${r.notes.length ? '（注：' + r.notes.join('；') + '）' : ''}`);
  return { rows, sims, fails };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const lock = loadLock();
  if (!lock) { console.error('✗ 读不到设计锁 ' + LOCK_FILE); process.exit(2); }
  const v = validateLock(lock);
  for (const e of v.errors) console.error('✗ ' + e);
  if (args.includes('--lock')) { for (const w of [...new Set(v.warnings)]) console.error('⚠ ' + w); console.log(v.errors.length ? `设计锁 ${v.errors.length} 处错误` : `设计锁校验通过（${Object.keys(lock.books).length} 书；${new Set(v.warnings).size} 条不计专属的提醒）`); process.exit(v.errors.length ? 1 : 0); }
  if (args.includes('--all')) { const c = census(lock); process.exit(c.fails.length ? 1 : 0); }
  const targets = args.filter(a => !a.startsWith('--'));
  if (!targets.length || v.errors.length) { console.error('用法: node check-design.mjs <人物id | 书id/人物id> ... | --all | --lock' + (v.errors.length ? '（先修设计锁）' : '')); process.exit(targets.length ? 1 : 0); }
  let bad = 0;
  for (const arg of targets) {
    const p = parseTarget(arg);
    if (p.error) { console.error(`✗ ${p.error}`); bad++; continue; }
    const r = checkChar(p.bid, p.cid, lock);
    console.log(`${r.pass ? '✓' : '✗'} ${p.bid}/${p.cid}${r.mei ? '［妩媚型］' : ''}${r.pass ? '' : '：' + r.problems.join('；')}`);
    console.log(`    本书词 ${r.hits.length}：${r.hits.join('、') || '无'}｜清单锚 ${r.anchors.total}（专属 ${r.anchors.specific}）${r.notes.length ? '｜注：' + r.notes.join('；') : ''}`);
    if (!r.pass) bad++;
  }
  process.exitCode = bad ? 1 : 0;
}
