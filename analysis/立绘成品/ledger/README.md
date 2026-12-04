# ledger／评审台账（设计稿第七节，2026-12-04 定稿）

只追加的事件账本：一行一条有效 JSON（JSONL），从不重写已有行。位置经十三节决策 7 定在这里
（事件属生产线数据，与 pick-recipe、成果台账.md 同侧；积木库 `skills/dbst/prompt-bank/` 保持纯内容）。

## 文件

- `events-<年>.jsonl`：按年分文件，如 `events-2026.jsonl`。**唯一写入口是 `node analysis/立绘成品/ledger-write.mjs`**
  （子代理只产出待写事件，不直接 append；并发由单入口串行化）。

## 写入协议

- 每条事件带 `seq`（写入口分配的单调递增整数，排序键）与 `eventId`（imageId+type+kind+id+rev+clause+ts
  的 sha256 前 16 位，幂等去重键）；`ts` 只作展示。
- `eventId` 重复时跳过并 warn（幂等）；重算前按 `eventId` 去重、按 `seq` 排序。
- 事件对象统一为 `{kind, id, rev}`：kind ∈ `block`｜`ensemble`。

## 事件类型（设计稿第七节事件表）

`baseline`（迁移步 2 完成时逐条存量积木落账）· `recipe` · `review`（盲审单条款）· `finalReview`（人工终审）
· `override`（人工豁免）· `attributed`（失败归因初判）· `promote`（转正，人工点头）· `autoSuspect`（归因确认后降级）
· `verdict`（回查结论）· `reinstate`（恢复）· `impactReview`（降级影响面处置）· `edit`（修订，rev+1 清零）
· `retire`（停用，人工点头）。

状态机（候选/转正/清零点/降级/配额对账）见设计稿第七节，重算是从台账出发的纯函数；本目录只管追加与幂等。
