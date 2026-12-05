# legacy/：冻结件

这里只放切换后不再维护、但还要能原样复跑的东西。**不接新功能、不改数据**；要改就去正式位置改，别在这里续写。

| 文件 | 是什么 | 谁在用 |
|---|---|---|
| `pick-recipe-v2.1.mjs` | 旧抽取器 v2.1（2026-12-03），第五步切换（2026-12-05）时从 `analysis/立绘成品/pick-recipe.mjs` 原文搬来。读的是 `skills/dbst/prompt-bank/` 根下那 10 张旧格式 JSON（并行期原位未动，现在同样冻结）。与原文件只差三处：路径多退一层、去掉 `--character` 转发、文件头说明 | `compare-engines.mjs`（新旧引擎对比）；统一自测复跑旧配方 |

正式出配方一律走 `analysis/立绘成品/pick-recipe.mjs`（新引擎）。

## 复跑旧配方

```
node analysis/立绘成品/legacy/pick-recipe-v2.1.mjs --book xuanjianxianzu --gender female --scene battle_spell --vibe 清冷 --candidates 3
node analysis/立绘成品/legacy/pick-recipe-v2.1.mjs --coverage --book xuanjianxianzu --gender female --scene battle_spell
```

搬家后的行为对过账：并行期缓存的 185 个语境（`_tmp/work/compare-engines/old-cache.json`）逐一复跑，结果全部相同。

## 什么时候删

统一自测做完、用户确认不再需要新旧对比之后，这个目录和根下那 10 张旧格式 JSON 一起删（`git revert` 切换提交仍是正式回退路径）。
