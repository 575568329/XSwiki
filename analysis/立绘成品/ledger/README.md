# ledger／评审台账（设计稿第七节，2026-12-04 定稿）

只追加的事件账本：一行一条有效 JSON（JSONL），从不重写已有行。位置经十三节决策 7 定在这里
（事件属生产线数据，与 pick-recipe、成果台账.md 同侧；积木库 `skills/dbst/prompt-bank/` 保持纯内容）。

## 文件

- `events-<年>.jsonl`：按年分文件，如 `events-2026.jsonl`。**唯一写入口是 `node analysis/立绘成品/ledger-write.mjs`**
  （子代理只产出待写事件，不直接 append；并发由单入口串行化）。
- 写法三种：`--event <json-file>` 一条；`--stdin` 一条；`--events <jsonl-file>` 批量（一行一条，盲审一份报告二三十条时用）。
  批量先整批校验，有一条不合法就一条都不写。

## 写入协议

- 每条事件带 `seq`（写入口分配的单调递增整数，排序键）与 `eventId`（imageId+type+kind+id+rev+clause+ts
  的 sha256 前 16 位，幂等去重键；事件带 `reviewer` 时把它也算进去——同一张图同一条款两位盲审员时间戳相同，不能把一位当重复丢掉）；`ts` 只作展示。
- `eventId` 重复时跳过并 warn（幂等）；重算前按 `eventId` 去重、按 `seq` 排序。
- 事件对象统一为 `{kind, id, rev}`：kind ∈ `block`｜`ensemble`。
- 评审事件（`review`）带 `clause`（条款原文）与 `clauseHash`（该 rev 版 check 数组的索引＋原文哈希，如 `chk1:9c22`）；
  没带 `clauseHash` 的由写入口按积木库这一版的 check 数组补上。`review`／`promote` 没写 `model` 的记成 `_`（按模型分段重算）。

## 事件类型（设计稿第七节事件表）

`baseline`（迁移步 2 完成时逐条存量积木落账）· `recipe` · `review`（盲审单条款）· `finalReview`（人工终审）
· `override`（人工豁免）· `attributed`（失败归因初判）· `promote`（转正，人工点头）· `autoSuspect`（归因确认后降级）
· `verdict`（回查结论）· `reinstate`（恢复）· `impactReview`（降级影响面处置）· `edit`（修订，rev+1 清零）
· `retire`（停用，人工点头）。

## 状态与体检（2026-12-05 落地）

状态机在 `../lib/ledger.mjs`：从台账重算的纯函数，按 `(id, rev, model)` 分段算通过／失败，转正口径、待归因队列、
降级与恢复、受影响图、探索配额对账、本体与台账对账都在那里。命令行 `../ledger-status.mjs`：

```
node analysis/立绘成品/ledger-status.mjs                      总览：事件与状态计数、候选件转正进度、待归因队列、等人工点头的转正、待处置的受影响图
node analysis/立绘成品/ledger-status.mjs --block <积木id>     一件积木的状态卡（时间线、按模型段的计数、逐款条款）
node analysis/立绘成品/ledger-status.mjs --check              体检：行损坏、seq、孤儿引用、降级先归因确认、转正先满足口径、本体对账、配额对账；有错误退出码 1
```

`audit.mjs` 每次都跑一遍体检（第 10 节）。本目录只管追加与幂等，状态随时可从台账重建。
