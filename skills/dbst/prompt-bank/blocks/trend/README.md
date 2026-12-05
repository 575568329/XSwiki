# blocks/trend／潮流包（设计稿第十节）

一个包一个文件：`<id>.json`（id 建议 `trend_` 前缀带年月，如 `trend_2026-12_s_curve`），骨架见 `../../schema/trend.schema.json`。

```json
{
  "id": "trend_2026-12_xxx",
  "kind": "trend",
  "asOf": "2026-12",
  "enabled": false,
  "boost": [ { "ref": "<积木id>", "weight": 1.5, "why": "依据" } ],
  "newCandidates": [ { "ref": "<候选积木id>", "note": "说明" } ],
  "note": "参考来源、适用范围"
}
```

- 潮流包是**偏好叠加层**：不复制积木本体，只给主库积木加权重（`boost`）或指向已经是候选的积木（`newCandidates`，本身不产生新积木）。
- 开关：`enabled` 是总开关。新提炼的包先关着，**用户看图点头后再开**（与垫图不换的做法一致）。关掉即恢复原排序。
- 权重怎么起作用：引擎 least-used 排序用「有效使用次数 = usage / weight」，weight > 1 的积木更容易被抽中；同一积木被多个开着的包加权时取乘积。
  **权重只调排序**：被加权的积木照样要过引擎的全部闸（世界观第一红线不破），加权的件进不了配方时权重不起作用，校验器会提醒。
- 过期的包整个文件保留（`enabled: false`），不删，便于回看。
- 校验：`validateTrends`（`analysis/立绘成品/lib/trends.mjs`），`ledger-status --check` 与 `audit.mjs` 第 10 节会跑。设计稿把这类校验归给 `validate-bank`，接线后挪过去。
- 现状：还没有任何潮流包——潮流要由 AI 提炼、用户看图定，没有定过的就不放进来。目录先建着，骨架与加载、校验、加权都已接好，测试用临时副本覆盖。
