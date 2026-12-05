# ensembles／成套搭配层（设计稿第九节）

一套一文件：`<id>.json`（id 一律 `ens_` 前缀），骨架见 `../schema/ensemble.schema.json`，粒度见十三节决策 8。

```json
{
  "id": "ens_xxx", "book": "…", "gender": "…", "scenes": [...], "vibes": [...],
  "type": "outfit" | "formula",
  "rev": 1,
  "slots": { "<槽位>": { "kind": "block", "id": "<积木id>", "rev": 1 } },
  "leaveEmpty": [...],
  "provenance": { "channel": "original | work", "source": "章节出处，或立绘编号／测试卡号" },
  "status": "candidate",
  "note": "给写词的人看的备注"
}
```

- **锁什么**：`slots` 里的是骨架（成套说了算的件）；没列在 `slots` 也没列在 `leaveEmpty` 的通配槽，引擎照常轮换；`leaveEmpty` 里的槽留空不配。
  从配方起草时默认锁衣饰与造型骨干（主装束、领型、袖型、下摆、鞋履、外披、体态、发式、头饰、腰饰、配饰、料子、纹样），姿势与兵器可以一起锁；
  机位、光影、留白小景、特效、配角跟场景走，不进成套；留白金标是固定项（画幅够大才带，2026-12-05 画幅闸），也不进。
- **类型**：`outfit`＝整套（方式 2「整套优先」用它）；`formula`＝搭配公式，只锁几件、其余轮换（方式 5），至少留一个槽位给轮换。
- **状态**：文件里的 `status` 只记成套自己的生命周期（台账事件，`kind: "ensemble"`，与积木同一套取值）。**有效状态**由 `analysis/立绘成品/lib/ensembles.mjs` 现算、不写回文件：取自己的 status 与全部成员现状态里最保守的——成员 `suspect` 整套就 `suspect`，进不了配方（防坏积木经由成套这条侧门）。
- **成员改版**：成员的 `rev` 记登记时的版本。成员后来经台账 `edit` 改了版（积木 rev 变大），引擎不再使用这套，校验器提醒——先核对再更新成套（成套也走 `edit`，rev+1）。
- **引擎怎么用**：方式 2、5 先按书、性别、场景筛出能用的成套，成员逐个过这个人物的准入（世界观、性别、身份词条、零描写…），再按气质相合与成员平均用量排序；
  成员当固定项，档案固定项与人工钉死的积木优先于成套成员；一套都用不上就拒绝，`--allow-fallback` 才退回槽位轮换。整套仍过 compatibility 的全部闸。
- **校验**：`validateEnsembles`（`lib/ensembles.mjs`），`ledger-status --check` 与 `audit.mjs` 第 10 节会跑；错误行首带「文件:条目id:字段路径」。
  设计稿把它归给 `validate-bank`，并行期那个文件由别的会话在改，接线后挪过去。
- **怎么登记**：
  - 从一份引擎配方升格：`node analysis/立绘成品/pick-recipe.mjs --character <书id>/<人物id> --as-ensemble <ens_id> [--ensemble-scenes a,b] [--ensemble-type outfit|formula] [--ensemble-lock garment,footwear]`
    （写前先过骨架校验；status 一律 `candidate`，出处记「引擎配方：人物·imageId·搭配方式·日期」）。
  - 手写：照骨架写，出处两种——原文写明的整套（`channel: "original"`，必附章节）、过审立绘里认可的组合（`channel: "work"`，附立绘编号或测试卡号）。

## 现有草稿（2026-12-05，都是 `candidate`，出处是第三轮配方测试里过了独立盲审的卡）

| id | 书 | 性别·场景 | 成员 | 写词时的备注 |
|---|---|---|---|---|
| `ens_xuanjianxianzu_tiger_spirit_armor` | 玄鉴仙族 | 男·battle_melee | 乌眸虎灵甲、魁梧猛将、凤翅盔、金兽乌面束带、黑铁乌金甲片、青灰铜镜纹、旋身横剑格挡 | 盔下长发要写成束起收在盔内 |
| `ens_limingzhijian_knight_charge` | 黎明之剑 | 男·western_combat | 白骑士甲祷文胸甲、络腮胡国字脸骑士、乱蓬短发、及膝长皮靴、天鹅绒、奥术符文环、伏身低姿突刺 | 面甲掀起；天鹅绒只落在披风／内衬 |
| `ens_wojiazaileshenmixuemianban_wool_suit_gloves` | 我加载了神秘学面板 | 女·western_society | 呢料套裙收腰、及肘长手套、盘发低髻无饰、厚呢羊毛呢料、展翅鹰徽、递物双手奉上 | 「盒」选小匣；手套文案删「与低领口形成平衡」半句 |

设计稿原设想「先把已有过审立绘配方里的稳定组合登记成草稿」，实际做不了：存量 527 张过审立绘没有落账配方，提示词又都改写过，
按积木名做文本探针只有 16 张能对上、重复出现的组合是 0 种。所以种子只有这三张测试卡；往后的成套靠新流程落账的配方（过审后用 `--as-ensemble` 升格）。
