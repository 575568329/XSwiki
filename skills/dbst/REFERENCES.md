# 参考词汇库地图（立绘蒸馏外部资源）

> 用途：为提示词蒸馏提供姿势/表情/服饰/兵器词汇参考。**使用总原则**：Seedream 吃中文自然语言提示词，英文 tag 典只当"概念→中文转写"的查询地图；一律不批量下载图片库（体积+许可双限制）；每个资源独立核查许可。2026-10-29 检索定稿。
> **拉取纪律（2026-10-29 用户确认）**：本清单所有资源**一律不预拉本地**——原文忠实是第一权威（SKILL 规则 1），词穷不是本项目已知失败模式；蒸馏/修订代理遇到术语缺口时直接 WebFetch 对应条目在线查阅即可（代理有网络权限）。仅当同一术语域反复出问题时（如甲胄形制连续多图被画错），才做该域 ≤50 词的定向提炼并入 SKILL 对应条款，禁止整库搬运。

## 姿势

| 资源 | 用途 | 状态 |
|---|---|---|
| [anhao/ai-pose-gallery-zh](https://github.com/anhao/ai-pose-gallery-zh) | 1439 条姿势名称索引（288 姿势×5 角度）；图片与数据**不得商用**，只取分类法 | ✅ 已提炼为 `skills/dbst/POSES.md`；原始 JSON 在 `tools/ai-pose-gallery-zh/`（gitignored） |
| [Danbooru pose/posture tag wiki](https://danbooru.donmai.us/wiki_pages/pose) | 英文姿势 tag 分类树（standing/sitting/kneeling/…细分子类极全），作概念地图转写中文 | 可查，许可宽松（tag 文本事实性词汇） |

## 表情

| 资源 | 用途 | 状态 |
|---|---|---|
| [Danbooru expression tag 树](https://danbooru.donmai.us/wiki_pages/tag_group%3Afacial_expressions)（入口页，站内搜 tag group:facial_expressions） | 表情词汇最全的结构化分类（grin/smirk/bee sting lips 等数百种），转写中文神态词 | ✅ 推荐 |
| FACS 面部动作编码系统（FACS Action Units 对照表，公开学术资料） | 七基础情绪×肌肉动作的学术映射，写"眉梢/眼睑/嘴角"微表情词时比 AI 生造词准 | 可查 |
| 聊天表情包库（[getActivity/EmojiPackage](https://github.com/getActivity/EmojiPackage)、[microsoft/fluentui-emoji](https://github.com/microsoft/fluentui-emoji) 等） | ❌ 不采——聊天贴图/emoji 风格，与写实插画定妆无关（2026-10-29 检索实锤，无可用开源表情参考库） | 不采 |

## 服饰（中式为主，FE-013 用）

| 资源 | 用途 | 状态 |
|---|---|---|
| 汉服资料馆数据库（http://120.25.237.190/hanfu） | 出土实物简报+古籍图像按朝代时间线，"以物为证"的形制字典（齐胸襦裙/曲裾/褙子等术语） | ✅ 首选查询站（个人站，仅查阅引用术语，不搬运内容） |
| 《中国冷兵器图典》（蒋丰维）、《中国兵器甲胄图典》 | 兵器甲胄形制图典（纸本），写兵器正向描述法时的形制依据 | 可购纸本查阅 |
| [Danbooru clothes tags](https://danbooru.donmai.us/wiki_pages/tag_group%3Aclothing)（tag group:clothing） | 服装品类英文 tag 树（东方/西幻皆有），转写中文 | ✅ 推荐 |
| [Hanfu-Bench（arXiv 2025）](https://arxiv.org/html/2506.01565v1) | 汉服形制术语标注基准（学术），可作术语表参考 | 可查 |
| **[Physton/sd-webui-prompt-all-in-one](https://github.com/physton/sd-webui-prompt-all-in-one)**（`group_tags/zh_CN.yaml`） | 3,967 条中英分级标签（服饰 1323 / 汉服唐宋明 149 / 武器 48 / 魔法 66 / 动作镜头） | ✅ 2026-12-03 已清洗提炼进 `skills/dbst/prompt-bank/`（原料临时存 `_tmp/work/prompt-bank-sources/`） |
| **[thisjam/sd-webui-oldsix-prompt](https://github.com/thisjam/sd-webui-oldsix-prompt)** | 2,213 条中文分域提示词 JSON（服饰/动作/表情/魔法/动物装饰） | ✅ 同上，已提炼入 `prompt-bank/` |
| **[chengyansen-ai/cys-portrait-prompts](https://github.com/chengyansen-ai/cys-portrait-prompts)** | 2,400+ 条国风形制/汉服领袖裙面料纹样/传统色/9 段式穿搭词库 | ✅ 同上，已提炼入 `prompt-bank/` |
| **[SwotAtmk/infinite-creation](https://github.com/SwotAtmk/infinite-creation)**（`skills/prompt-bozo`） | 即梦 AI 优化：女性汉服朝代详解＋男性秦汉唐宋明战甲/武将装备细节＋运镜 | ✅ 同上，已提炼入 `prompt-bank/` |
| **[irenerachel/fight-prompt-director](https://github.com/irenerachel/fight-prompt-director)** | 战斗动作导演框架（单人突围/双人攻防/远程能量对抗/以一敌多＋动作阶段镜头） | ✅ 同上，已提炼入 `prompt-bank/` |

> **2026-12-05 积木库切换**：上面五行来源提炼出的条目，现在都在 `skills/dbst/prompt-bank/blocks/` 的各槽位文件里（按槽位分文件的新库：`blocks/`＋`rules/`＋`schema/`）；旧格式那 10 张 JSON 已归档到 `analysis/立绘成品/legacy/old-bank/`，只给旧抽取器冻结件（`analysis/立绘成品/legacy/`）与回环测试用。再提炼新词一律写进对应槽位文件，走台账。

## 透纱与材质（Seedream 提示词写法；2026-12-01 透纱专项时检索）

**结论先说**：网上没有专门讲「薄纱透肤」的 Seedream 提示词页面；能用的是官方指南里的编辑／多图机制和时装向的材质写法。项目内部的写法与边界以 POSES §九–十 + `docs/透纱专项实测-20261201.md` 为准，下表只作外部依据。

| 资源 | 用途 | 状态 |
|---|---|---|
| [火山方舟《Seedream 4.0–5.0 提示词指南》](https://docs.volcengine.com/docs/ark/seedream-4-0-5-0-prompt-guide?lang=zh)（[英文版](https://docs.byteplus.com/en/docs/modelark/seedream-4-0-5-0-prompt-guide)） | **官方**：自然语言写「主体+行为+环境」；文生图「简洁精确优于堆砌华丽词汇」；图像编辑＝简洁明确的指令 + 强调其余保持不变；涂鸦／线框标区域；多图输入「让图一人物穿上图二服装」；「透明背景／半透明／PNG 透明底」会触发透明底输出 | ✅ 必读；本项目的局部改绘与多图组合即据此 |
| [Sider：Seedream 4.0 时装／人像提示词指南](https://sider.ai/blog/ai-tools/fashion-portrait-workflow-seedream-4-0-prompts-for-poses-fabrics-and-skin-tones) | 面料三要素（织法／垂坠／光线反应）；薄纱类要**逆光**才显层次（“Sheer textiles: backlight to show layering and transparency”）；雪纺缺透明感补 “layered translucency, slight backlight”；多图融合权重建议（姿态 0.6–0.7、面料 0.2–0.3、光线 0.1–0.2） | ✅ 面料词库 |
| [即梦 4.0 提示词全攻略（知乎）](https://zhuanlan.zhihu.com/p/1952769077547341542)、[即梦 Prompt 大全（掘金）](https://juejin.cn/post/7687540119348510762) | 中文社区写法：服饰写具体名（齐胸襦裙、堕马髻）比「古装」准；质感词要具体（雪纺、欧根纱、缎面光泽） | 可查 |
| [即梦 Seedream 5.5 的 13 个玩法（知乎）](https://zhuanlan.zhihu.com/p/2103436485303260442) | 「透明背景／半透明／PNG 透明底」触发透明底输出的来源说明；与薄纱透视是两回事 | 避坑 |
| 知乎「AI 绘画的提示词怎么写」（赛博番茄的回答） | 纱写「外层通透、内衬完整遮挡」避免画成透视装；末尾补「精致克制，不喧宾夺主」防堆砌 | 可查（未留链接，检索词：即梦 提示词 材质 半透明欧根纱） |

## 武器

| 资源 | 用途 | 状态 |
|---|---|---|
| [Danbooru weapon tags](https://danbooru.donmai.us/wiki_pages/tag_group%3Aweapons)（tag group:weapons） | 兵器分类 tag 树，转写中文形制词 | ✅ 推荐 |
| 本项目 SKILL 规则 9 + 提示词模板"兵器正向描述法" | 短兵器不入画/每端正向描述——**本项目兵器条款以 SKILL 为准**，外部词汇只补形制名词 | 已内置 |

## 组合兼容与防打架（2026-12-03 调研；结论：没有现成成品，只有方法可借）

**结论先说**：没有哪个开源项目直接解决「几千张立绘提示词的流派/手位/身份/世界观互斥」——最接近的是「提示词属性绑定」研究和游戏数据表的互斥字段。本项目落地的四层防打架（流派锁 / 手位合同 / 身份词条闸 / 世界观闸 + 静态互斥表）是自研，下面是依据来源。项目内部规则以 `SKILL.md` Step 2 §5、`prompt-bank/rules/`（`routing.json` 的场景路由与 `bookWorlds`、`compatibility.json` 的流派互斥与 `textConflictPairs`、`slots.json` 的槽位表）为准。

| 资源 | 借了什么 | 状态 |
|---|---|---|
| [StructureDiffusion（arXiv 2212.05032）](https://arxiv.org/abs/2212.05032) | 用句法结构把属性绑定到对应名词，治「红方块蓝球」串色——对应本项目「一件积木只管一件结构」+ 兵器与姿势按器物名词配对（念珠≠灵珠） | 方法参考 |
| [SynGen / Linguistic-Structured Diffusion（arXiv 2306.02586）](https://arxiv.org/abs/2306.02586) | 同上思路的实例级绑定；反面教材是「一句里塞两个互相抢占的属性」——对应「单焦点预算」「姿势自带器物时兵器槽不另抽」 | 方法参考 |
| 提示词自相矛盾研究（arXiv 2506.01929 一类，检索词：contradictory prompts text-to-image） | 自相矛盾的提示词会让模型随机偏向一方、结果不可复现——对应「出图前静态互斥闸」，把矛盾挡在生图之前 | 结论参考 |
| Stellaris（`opposites` 字段）/ RimWorld（`excludedTraits`）Trait 数据表 | 游戏行业成熟做法：每个条目自带「与谁互斥」字段，由通用校验器统一判——对应 `prompt-bank/rules/compatibility.json` 的 `textConflictPairs` + `styleFamilies`，而不是把规则散落在代码里 | 数据结构参考 |
| 穿搭兼容性研究（type-aware fashion compatibility，检索词：outfit compatibility learning typed items） | 兼容性按「品类对」判（上装×下装、鞋×裙型），不按单件判——对应女装「主服 family × 子件 families」流派锁 | 方法参考 |
| [promptfoo](https://www.promptfoo.dev/)（echo provider + llm-rubric 断言） | 「先让规则引擎吐结果，再用断言批量验」的测试思路——对应 `tests/prompt-bank.test.mjs` 用临时语境出的配方做不变量断言（自检全过、战斗必持械、零身份乱抽、零世界观串味；2026-12-05 切换前是 432 套模拟配方） | 测试思路参考 |
| json-rules-engine 一类规则引擎 | ❌ 未引入：规则量级（十几条互斥 + 七流派）用 JSON 表 + 一个纯函数足够，引引擎只增加依赖 | 不采 |

## 明确不采清单（防未来会话误拉）

- **CV 姿态估计数据集**（COCO/MPII/[dragonmeteor/AnimeDrawingsDataset](https://github.com/dragonmeteor/AnimeDrawingsDataset)/[awesome-human-pose-estimation](https://github.com/eric-erki/awesome-human-pose-estimation) 系）：是计算机视觉训练标注集，不是绘画参考，与提示词管线无关。
- **pose2img 等姿态驱动扩散研究仓库**（[rese1f/pose2img](https://github.com/rese1f/pose2img)）：学术实现，无法接入豆包 Seedream i2i 管线。
- **AI 表情包生成工具**（Mako/LangChain-Emoji 等）：产品工具非参考素材。
- **han-design 等中国风设计 skill**：面向 UI/平面设计，非人物立绘。
