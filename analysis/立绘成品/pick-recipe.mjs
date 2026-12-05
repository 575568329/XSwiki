#!/usr/bin/env node
// 配方抽选器入口（迁移步 5 切换，2026-12-05）：两种参数面，同一个新引擎（lib/engine.mjs，读新库 skills/dbst/prompt-bank/）。
//   --character <书id>/<人物id> …                    读人物档案 sheet.json 出配方（正式流程，可 --record 落账、--draft 拼草稿）→ lib/character-cli.mjs
//   --book <书id> --gender … --scene …               临时语境（没有人物档案）：按命令行给的语境出配方，只读不落账 → lib/adhoc-cli.mjs
//   --coverage ／ --stats                            槽位覆盖度与库的健康总览，读新库
// 旧抽取器 v2.1（读旧 10 张 JSON）冻结在 legacy/pick-recipe-v2.1.mjs，只给 compare-engines.mjs 的新旧对比与统一自测复跑旧配方用。
// 退出码约定见各模式的文件头：0 成功；1 配方有拒绝级问题；2 用法错误；3 环境错误。
import path from 'node:path';
import { pathToFileURL } from 'node:url';

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const argv = process.argv.slice(2);
  const { main } = await import(argv.includes('--character') ? './lib/character-cli.mjs' : './lib/adhoc-cli.mjs');
  process.exit(main(argv));
}
