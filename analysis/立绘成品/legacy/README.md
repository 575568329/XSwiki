# legacy/：冻结件

这里只放切换后不再维护、但还要能原样复跑的东西。**不接新功能、不改数据**；要改就去正式位置改，别在这里续写。

| 文件 | 是什么 | 谁在用 |
|---|---|---|
| `pick-recipe-v2.1.mjs` | 旧抽取器 v2.1（2026-12-03），第五步切换（2026-12-05）时从 `analysis/立绘成品/pick-recipe.mjs` 原文搬来。与原文件只差三处：读归档的旧库（`old-bank/`，见下一行）、去掉 `--character` 转发、文件头说明 | `compare-engines.mjs`（新旧引擎对比）；统一自测复跑旧配方 |
| `old-bank/`（10 个 JSON） | 旧格式的积木库：`female-attire`、`male-attire`、`hair-accessories`、`weapons-artifacts`、`spell-fx`、`poses-combat`、`crowd-staging`、`camera-lighting`、`fabrics-motifs`、`scene-routing`。2026-12-05 第五步收尾时从 `skills/dbst/prompt-bank/` 根下原样搬来（内容一字未动），内容停在新库迁移那一刻 | `pick-recipe-v2.1.mjs` 读它；`tests/bank.test.mjs` 拿它当「新库导出等价」的比对基准 |

正式出配方一律走 `analysis/立绘成品/pick-recipe.mjs`（新引擎，读 `skills/dbst/prompt-bank/{schema,blocks,rules}`）。新库跟旧库的等价关系由 `export-legacy` 与回环测试守着，旧文件本身不再被任何运行期工具读取。

## 复跑旧配方

```
node analysis/立绘成品/legacy/pick-recipe-v2.1.mjs --book xuanjianxianzu --gender female --scene battle_spell --vibe 清冷 --candidates 3
node analysis/立绘成品/legacy/pick-recipe-v2.1.mjs --coverage --book xuanjianxianzu --gender female --scene battle_spell
```

搬家后的行为对过账：并行期缓存的 185 个语境（`_tmp/work/compare-engines/old-cache.json`）逐一复跑，结果全部相同；旧文件搬进 `old-bank/` 之后，由 `tests/switch.test.mjs` 守着「冻结件照旧能跑、库根下没有散装 JSON」。

## 什么时候删

统一自测做完、用户确认不再需要新旧对比之后，整个目录一起删（`git revert` 切换提交仍是正式回退路径）。
