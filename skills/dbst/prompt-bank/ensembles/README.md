# ensembles／成套搭配层（设计稿第九节）

一套一文件：`<ens-id>.json`，粒度见十三节决策 8。骨架字段：

```json
{
  "id": "example-ens_xuanjian_armor_01", "book": "…", "gender": "…", "scenes": [...], "vibes": [...],
  "type": "outfit"|"formula", "rev": 1,
  "slots": { "<槽位>": { "kind": "block", "id": "<积木id>", "rev": 1 } },
  "leaveEmpty": [...],
  "provenance": { "channel": "original|work", "source": "原文章节或过审立绘编号" },
  "status": "candidate|verified|…"
}
```

- 状态联动：ensemble 的 status 取成员积木最保守值；成员 suspect 则整套 suspect，事件记台账（kind=ensemble）。
- 时序：单品属性打标（步 2）完成后再整理数据；本步 1 只建目录，不放条目。
