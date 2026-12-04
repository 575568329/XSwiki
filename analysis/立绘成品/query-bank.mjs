#!/usr/bin/env node
// 积木库查询（2026-12-04 设计稿第十四节）：按维度过滤积木 → 人类可读列表或 --json（骨架原样，extends 已展开）。
// 模板件（被 extends 引用的）默认不返回，除非 --templates。无命中输出空列表、退出码 0（不算错误）。
// 用法：query-bank.mjs --slot <slot> [--world x] [--gender x] [--scene x] [--vibe x] [--status x] [--json] [--templates]
// 退出码：0 成功；1 数据错误；2 用法错误；3 环境错误。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadBank, expandExtends, foldScenes } from './lib/bank.mjs';

const USAGE = '用法：node query-bank.mjs --slot <slot> [--world x] [--gender x] [--scene x] [--vibe x] [--status x] [--json] [--templates] [--bank <dir>]';
const THIS_FILE = fileURLToPath(import.meta.url);
const FILTERS = ['--world', '--gender', '--scene', '--vibe', '--status'];

function main(argv) {
  const get = flag => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);
  const VALUE_FLAGS = new Set([...FILTERS, '--slot', '--bank']);
  const rest = argv.filter((a, i) => !a.startsWith('--') && !VALUE_FLAGS.has(argv[i - 1]));
  if (rest.length || !get('--slot')) { console.error('U: ' + USAGE); return 2; }
  const bankDir = get('--bank') ? path.resolve(get('--bank')) : undefined;
  if (bankDir !== undefined && !fs.existsSync(bankDir)) { console.error(`E: 库目录不存在：${bankDir}`); return 3; }
  let bank;
  try {
    bank = loadBank(bankDir);
  } catch (e) {
    console.error(`E: 库加载失败：${e.message}`); return 3;
  }
  const slot = get('--slot');
  const fileData = bank.files[slot];
  if (!fileData) { console.error(`E: 槽位不存在：${slot}（现有：${Object.keys(bank.files).join(' ')}）`); return 1; }
  const expanded = expandExtends(bank);
  const wantTemplates = argv.includes('--templates');
  const asJson = argv.includes('--json');
  const matches = [];
  const dim = bank.facets.dimensions;
  const sceneWanted = get('--scene') ? foldScenes([get('--scene')], bank.facets) : null;   // 查询值过别名表折规范键
  const vibeWanted = (() => {
    const v = get('--vibe');
    if (!v) return undefined;
    return dim.vibe.values.includes(v) ? v : { ...dim.vibe.aliases, ...dim.vibe.synonyms }[v];
  })();
  for (const raw of fileData.items || []) {
    if (bank.templates.has(raw.id)) continue;                       // 模板件不返回、不进轮换池
    const it = expanded.items[slot]?.find(x => x.id === raw.id) || raw;
    const fa = it.facets || {};
    const okWorld = !get('--world') || !fa.worlds?.length || fa.worlds.some(w => w === get('--world') || w === 'any' || w === 'all' || w === 'both');
    const okGender = !get('--gender') || !fa.gender || fa.gender.includes(get('--gender'));   // 缺省＝any
    const okScene = !sceneWanted || !fa.scenes?.length || fa.scenes[0] === 'any' || fa.scenes.includes(get('--scene')) || sceneWanted.some(s => fa.scenes.includes(s));
    const okVibe = !vibeWanted || !fa.vibes || fa.vibes.includes(vibeWanted);                 // 缺省＝不限气质
    const okStatus = !get('--status') || it.status === get('--status');
    if (okWorld && okGender && okScene && okVibe && okStatus) matches.push(it);
  }
  if (wantTemplates) {
    for (const raw of fileData.items || []) {
      if (!bank.templates.has(raw.id)) continue;
      matches.push(asJson ? raw : { ...raw, _template: true });
    }
  }
  if (asJson) {
    console.log(JSON.stringify(matches, null, 2));
  } else {
    console.log(`槽位 ${slot}：${matches.length} 条${get('--status') ? `（status=${get('--status')}）` : ''}`);
    for (const it of matches) console.log(`  ${it.id}  ${it.name}  ${it.status}${bank.templates.has(it.id) ? '（模板件）' : ''}  ${(it.zh || '').slice(0, 44)}`);
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === THIS_FILE) {
  const argv = process.argv.slice(2);
  if (argv.includes('-h') || argv.includes('--help')) { console.log(USAGE); process.exitCode = 2; }
  else process.exitCode = main(argv);
}
