#!/usr/bin/env node
// 积木库保格式序列化器（新库格式，2026-12-04 设计稿第十四节）：
//   2 空格缩进、条目键序＝schema 骨架定义序（未定义键按字母序排尾）、UTF-8 无 BOM、LF、文件尾单换行；
//   同一数据多次序列化字节一致，diff 干净。改积木库 JSON 一律先走它再提交。
// 用法：
//   node analysis/立绘成品/ser-bank.mjs <files...>      就地保格式重写（无变化不写盘）
//   node analysis/立绘成品/ser-bank.mjs --check <files...>  只检查不写盘，有不合规退出码 1
// 退出码：0 成功；1 数据不合规（--check）；2 用法错误；3 环境错误（文件缺失/JSON 损坏）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = import.meta.dirname;
const SCHEMA_FILE = path.join(HERE, '..', '..', 'skills', 'dbst', 'prompt-bank', 'schema', 'item.schema.json');
const USAGE = '用法：node ser-bank.mjs [--check] <file.json...>';

// 键序来源：schema 的 keyOrder / facetsOrder / attrsOrder / provenanceOrder（骨架定义序），
// 外加文件级常用序（version 在前）。schema 读不到时退化为「保持原序」，仍保证确定性。
function loadSchema() {
  try { return JSON.parse(fs.readFileSync(SCHEMA_FILE, 'utf8')); } catch { return null; }
}

const orderedKeys = (obj, orders) => {
  const keys = Object.keys(obj);
  const rank = k => {
    for (const list of orders) { const i = list.indexOf(k); if (i !== -1) return i; }   // 骨架定义序里的位置
    return 999;                                   // 未定义键：按字母序排尾
  };
  return keys.sort((a, b) => rank(a) - rank(b) || (rank(a) === 999 && rank(b) === 999 ? a.localeCompare(b) : 0));
};

// 深度重排：积木条目（有 id+slot）按骨架序；facets/attrs/provenance 按各自定义序；
// 其余对象保持原序（规则/词表等手写段不被搅动）。未定义键按字母序排尾。
const orderByList = (obj, list) => {
  const out = {};
  for (const k of list || []) if (k in obj) out[k] = obj[k];
  for (const k of Object.keys(obj).sort()) if (!(k in out)) out[k] = obj[k];
  return out;
};
export function reorder(data, schema) {
  if (Array.isArray(data)) return data.map(x => reorder(x, schema));
  if (!data || typeof data !== 'object') return data;
  const isItem = typeof data.id === 'string' && typeof data.slot === 'string';
  if (isItem && schema) {
    const out = {};
    for (const k of orderedKeys(data, [schema.keyOrder || []])) out[k] = reorder(data[k], schema);
    return out;
  }
  const out = {};
  for (const [k, v] of Object.entries(data)) {
    out[k] = (k === 'facets' || k === 'attrs') && v && typeof v === 'object' && !Array.isArray(v)
      ? orderByList(reorder(v, schema), schema?.[k === 'facets' ? 'facetsOrder' : 'attrsOrder'])
      : k === 'provenance' && v && typeof v === 'object' && !Array.isArray(v)
        ? orderByList(reorder(v, schema), ['channel', 'source'])
        : reorder(v, schema);
  }
  return out;
}

export function serialize(data, schema = loadSchema()) {
  return JSON.stringify(reorder(data, schema), null, 2) + '\n';   // LF、无 BOM、尾单换行
}

function main(argv) {
  const check = argv.includes('--check');
  const files = argv.filter(a => a !== '--check');
  if (!files.length) { console.error('U: ' + USAGE); return 2; }
  let bad = 0;
  for (const f of files) {
    let data, raw;
    try { raw = fs.readFileSync(f, 'utf8'); } catch { console.error(`E: ${f}: 文件读取失败`); bad++; continue; }
    try { data = JSON.parse(raw); } catch (e) { console.error(`E: ${f}: JSON 解析失败（${e.message}）`); bad++; continue; }
    const out = serialize(data, loadSchema());
    if (out === raw) { console.log(`✓ ${f} 已是保格式`); continue; }
    if (check) { console.error(`E: ${f}: 未按保格式排版（键序或缩进偏离骨架序），跑 node ser-bank.mjs ${f} 修正`); bad++; continue; }
    fs.writeFileSync(f, out, 'utf8');
    console.log(`✓ ${f} 已重写（${out.split('\n').length - 1} 行）`);
  }
  return check && bad ? 1 : bad ? 3 : 0;
}

const THIS_FILE = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === THIS_FILE) {
  process.exitCode = main(process.argv.slice(2));
}
