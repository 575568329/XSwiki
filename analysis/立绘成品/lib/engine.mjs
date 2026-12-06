// 引擎（迁移步 3，设计稿第五、六节；身份闸按 docs/服饰纹理与身份-资料汇集-20261204.md 6.5）：读人物档案出配方。
// 纯函数：不读盘、不用随机数，同一输入同一输出（「随机感」只来自 stableHash 的确定性抖动）。用量统计由 lib/usage.mjs 读好传进来。
// 与旧抽取器 v2.1 的关系：语义平移——手位合同四级判定、least-used 轮换、世界观三层闸、批内去重、机位前提闸、
// 空中姿势×地面小景闸照旧；数据源换成新库的结构化字段与 sheet.json。第五步切换（2026-12-05）起本引擎是唯一的出配方入口，
// 旧脚本冻结在 legacy/pick-recipe-v2.1.mjs，只给新旧对比与统一自测复跑旧配方用。
// 本步新增：固定项来自档案、槽位按 scenes 打标硬过滤、身份档闸、通用纹样三限制、零描写不配积木、同件拆条不重复抽、探索配额硬闸。
// 第四步（设计稿 5.2、第九、十节）：六种搭配方式全部接入——rotation 槽位轮换、context_first 上下文先行（先换算约束对象）、
// ensemble_first／formula 以成套为骨架、stylist_loop 出 N 套候选＋validateOutfit 校验造型师改写后的那套、pair_scoring 只跑两道硬闸（权重未校准）；
// 统一输出 outfitOf（{ strategy, slots, reasons, warnings }）；opts.pin／pinEmpty 钉死槽位（造型师在环的校验、填空回归都用它）；潮流包权重进 least-used。
import { foldScenes, expandExtends, deriveOccasion } from './bank.mjs';
import { sheetContext, validateSheet } from './sheet.mjs';
import { ensembleUsable, effectiveStatus } from './ensembles.mjs';
import { boostWeights } from './trends.mjs';

export const STRATEGIES = ['rotation', 'context_first', 'ensemble_first', 'formula', 'stylist_loop', 'pair_scoring'];
export const STRATEGY_ZH = { rotation: '槽位轮换', context_first: '上下文先行', ensemble_first: '整套优先', formula: '搭配公式', stylist_loop: '造型师在环', pair_scoring: '成对打分（只跑硬闸）' };
const ENSEMBLE_STRATEGY = { ensemble_first: 'outfit', formula: 'formula' };   // 以成套为骨架的两种方式各取哪一类成套
const OCCASION_GAP = 3;                     // 方式 4 硬闸：场合差 ≥3（compatibility.pairScoring.hardGates 的 occasion_gap_ge_3）
// 光影与场面时辰对位（2026-12-05）：只认档案场面文案与光影文案里都写明的时辰词——夜晚的场面不配黄昏／夕阳的光，黄昏或白昼的场面不配月光的光
const SCENE_NIGHT = /夜|月下|月色|月光|星空|星河|星辰|繁星|星斗|子夜|午夜|入夜|更深|宵/;
const SCENE_DUSK_DAY = /黄昏|夕阳|日落|残阳|暮色|傍晚|清晨|拂晓|破晓|正午|白昼|朝阳|晨光|日照/;
const LIGHT_DUSK = /黄昏|夕阳|日落|残阳|暮色/;
const LIGHT_NIGHT = /月光|冷月|月色|夜雾|星辉/;
const OCCASION_SLOTS = ['garment', 'neckline', 'sleeve', 'hem', 'footwear', 'outerwear', 'accessories', 'waist', 'hair', 'headwear'];
const PALETTE_SLOTS = new Set(['garment', 'neckline', 'sleeve', 'hem', 'footwear', 'outerwear', 'body', 'hair', 'headwear', 'waist', 'accessories', 'fabric']);
const EASTERN_WORLD_TAGS = ['eastern_xianxia', 'eastern_wuxia', 'eastern_imperial', 'eastern_tribal'];
const WESTERN_FAMILIES = new Set(['western_combat', 'western_formal']);
const COMBAT_SCENES = new Set(['battle_melee', 'battle_spell', 'battle_aerial', 'standoff', 'western_combat']);
const CIVIL_CROWD = /渡口舟子|执笔录册|宫娥|侍女|请安|宾客/;   // 文戏配角：战斗场景不进（见 rejectReason ④b）
const MIN_FRESH = 4;                       // 批内硬去重的安全余量：剔除在途已用后至少剩 4 个候选才硬剔除
const THIN_POOL = 3;                       // 槽位过薄线：严格池不足 3 条就放宽场景过滤（与覆盖度报告的 ✗ 线一致）
const TIER = { T0: 0, T1: 1, T2: 2, T3: 3 };
const LEVEL_TIER = ['T0', 'T1', 'T2', 'T3'];
// 留白金标二选一（按垫图通道，固定项，不参与轮换）；露背→机位、薄纱→光影两条硬绑
export const MARGIN_GUARD = { ink: 'vm_xuanpaper_pure_margin', pen: 'vm_parchment_blank_margin' };
export const HARD_BIND = { camera: 'ca_back_34_glance', light: 'ls_backlight_sheer' };
// 画幅闸（用户 2026-12-05「画幅不够大的，没必要加留白提示词。够大的才留白」）：留白是给够大的画幅用的——人物缩到五六成、四边四角留出纸面，
// 在现在这个画幅上既做不到也没意义（潮流包对比 8 张里 7 张整图因「构图完整与远景留白」计败，占幅照旧 80%–95%）。画幅不够大时：
// 留白金标句不带、留白小景槽整槽不抽、只服务留白的件（金标机位、留白反差光）不进配方、清单里要纸面留白的款不出（compose.mjs）；
// 完整入画与头顶留白照旧是硬要求。「够大」的线是我定的默认（用户没给数）：长边 ≥ 2560——1344×1792 上人物缩到五六成，脸只有百来像素高
export const DEFAULT_CANVAS = { w: 1344, h: 1792 };      // Seedream 5.0 Flash／5.5 直出的尺寸（PLAYBOOK §2.3），现在唯一在用的画幅
export const ROOMY_MIN_LONG = 2560;
export const BIG_CANVAS = '2688x3584';                   // 4K 3:4：要走留白那一套的测试与对账工具传它
export const MARGIN_CAMERA = { ink: 'ca_fullbody_distant_island' };   // 留白金标机位（钢笔通道没有对应的件）
// 留白款判据（画幅不够大时清单里不出这些款）：只认「景物／特效向纸面空白消散、宣纸留白、脚下留白」这一族；
// 不认技法留白（剑罡与留白交织、光束夹纸色留白、霜白以留白点出）、兵器与身体的「空白处」间距、
// 「兵器尖端不触及画幅四边」这类完整性款、「头顶保留留白」（小画幅上仍是硬要求）
export const MARGIN_CLAUSE = /(化入|消融于|消失于|散入|归于|止于|外接)[^，；。]{0,8}(宣纸|纸面|空白|留白|纸白)|宣纸留白|画幅上方留白|四边留白|四边纯白|四边纸白|四角大片留白|脚下留白/;
export const marginKept = check => (check || []).filter(c => !MARGIN_CLAUSE.test(c));
// 会把背景铺暗的光影文案（「光柱之外沉入暗黑」「四周夜雾底色压暗」「其余沉入青灰调」）：画幅不够大而档案写了场景时先不配——有场景的尽量不满幅
// （用户 2026-12-05；证据见 PLAYBOOK §2.5 P8 的旁证与 N5：白月验证图 S0／S1 上半幅被「天窗月光柱」铺暗）。只认写明「四周／之外／其余」的；
// 「背光面沉入青灰」「光带之外的身体细节沉入暗部」说的是人物受光，不算
export const DARKENS_FRAME = /(?:四周|之外|其余)[^，；。]{0,8}(?:暗黑|压暗|沉入|青灰调)|(?:压暗|沉黑|暗黑)[^，；。]{0,4}四周/;
// 文案预设了薄纱的光影（「薄纱衣缘被光打透」「纱下肌肤」）：着装里没有薄纱（袖型／下摆／外披三槽都没抽到）就不配——
// 2026-12-05 白月验证图 S2：配了微逆光透纱轮廓光，模型照着光影句给人物添了一层纱，把露背盖住
export const SHEER_LIGHT = /薄纱|透纱|纱下|纱衣|蝉翼|纱面/;
// 画幅：'宽x高'（像素）或 { w, h }；不给按默认画幅。roomy＝够大（长边 ≥ ROOMY_MIN_LONG）；写不对返回 null，由调用方报用法错误
export function canvasOf(v) {
  const src = v == null || v === '' ? DEFAULT_CANVAS : typeof v === 'string' ? /^(\d+)\s*[x×]\s*(\d+)$/.exec(v.trim()) : v;
  if (!src) return null;
  const w = Number(src.w ?? src[1]), h = Number(src.h ?? src[2]);
  if (!(Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0)) return null;
  const long = Math.max(w, h);
  return { w, h, long, roomy: long >= ROOMY_MIN_LONG, label: `${w}x${h}` };
}
// 场景件（配角／留白／特效／光影）里写死的强地点词：档案场景文本里没有就算对不上（只调排序不清空槽位；选上了仍对不上在成套闸里提醒）。
// 临时语境（lib/adhoc-cli.mjs）与新旧对比没有场景原文，把档案的地点栏填上全部强地点词来抵消这道降权
export const SCENE_LOC = /灵舟|舟|船首|船尾|甲板|渡口|大殿|宫殿|宫廷|城头|山巅|街市|暗巷|大漠|雪原|湖畔|池边|海面|法坛|祭坛|擂台|战场|洞府|山门|楼阁|书斋|市集|码头|石板街/g;
export const SCENE_LOC_WORDS = SCENE_LOC.source.split('|');
const GOLD_MARGIN = new Set(Object.values(MARGIN_GUARD));
// 场景 → 姿势 kind 白名单
export const KINDS_BY_SCENE = {
  battle_melee: ['combat'], battle_spell: ['combat'], battle_aerial: ['combat'], western_combat: ['combat'], standoff: ['presence', 'combat'],
  travel_water_wind: ['presence', 'leisure', 'combat'], palace_court: ['presence', 'leisure'], sect_quiet: ['presence', 'leisure'],
  boudoir_leisure: ['leisure', 'presence'], western_society: ['leisure', 'presence'],
};
const MINOR = /幼|童|孩|少年|少女|萝莉|正太/;
// 发饰印记：精简档默认不抽，妖异/华贵气质或 --full 才抽（面纹一律只走档案固定，见体纹闸）
const DRAW_MARK_VIBES = /妖异|华贵/;
const CHANNEL_OF_STYLE = { 'FE-013': 'ink' };
const CHANNEL_ITEM = { ink: 'ink_fe013', pen: 'pen_fh040_fd012' };
const HAIR_FACT = { white: '白发', silver: '银发', grey: '花白发' };       // 档案发色受控值 → 积木身份词条用的中文词
// 积木原文把别的槽位写在一句话里（道袍连带「头戴…腰系…」）时，档案自带句子才替换积木原文
const BUNDLE_CUE = /头戴|腰系|腰间系|腰悬|腰畔|脚蹬|足蹬|手持/;

// ---------- 文本判据（存量积木没有对应结构化字段的语义知识，从旧抽取器原样平移） ----------
const txt = it => `${it?.name || ''} ${it?.zh || ''}`;
const txtAll = it => `${it?.name || ''} ${it?.zh || ''} ${it?.en || ''}`;
// 无 worlds/styleChannel 标签的条目才落这道兜底：防纯东方仙侠姿势/道具串入西幻书
const EASTERN_WORDS = /御云|御剑|御宝|御器|掐诀|结印|法诀|淡墨流云|素绢灵伞|龟甲盾|拂尘|飞白|生宣|宣纸|拱手|禅杖|灵舟|竹径|青铜小鼎/;
// 语义级性别兜底：防女性专属妆饰/纹样串入男角，或僧侣胡须串入女角
const FEMALE_WORDS = /钗|步摇|凤冠|凤簪|凰簪|霞帔|轻纱面纱|白色帷帽|纱帽|缎带|丝绸花朵|眼影|腮红|蝶纹|桂花簪|眉心红痣|银白璎珞|素白软底绣履|花钗|蝴蝶结|娇柔/;
const MALE_WORDS = /光头|戒疤|僧侣|长须|短须|胡须|兜鍪|凤翅盔|乌纱高帽/;
const SEATED_WORDS = /玉台|垂落玉台|跪坐|端坐|盘坐|坐榻|凭案|地置/;

// ---------- 手位：姿势占用 × 兵器需求（旧抽取器 L339-429 平移；pose／weapon 都先摊平成视图） ----------
// 姿势视图：库里抽的姿势读 attrs，档案固定的姿势读 postureFixed（四轴同构）。兵器视图：条目顶层字段＋attrs 摊平
export const poseView = it => (it ? { id: it.id, name: it.name, zh: it.zh, ...it.attrs } : null);
export const weaponView = it => (it ? { id: it.id, name: it.name, zh: it.zh, en: it.en, ...it.attrs } : null);
const inferHandUse = pose => {
  const t = `${pose?.zh || ''}`;
  const sides = new Set([...t.matchAll(/画面(左|右)侧的手/g)].map(m => m[1]));
  if (sides.size >= 2 || /双手|双臂|十指|两臂/.test(t)) return 2;
  if (sides.size === 1 || /单手|一手|另一手/.test(t)) return 1;
  return 0;
};
const inferWeaponHand = w => {
  const t = `${w?.zh || ''}${w?.name || ''}`;
  if (/腰系|挂腰|悬于腰|地置|背负|悬浮|悬停|不占手/.test(t)) return 0;
  if (/双手/.test(t)) return 2;
  if (/单手|握|持|托举|捏|举|提|拄|扶/.test(t)) return 1;
  return 0;
};
const poseHandUse = pose => (typeof pose?.handUse === 'number' ? pose.handUse : inferHandUse(pose));
const weaponHand = w => (typeof w?.hand === 'number' ? w.hand : inferWeaponHand(w));
const weaponType = w => w?.type || (/剑/.test(w?.name || '') ? '剑' : null);
const OTHER_TYPE_RE = /剑|刀|枪|戟|锤|弓|盾|伞|扇|拂尘|钵|箫|琴|珠|印|镜|鼎|环|圈|鞭|灯/;
// 器物名词（长词在前），取到后归并成大类：「方天画戟/画戟→戟、长枪→枪、灵珠→珠…」；念珠与灵珠是两件东西，不归并
const PROP_NOUNS = ['方天画戟', '画戟', '雁翎刀', '长柄大刀', '长枪', '长刀', '长剑', '短刃', '匕首', '禅杖', '拂尘', '念珠', '灵珠', '戟', '枪', '剑', '刀', '锤', '弓', '盾', '伞', '扇', '钵', '镜', '珠', '印', '箫', '琴', '环', '圈', '鼎', '鞭', '提灯', '灯笼', '食盒', '提盒', '小匣', '卷册', '册页', '诰书'];
const NOUN_NORM = { '方天画戟': '戟', '画戟': '戟', '雁翎刀': '刀', '长柄大刀': '刀', '长枪': '枪', '长刀': '刀', '长剑': '剑', '短刃': '匕首', '灵珠': '珠', '圈': '环', '提灯': '灯', '灯笼': '灯', '提盒': '盒', '食盒': '盒', '小匣': '盒', '卷册': '册', '册页': '册', '诰书': '册' };
// 同字但不是手持器物的词：弓步/弓身/弓背、环抱/环视、剑眉、露珠/眼珠、眼镜、扇形、脚印、结印（手诀）…（否则「双臂环抱」会被当成握着环）
const NOT_PROP = /弓步|弓身|弓着|弓腰|弓背|弓线|腿弓|环抱|环拢|环视|环绕|环形|一环|环环|环佩|环境|剑眉|露珠|眼珠|泪珠|珠光|珠玉|眼镜|扇形|一扇|门扇|扇动|脚印|印入|印在|印痕|烙印|印证|结印|鼎沸|鼎立|琴键|刀削|剪刀/g;
export const propNoun = text => { const t = String(text || '').replace(NOT_PROP, ''); for (const n of PROP_NOUNS) if (t.includes(n)) return NOUN_NORM[n] || n; return null; };
// 姿势自带的器物：文本里出现的器物名词（踩在脚下/握着/按着/横抱都算），没有名词时退回手位标注的 held
const posePropOf = pose => { if (!pose) return null; return propNoun(`${pose.name || ''}${pose.zh || ''}`) || pose.held || null; };
const weaponPropOf = w => propNoun(`${w?.name || ''}${w?.zh || ''}`) || w?.type || null;
// 姿势真正空着的手数：有手位标注按「空」计数，没有标注按 handUse 推断
const freeHandsOf = pose => {
  if (typeof pose?.left === 'string' && typeof pose?.right === 'string') return [pose.left, pose.right].filter(s => s === '空').length;
  return Math.max(0, 2 - poseHandUse(pose));
};
function poseMentionsOtherType(pose, weapon) {
  const t = `${pose?.left || ''}${pose?.right || ''}`;
  const type = weaponPropOf(weapon);
  return Boolean(type) && OTHER_TYPE_RE.test(t.replace(new RegExp(type, 'g'), ''));
}
// 判定某个姿势能不能接住某件兵器：同一件东西 > 空手接住 > 改免手携行形态 > 不兼容
export function handFit(pose, weapon) {
  if (!weapon) return { ok: true, mode: 'none' };
  const prop = posePropOf(pose);
  if (prop && prop === weaponPropOf(weapon)) return { ok: true, mode: 'same' };
  if (prop) return { ok: false, poseHasProp: true };       // 姿势已有自己的器物（握着或踩着）：不叠第二件（单件核心器物上限）
  if (weaponHand(weapon) === 0) return { ok: true, mode: 'handsfree', text: weapon.zh || weapon.name };
  const need = Math.max(1, Math.min(2, weaponHand(weapon)));
  if (freeHandsOf(pose) >= need && !poseMentionsOtherType(pose, weapon)) return { ok: true, mode: 'free' };
  if (weapon.handsFree) return { ok: true, mode: 'handsfree', text: weapon.handsFree };
  return { ok: false };
}
// 「自然垂落或一手按于剑柄」这类二选一写法取最后一个、最具体的分句
const pickClause = t => (typeof t === 'string' && t.includes('或') ? t.split('或').pop().trim() : t);
// 手位标注只写了名词（「卷册」「剑柄」）没写动作时，拼出来的合同句读不通——退回「见姿势描述」
const HAND_ACTION = /持|握|托|举|按|扶|搭|垂|展|收|拢|负|背|抬|推|接|拈|捏|翻|递|奉|捧|压|勾|系|绑|勒|伸|摆|张|舒|曲|屈|贴|扣|执|抚|理|撩|挽|抱|叉|撑|点|揽|抄|合|交叠|自然|张开|后摆|蓄力|平衡|松|轻|自然舒展|搭落|垂落|拢于|虚|拢住|轻拢/;
const handText = (t, fallback) => {
  if (t == null || t === '空') return t ?? fallback;
  const s = String(t);
  // 「或」连接的是两件东西时（「双手于身前平举奉上素面小匣或卷册」），切出来的「卷册」只是个名词——切完仍是光杆名词的同样退回
  if (s.includes('或')) return HAND_ACTION.test(pickClause(s)) ? pickClause(s) : fallback;
  return (s.length >= 4 || HAND_ACTION.test(s)) ? s : fallback;
};
// 合并成单份手位合同（观者视角）：姿势手位 + 兵器持握唯一解
export function buildHandContract(pose, weapon, fit, preferLeft = false) {
  const left0 = pose?.left ?? (/画面左侧的手/.test(pose?.zh || '') ? '（见姿势描述）' : '空');
  const right0 = pose?.right ?? (/画面右侧的手/.test(pose?.zh || '') ? '（见姿势描述）' : '空');
  const SEE = '（见姿势描述）';
  let left = handText(pose?.left, SEE), right = handText(pose?.right, SEE);
  if (weapon && fit.mode === 'free') {
    const grip = weapon.gripText || weapon.name;
    if (weaponHand(weapon) >= 2) { left = `${grip}（双手同握）`; right = `与左手同握${weapon.name}`; }
    else if (left0 === '空' && right0 === '空') { if (preferLeft) left = grip; else right = grip; }
    else if (right0 === '空') right = grip;
    else if (left0 === '空') left = grip;
  }
  // 左右手两个字段填的是同一句「双手…」时（存量数据如此），合同句只写一遍，否则读成四只手
  const both = left === right && /^双手|^双臂/.test(left) ? left : null;
  return {
    left, right, pose: pose?.id || null, weapon: weapon?.id || null, carry: fit.mode,
    weaponText: weapon && fit.mode === 'handsfree' ? fit.text : null,
    ok: !weapon || fit.ok,
    sentence: (both || `画面左侧的手${left === '空' ? '自然舒展' : left}；画面右侧的手${right === '空' ? '自然舒展' : right}`)
      + (weapon && fit.mode === 'handsfree' ? `；${weapon.name}${fit.text}` : ''),
  };
}
// 档案固定姿势 × 绑定兵器：免手形态照写携行句；占手兵器要求档案的 hands 轴里写了握持动作，否则是档案自相矛盾
const HOLD_VERB = /握|持|托|举|捏|提|执|捧|抱|拄|扶|按|拎|携/;
function fixedFit(posture, weapon) {
  if (!weapon) return { ok: true, mode: posture.held ? 'same' : 'none' };
  if (weaponHand(weapon) === 0) return { ok: true, mode: 'handsfree', text: weapon.handsFree || weapon.zh || weapon.name };
  return HOLD_VERB.test(posture.hands || '') ? { ok: true, mode: 'fixed' } : { ok: false, mode: 'fixed' };
}

// ---------- 机位/留白的事故判据（旧抽取器 L431-457 平移） ----------
// 空中姿势 × 地面小景：实测「踏云逐月斜升」脚下配了法坛石台。① 姿势原文命中空中词且没有脚踩实地的线索即判空中；
// ② 空中还分「悬停/御剑/踏云」脚下有立足点的，和跳跃/俯冲/凌空击技脚下什么都没有的——前者只配云朵立足点，后者只留纸面
const AIRBORNE_POSE = /踏云|凌空|半空|高空|悬停|腾空|御剑|悬空|倒悬|斜升|踏剑|踏伞|踏枝/;
const GROUNDED_CUE = /踏定|踏稳|踏在|为轴/;
const AIR_FOOTING = /悬停|半悬|御剑|御云|踏云|踏伞|踏剑|斜升/;
const GROUND_VIG = /石台|石阶|法坛|大殿|廊|亭|案|街|巷|坡|漠|雪原|石板|船头|门框|妆楼|沙丘|残甲|木廊|砖|水波|涟漪/;
// 姿势自带的服饰件：实测「踏云逐月斜升」原文写了披帛、着装槽里却没有——照抄姿势原文时这件衣服凭空出现。泛称（衣袍/裙）不算
const POSE_GARMENT = /披帛|披风|僧袍|道袍|大氅|斗篷|广袖|束袖|箭袖|长裙|纱裙|战裙/g;
// 机位文案里写死了姿态前提时，姿势原文得有对应的线索。每一行 = [机位文案里的前提, 姿势原文里该有的线索]
const CAMERA_POSE_NEED = [
  [/坐姿|跪坐|座具/, /坐|跪|踞/],
  [/凭栏|栏杆/, /凭栏|倚栏|扶栏|凭几/],
  [/踏波|舟行|贴水面/, /踏波|涉水|舟|船|水面/],
  [/起跳/, /跃|跳|蹬地|腾空/],
  [/回望|回眸/, /回眸|回望|回首/],
  [/行走|步态|前迈腿/, /步|行|走|迈/],
  [/转身/, /转身|拧转|旋身|回身|拧腰/],
  [/静立/, /静立|侧身而立|伫立/],
];
// 青铜/陶瓷小器物：兵器（或姿势自带器物的形制句）与腰饰同时命中就只留一件；腰饰槽里的手持物要占一只手
const VESSEL = /鼎|钵|瓶|炉|壶|罐|塔|钟/;
const HANDHELD_WAIST = /手杖|拐杖|提灯|灯笼/;
// 空间环境域：防「大漠沙丘配渡口舟子」「战场残甲配雾都石板街」
function envDomainOf(item) {
  if (!item) return 'any';
  const t = txt(item);
  if (/高空|云海|浮云|御空|凌空|山巅|孤峰/.test(t)) return 'sky_peak';
  if (/大漠|沙丘|荒原|战场|残甲|战尘|妖兽|荒草坡|野草/.test(t)) return 'battlefield_wild';
  if (/海雾|海面|渡口|扁舟|踏波|水面|湖|江/.test(t)) return 'water';
  if (/大殿|宫廷|石阶|法坛|宗门|廊|案几/.test(t)) return 'hall_altar';
  if (/维多利亚|暗巷|石板街|石板路|蒸汽|教堂|红砖|雾都|巷/.test(t)) return 'western_urban';
  return 'any';
}
function isEnvCompatible(a, b) {
  const ea = envDomainOf(a), eb = envDomainOf(b);
  if (ea === 'any' || eb === 'any' || ea === eb) return true;
  if ((ea === 'battlefield_wild' && eb === 'water') || (ea === 'water' && eb === 'battlefield_wild')) return false;
  if ((ea === 'western_urban') !== (eb === 'western_urban')) return false;
  return true;
}

// ---------- 流派 / 身体焦点 / 足部 / 袖型（旧抽取器 L256-318 平移；新库流派读 facets.families，不再正则推断） ----------
const familyOf = it => (it?.facets?.families || [])[0] || 'neutral';
function familyAllowedInWorld(fam, world) {
  if (fam === 'neutral' || fam === 'multi') return true;
  return world === 'western_fantasy' ? WESTERN_FAMILIES.has(fam) : !WESTERN_FAMILIES.has(fam);
}
function isFamilyCompatible(mainFamily, subItem, familyRules = {}) {
  if (!mainFamily || mainFamily === 'neutral' || !subItem) return true;
  const fams = subItem.facets?.families;
  if (Array.isArray(fams) && fams.length) {
    if (fams.includes(mainFamily)) return true;
    if (fams.includes('any')) return !WESTERN_FAMILIES.has(mainFamily);     // any = 东方诸流派通用，不进西幻
    return false;
  }
  return true;
}
export function bodyFocusAnchorOf(item) {
  if (!item) return null;
  const t = txtAll(item);
  if (/露背|蝴蝶骨镂空|open back|lace-up back/i.test(t)) return 'open_back';
  if (/高侧开衩|高开衩|侧开衩|侧开至腿根|side slit|high side openings/i.test(t)) return 'side_slit';
  if (/透纱外裙|隔纱透腿|透纱长裙|平口短内裙/i.test(t)) return 'sheer_legs';
  if (/露腰|雪白蛮腰|露出一截腰|低腰贴身|侧腰镂空|crop/i.test(t)) return 'waist_bare';
  if (/水滴.*镂空|菱形.*镂空|云纹.*镂空|交叉系带|深V|低胸|坦领|袒领|抹胸|宋抹/i.test(t)) return 'chest_collarbone';
  if (/一字露肩|挂脖露肩|单肩罗衫|斜肩|挖肩|裸臂|分离式广袖/i.test(t)) return 'shoulders_arms';
  if (/燕尾摆|齐腿短裙|南疆短裙|过膝袜|吊袜带|绝对领域/i.test(t)) return 'legs_short_hem';
  if (/赤足踏波|双足赤裸|赤足踝/i.test(t)) return 'barefoot';
  return null;
}
const isSideSlit = item => /高侧开衩|高开衩|侧开衩|side slit/i.test(`${item?.id || ''} ${txtAll(item)}`);
const isOpenBack = item => /露背|open back|lace-up back|backless/i.test(`${item?.id || ''} ${txtAll(item)}`);
const isSheer = item => {
  if (!item) return false;
  const name = `${item.name || ''} ${item.en || ''}`;
  if (/手套|gloves/i.test(name)) return false;                      // 纱手套不算「薄纱层次」，不触发逆光强绑
  return /透纱|蝉翼|薄纱|纱袖|纱裙|sheer|gauze/i.test(`${item.id || ''} ${txtAll(item)}`);
};
const isBarefoot = item => !!item && /赤足|光脚|bare feet|bare ankles/i.test(txtAll(item));
const hasBootOrShoe = item => !!item && /靴|履|鞋|袜|屐|boots|shoes|stockings/i.test(txtAll(item));
const isBareArm = item => !!item && (item.attrs?.bareArm === true || /裸臂|肩臂线条裸露|bare arm/i.test(txtAll(item)));
// 面料自带色与衣色是否相容：主服写了衣色（玄黑、素白…）时，面料名里的色系要与之相交（金只作点睛，不算冲突）
const COLOR_FAMILIES = [
  ['黑', /玄黑|乌黑|墨黑|墨色|铁黑|漆黑|玄色|黑/], ['白', /素白|月白|牙白|缟白|纯白|乳白|银白|白/], ['青', /青玉|藏青|鸦青|黛蓝|缥碧|青灰|青色|黛|青/],
  ['蓝', /深蓝|藏蓝|靛蓝|海蓝|湛蓝|靛|蓝/], ['红', /绯红|赭红|榴红|朱红|朱砂|绛红|茜|赤|红|朱/], ['金', /乌金|暗金|鎏金|淡金|金/],
  ['黄', /秋香|米黄|鹅黄|杏黄|黄/], ['紫', /藕荷|藕色|紫/], ['灰', /银灰|铅灰|青灰|灰/], ['褐', /褐|棕|驼|栗色|赭/],
];
const colorFamiliesOf = text => COLOR_FAMILIES.filter(([, re]) => re.test(text)).map(([f]) => f);
function fabricColorOk(garmentText, fabric) {
  const G = new Set(colorFamiliesOf(garmentText));
  const F = colorFamiliesOf(txt(fabric));
  if (!G.size || !F.length) return true;
  if (F.every(f => f === '金')) return true;                       // 金只作点睛
  return F.some(f => G.has(f));
}
// 面料 × 主服：甲片只给武修流派；羽氅/裘皮斗篷这类本身就是一件外披的面料，着装里得有外披可挂。
// 实测「简简单单一身玄黑束裙」被配上「羽衣绒羽」：贴身束裙既没有外披可挂羽毛（2026-12-04 第三轮配方测试）
function fabricShapeOk(mainFamily, attireItems, fabric) {
  const t = txt(fabric);
  if (/甲片|明光甲|甲胄|符文甲/.test(t) && mainFamily !== 'martial') return false;
  const attireText = attireItems.filter(Boolean).map(txt).join('；');
  if (/羽衣|羽氅|裘皮斗篷|兽皮大衣|狐裘/.test(t) && !/披风|斗篷|氅|外衫|罩衫|羽衣|狐裘|裘/.test(attireText)) return false;
  if (/短褐/.test(t) && !/短褐|布衣|麻衣/.test(attireText)) return false;
  return true;
}
// 整衣防叠穿：下摆项本身若是「另一套完整裙型/制服」，不能叠穿在已自带裙制的主廓形之上
function isConflictingSecondOutfitHem(sil, hem) {
  if (!sil || !hem) return false;
  const silText = txt(sil), hemText = txt(hem);
  const silHasOwnSkirt = /战裙|白袍|长裙|束裙|襦裙|袄裙|套裙|旗袍|礼服|骑手服|骑装|婚纱|法衣|道袍|长袍/.test(silText);
  const hemIsOtherFullSkirt = /女警|制服裙|破裙|马面裙|蛋糕裙|月华裙|凤尾裙|南疆短裙|齐腿短裙|舞姬纱裙|象牙缎长拖裙|齐胸裙|拖尾|礼服|连衣裙|旗袍|袄裙|襦裙|衫裙|套裙|校服|法衣/.test(hemText);
  if (silHasOwnSkirt && hemIsOtherFullSkirt) return true;
  if (/魔女白袍/.test(silText) && /裙/.test(hemText) && !/白袍/.test(hemText)) return true;
  return false;
}
export const lintRecipeText = (text, pairs) => {
  const hits = [];
  for (const rule of pairs || []) {
    try { if (new RegExp(rule.a, 'i').test(text) && new RegExp(rule.b, 'i').test(text)) hits.push({ id: rule.id, severity: rule.severity || 'warn', message: rule.message }); }
    catch { /* 坏正则由 validate-bank 报，这里跳过 */ }
  }
  return hits;
};

// 确定性抖动（FNV-1a 变体）：同一字符串同一值
export function stableHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) % 1000;
}
const isAny = list => !Array.isArray(list) || list.length === 0 || list.includes('any') || list.includes('all');
// 下摆垂到脚背／及地／曳地／拖尾：双足被裙摆盖住（配件规则：这种下摆不再另配鞋履）
const FLOOR_LENGTH = /至脚背|及地|落地|曳地|垂地|拖尾|长拖裙|扫地|拂地/;
const foldsTo = (values, canonical, aliases) => [...new Set((values || []).flatMap(v => canonical.includes(v) ? [v] : [].concat(aliases[v] || [])))];
// 双向子串放行（不是相等匹配）：「白发」要能放行「银白发」类词条
const factMatch = (word, facts) => facts.some(f => word.includes(f) || f.includes(word));

// 同件拆条：六项属性（warmth/formality/layer/season/exposure/figure）相同，且名字相同或互为包含（「脚环铜铃赤足」与「脚环铜铃」）的两条
// 视为一件（设计稿「挂账事项的处置」第 3 条）。性别、书目、世界、场景取并集——等于旧库里两条并存时的实际可用范围；
// 同一套配方里不重复抽。存量那 5 对鞋履已于 2026-12-05 并成一条（并掉的记 retired，不在这里算：停用的不在轮换里），
// 这条规则留给今后新拆出来的同件
export function buildTwins(bank) {
  const SIX = ['warmth', 'formality', 'layer', 'season', 'exposure', 'figure'];
  const key = it => JSON.stringify(SIX.map(k => k === 'season' ? [...(it.attrs?.season || [])].sort() : it.attrs?.[k] ?? null));
  const groups = new Map();
  for (const it of bank.byId.values()) {
    if (it.status === 'retired') continue;                           // 停用的不在轮换里，不算同件对
    if (!it.name || SIX.every(k => it.attrs?.[k] === undefined)) continue;      // 六项全空的条目（姿势/机位等）不参与
    if (!groups.has(key(it))) groups.set(key(it), []);
    groups.get(key(it)).push(it);
  }
  const twins = new Map();
  for (const list of groups.values()) {
    for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) {
      const [x, y] = [list[a], list[b]];
      if (x.name !== y.name && !x.name.includes(y.name) && !y.name.includes(x.name)) continue;
      if (!twins.has(x.id)) twins.set(x.id, new Set());
      if (!twins.has(y.id)) twins.set(y.id, new Set());
      twins.get(x.id).add(y.id); twins.get(y.id).add(x.id);
    }
  }
  return twins;
}

// 全局冲突里机器能判的部分（compatibility.globalConflicts 14 条，逐条按 type 分派）。
// 与 textConflictPairs 重复登记的四组（抹胸×薄纱、娇小×透腿、高腰×露腰、露背×高开衩）只在那边跑一次，这里不重复报
function evalGlobalConflicts(rules, text, ctx, picks, minor) {
  const out = [];
  const words = (list, t = text) => (list || []).filter(w => t.includes(w));
  const garments = picks.filter(p => p.item && ['garment', 'neckline', 'sleeve', 'hem', 'footwear', 'outerwear', 'fabric'].includes(p.slot)).map(p => p.item);
  const attireText = garments.map(txt).join('；');
  for (const g of rules || []) {
    const w = g.when || {};
    if (g.id === 'gc_petite_x_sheer_exposure' && minor && (words(w.anyOfFigureTags).length || words(w.anyOfExposureTags).length)) out.push({ id: g.id, level: 'reject', message: `${g.reason}` });
    else if (g.id === 'gc_highwaist_sash_x_exposed_midriff' && /高腰束带|宽腰封|齐胸/.test(attireText) && /露腰|露出一截腰|低腰贴身|exposed midriff/i.test(attireText)) out.push({ id: g.id, level: 'reject', message: `${g.reason}（${g.resolution}）` });
    else if (g.id === 'gc_wide_sleeve_x_waist_prop_hand' && /(宽袖|广袖|大袖)/.test(attireText) && /(储物袋|玉佩|锦囊|腰佩|腰挂|香囊)/.test(attireText) && /(负于身后|垂展|手[^；。]{0,10}(垂|搭|按|扶|贴)[^；。]{0,8}腰)/.test(text)) out.push({ id: g.id, level: 'warn', message: `${g.reason}——${g.resolution}` });
    else if (g.id === 'gc_two_hand_pole_x_neck_cross' && /双手[^；。]{0,14}(长杆|长枪|长柄|棍|戟|杖)/.test(text) && /(横扫|挥|抡|劈)/.test(text)) out.push({ id: g.id, level: 'warn', message: `${g.reason}——${g.resolution}` });
    else if (g.id === 'gc_slit_depth_cap' && /(开衩|衩)[^；。]{0,8}(至腰|至胯|腰际)/.test(attireText)) out.push({ id: g.id, level: 'warn', message: `${g.reason}——${g.resolution}` });
    else if (g.id === 'gc_exposure_upscale_prior' && (w.sceneIn || []).includes(ctx.scene) && garments.some(x => TIER[x.attrs?.exposure] > TIER.T2)) out.push({ id: g.id, level: 'warn', message: `${g.reason}——${g.resolution}` });
    else if (g.type === 'book_ban' && (g.books || []).includes(ctx.book) && words(w.anyOf).length) {
      // 报出是哪几件命中的：轮换的件已在准入里挡掉（book_ban），走到这里的只有档案固定项、钉死、成套成员、手位合同句
      const culprits = picks.filter(p => p.item && words(w.anyOf, txt(p.item)).length).map(p => `${p.item.name}（${p.id}）`);
      out.push({ id: g.id, level: 'reject', message: `${g.id}：命中本书禁用词 ${words(w.anyOf).join('、')}${culprits.length ? `，出自 ${culprits.join('、')}` : '（出自手位合同句或档案固定句）'}——${g.resolution}` });
    }
    else if (g.type === 'style_ban' && g.id !== 'gc_luminaire_word_ban' && words(w.anyOf).length) out.push({ id: g.id, level: 'warn', message: `${g.id}：命中「${words(w.anyOf).join('、')}」——${g.resolution}` });
    else if (g.id === 'gc_luminaire_word_ban') {
      // 唯一例外：诡秘之主/神秘学面板的 ls_gaswarm_sourceonly 原文授权句
      const exempt = ['guimizhizhu', 'wojiazaileshenmixuemianban'].includes(ctx.book) ? picks.filter(p => p.id !== 'ls_gaswarm_sourceonly').map(p => p.item ? txt(p.item) : p.text?.zh || '').join('；') : text;
      if (words(w.anyOf, exempt).length) out.push({ id: g.id, level: 'warn', message: `${g.id}：命中「${words(w.anyOf, exempt).join('、')}」——${g.resolution}` });
    }
  }
  return out;
}

// 出配方。入参：bank＝loadBank()；sheet＝档案对象；opts 见下。返回 { ok, errors, warnings, notes, gates, context, constraints, recipes, coverage, ensembles, explained }。
//   opts.strategy   六种搭配方式之一（见 STRATEGY_ZH）；方式 2、5 没有可用成套时拒绝，opts.allowFallback＝true 才退回槽位轮换
//   opts.ensemble   指定用哪一套成套（id）；不指定按气质与用量排序
//   opts.scene／opts.stage   覆盖档案的场景／阶段
//   opts.count      候选套数 1–6（默认 1，方式 6 默认 3；各套槽位 seedOffset 错开，天然岔开）
//   opts.usage      { exact, global, probe: Map<id,次数>, inFlight: Set<id>, inFlightRecipes: Map<人物, [id]> }（lib/usage.mjs）
//   opts.usageEmpty 不读用量（测试与对账用）                     opts.full  精简档关闭（发饰印记照抽）
//   opts.weapon／opts.element／opts.facts／opts.exclude／opts.maxLevel   与旧抽取器同名参数同义（maxLevel＝露肤档上限 0–3，与档案 exposureCap 取低）
//   opts.bannedWords 本书 design-lock 的禁用词（提前拦在配方层）
//   opts.canvas     '宽x高' 像素（默认 1344x1792）；画幅够大（长边 ≥ ROOMY_MIN_LONG）才带留白那一套，见文件头「画幅闸」
//   opts.pin        { 槽位: 积木id } 钉死的槽位不轮换（档案固定项优先于它）；opts.pinEmpty＝[槽位] 留空不配
//   opts.explainIds [积木id]：报告这些积木在这个人物下的准入结果（新旧并行对比归因用），结果在 out.explained
export function composeRecipe(bank, sheet, opts = {}) {
  const out = { ok: false, errors: [], warnings: [], notes: [], gates: [], context: null, constraints: null, recipes: [], coverage: [], ensembles: [], explained: {} };
  const { errors, warnings, notes, gates } = out;
  const recipes = out.recipes;
  const soft = (gate, m) => { gates.push({ gate, level: 'warn', message: m }); warnings.push(m); };
  const refuse = (gate, m) => { gates.push({ gate, level: 'reject', message: m }); errors.push(`${gate}：${m}`); };

  const strategy = opts.strategy || 'rotation';
  if (!STRATEGIES.includes(strategy)) { errors.push(`E: 未知搭配方式 ${strategy}（可选：${STRATEGIES.join(' / ')}）`); return out; }
  const checked = validateSheet(sheet, { schema: bank.sheetSchema, facets: bank.facets, bank, bid: sheet?.book, cid: sheet?.id });
  if (checked.errors.length) { errors.push(...checked.errors.map(e => `E: 档案不合规：${e}`)); return out; }
  warnings.push(...checked.warnings.map(w => `档案：${w}`));
  const ctx = sheetContext(sheet, { bank, routing: bank.routing, scene: opts.scene, stage: opts.stage });
  out.context = ctx;
  warnings.push(...ctx.warnings);
  if (!ctx.scene) { errors.push('E: 档案没有可用场景：sceneFixed 缺 sceneKey 或用了词表外的键；也可用 --scene 指定'); return out; }
  if (!ctx.world) { errors.push(`E: routing.bookWorlds.books 里没有这本书：${ctx.book}`); return out; }
  // --max-level 0–3（旧抽取器同名参数）：露肤档上限的命令行覆盖，与档案的 exposureCap 取低
  if (opts.maxLevel != null) {
    if (!Number.isInteger(opts.maxLevel) || opts.maxLevel < 0 || opts.maxLevel > 3) { errors.push(`U: --max-level 须为 0–3 的整数（收到 ${opts.maxLevel}）`); return out; }
    const cap = `T${opts.maxLevel}`;
    if (!ctx.exposureCap || TIER[cap] < TIER[ctx.exposureCap]) { notes.push(`--max-level ${opts.maxLevel}：露肤档上限按 ${cap} 执行${ctx.exposureCap ? `（档案写的是 ${ctx.exposureCap}，取低）` : ''}`); ctx.exposureCap = cap; }
    else notes.push(`--max-level ${opts.maxLevel}：档案的露肤档上限 ${ctx.exposureCap} 更严或相同，按档案执行`);
  }
  // 画幅闸：画幅跟档案场景一样挂在 context 上，拼草稿、落账、打印都从这儿取
  const canvas = canvasOf(opts.canvas);
  if (!canvas) { errors.push(`U: --canvas 要写成 宽x高（像素），如 1344x1792（收到 ${JSON.stringify(opts.canvas) ?? '空'}）`); return out; }
  ctx.canvas = canvas;
  // 档案场景写了地点或动态＝有景物可画：画幅不够大时这类图请景物收边、尽量不满幅（拼草稿写收边句，这里管光影别把背景铺暗）
  const scenePresent = Boolean(ctx.sceneFixed?.place || ctx.sceneFixed?.action);
  if (!canvas.roomy) notes.push(`画幅 ${canvas.label} 不够大（长边不到 ${ROOMY_MIN_LONG}）：不加留白提示词——不带留白金标句、不抽留白小景，盲审只查完整入画与头顶留白（用户 2026-12-05）；档案写了场景的另请景物收边、尽量不满幅（拼草稿时写，清单里是软条款）`);
  const sceneCfg = bank.routing.scenes[ctx.scene] || {};
  const expanded = expandExtends(bank);
  if (expanded.errors.length) errors.push(...expanded.errors.map(e => `E: extends 展开：${e}`));
  if (errors.length) return out;
  const poolOf = slot => expanded.items[slot] || [];

  const facets = bank.facets, dim = facets.dimensions || {};
  const compat = bank.compatibility || {};
  const familyRules = compat.styleFamilies || {};
  const worldAliases = dim.world?.aliases || {};
  const WORLD_CANON = dim.world?.values || [];
  const VIBE_CANON = dim.vibe?.values || [];
  const VIBE_ALIAS = { ...(dim.vibe?.aliases || {}), ...(dim.vibe?.synonyms || {}) };
  const TIER_RANK = dim.statusTier?.rank || { commoner: 0, merchant: 1, noble: 2, royal: 3 };
  const count = Math.max(1, Math.min(Number(opts.count || (strategy === 'stylist_loop' ? 3 : 1)) || 1, 6));
  const exclude = new Set(Array.isArray(opts.exclude) ? opts.exclude : []);
  // 钉死的槽位与留空的槽位：槽位名、积木存在性、槽位对不对都在这里查清，不对直接拒
  const pin = {};
  for (const [slot, id] of Object.entries(opts.pin && typeof opts.pin === 'object' ? opts.pin : {})) {
    if (id == null || id === '') continue;
    const it = bank.byId.get(id);
    if (!bank.slots?.wildcard?.[slot]) { errors.push(`E: --pin 的槽位不是通配槽位：${slot}（通配槽：${Object.keys(bank.slots?.wildcard || {}).join(' / ')}）`); continue; }
    if (!it) { errors.push(`E: --pin 引用了积木库里没有的积木：${slot}=${id}`); continue; }
    if (it.slot !== slot) { errors.push(`E: --pin 放错了槽位：${id} 是 ${it.slot} 槽的积木，不是 ${slot}`); continue; }
    pin[slot] = id;
  }
  const pinEmpty = new Set(Array.isArray(opts.pinEmpty) ? opts.pinEmpty : []);
  for (const slot of pinEmpty) if (!bank.slots?.wildcard?.[slot]) { errors.push(`E: --pin-empty 的槽位不是通配槽位：${slot}`); pinEmpty.delete(slot); }
  if (errors.length) return out;
  // 潮流包权重（第十节）：有效使用次数＝usage／weight，只调排序；被加权的积木照样要过下面的全部闸。
  // 只有这一项时包开着等于没开——库里几乎全是零使用，零除以任何权重还是零（2026-12-05 量过：权重 2 与 4，1152 个槽位
  // 关着与开着选中的全一样）。所以 rankPool 里另给一项与用量无关的偏好分 8×log2(weight)，上下各封顶 24。
  // 刻度：封顶 12 时太保守（四份候选包在真实档案上每个只改得动 0–1 个槽：候选件没有「已转正 8」，带设计锚的件是 8＋6）；
  // 24 让权重 4 压得过「转正＋设计锚」，但仍低于「气质相合 22＋转正 8」与放宽后的「场景命中 30」——潮流压得过归属倾向，压不过人物气质与场景
  const boost = boostWeights(bank);
  // 领先折算（用户 2026-12-05「光影要有约束不要滥用」）：潮流对一件的提携程度按「这件比轮换队首（不提携时排在最前的那件）领先了多少次」折算，
  // 领先 TREND_LEAD 次就归零。两处一起折算：①与用量无关的偏好分 8×log2(权重)；②least-used 轮换的「有效用量＝用量÷权重」（只折算①的话，②仍让潮流件长期多抽）。
  // 不折算的话，使用量罚分封顶 60 之后偏好分会永久压过轮换，几千张后光影槽全是它；折算后潮流件最多领先队首两回、连着最多被提携两回，
  // 归零后的排序与不开包一字不差——潮流件被抽到的频率顶多跟槽里最热门的件持平：原本就热门的开了包几乎不变，原本排中游的被提到热门件的频率
  // （基准不取池内最少用的：见 rankPool 里的说明）
  const TREND_UNIT = 8, TREND_CAP = 24, TREND_LEAD = 2;
  const emptyUsage = () => ({ exact: new Map(), global: new Map(), probe: new Map(), inFlight: new Set(), inFlightRecipes: new Map() });
  const usage = opts.usageEmpty || !opts.usage ? emptyUsage() : opts.usage;
  const twins = buildTwins(bank);
  const channel = CHANNEL_OF_STYLE[ctx.styleRef] || 'pen';         // 垫图通道：FE-013 水墨，其余钢笔
  const allowedWorlds = new Set(ctx.world.startsWith('eastern') ? [...EASTERN_WORLD_TAGS, ...(ctx.worldTags || [])] : [ctx.world, ...(ctx.worldTags || [])]);
  const sharedTag = ctx.world.startsWith('eastern') ? 'shared_eastern' : 'shared_western';
  const isFemale = ctx.gender === 'female';
  // 场景件的强地点词对不对得上档案场景（词表与说明见文件头 SCENE_LOC）
  const SCENE_FIT_SLOTS = new Set(['crowd', 'vignette', 'fx', 'light']);
  const sceneTextAll = ctx.sceneFixed ? `${ctx.sceneFixed.name || ''}${ctx.sceneFixed.place || ''}${ctx.sceneFixed.action || ''}` : '';
  const sceneKeyLoc = ctx.scene === 'travel_water_wind' ? /^舟|^船|^渡口|^甲板/ : ctx.scene === 'palace_court' ? /^大殿|^宫殿|^宫廷/ : null;   // 场景键自带的地点不算对不上
  const locMisfit = it => (sceneTextAll ? [...new Set((it?.zh || '').match(SCENE_LOC) || [])].filter(w => !sceneTextAll.includes(w) && !(sceneKeyLoc && sceneKeyLoc.test(w))) : []);
  const isCombat = COMBAT_SCENES.has(ctx.scene);
  const vibes = ctx.vibes;
  const vibeStr = vibes.join('|');
  const idn = ctx.identity;
  // 人物事实：身份、阵营、境界、标志器物、发色与开放文本的外貌描述，外加 --facts；身份词条与归属校验都拿它放行
  const facts = [...new Set([
    ...(Array.isArray(opts.facts) ? opts.facts : String(opts.facts || '').split(/[,，]/)),
    idn.role, idn.rank, idn.faction, idn.realm?.value, ...(idn.signatureItems || []),
    ctx.appearance?.hair?.style, ctx.appearance?.hair?.ornament, ctx.appearance?.face,
    HAIR_FACT[ctx.appearance?.hair?.color],
  ].filter(s => typeof s === 'string' && s.trim()).map(s => s.trim()))];
  const factStr = facts.join('｜');
  const minor = MINOR.test(factStr) || ctx.ageStage === 'child' || ctx.ageStage === 'teen';     // 幼态：全篇零身材曲线词、零媚态姿势
  if (minor) notes.push('幼态模式：全槽 T0、姿势不取 leisure、不带媚态');
  // 身份档折算：n/a 不设闸（null）；没填按 commoner 取严。富户＝料子按贵族算、权力纹样按平民算（资料汇集 6.1）
  const motifRank = idn.tierRank ?? null;
  const fabricRank = motifRank === null ? null : Math.max(motifRank, idn.tier === 'merchant' ? 2 : 0);
  const zero = new Set(idn.zeroScope);
  const banned = (Array.isArray(opts.bannedWords) ? opts.bannedWords : []).filter(Boolean);
  // 本书设计锁的禁用词（design-lock 的 banned_template／generic_banned 经 opts.bannedWords 传入，外加 globalConflicts 里 type=book_ban 的条，
  // 如斗破的 gc_doupao_generic_banned）：轮换的件命中就不进池（新旧并行对比查出来的：原来抽完才在成套闸整套拒绝）。
  // 固定项、钉死、成套成员与手位合同句里的命中仍由成套闸硬拒，报出是哪一件
  const bookBanned = [...new Set([
    ...banned,
    ...(compat.globalConflicts || []).filter(g => g.type === 'book_ban' && Array.isArray(g.books) && g.books.includes(ctx.book)).flatMap(g => g.when?.anyOf || []),
  ])];
  const anchorWords = [...new Set(Array.isArray(opts.anchorWords) ? opts.anchorWords.filter(Boolean) : [])];   // 本书设计锁的锚词与提示词键
  // 拒绝原因的人话（钉死、成套成员进不了配方时报给选它的人看）；代码照带在括号里，脚本与测试靠它匹配
  const WHY_ZH = {
    books: '书目白名单不含本书', worlds: '世界观闸不放行', styleChannel: '水墨／钢笔通道不符', gender: '性别闸',
    identity: '身份词条闸（人物事实里没有这条词条）', scenes: '场景打标硬滤', season: '季节闸',
    tier_fabric_gate: '身份档料子闸（要更高的身份档）', tier_motif_gate: '身份档纹样闸（要更高的身份档）',
    '归属校验': '纹样归属校验（人物事实里没有这个门派／组织）', exclude: '被 --exclude 排除', '文戏配角': '战斗场景不出文戏配角（请安、侍女、舟子一类）',
  };
  const whyText = (why, it) => why === 'book_ban'
    ? `命中本书设计锁的禁用词「${bookBanned.filter(w => txtAll(it).includes(w)).join('、')}」（book_ban）`
    : why === '画幅闸'
      ? `画幅 ${canvas.label} 不够大，不加留白——留白小景与只服务留白的件不进配方；要留白请给够大的画幅，长边 ≥ ${ROOMY_MIN_LONG}（画幅闸）`
      : (WHY_ZH[why] || why) === why ? why : `${WHY_ZH[why]}（${why}）`;
  const weaponPoolAll = poolOf('weapon').filter(it => it.attrs?.kind === 'weapon');      // safety_rule 是合同句，不是兵器

  const identityAllowed = it => { const w = it.attrs?.identity; return !Array.isArray(w) || !w.length || w.some(m => factMatch(m, facts)); };
  const roleTypeMatch = it => (it.facets?.roleTypes || []).some(r => factMatch(r, facts));
  const orgMatch = it => facts.some(f => f.length >= 2 && txt(it).includes(f));
  const windowFor = slot => {
    const w = compat.warmthWindows?.byClimate?.[ctx.climate];       // 键名如 garmentWarmthMin／footwearWarmthMax
    if (!w) return null;
    return { min: w[`${slot}WarmthMin`], max: w[`${slot}WarmthMax`] };
  };
  // 上下文先行的约束对象（设计稿方式 3）：先由场景与身份换算出保暖窗口、正式度窗口、配色基调，再喂给槽位抽选。
  // 保暖窗口与季节本来就在准入里；正式度按词表自己的说明「不进任何硬闸」，只做排序倾向，窗口数值是占位（场合档 ±1），待校准
  const palette = bank.routing.palettesByBook?.[ctx.book] || null;
  const occasionTier = bank.routing.sceneOccasion?.tiers?.[ctx.scene] ?? null;
  const constraints = {
    climate: ctx.climate, season: ctx.season, occasion: occasionTier,
    warmth: Object.fromEntries(['garment', 'footwear'].map(s => [s, windowFor(s)])),
    formalityWindow: occasionTier ? { min: Math.max(1, occasionTier - 1), max: Math.min(5, occasionTier + 1) } : null,
    palette: palette ? { base: palette.base || [], accent: palette.accent || [] } : null,
    exposureCap: ctx.exposureCap || null, minor,
    note: '正式度窗口是占位（场合档 ±1，待校准），只调排序不拦截；保暖窗口与季节在准入里，各方式都过',
  };
  out.constraints = constraints;
  // 场合差（方式 4 硬闸 occasion_gap_ge_3）：两件衣饰的场合区间之间的距离，区间有交叠算 0；推不出场合的不限
  const occasionGap = (a, b) => {
    const x = deriveOccasion(a, bank.routing), y = deriveOccasion(b, bank.routing);
    return x && y ? Math.max(0, Math.max(x.min, y.min) - Math.min(x.max, y.max)) : 0;
  };
  const sceneOk = x => isAny(x.facets?.scenes) || foldScenes(x.facets.scenes, facets).includes(ctx.scene);
  const worldOk = x => isAny(x.facets?.worlds) || foldsTo(x.facets.worlds, WORLD_CANON, worldAliases).some(t => allowedWorlds.has(t));
  const genderOk = x => { const g = x.facets?.gender; return isAny(g) || g.includes(ctx.gender); };
  // 「一件」的准入＝自身或任一同件通过（同件拆条的性别/书目/世界/场景取并集）
  const pieceOk = (it, test) => test(it) || [...(twins.get(it.id) || [])].some(id => { const t = bank.byId.get(id); return t && test(t); });

  // 组合件占槽（设计稿第五节 attrs.covers，2026-12-05 第五步收尾补上引擎这一半）：一件条目占了哪几个槽（女警及膝裙皮靴＝裙＋及膝皮靴＋软帽；
  // 海盗将军整套行头记在配饰槽）。抽出组合件后，它 covers 列出的槽不再另抽——被占的槽记进 occupied，轮到时跳过。
  // 组合件自己所在的槽排在被占的第一个槽之后的，提前到那个槽轮到时参与竞争：这样流派锁、露背件要背侧机位、坐姿件要坐姿这些判断，
  // 看到的都是最终那套，不会出现「先按露背件选了背侧机位、后来露背件又让位」的脏状态。被占的槽里已有档案固定项、钉死、成套锁定或留空的，
  // 组合件进不了池（事实优先）。兵器槽是特例：组合件自带兵器时本套按空手选姿势，兵器槽不另抽。
  const coversOf = it => (Array.isArray(it?.attrs?.covers) ? it.attrs.covers.filter(s => typeof s === 'string' && s) : []);
  // 衣饰槽逐槽轮换的先后（与下面 pickOne 的调用顺序一致）；组合件「占的第一个槽」按这个顺序算
  const DRESS_PICK_ORDER = ['garment', 'neckline', 'sleeve', 'hem', 'body', 'footwear', 'outerwear', 'hair', 'headwear', 'waist', 'accessories', 'fabric', 'motif'];
  const firstCovered = it => {
    const ks = coversOf(it).map(s => DRESS_PICK_ORDER.indexOf(s)).filter(n => n >= 0);
    return ks.length ? DRESS_PICK_ORDER[Math.min(...ks)] : null;
  };

  // 单条积木能不能进这个人物/场景的候选（只管准入，不含打分）。strict＝场景打标硬过滤；放宽只松这一道；
  // ignoreCanvas＝不看画幅闸（覆盖度与索引是查库存，留白槽在小画幅上整槽不抽不算库存缺口）
  const rejectReason = (it, strict, lenient = false, ignoreCanvas = false) => {
    const slot = it.slot, f = it.facets || {}, a = it.attrs || {};
    if (it.status === 'suspect' || it.status === 'retired') return `status=${it.status}`;
    if (exclude.has(it.id)) return 'exclude';
    // ① 世界观闸三层：books 白名单 → worlds 放行集 → styleChannel 水墨/钢笔双通道 → 无标签条目的东方词兜底
    if (Array.isArray(f.books) && f.books.length && !f.books.includes(ctx.book) && !f.books.includes(sharedTag)) return 'books';
    if (bookBanned.some(w => txtAll(it).includes(w))) return 'book_ban';
    if (!pieceOk(it, worldOk)) return 'worlds';
    if (a.styleChannel && a.styleChannel !== 'both' && a.styleChannel !== CHANNEL_ITEM[channel]) return 'styleChannel';
    if (ctx.world === 'western_fantasy' && EASTERN_WORDS.test(txtAll(it))) return '东方词';
    // ② 性别：结构化 gender＋语义兜底
    if (!pieceOk(it, genderOk)) return 'gender';
    if (ctx.gender === 'male' && FEMALE_WORDS.test(txtAll(it))) return '性别';
    if (ctx.gender === 'female' && MALE_WORDS.test(txtAll(it))) return '性别';
    // ②b 流派×世界：西幻书只许西幻两流派，东方反之；families 里的 any＝东方诸流派通用，永不进西幻
    if (Array.isArray(f.families) && f.families.length) {
      const famOk = ctx.world === 'western_fantasy' ? f.families.some(x => WESTERN_FAMILIES.has(x)) : (f.families.includes('any') || f.families.some(x => !WESTERN_FAMILIES.has(x)));
      if (!famOk) return '流派×世界';
    }
    // ③ 身份词条闸：词条须有事实双向子串放行
    if (!identityAllowed(it)) return 'identity';
    // ④ 语境守卫：僧侣词条须事实/气质含僧佛禅；坐姿/玉台件不进战斗场景
    if (/僧侣|戒疤|光头/.test(txt(it)) && !/僧|佛|禅/.test(factStr) && !/僧|佛|禅/.test(vibeStr)) return '语境';
    if (/battle|combat/.test(ctx.scene) && SEATED_WORDS.test(txt(it))) return '语境';
    // ④b 战斗场景不出文戏配角（旧测试守的口径，切换时平移成准入）：配角的场景打标偏宽——「渡口舟子」的空战与对峙标是旧别名 arrival
    //    折过来时带上的，「请安族人」的对峙标旧库里就有——配角池一薄放宽就会漏进战斗画面。按文案兜底；打标收紧后这条自然不再触发
    if (isCombat && slot === 'crowd' && CIVIL_CROWD.test(txt(it))) return '文戏配角';
    // ⑤ 场景打标
    if (strict && !pieceOk(it, sceneOk)) return 'scenes';
    // ⑥ 露肤档：幼态一律 T0；不超档案上限
    const exp = a.exposure ?? (Number.isInteger(f.level) ? LEVEL_TIER[f.level] : null);
    if (exp && TIER[exp] != null) {
      if (minor && TIER[exp] > 0) return '幼态';
      if (ctx.exposureCap && TIER[ctx.exposureCap] != null && TIER[exp] > TIER[ctx.exposureCap]) return '露肤超上限';
    }
    if (minor && a.figure && a.figure !== 'F0') return '幼态';       // 未成年/幼态零身材曲线词：T0 ＋ F0
    // ⑦ 季节（lenient 时放宽）
    if (!lenient && Array.isArray(a.season) && a.season.length && !a.season.includes('any') && ctx.season !== 'any' && !a.season.includes(ctx.season)) return 'season';
    // ⑧ 保暖窗口＋属性级冲突（白绒鹿皮靴条款：锁场景不锁人物）。窗口数值是占位待校准：池子空了可放宽（lenient），但要提醒
    const w = lenient ? null : windowFor(slot);
    if (w && Number.isInteger(a.warmth)) {
      if (w.min != null && a.warmth < w.min) return '保暖不足';
      if (w.max != null && a.warmth > w.max) return '过暖';
    }
    for (const c of lenient ? [] : (compat.attrConflicts || [])) {
      if (c.action === 'reject' && (c.when?.slotIn || []).includes(slot) && c.when?.attr === 'warmth' && a.warmth >= (c.when.min ?? 0) && (c.context?.climateIn || []).includes(ctx.climate)) return c.id;
    }
    // ⑨ 体纹闸：面纹不轮换，只走档案固定（原著零体纹的角色默认无体纹，不补通用体纹）
    if (slot === 'headwear' && a.kind === 'face_mark') return '体纹闸';
    // ⑩ 零描写：料子/纹样不配积木，改在提示词里下发自由发挥指引
    if (zero.has(slot)) return '零描写';
    // ⑪ 身份档闸
    if (slot === 'fabric' && fabricRank !== null && (TIER_RANK[a.minStatusTier] ?? 0) > fabricRank) return 'tier_fabric_gate';
    if (slot === 'motif') {
      if (motifRank !== null && (TIER_RANK[a.minStatusTier] ?? 0) > motifRank) return 'tier_motif_gate';
      // 归属校验：制度符号类（宗门标识、纹章）须有人物事实放行——事实对得上文案里出现的组织名，或对得上条目自己登记的身份词条（attrs.identity）。
      // 第二步打标时有的制度符号文案里不带组织名（李家的弯月湖波纹、塔罗会的纹章、风暴教会的圣徽），只认文案就永久挡住了
      // （新旧并行对比查出来；用户 2026-12-05 批准给这些条目登记归属词条）
      if ((a.meaningClass === 'sect_identity' || a.meaningClass === 'heraldry') && !orgMatch(it) && !(Array.isArray(a.identity) && a.identity.length > 0 && identityAllowed(it))) return '归属校验';
    }
    // ⑫ 画幅闸：画幅不够大时留白小景整槽不抽；留白金标机位与条款全是留白款的件（留白反差光）也不进配方——选上了清单里无款可查
    if (!ignoreCanvas && !canvas.roomy && (slot === 'vignette' || it.id === MARGIN_CAMERA[channel] || marginOnly(it))) return '画幅闸';
    return null;
  };
  const marginOnly = it => { const check = it.check || []; return check.length > 0 && marginKept(check).length === 0; };
  const isLocked = it => rejectReason(it, true, false, true) === 'identity';
  const rawUsedOf = (it, scope) => {
    const book = Math.max(usage.exact.get(it.id) || 0, usage.probe.get(it.id) || 0);
    return scope === 'global' ? Math.max(book, usage.global.get(it.id) || 0) : book;
  };
  // 成套之间按气质相合与成员平均用量排；潮流提携不进这里（成套没锁的槽照常在 rankPool 里受潮流影响）
  const ensembleUsedOf = (it, scope) => rawUsedOf(it, scope);
  const inFlight = usage.inFlight;
  const garmentFamily = id => { const g = bank.byId.get(id); return g?.slot === 'garment' ? familyOf(g) : null; };
  // 批内配额：同批在途（meta.json 未 ingested）角色里，某流派已满 3 人则主装束强降权；高开衩满 2 人后本批不再出
  const inFlightFamilyCount = new Map();
  let batchSlitUsed = 0;
  for (const ids of usage.inFlightRecipes.values()) {
    const fam = (ids || []).map(garmentFamily).find(Boolean);
    if (fam) inFlightFamilyCount.set(fam, (inFlightFamilyCount.get(fam) || 0) + 1);
    for (const id of ids || []) { const it = bank.byId.get(id); if (it && isSideSlit(it)) batchSlitUsed++; }
  }
  const familyQuota = compat.batchQuota?.familyPerBatch ?? 3;
  const slitQuota = compat.batchQuota?.sideSlitPerBatch ?? 2;
  const penaltyFamilies = new Set([...inFlightFamilyCount].filter(([, n]) => n >= familyQuota).map(([f]) => f));
  const maxSideSlit = batchSlitUsed >= slitQuota ? 0 : 1;
  if (penaltyFamilies.size) notes.push(`批内流派配额：在途已有 ≥${familyQuota} 人属 ${[...penaltyFamilies].join('、')} 流派，主装束强降权`);
  if (batchSlitUsed >= slitQuota) notes.push(`批内开衩配额：在途已有 ${batchSlitUsed} 人高开衩，本批不再出`);

  // 覆盖度：这个人物/场景下每个通配槽位真正可选的积木有几条（与抽取同一套准入，口径一致；画幅闸不计入——那是「不抽」不是「没有」）；
  // lockedIds＝只因身份词条被挡的（档案给出事实就放行），给索引与体检用
  const wildcardSlots = Object.keys(bank.slots?.wildcard || {});
  const compositeItems = wildcardSlots.flatMap(s => (expanded.items[s] || []).filter(c => coversOf(c).length));   // 登记了 attrs.covers 的组合件（展开后）
  for (const slot of wildcardSlots) {
    const live = poolOf(slot).filter(it => it && it.id && !exclude.has(it.id) && (slot !== 'weapon' || it.attrs?.kind === 'weapon'));
    const okIds = live.filter(it => !rejectReason(it, true, false, true)).map(it => it.id);
    const lockedIds = live.filter(isLocked).map(it => it.id);
    out.coverage.push({ slot, total: live.length, eligible: okIds.length, identityLocked: lockedIds.length, ids: okIds, lockedIds });
  }
  if (opts.coverageOnly) { out.ok = true; return out; }        // 只要覆盖度（索引与体检用）：同一套准入算完就返回，不抽配方

  // 新旧并行对比的归因：点名这些积木，报告它们在这个人物下严格／放宽两档的准入结果
  for (const id of Array.isArray(opts.explainIds) ? opts.explainIds : []) {
    const it = bank.byId.get(id);
    out.explained[id] = it
      ? { slot: it.slot, name: it.name, status: it.status, strict: rejectReason(it, true), relaxed: rejectReason(it, false), strictPool: out.coverage.find(c => c.slot === it.slot)?.eligible ?? null }
      : { slot: null, strict: '不在库里', relaxed: '不在库里' };
  }

  // 方式 2、5：以成套为骨架。先筛出这本书、这个性别、这个场景下能用的成套（成员逐个过准入、没改过版、整套不是可疑／停用），
  // 按气质相合与成员平均用量排序；一套都没有就拒绝，除非 allowFallback（退回槽位轮换并说明）
  const candidateQuota = compat.exploration?.unverifiedPerImage ?? 1;    // 探索配额：每张图的配方最多含几件候选积木（第十节）
  const ensemblePlan = [];
  if (ENSEMBLE_STRATEGY[strategy]) {
    const report = [];
    const planScore = ens => {
      const members = Object.values(ens.slots || {}).map(ref => bank.byId.get(ref.id)).filter(Boolean);
      const vibeHit = (ens.vibes || []).filter(v => vibes.includes(v)).length;
      const used = members.length ? members.reduce((n, it) => n + ensembleUsedOf(it, 'book'), 0) / members.length : 0;
      return vibeHit * 20 - used * 4 + (stableHash(`${ens.id}:${ctx.book}:${ctx.id}`) % 5);
    };
    for (const ens of bank.ensembles || []) {
      if (ens.type !== ENSEMBLE_STRATEGY[strategy] || (opts.ensemble && ens.id !== opts.ensemble)) continue;   // 类型跟搭配方式走，指定成套也一样
      const u = ensembleUsable(bank, ens, ctx, (it, slot) => rejectReason(it, false));
      // 探索配额按成员里的候选件数算：一套里有两件候选就超了每图 1 件的上限，整套先用不了（成员各自经别的配方转正后再用）
      const cands = u.ok ? Object.values(ens.slots).filter(ref => bank.byId.get(ref.id)?.status === 'candidate').map(ref => ref.id) : [];
      if (u.ok && cands.length > candidateQuota) u.why.push(`整套含 ${cands.length} 件候选成员（${cands.join('、')}），超过每图 ${candidateQuota} 件的探索配额——成员各自转正后再用这套`);
      if (!u.why.length) ensemblePlan.push({ ens, status: u.status, score: planScore(ens) });
      else report.push(`${ens.id}：${u.why.join('；')}`);
    }
    ensemblePlan.sort((a, b) => b.score - a.score || (a.ens.id < b.ens.id ? -1 : 1));
    out.ensembles = ensemblePlan.map(p => ({ id: p.ens.id, type: p.ens.type, status: p.status, score: Number(p.score.toFixed(1)) }));
    if (!ensemblePlan.length) {
      const kind = strategy === 'formula' ? '搭配公式' : '成套';
      const msg = opts.ensemble
        ? `E: 指定的成套 ${opts.ensemble} 用不了${report.length ? `：${report.join('；')}` : `（成套库里没有它，或类型与搭配方式不符：ensemble_first 取 outfit、formula 取 formula）`}`
        : `E: 搭配方式 ${strategy}：这本书、这个性别、这个场景下没有可用的${kind}${report.length ? `（逐套原因：${report.join('｜')}）` : '（成套库里没有这一类）'}`;
      if (!opts.allowFallback) { errors.push(msg); return out; }
      notes.push(`${msg}；已按 --allow-fallback 退回槽位轮换`);
    }
  }

  // 固定项的提示（所有套共用）：停用/待查的固定项、推定固定项的身份档、标签与人物不符的原文制式
  const fixedOf = slot => ctx.attireFixed.filter(f => f.slot === slot);
  const fixedSentence = f => [f.color, f.trim, f.pattern, f.type].filter(Boolean).join('');
  for (const slot of wildcardSlots) for (const f of fixedOf(slot)) {
    const it = f.blockId ? bank.byId.get(f.blockId) : null;
    if (!it) continue;
    if (it.status === 'suspect' || it.status === 'retired') {
      if (f.confidence === 'stated') soft('fixed_status', `固定项 ${it.id} 已 ${it.status}：原文事实保留为固定句，不再引用积木——请改绑或改写`);
      else soft('fixed_status', `推定固定项 ${it.id} 已 ${it.status}：改走轮换`);
    } else if (f.confidence === 'inferred') {
      if (slot === 'fabric' && fabricRank !== null && (TIER_RANK[it.attrs?.minStatusTier] ?? 0) > fabricRank) soft('tier_fabric_gate', `推定固定项 ${it.id} 要 ${it.attrs.minStatusTier} 起，人物身份档是 ${idn.tier || '未填'}——原文事实不受此限，推定项请复核`);
      if (slot === 'motif' && motifRank !== null && (TIER_RANK[it.attrs?.minStatusTier] ?? 0) > motifRank) soft('tier_motif_gate', `推定固定项 ${it.id} 要 ${it.attrs.minStatusTier} 起，人物身份档是 ${idn.tier || '未填'}——原文事实不受此限，推定项请复核`);
      // 推定项同样受保暖窗口与季节约束（原文事实不受限，推定的是设计选择，对不上要人看一眼）
      const win = windowFor(slot);
      if (win && Number.isInteger(it.attrs?.warmth)) {
        if (win.min != null && it.attrs.warmth < win.min) soft('warmthWindows', `推定固定项 ${it.id}「${it.name}」保暖 ${it.attrs.warmth}，低于 ${ctx.climate} 场景下限 ${win.min}（窗口数值占位待校准）——推定项请复核`);
        if (win.max != null && it.attrs.warmth > win.max) soft('warmthWindows', `推定固定项 ${it.id}「${it.name}」保暖 ${it.attrs.warmth}，高于 ${ctx.climate} 场景上限 ${win.max}（窗口数值占位待校准）——推定项请复核`);
      }
      if (Array.isArray(it.attrs?.season) && it.attrs.season.length && !it.attrs.season.includes('any') && ctx.season !== 'any' && !it.attrs.season.includes(ctx.season)) soft('season', `推定固定项 ${it.id}「${it.name}」限 ${it.attrs.season.join('/')} 季，本场景是 ${ctx.season}——推定项请复核`);
    }
    const g = it.facets?.gender || [];
    if (g.length && !g.includes(ctx.gender) && !pieceOk(it, genderOk)) notes.push(`固定项 ${it.id} 的 gender 标签不含 ${ctx.gender}：原文写死的制式按事实走，不受标签限制（写词时按人物改称呼）`);
  }

  if (zero.size) notes.push(`零描写（${[...zero].join('、')}）：不配积木，提示词里下发自由发挥指引（资料汇集 6.9）`);
  const posture = ctx.postureFixed || null;
  const postureViewOf = p => (p ? { id: null, name: '档案固定姿势', zh: [p.facing, p.legs, p.hands, p.gaze, p.held].filter(Boolean).join('；'), left: null, right: null, held: p.held || null, needsSleeves: false } : null);
  const postureV = postureViewOf(posture);
  const postureText = postureV ? postureV.zh : '';
  // 同次候选不重样（旧抽取器的口径，切换时补上）：本次调用前几套候选选过的积木，后面的候选降权避开——只靠抖动时各套会几乎一样
  // （切换时实测两套里 18 个槽 14 个相同）；池子里实在没有别的才重复。固定项、钉死、成套成员不受影响（它们本来就不轮换）
  const usedInCall = new Set();

  for (let i = 0; i < count; i++) {
    const rw = [];                                                 // 本套的提醒
    const localWarn = m => { rw.push(m); warnings.push(m); };
    const localRefuse = (gate, m) => { rw.push(`✗ ${m}`); refuse(`${gate}#${i + 1}`, m); };
    const thinWarned = new Set();                                   // 同一槽的「槽位过薄」每套只报一次
    const warnLoose = slot => {
      if (thinWarned.has(slot + '#loose')) return;
      thinWarned.add(slot + '#loose');
      localWarn(`槽位过薄：${slot} 槽在保暖窗口与季节约束内没有候选，已放宽这两道（窗口数值占位待校准）——写词时按场景自行补齐冷暖`);
    };
    const warnThin = (slot, strictN, relaxedN) => {
      if (thinWarned.has(slot)) return;
      thinWarned.add(slot);
      localWarn(`槽位过薄：${slot} 槽严格按场景「${sceneCfg.label || ctx.scene}」打标只有 ${strictN} 条可用，已放宽到全池 ${relaxedN} 条（场景命中的排前面；库存缺口，见覆盖度）`);
    };
    const usedInBatch = new Set();
    let candidateUsed = false, sideSlitUsed = 0;
    const picks = [];                                              // { slot, kind: block|text, id?, rev?, item?, fixed?, confidence?, source, text? }
    const occupied = new Set();                                    // 被固定项占住的槽位，不轮换（钉死、成套成员、留空的槽也都记在这里）
    const whyOf = new Map();                                       // 轮换选中某件的理由：id → 打分因素（统一输出 outfit.reasons 用）
    const rowUsed = new Map();                                     // 轮换选中某件时算出来的有效用量：id → 次数（outfit.usage 用；潮流提携已按领先折算）
    const noteRow = row => { whyOf.set(row.it.id, row.why); rowUsed.set(row.it.id, row.used); };
    const pinIssues = [];                                          // 钉死／成套锁定的积木过闸时的问题，按级别归类（validateOutfit 用）
    const droppedPicks = [];                                       // 成套后被闸丢弃的积木（器物防复制、手位冲突、接不住的兵器）
    const pinIssue = (level, m) => { pinIssues.push({ level, message: m }); if (level === 'reject') localRefuse('locked', m); else localWarn(m); };
    const blockPicks = slot => picks.filter(p => p.slot === slot && p.kind === 'block');
    const picksOf = slot => blockPicks(slot);                            // 选中记录（带档案句覆盖），与 itemsOf（只取条目）区分
    const effText = p => (p.kind === 'text' ? p.text.zh : p.text?.zh ? `${p.text.zh} ${p.text.en || ''}` : txtAll(p.item));   // 生效文本：档案句优先于积木原文
    const itemsOf = slot => blockPicks(slot).map(p => p.item);
    const markUsed = it => { usedInBatch.add(it.id); for (const t of twins.get(it.id) || []) usedInBatch.add(t); };
    const take = (it, slot, source, extra = {}) => {
      const cov = coversOf(it);
      if (cov.length && it.slot && slot !== it.slot) slot = it.slot;          // 提前参与的组合件记在它自己的槽下
      picks.push({ slot, kind: 'block', id: it.id, rev: it.rev, status: it.status, item: it, source, ...extra });
      markUsed(it);
      if (it.status === 'candidate') candidateUsed = true;
      for (const s of cov) if (s !== slot && s !== 'weapon') occupied.add(s);   // 组合件占槽：被占的槽不再另抽（兵器槽在姿势×兵器那里按空手处理）
      if (cov.length && slot) occupied.add(slot);                               // 自己的槽同样算占住：提前抽中的组合件，轮到它的槽时不再抽第二件
      return it;
    };
    const dropPick = (p, why) => { const at = picks.indexOf(p); if (at >= 0) picks.splice(at, 1); droppedPicks.push({ slot: p.slot, id: p.id, source: p.source, why }); localWarn(why); };   // 成套后被闸丢弃的积木留痕
    // 组合件能不能进：被占的槽里不能有档案固定项、钉死、成套锁定、留空（occupied），也不能已经抽过件；自带兵器时本套不能另有兵器约束
    const coversBlocked = it => {
      const cov = coversOf(it);
      if (!cov.length) return false;
      if (cov.some(s => s !== it.slot && s !== 'weapon' && (occupied.has(s) || picks.some(p => p.slot === s)))) return true;
      return cov.includes('weapon') && Boolean(opts.weapon || itemsOf('weapon')[0] || (posture && (posture.heldBlockId || String(posture.held || '').trim())));
    };
    // 提前参与的组合件：自己所在的槽排在「占的第一个槽」之后时，在那个槽轮到时进池（它自己的槽还没占、也没被挡）
    const earlyComposites = slot => compositeItems.filter(c => c.slot !== slot && coversOf(c).includes(slot) && firstCovered(c) === slot && !occupied.has(c.slot) && !coversBlocked(c));
    // 这个槽要是被前面钉死或成套锁定的组合件占的，提醒里点明是哪一件（档案固定项占的照旧说档案）
    const compositeHolding = slot => {
      const h = picks.find(p => p.item && p.source !== 'sheet' && coversOf(p.item).includes(slot));
      return h ? `——占住它的是组合件「${h.item.name}」，组合件占了几个槽，那几个槽里就不再放别的件` : '';
    };
    const withHolders = slots => slots.map(s => `${s} 槽（已有 ${picks.filter(p => p.slot === s).map(p => p.item?.name || p.text?.zh || p.id).join('、')}）`).join('、');
    // 探索配额（第十节，每套最多 candidateQuota 件候选）：一件候选进套之后，其余槽位只在已转正的件里选，只剩候选的槽留空；
    // 还没用掉时也先省着（有已转正的就不选候选），留给真正只有候选的槽。所有轮换路径（pickOne、姿势×兵器联合选取、pickVisual）都过这一道，
    // 所以轮换出来的套不会超配额；事后复核里超了的一定是档案固定、钉死或成套锁定的件
    const withinQuota = rows => {
      const verified = rows.filter(r => r.it.status !== 'candidate');
      return verified.length || !candidateUsed ? (verified.length ? verified : rows) : [];
    };
    // rankPool：给一池积木打分排序。pre＝调用方随后拿来 filter 的那一槽搭配条件——过不了它的件不进排序，也不进「轮换队首」
    const rankPool = (pool, { extraUsed = new Set(), seedOffset = 0, scope = 'book', strict = true, lenient = false, pre = null } = {}) => {
      const eligible = pool.filter(it => !rejectReason(it, strict, lenient) && (!pre || pre(it)));
      const scoreOf = it => {
        let score = 0;
        const why = [];                                             // 加减分的因素：选中后进 outfit.reasons
        if (!strict && pieceOk(it, sceneOk)) { score += 30; why.push('场景命中'); }   // 放宽后仍带本场景打标的排前面
        if (foldsTo(it.facets?.vibes, VIBE_CANON, VIBE_ALIAS).some(v => vibes.includes(v))) { score += 22; why.push('气质相合'); }
        if (opts.element && it.attrs?.element === opts.element) { score += 35; why.push('元素一致'); }
        if (opts.weapon && txtAll(it).includes(opts.weapon)) { score += 45; why.push('兵器相关'); }
        if (it.facets?.books?.includes(ctx.book)) { score += 18; why.push('本书专属'); }
        if (roleTypeMatch(it)) { score += 15; why.push('身份对口'); }   // roleTypes 人物侧没有受控字段：只加分不硬滤（对得上才加）
        // 带本书设计锚词（design-lock）的积木优先：轮换自然往书的设计语言靠。只给 6 分做同分时的倾向——新旧并行对比查出来给 12 分时，
        // 「本书专属 18＋设计锚 12＋已转正 8」的非场景件（38）会追平场景命中的共享件（30＋8），主装束在战斗场景选了不贴场景的道袍
        if (anchorWords.some(w => txtAll(it).includes(w))) { score += 6; why.push('带本书设计锚'); }
        if (SCENE_FIT_SLOTS.has(it.slot) && locMisfit(it).length) { score -= 45; why.push('原文地点与档案场景对不上'); }   // 原文写死了档案场景里没有的地点（灵舟／大殿／渡口…）：排到最后
        if (strategy === 'context_first') {
          // 方式 3：由上下文换算出的正式度窗口与本书配色基调，只调排序（词表说明：正式度不进任何硬闸；窗口数值占位待校准）
          const fw = constraints.formalityWindow;
          if (fw && Number.isInteger(it.attrs?.formality)) {
            const inWin = it.attrs.formality >= fw.min && it.attrs.formality <= fw.max;
            score += inWin ? 10 : -10;
            why.push(inWin ? `正式度 ${it.attrs.formality} 在窗口内` : `正式度 ${it.attrs.formality} 在窗口外`);
          }
          if (constraints.palette && PALETTE_SLOTS.has(it.slot)) {
            const t = txt(it);
            const base = constraints.palette.base.find(c => t.includes(c)), accent = constraints.palette.accent.find(c => t.includes(c));
            if (base) { score += 10; why.push(`配色合本书基调（${base}）`); }
            else if (accent) { score += 4; why.push(`配色是本书点睛色（${accent}）`); }
          }
        }
        if (it.status === 'verified') score += 8;
        if (typeof it.attrs?.quotaPerBatch === 'number' && it.attrs.quotaPerBatch <= 2) { score -= 12; why.push('批内限量件'); }
        if (usedInBatch.has(it.id) || extraUsed.has(it.id)) { score -= 80; why.push('本套已用'); }
        if (usedInCall.has(it.id)) { score -= 80; why.push('前几套候选已用过'); }
        if (penaltyFamilies.has(familyOf(it))) { score -= 50; why.push('批内流派配额已满'); }
        score += (stableHash(`${it.id}:${ctx.book}:${ctx.scene}:${vibeStr}:${seedOffset}`) % 9) * 0.5;
        return { score, why };
      };
      const rows = eligible.map(it => ({ it, raw: rawUsedOf(it, scope), ...scoreOf(it) }));
      // 轮换队首＝不提携时排在最前的那件，它用了几次就是潮流件「领先几次」的基准（这件自己就是队首时拿第二件当基准）。
      // 不拿池内最少用的当基准：有些件底分差得多、轮换里基本抽不到，拿它当基准的话潮流件一用满两次就永久归零，一个月的潮流成了两次性的
      const plain = r => r.score - Math.min(r.raw * 4, 60);          // 不提携时的分：least-used 罚分按真实用量算
      const order = [...rows].sort((a, b) => plain(b) - plain(a) || (a.it.id < b.it.id ? -1 : 1));
      const refOf = r => (r === order[0] ? order[1] : order[0]);
      for (const r of rows) {
        const { it, raw } = r;
        const front = refOf(r);
        const tw = boost.get(it.id);                                // 潮流包权重（没有、或等于 1：不提携）
        const lead = tw && tw !== 1 ? Math.max(0, raw - (front ? front.raw : raw)) : 0;
        const factor = tw && tw !== 1 ? Math.min(1, Math.max(0, 1 - lead / TREND_LEAD)) : 0;
        const div = tw && tw !== 1 ? tw ** factor : 1;              // 轮换提速（有效用量＝用量÷权重）与偏好分按同一个比例折算
        r.used = raw / div;                                         // least-used 轮换：用过越多次越往后排（不设低上限，几千张也不饱和）
        r.score -= Math.min(r.used * 4, 60);
        if (r.used > 0) r.why.push(`已用 ${Number(r.used.toFixed(2))} 次${factor > 0 ? `（潮流加权 ÷${factor === 1 ? tw : Number(div.toFixed(2))}）` : ''}`);
        // 潮流包偏好分：权重翻一倍加 8 分、到顶 24，小于 1 的压低。只在过了全部闸的池子里调先后，不放宽任何准入。
        // 领先折算（用户 2026-12-05「光影要有约束不要滥用」）：这件比轮换队首每多用一次，提携按 1 − 领先次数／TREND_LEAD 折算，领先到
        // TREND_LEAD 次就归零——此后只凭不提携时的排序，与不开包一字不差；提携只发生在领先 0、1 次时，连着最多两回（见 composeRecipe 开头的说明）
        if (tw && tw !== 1) {
          r.score += Math.max(-TREND_CAP, Math.min(TREND_CAP, TREND_UNIT * Math.log2(tw))) * factor;
          r.why.push(factor === 1 ? `潮流包加权 ×${tw}` : factor === 0 ? `潮流包加权暂停（已比轮换队首多用了 ${lead} 次）` : `潮流包加权 ×${tw}（领先 ${lead} 次，按 ${factor} 折算）`);
        }
        r.scope = scope;
      }
      return rows.sort((a, b) => b.score - a.score || (a.it.id < b.it.id ? -1 : 1));
    };
    // 方式 4 硬闸 occasion_gap_ge_3：这件衣饰与已选衣饰的场合差 ≥3 就不选（区间有交叠算 0）
    const occasionClash = it => picks.some(p => p.item && p.item !== it && OCCASION_SLOTS.includes(p.slot) && occasionGap(p.item, it) >= OCCASION_GAP);
    // 抽一个：准入排序 → 槽位专属条件 → 场景过滤放宽（严格池不足 3 条时）→ 探索配额硬闸 → 在途剔除（fresh≥4 才硬剔）→ 批内 novel 优先
    const pickOne = (pool, { extra = null, seedOffset = 0, scope = 'book', extraUsed } = {}) => {
      const slot = pool[0]?.slot || '';
      const gated = strategy === 'pair_scoring' && OCCASION_SLOTS.includes(slot);
      const poolAll = pool.length ? [...pool, ...earlyComposites(slot)] : pool;     // 组合件提前到它占的第一个槽参与（与本级候选同场排序，同一套准入）
      const pass = r => (!extra || extra(r.it)) && !(gated && occasionClash(r.it)) && !coversBlocked(r.it);
      let rows = rankPool(poolAll, { seedOffset, scope, extraUsed, pre: extra }).filter(pass);
      if (rows.length < THIN_POOL) {
        // 场景打标既是约束也是轮换范围：严格池不足 3 条时再硬滤就必撞款，放宽到全池（场景命中的带 +30 分排前面），库存缺口照报
        const strictN = rows.length;
        const relaxed = rankPool(poolAll, { seedOffset, scope, strict: false, extraUsed, pre: extra }).filter(pass);
        if (relaxed.length > strictN) {
          rows = relaxed;
          warnThin(slot, strictN, relaxed.length);
        }
      }
      if (!rows.length && gated) {
        // 硬闸把池子筛空了：不放水也不硬凑，本套这一槽留空（与探索配额满时同一处理）
        const ungated = rankPool(poolAll, { seedOffset, scope, strict: false, lenient: true, extraUsed, pre: extra }).filter(r => (!extra || extra(r.it)) && !coversBlocked(r.it));
        if (ungated.length) { localWarn(`场合差硬闸：${slot} 槽的候选都与已选衣饰场合差 ≥${OCCASION_GAP}，本套该槽留空`); return null; }
      }
      if (!rows.length) {
        // 保暖窗口／季节内没有候选：窗口数值占位待校准，不清空槽位，放宽后提醒写词时自行补齐
        const loose = rankPool(poolAll, { seedOffset, scope, strict: false, lenient: true, extraUsed, pre: extra }).filter(pass);
        if (!loose.length) return null;
        rows = loose;
        warnLoose(slot);
      }
      rows = withinQuota(rows);
      if (!rows.length) { localWarn(`探索配额已满：${slot} 槽只剩候选积木，本套该槽留空`); return null; }
      const fresh = rows.filter(r => !inFlight.has(r.it.id));
      const base = fresh.length >= MIN_FRESH ? fresh : rows;
      const novel = base.filter(r => !usedInBatch.has(r.it.id));
      const row = (novel.length ? novel : base)[0];
      noteRow(row);
      if (coversOf(row.it).length) row.why.push(`组合件：一并占了 ${coversOf(row.it).join('、')} 槽`);
      return row.it;
    };

    // ---- 固定项占槽 ----
    for (const slot of wildcardSlots) for (const f of fixedOf(slot)) {
      const it = f.blockId ? bank.byId.get(f.blockId) : null;
      occupied.add(slot);
      if (it && it.status !== 'suspect' && it.status !== 'retired') {
        const own = f.type && BUNDLE_CUE.test(it.zh || '') ? { zh: fixedSentence(f), en: null } : null;     // 积木把别的槽位写在一句话里时，用档案自己的句子
        take(it, slot, 'sheet', { fixed: true, confidence: f.confidence, text: own });
      } else if (f.blockId) {
        picks.push({ slot, kind: 'text', text: { zh: fixedSentence(f) || it?.name, en: null }, fixed: true, confidence: f.confidence, source: 'sheet', retired: it?.status });   // 已停用：原文事实保留为固定句
      } else {
        const key = String(f.type || '').trim();
        const cands = poolOf(slot).filter(x => txtAll(x).includes(key) && (!f.color || txtAll(x).includes(f.color)) && (!f.pattern || txtAll(x).includes(f.pattern)));
        const hit = cands.length ? pickOne(cands, { seedOffset: i }) : null;     // 带关键词的固定项是约束不是精确查找：候选里照常轮换
        if (hit) take(hit, slot, 'rotation', { fixed: true, confidence: f.confidence, constraint: key });
        else picks.push({ slot, kind: 'text', text: { zh: fixedSentence(f), en: null }, fixed: true, confidence: f.confidence, source: 'sheet' });
      }
    }
    // 档案同时固定了组合件和它所占的槽里的件：两件都是原文事实，都保留，提醒写词时取舍
    for (const c of picks) {
      const cov = coversOf(c.item || {}).filter(s => s !== c.slot && picks.some(p => p.slot === s && p !== c));
      if (cov.length) localWarn(`档案同时固定了组合件「${c.item.name}」和它所占的 ${cov.join('、')} 槽里的件：两件都是原文事实，都保留，写词时自行取舍`);
    }
    // 档案外貌里写死的发式／发饰（appearance.hair.style／ornament，开放文本）：发式槽、发饰槽没被 attireFixed 占住时按事实固定成句，不留给轮换——
    // 轮换出来的发式可能与原文矛盾；被 attireFixed 占住的以积木为准（积木就是照这条事实挑的）
    for (const [slot, text] of [['hair', ctx.appearance?.hair?.style], ['headwear', ctx.appearance?.hair?.ornament]]) {
      const zh = typeof text === 'string' ? text.trim() : '';
      if (!/[\u4e00-\u9fff]/.test(zh) || occupied.has(slot)) continue;
      picks.push({ slot, kind: 'text', text: { zh, en: null }, fixed: true, confidence: null, source: 'appearance' });
      occupied.add(slot);
    }
    // ---- 钉死的槽位（--pin：造型师在环的校验、填空回归）。档案固定项优先：槽位已被占住的钉不进去，记一条提醒 ----
    for (const [slot, id] of Object.entries(pin)) {
      if (occupied.has(slot)) { pinIssue('warn', `钉死的 ${slot}=${id} 不生效：这个槽位已被档案固定项占住（原文事实优先）${compositeHolding(slot)}`); continue; }
      if (slot === 'pose' && posture) { pinIssue('warn', `钉死的 ${slot}=${id} 不生效：档案固定了姿势（postureFixed）`); continue; }
      const it = bank.byId.get(id);
      const why = rejectReason(it, false);                         // 钉死的只做准入、不按场景硬滤（选它的人已经定了场景合不合）
      if (why) { pinIssue('reject', `钉死的「${it.name}」进不了这个人物的配方：${whyText(why, it)}（${slot}=${id}）`); continue; }
      const clashCov = coversOf(it).filter(s => s !== slot && s !== 'weapon' && occupied.has(s));
      if (clashCov.length) { pinIssue('reject', `钉死的「${it.name}」是组合件，占了 ${withHolders(clashCov)}，那里已有档案固定项或别的钉死——事实与人工指定优先，组合件不进本套`); continue; }
      if (coversOf(it).includes('weapon') && (opts.weapon || (posture && (posture.heldBlockId || String(posture.held || '').trim())))) { pinIssue('reject', `钉死的「${it.name}」自带兵器，本套另有兵器约束，两者不能同在`); continue; }
      take(it, slot, 'pin', { fixed: true });
      occupied.add(slot);
    }
    for (const slot of pinEmpty) {
      if (occupied.has(slot)) { pinIssue('warn', `留空的 ${slot} 槽不生效：这个槽位已被档案固定项占住${compositeHolding(slot)}`); continue; }
      occupied.add(slot);
    }
    // ---- 成套骨架（方式 2、5）：成员当固定项。档案固定项与钉死的积木优先于成套成员；leaveEmpty 的槽位留空 ----
    const ens = ensemblePlan.length ? ensemblePlan[Math.min(i, ensemblePlan.length - 1)].ens : null;
    if (ens) {
      for (const [slot, ref] of Object.entries(ens.slots || {})) {
        const it = bank.byId.get(ref.id);
        if (occupied.has(slot)) { localWarn(`成套「${ens.id}」的 ${slot} 槽让位给档案固定项或钉死的积木（原文事实与人工指定优先）`); continue; }
        const why = rejectReason(it, false);
        if (why) { pinIssue('reject', `成套「${ens.id}」的成员「${it.name}」进不了这个人物的配方：${whyText(why, it)}（${slot}=${ref.id}）`); continue; }
        const clashCov = coversOf(it).filter(s => s !== slot && s !== 'weapon' && occupied.has(s));
        if (clashCov.length) { localWarn(`成套「${ens.id}」的成员「${it.name}」是组合件，占了 ${withHolders(clashCov)}，那里已有档案固定项或钉死的积木——成员让位（原文事实与人工指定优先）`); continue; }
        take(it, slot, 'ensemble', { fixed: true, ensemble: ens.id });
        occupied.add(slot);
      }
      for (const slot of ens.leaveEmpty || []) if (!occupied.has(slot)) occupied.add(slot);
    }
    // ---- 主装束 → 流派锁与单焦点预算 ----
    let focusAnchor = null, sleeveBare = false;
    if (!occupied.has('garment')) { const it = pickOne(poolOf('garment'), { seedOffset: i }); if (it) take(it, 'garment', 'rotation'); }
    // 主装束＝主装束槽里的件；主装束槽被组合件占了（配饰槽的整套行头）时，组合件就是主装束
    const garmentPicksAll = () => [...picksOf('garment'), ...picks.filter(p => p.item && p.slot !== 'garment' && coversOf(p.item).includes('garment'))];
    const mainItem = garmentPicksAll()[0]?.item || null;
    // 原文只写了一句衣色衣型（「身穿青衣」）、库里没有对得上的积木：固定句就是主装束（2026-12-05 统一自测查出这里曾误报「主装束槽没有可用积木」）
    const garmentTextPick = () => picks.find(p => p.slot === 'garment' && p.kind === 'text') || null;
    const mainFixedText = mainItem ? '' : (garmentTextPick()?.text?.zh || '');
    const mainText = mainItem ? txt(mainItem) : mainFixedText;
    const mainFamily = mainItem ? familyOf(mainItem) : 'neutral';
    focusAnchor = bodyFocusAnchorOf(mainItem);
    if (!mainItem && !mainFixedText) {
      // 拒绝时把原因说全：库里的主装束要是都挂在身份词条后（黎明之剑男的 7 件全要「骑士」这类事实），给出事实才放行
      const cov = out.coverage.find(c => c.slot === 'garment');
      const lockedWords = [...new Set((cov?.lockedIds || []).flatMap(id => bank.byId.get(id)?.attrs?.identity || []))];
      localRefuse('garment', `主装束槽没有可用积木：这本书/这个性别/这个世界下没有合规候选（见覆盖度）${lockedWords.length ? `；库里 ${cov.identityLocked} 件挂在身份词条后（${lockedWords.slice(0, 6).join('、')}），档案的 role／rank／faction 或 --facts 给出事实才放行` : ''}`);
    }
    if (mainItem && !familyAllowedInWorld(mainFamily, ctx.world)) localRefuse('styleFamilies', `主装束「${mainItem.name}」属 ${mainFamily} 流派，不该出现在 ${ctx.world} 的书里`);
    const famOk = it => isFamilyCompatible(mainFamily, it, familyRules);
    const focusOk = it => { const f = bodyFocusAnchorOf(it); return !(focusAnchor && f && f !== focusAnchor); };
    const highWaistMain = /高腰束带|宽腰封|齐胸/.test(mainText);
    const lowWaistMain = /露腰|crop|低腰/i.test(mainText);
    const DRESS_SLOTS = ['garment', 'neckline', 'sleeve', 'hem', 'outerwear', 'body'];
    const attireAll = () => picks.filter(p => p.item && (DRESS_SLOTS.includes(p.slot) || coversOf(p.item).some(s => DRESS_SLOTS.includes(s)))).map(p => p.item);   // 组合件按它占的槽算

    // 坐姿/玉台专属的下摆与器物：人物实际是坐姿才配。战斗场景在 rejectReason 里一律不配；其余场景看姿势——
    // 档案固定了姿势看四轴文本；没固定就先看可用姿势里有没有坐姿，选了坐姿件后面抽姿势时就必须抽坐姿
    const seatedPosePossible = posture
      ? /坐|跪|踞|榻/.test(postureText)
      : poolOf('pose').some(p => !rejectReason(p, false) && (KINDS_BY_SCENE[ctx.scene] || ['presence', 'leisure']).includes(p.attrs?.kind) && /坐|跪|踞/.test(txt(p)));
    const seatedOk = x => !SEATED_WORDS.test(txt(x)) || seatedPosePossible;
    const needSeated = () => picks.some(p => p.item && ['hem', 'sleeve', 'neckline'].includes(p.slot) && SEATED_WORDS.test(txt(p.item)));

    // ---- 女装子件 / 男装体型仪态（由积木的 gender 标签自然分流）----
    // 各槽的搭配条件写成「返回不合规的理由或 null」（slotRules）：轮换时当过滤器；钉死或成套锁定的件，成套后用同一条复核（锁定项复核）
    const slotRules = {};
    slotRules.neckline = x => !famOk(x) ? '与主装束的流派不合' : !focusOk(x) ? '身体焦点与主装束不是同一个（单焦点预算）' : highWaistMain && bodyFocusAnchorOf(x) === 'waist_bare' ? '高腰束带的主装束不配露腰的领口' : null;
    slotRules.sleeve = x => !seatedOk(x) ? '坐姿／玉台专属的件，人物不是坐姿' : !famOk(x) ? '与主装束的流派不合' : !focusOk(x) ? '身体焦点与主装束不是同一个（单焦点预算）' : bandeauNeck && isSheer(x) ? '抹胸领不配薄纱袖' : null;
    slotRules.hem = x => !seatedOk(x) ? '坐姿／玉台专属的下摆，人物不是坐姿' : !famOk(x) ? '与主装束的流派不合' : isConflictingSecondOutfitHem(mainItem, x) ? '整衣叠穿：这件下摆本身是另一套完整的裙型'
      : openBackNeck && isSideSlit(x) ? '露背剪裁不配高开衩' : bandeauNeck && isSheer(x) ? '抹胸领不配薄纱下摆' : lowWaistMain && /高腰束带|腰封|齐胸/.test(txt(x)) ? '低腰的主装束不配高腰束带' : !focusOk(x) ? '身体焦点与主装束不是同一个（单焦点预算）' : null;
    if (!occupied.has('neckline')) {
      const it = pickOne(poolOf('neckline'), { extra: x => !slotRules.neckline(x), seedOffset: i + 3 })
        || pickOne(poolOf('neckline'), { extra: famOk, seedOffset: i + 11 });
      if (it) { take(it, 'neckline', 'rotation'); if (!focusAnchor) focusAnchor = bodyFocusAnchorOf(it); }
    }
    const neckItem = itemsOf('neckline')[0] || null;
    const bandeauNeck = neckItem && /抹胸|宋抹|bandeau/i.test(txtAll(neckItem));
    const openBackNeck = neckItem && isOpenBack(neckItem);
    if (!occupied.has('sleeve')) {
      const it = pickOne(poolOf('sleeve'), { extra: x => !slotRules.sleeve(x), seedOffset: i + 5 })
        || pickOne(poolOf('sleeve'), { extra: x => seatedOk(x) && famOk(x), seedOffset: i + 13 });
      if (it) { take(it, 'sleeve', 'rotation'); if (!focusAnchor) focusAnchor = bodyFocusAnchorOf(it); }
    }
    sleeveBare = itemsOf('sleeve').some(isBareArm);
    if (!occupied.has('hem')) {
      const slitOk = it => !isSideSlit(it) || sideSlitUsed < maxSideSlit;
      // 兜底放宽的是流派锁与开衩配额；整衣叠穿与坐姿件配站姿是硬伤，兜底也不能放
      const it = pickOne(poolOf('hem'), { extra: x => !slotRules.hem(x) && slitOk(x), seedOffset: i + 7 })
        || pickOne(poolOf('hem'), { extra: x => seatedOk(x) && famOk(x) && !isConflictingSecondOutfitHem(mainItem, x) && !(openBackNeck && isSideSlit(x)) && slitOk(x), seedOffset: i + 15 });
      if (it) { take(it, 'hem', 'rotation'); if (!focusAnchor) focusAnchor = bodyFocusAnchorOf(it); }
    }
    for (const h of itemsOf('hem')) if (isSideSlit(h)) {
      sideSlitUsed++;
      localWarn('配额提醒：本套含高侧开衩（单批女角上限 ≤2 人，同批其余角色须走无开衩路线）');
    }
    if (itemsOf('hem').some(h => (h.attrs?.conflicts || []).includes('petite_keyword') || (isSheer(h) && /透腿|双腿隔/.test(h.zh || '')))) {
      localWarn('风控提醒：本套含落地透纱透腿，严禁在提示词中出现「娇小/petite」等词（防豆包风控拒答）');
    }
    if (!occupied.has('body')) { const it = pickOne(poolOf('body'), { seedOffset: i + 4 }); if (it) take(it, 'body', 'rotation'); }
    const bodyItem = itemsOf('body')[0] || null;

    // ---- 鞋履 / 外披 / 发式 / 发饰 / 腰饰 / 随身配饰 ----
    slotRules.footwear = x => {
      const dress = attireAll();
      const alreadyBarefoot = dress.some(isBarefoot) || itemsOf('footwear').some(isBarefoot);
      const alreadyShod = dress.some(hasBootOrShoe) || itemsOf('footwear').some(hasBootOrShoe);
      if (alreadyBarefoot && hasBootOrShoe(x)) return '着装里已有一处赤足，不能再配鞋履';
      if (alreadyShod && hasBootOrShoe(x)) return '着装里已带鞋靴，不另配一双';
      // 下摆垂到脚背、曳地或拖尾时双足被裙摆盖住（白月写法自测：8 张里 7 张双足被盖，清单却写「绣履完整入画」，自相矛盾）：
      // 不再另配鞋履。旧引擎的下摆与鞋履在同一个槽里本来就二选一；新旧并行对比查出来拆槽后两边会同时出
      if (hasBootOrShoe(x) && attireAll().some(h => FLOOR_LENGTH.test(txt(h)))) return '下摆及地遮住双足，不再另配鞋履';
      if (mainFamily === 'martial' && /绣履|云头|锦履|鲛绡|赤足/.test(x.name || '')) return '武修流派不配绣履类';
      if (mainFamily === 'ethereal_boudoir' && /乌金战靴|草履|木屐/.test(x.name || '')) return '这个流派不配战靴、草履、木屐';
      if (mainFamily === 'western_formal' && !/怀表|手杖|靴|帽|伞/.test(x.name || '')) return '西幻正式装只配靴、帽、伞（或怀表、手杖这类随身件）';   // 帽与伞 2026-12-05 放行：圆顶硬礼帽雨伞挪进配饰槽，礼帽配雨伞本就是西幻正式装的标配件
      if (/甲/.test(mainText) && /手套/.test(x.name || '')) return '穿甲不配薄皮手套（手上是甲拳套）';
      return null;
    };
    const footOk = x => !slotRules.footwear(x);
    slotRules.accessories = slotRules.footwear;
    if (!occupied.has('footwear')) { const it = pickOne(poolOf('footwear'), { extra: footOk, seedOffset: i + 4 }); if (it) take(it, 'footwear', 'rotation'); }
    slotRules.outerwear = x => (famOk(x) ? null : '与主装束的流派不合');
    // 露背剪裁 × 外披（用户 2026-12-06 同意加）：裹身遮颈的斗篷会把后背整片盖住，交叉系带一处都看不见（2026-12-05 白月 S5 整图败在这里，
    // 潮流包底稿那张肩胛也被羽氅盖住）。选了露背时外披只配写得露出后背的（半敞／滑落／披在臂弯），没有就不配；钉死的不替用户换、只提醒；
    // 档案固定的外披句引擎改不了，提醒写词的人
    const needBackView = isFemale && Boolean(openBackNeck);
    const backBaring = it => /半敞|滑落|露背|不遮背|披在臂|搭在臂|垂臂/.test(txt(it));
    const outerOk = x => !slotRules.outerwear(x) && !(needBackView && !backBaring(x));
    if (!occupied.has('outerwear')) {
      const it = pickOne(poolOf('outerwear'), { extra: outerOk, seedOffset: i + 10 });
      if (it) take(it, 'outerwear', 'rotation');
      else if (needBackView && poolOf('outerwear').some(famOk)) localWarn('选了露背剪裁：外披件都裹住上身、会盖住后背，这套不配外披');
    }
    if (needBackView) {
      const outerPicks = picks.filter(p => p.slot === 'outerwear');
      const fixed = outerPicks.filter(p => p.kind === 'text').map(effText).join('；');
      if (fixed) localWarn(`选了露背剪裁，档案固定的外披「${fixed.replace(/（须[^）]*）/g, '').slice(0, 24)}」披在肩上会盖住后背（白月 S5 那张整个后背被羽氅盖住）：写词时把外披写成「自肩下滑落、披在臂弯」或只搭一肩，背侧视角才看得见交叉系带`);
      for (const p of outerPicks.filter(p => p.item && (p.source === 'pin' || p.source === 'ensemble') && !backBaring(p.item))) localWarn(`锁定的外披「${p.item.name}」裹住上身，会盖住露背剪裁（只提醒，不替你换）`);
    }
    // 胡须一致性：体型仪态写了络腮胡/短须，发式就不能再写「无须利落」，反过来也一样；两种胡型不能同时写；甲胄已自带头盔时不再抽第二顶盔
    const bodyText = bodyItem ? txt(bodyItem) : '';
    const beardType = t => (/络腮胡|长须|满髯|连鬓/.test(t) ? 'full' : /胡茬|短须/.test(t) ? 'stubble' : null);
    const attireHasHelm = attireAll().some(x => /头盔|兜鍪|凤翅盔/.test(txt(x)));
    // 档案外貌的发色与发长是事实（2026-12-05 统一自测查出：遮天叶凡档案写黑发长发，发式槽抽到了「兜鍪顿项」）：
    // 发式件写明了别的发色、或发长对不上（长发的人配短发件、短发的人配长发件）的不选；头盔件是甲胄的一部分，只在着装带甲铠时才配
    const hairFact = ctx.appearance?.hair || {};
    const HAIR_COLOR_TEXT = { black: /黑发|乌黑|墨黑|黑亮|青丝|乌发/, dark_brown: /深棕|褐发/, brown: /棕发|栗色/, chestnut: /栗色/, auburn: /赤褐|红褐/, grey: /灰发|花白|灰白|斑白/, silver: /银发|银白|银灰/, white: /白发|霜白|雪白|莹白|皎白/ };
    const HAIR_COLOR_ANY = /黑发|乌黑|墨黑|黑亮|青丝|乌发|深棕|褐发|栗色|赤褐|红褐|灰发|花白|灰白|斑白|银发|银白|银灰|白发|霜白|雪白|莹白|皎白|金发|淡金|紫发|红发|赤发|蓝发|绿发|碧发/;
    const HAIR_SHORT = /短发|齐耳|剪短|剪得|背头|板寸|寸头|光头|剃度/;
    const HAIR_LONG = /长发|披发|散发|披头|披肩|垂腰|过腰|过膝|及腰|垂过|至臀|披散|披垂/;
    slotRules.hair = it => {
      const h = txt(it);
      if (/胡|须/.test(bodyText) && /无须|净面|面颊干净/.test(h)) return '体型仪态写了胡须，发式却写无须';
      if (/无须|净面|面颊干净/.test(bodyText) && /胡|须/.test(h)) return '体型仪态写了无须，发式却带胡须';
      if (beardType(bodyText) && beardType(h) && beardType(bodyText) !== beardType(h)) return '两处的胡型不一致（全须对胡茬）';
      if (attireHasHelm && /盔|兜鍪/.test(h)) return '着装里已自带头盔，发式槽不再配第二顶盔';
      if (HAIR_COLOR_ANY.test(h) && hairFact.color && !HAIR_COLOR_TEXT[hairFact.color]?.test(h)) return `发色与档案不符（档案 ${hairFact.color}）`;
      if (['long', 'waist'].includes(hairFact.length) && HAIR_SHORT.test(h)) return '档案是长发，发式槽不配短发、光头件';
      if (['short', 'buzz'].includes(hairFact.length) && HAIR_LONG.test(h)) return '档案是短发，发式槽不配长发、披发件';
      if (/兜鍪|头盔|凤翅盔|盔沿|盔缨/.test(h) && !/甲|铠/.test(mainText)) return '头盔件是甲胄的一部分，着装里没有甲铠就不配';
      return null;
    };
    const beardOk = x => !slotRules.hair(x);
    if (!occupied.has('hair')) {
      const it = pickOne(poolOf('hair'), { extra: x => beardOk(x) && !(mainFamily === 'martial' && /堕马髻|双螺髻|飞仙髻/.test(x.name || '')), seedOffset: i })
        || pickOne(poolOf('hair'), { extra: beardOk, seedOffset: i + 7 });
      if (it) take(it, 'hair', 'rotation');
    }
    slotRules.headwear = x => (/盔|兜鍪|头盔/.test(txt(itemsOf('hair')[0] || {})) && x.attrs?.kind === 'hair_ornament' ? '发式槽已是头盔，不再插簪钗' : null);   // 面具/眼镜类不受限
    if (!occupied.has('headwear') && (opts.full || DRAW_MARK_VIBES.test(vibeStr))) {
      const it = pickOne(poolOf('headwear'), { extra: x => !slotRules.headwear(x) && !(mainFamily === 'martial' && /步摇|凤冠|霞帔|珍珠|桃花钗|小白花钗/.test(x.name || '')), seedOffset: i + 2 });
      if (it) take(it, 'headwear', 'rotation');
    }
    if (!occupied.has('waist')) { const it = pickOne(poolOf('waist'), { seedOffset: i + 6 }); if (it) take(it, 'waist', 'rotation'); }
    if (!occupied.has('accessories')) { const it = pickOne(poolOf('accessories'), { extra: footOk, seedOffset: i + 9 }); if (it) take(it, 'accessories', 'rotation'); }

    // ---- 料子 / 纹样 ----
    const garmentText = [...garmentPicksAll().map(p => p.text?.zh || txt(p.item)), ...(mainFixedText ? [mainFixedText] : [])].join('；') + itemsOf('neckline').map(p => txt(p.item)).join('；');     // 衣色只看主服与领口（原文固定句的主装束也算）
    slotRules.fabric = it => {
      const t = txt(it);
      if ((mainFamily === 'martial' || (!isFemale && /英气|妖异/.test(vibeStr))) && /妆花缎|蝉翼|鲛绡|薄纱|蕾丝|软缎|罗/.test(t)) return '武修（或英气、妖异的男角）不配轻薄丝纱料子';
      if (mainFamily === 'ethereal_boudoir' && /粗麻|厚呢|甲|革|皮/.test(t)) return '这个流派不配粗麻厚呢与甲革皮';
      if (mainFamily === 'formal_court' && /甲|革|皮/.test(t)) return '朝会装不配甲革皮';
      if (mainFamily === 'western_formal' && /甲|麻/.test(t)) return '西幻正式装不配甲与麻';
      if (mainFamily === 'robe' && /甲|皮|蕾丝/.test(t)) return '袍服不配甲、皮、蕾丝';
      if (!fabricShapeOk(mainFamily, attireAll(), it)) return '面料形制挂不上这件主装束（甲片只给武修，羽衣裘皮要有外披可挂）';
      if (!fabricColorOk(garmentText, it)) return '面料自带的色与衣色打架';
      return null;
    };
    const fabricOk = it => !slotRules.fabric(it);
    if (!occupied.has('fabric')) {
      const it = pickOne(poolOf('fabric'), { extra: fabricOk, seedOffset: i }) || pickOne(poolOf('fabric'), { extra: x => fabricShapeOk(mainFamily, attireAll(), x) && fabricColorOk(garmentText, x), seedOffset: i + 9 });
      if (it) take(it, 'fabric', 'rotation');
    }
    const isGenericMotif = it => it.attrs?.scope === 'generic_prototype' && (it.facets?.books || []).some(b => String(b).startsWith('shared_'));
    slotRules.motif = it => !isGenericMotif(it) || (motifRank !== null && motifRank >= 2 && !hasBookExclusive() && !itemsOf('motif').some(isGenericMotif)) ? null : '通用纹样三限制：贵族起、每人一条、有本书专属纹样时让位';
    // 有没有本书专属纹样的候选，算一次记一次（锁定项复核时也要用）
    const hasBookExclusive = () => poolOf('motif').some(it => !rejectReason(it, true) && it.attrs?.scope === 'book_exclusive' && (it.facets?.books || []).includes(ctx.book));
    if (!occupied.has('motif')) {
      // 通用纹样三限制（资料汇集 6.5 闸 3）：generic_prototype 且挂在 shared_* 下——① 贵族起 ② 每人 1 条 ③ 有本书专属纹样候选时让位
      const it = pickOne(poolOf('motif'), { extra: x => !slotRules.motif(x), seedOffset: i + 1 });
      if (it) take(it, 'motif', 'rotation');
      else if (!zero.has('motif')) localWarn('纹样槽没有可用积木：本书纹样都在身份闸后（限贵族/皇室的配不到），或通用纹样让位后无专属可配，或该场景没有打标');
    }
    const motifItems = itemsOf('motif');

    // ---- 姿势 × 兵器 ----
    // 联合选取（旧抽取器 L774-824）：在手位接得住的（兵器, 姿势）组合里，优先「两件都没在本批在途用过」，其次兵器仍握在手里
    // （same/free 而非免手形态），再按各自打分——通配轮换不会因为「先定了兵器、姿势只剩一个能接」而卡死。
    // 另一类组合：姿势自带器物（横戟/托珠/悬鼎/抱剑…）——姿势文本已把那件东西写全，兵器槽不再另抽
    const backGlance = v => /回眸|背|back/i.test(`${v?.facing || ''}${v?.name || ''}${v?.zh || ''}`);
    const kindOk = it => (KINDS_BY_SCENE[ctx.scene] || ['presence', 'leisure']).includes(it.attrs?.kind);
    const poseBaseOk = it => kindOk(it) && !(needBackView && !backGlance(poseView(it))) && !(it.attrs?.needsSleeves && sleeveBare)
      && !(needSeated() && !/坐|跪|踞/.test(txt(it)));                 // 选了坐姿/玉台件，姿势就必须是坐姿
    const posePool = poolOf('pose').filter(it => !(minor && (it.attrs?.kind === 'leisure' || foldsTo(it.facets?.vibes, VIBE_CANON, VIBE_ALIAS).includes('妩媚'))));
    const novel = rows => { const n = rows.filter(r => !usedInBatch.has(r.it.id)); return n.length ? n : rows; };
    // 姿势走联合选取，不经 pickOne：这里同样做「严格池不足 3 条就放宽场景过滤」，最后过探索配额
    const rankRows = (pool, filter, seed, scope, extraUsed = []) => {
      const run = strict => rankPool(pool, { extraUsed: new Set(extraUsed), seedOffset: seed, scope, strict, pre: filter }).filter(r => !filter || filter(r.it));
      const rows = run(true);
      const relaxed = rows.length >= THIN_POOL ? rows : run(false);
      if (relaxed.length > rows.length) warnThin(pool[0]?.slot || '', rows.length, relaxed.length);
      return withinQuota(relaxed.length > rows.length ? relaxed : rows);
    };
    const pickPoseOnly = seed => {
      const row = rankRows(posePool, poseBaseOk, seed, 'global')[0] || rankRows(posePool, kindOk, seed + 7, 'global')[0] || null;
      if (row) noteRow(row);
      return row?.it || null;
    };
    let poseItem = null, weaponItem = null, fit = { ok: true, mode: 'none' }, propContract = null, carryText = null;
    const fixedWeapon = itemsOf('weapon')[0] || null;
    const weaponCovered = picks.some(p => p.item && coversOf(p.item).includes('weapon'));   // 组合件自带兵器：本套按空手选姿势（进池时已保证没有别的兵器约束）
    if (posture) {
      // 档案固定姿势：姿势槽不抽。持物走 heldBlockId 精确绑定，或按 held 文本借同名器物的形制句
      const held = String(posture.held || '').trim();
      const heldBlock = posture.heldBlockId ? bank.byId.get(posture.heldBlockId) : null;
      const heldLive = heldBlock && heldBlock.status !== 'suspect' && heldBlock.status !== 'retired' ? heldBlock : null;
      if (heldLive && !fixedWeapon) take(heldLive, heldLive.slot, 'sheet', { fixed: true, confidence: posture.confidence });
      weaponItem = fixedWeapon || heldLive || null;
      if (!weaponItem && held) {
        const noun = propNoun(held) || held;
        const same = weaponPoolAll.find(it => !rejectReason(it, true) && weaponPropOf(weaponView(it)) === noun) || weaponPoolAll.find(it => !rejectReason(it, false) && weaponPropOf(weaponView(it)) === noun);
        propContract = same ? { noun, refId: same.id, name: same.name, structureZh: same.zh, structureEn: same.en, safetyNote: same.attrs?.safetyNote || null }
          : { noun, refId: null, name: held, note: '库外持物：按兵器正向描述法手写形制，每一端都要写清' };
        if (propContract.safetyNote) localWarn(`持物安全合同：${propContract.safetyNote}`);
      }
      if (!weaponItem && !held && (isCombat || opts.weapon)) localWarn('姿势由档案固定且未写持物：兵器槽不抽（原文明写兵器时在 postureFixed 用 heldBlockId 绑定，或把持物写进 held）');
      fit = weaponItem ? fixedFit(postureV, weaponView(weaponItem)) : { ok: true, mode: propContract ? 'same' : 'none' };
      if (weaponItem && !fit.ok) localWarn(`档案自相矛盾：绑定兵器「${weaponItem.name}」要占手，postureFixed.hands 里却没有握持动作——改 hands 轴或换免手形态`);
      if (needBackView && !/回眸|背|侧/.test(posture.facing || '')) localWarn('露背剪裁要背侧/回眸视角才画得出来，档案固定的姿势朝向对不上：改 postureFixed.facing，或去掉露背件');
    } else if (itemsOf('pose')[0] || itemsOf('weapon')[0]) {
      // 姿势或兵器被钉死、或由成套锁定：不联合选取，直接过姿势准入与手位合同。锁了姿势没锁兵器时兵器槽不另抽（姿势原文写全了它自带的那件）
      poseItem = itemsOf('pose')[0] || null;
      weaponItem = itemsOf('weapon')[0] || null;
      if (poseItem) {
        if (needSeated() && !/坐|跪|踞/.test(txt(poseItem))) pinIssue('reject', `锁定的姿势「${poseItem.name}」过不了姿势准入：选了坐姿／玉台件，姿势却不是坐姿`);
        if (poseItem.attrs?.needsSleeves && sleeveBare) pinIssue('reject', `锁定的姿势「${poseItem.name}」过不了姿势准入：姿势依赖宽袖，本套却是裸臂`);
        if (!kindOk(poseItem)) pinIssue('warn', `锁定的姿势「${poseItem.name}」的 kind 不属于场景 ${ctx.scene} 的白名单（只提醒）`);
        if (needBackView && !backGlance(poseView(poseItem))) pinIssue('warn', `露背剪裁要背侧/回眸视角才画得出来，锁定的姿势「${poseItem.name}」朝向对不上（只提醒）`);
        if (minor && (poseItem.attrs?.kind === 'leisure' || foldsTo(poseItem.facets?.vibes, VIBE_CANON, VIBE_ALIAS).includes('妩媚'))) pinIssue('warn', `幼态模式下锁定了 leisure 或媚态姿势「${poseItem.name}」（只提醒）`);
        if (weaponItem) {
          fit = handFit(poseView(poseItem), weaponView(weaponItem));
          if (!fit.ok) pinIssue('reject', `锁定的姿势「${poseItem.name}」接不住锁定的兵器「${weaponItem.name}」（手位合同）`);
        }
      } else {
        // 只锁了兵器：姿势照常在接得住它的里面选（与档案固定兵器同一处理）
        const pr = rankRows(posePool, it => poseBaseOk(it) && handFit(poseView(it), weaponView(weaponItem)).ok, i, 'global')[0];
        if (pr) { poseItem = take(pr.it, 'pose', 'rotation'); noteRow(pr); fit = handFit(poseView(poseItem), weaponView(weaponItem)); }
        else {
          poseItem = pickPoseOnly(i);
          if (poseItem) take(poseItem, 'pose', 'rotation');
          dropPick(picks.find(p => p.item === weaponItem), `钉死的兵器「${weaponItem.name}」没有接得住的姿势：本套改空手姿势，它不进本套`);
          weaponItem = null;
        }
      }
    } else if ((isCombat || opts.weapon) && !weaponCovered) {
      // --weapon：原文指明的兵器是硬约束，不是加分（切换时改：只当加分时，第二套起会被「同次候选不重样」降权挤成别的兵器）。
      // 兵器只在文案含这个词的件里选；姿势自带器物的组合也只认姿势文案带这个词的（挥锤的姿势就算「锤」）；库里没有对得上的就拒绝
      const wanted = opts.weapon ? weaponPoolAll.filter(it => txtAll(it).includes(opts.weapon)) : null;
      if (wanted && !wanted.length) localRefuse('weapon', `E: --weapon「${opts.weapon}」在兵器库里没有文案对得上的兵器（query-bank --slot weapon 可查）`);
      // 组合代价里给「前几套候选已用过」的姿势／兵器各记 5：位次差最多 8＋0.03，5 足以让用过 ps_41×兵器#1 的组合让位（同次候选不重样）
      const again = it => (it && usedInCall.has(it.id) ? 5 : 0);
      const combos = [];
      const propPoseOk = it => poseBaseOk(it) && Boolean(posePropOf(poseView(it))) && (!wanted || txtAll(it).includes(opts.weapon));
      if (!fixedWeapon && !wanted) {
        novel(rankRows(posePool, propPoseOk, i, 'global')).slice(0, 4)
          .forEach((pr, pi) => combos.push({ wr: null, pr, cands: pr.it.status === 'candidate' ? 1 : 0, cost: (inFlight.has(pr.it.id) ? 10 : 0) + 0.5 + pi * 0.01 + again(pr.it) }));
      } else if (wanted) {
        novel(rankRows(posePool, propPoseOk, i, 'global')).slice(0, 2)
          .forEach((pr, pi) => combos.push({ wr: null, pr, cands: pr.it.status === 'candidate' ? 1 : 0, cost: (inFlight.has(pr.it.id) ? 10 : 0) + 0.5 + pi * 0.01 + again(pr.it) }));
      }
      const wRows = fixedWeapon || (wanted && !wanted.length) ? [] : novel(rankRows(wanted || weaponPoolAll, opts.element ? (it => !it.attrs?.element || it.attrs.element === opts.element) : null, i, 'book')).slice(0, 8);
      wRows.forEach((wr, wi) => {
        const pRows = novel(rankRows(posePool, it => poseBaseOk(it) && !posePropOf(poseView(it)) && handFit(poseView(it), weaponView(wr.it)).ok, i, 'global', [wr.it.id])).slice(0, 4);
        pRows.forEach((pr, pi) => {
          const cands = (wr.it.status === 'candidate' ? 1 : 0) + (pr.it.status === 'candidate' ? 1 : 0);
          if (cands > (candidateUsed ? 0 : 1)) return;               // 一对里两件都是候选就超了每图配额：这种组合不进候选
          const tier = (inFlight.has(wr.it.id) ? 1 : 0) + (inFlight.has(pr.it.id) ? 1 : 0);
          combos.push({ wr, pr, cands, cost: tier * 10 + (handFit(poseView(pr.it), weaponView(wr.it)).mode === 'handsfree' ? 2 : 0) + (wi + pi) * 0.01 + again(wr.it) + again(pr.it) });
        });
      });
      if (fixedWeapon) {
        // 档案固定了兵器（没固定姿势）：姿势只取接得住这件兵器的
        const pr = rankRows(posePool, it => poseBaseOk(it) && handFit(poseView(it), weaponView(fixedWeapon)).ok, i, 'global')[0];
        if (pr) { poseItem = take(pr.it, 'pose', 'rotation'); noteRow(pr); weaponItem = fixedWeapon; fit = handFit(poseView(poseItem), weaponView(weaponItem)); }
        else { poseItem = pickPoseOnly(i); if (poseItem) take(poseItem, 'pose', 'rotation'); weaponItem = null; localWarn(`档案固定的兵器「${fixedWeapon.name}」没有接得住的姿势：本套改空手姿势，固定兵器不进本套（原文明写兵器时改用 postureFixed 写清持握手位）`); }
      } else {
        let best = null;
        // 有不带候选的组合就先省着配额（留给真正只有候选的槽）；再按原先的代价排序
        const zeroCand = combos.filter(c => !c.cands);
        for (const c of (zeroCand.length ? zeroCand : combos)) if (!best || c.cost < best.cost) best = c;
        if (best) { poseItem = take(best.pr.it, 'pose', 'rotation'); noteRow(best.pr); if (best.wr) { weaponItem = best.wr.it; noteRow(best.wr); fit = handFit(poseView(poseItem), weaponView(weaponItem)); } }
        else { poseItem = pickPoseOnly(i); if (poseItem) take(poseItem, 'pose', 'rotation'); localWarn('未找到手位接得住的兵器组合，本套改为空手姿势（原文明写兵器时须改写姿势手位）'); }
      }
    } else {
      poseItem = pickPoseOnly(i);
      if (poseItem) take(poseItem, 'pose', 'rotation');
      if (weaponCovered && (isCombat || opts.weapon)) localWarn(`组合件「${picks.find(p => p.item && coversOf(p.item).includes('weapon'))?.item.name || ''}」自带兵器：兵器槽不另抽，本套按空手选姿势`);
    }
    const poseV = poseItem ? poseView(poseItem) : postureV;
    const poseTxt = poseV ? `${poseV.name || ''}${poseV.zh || ''}` : '';
    const poseProp = weaponItem || propContract ? null : (poseV ? posePropOf(poseV) : null);
    if (weaponItem) { markUsed(weaponItem); if (!picks.some(p => p.id === weaponItem.id)) take(weaponItem, weaponItem.slot, 'rotation'); }
    let handContract = null;
    if (poseV) {
      handContract = posture
        ? { left: null, right: null, pose: null, weapon: weaponItem?.id || null, carry: fit.mode, weaponText: weaponItem && fit.mode === 'handsfree' ? fit.text : null, ok: !weaponItem || fit.ok, fixed: true,
          sentence: posture.hands + (weaponItem && fit.mode === 'handsfree' ? `；${weaponItem.name}${fit.text}` : '') }
        : buildHandContract(poseV, weaponView(weaponItem), fit, i % 2 === 1);
      if (weaponItem && fit.mode === 'handsfree') {
        // 免手形态：提示词里写携行短语，不写兵器条目自带的「单手握持…」原文（否则与姿势手位自相矛盾）
        carryText = fit.text;
        localWarn(`手位合同：姿势双手已占，「${weaponItem.name}」改写为免手形态（${fit.text}）——提示词只写这句，不写它的握持原文`);
      }
    }
    // 姿势自带器物时兵器槽不另抽，但兵器条目里的「结构安全句」（防双头/防穿颈/全长入画）不能跟着丢——
    // 冒烟实测只写姿势原文时画出了「一剑两个剑柄」：从兵器表里借同名词条目的形制句，提示词里仍然只有一件兵器
    if (poseProp && !weaponItem) {
      const same = weaponPoolAll.find(it => !rejectReason(it, true) && weaponPropOf(weaponView(it)) === poseProp) || weaponPoolAll.find(it => !rejectReason(it, false) && weaponPropOf(weaponView(it)) === poseProp);
      propContract = same ? { noun: poseProp, refId: same.id, name: same.name, structureZh: same.zh, structureEn: same.en, safetyNote: same.attrs?.safetyNote || null }
        : { noun: poseProp, refId: null, name: poseProp, note: '兵器表里没有同名条目：按 POSES/PLAYBOOK 兵器正向描述法手写每一端' };
      fit = { ok: true, mode: 'same' };
      if (propContract.safetyNote) localWarn(`持物安全合同：${propContract.safetyNote}`);
    }
    if (poseV) {
      // 姿势自带服饰件：只提醒、不改槽位——原文事实有这件就补进着装描写，没有就改写姿势句把这件去掉
      const attireText = attireAll().map(txt).join('；');
      const orphan = [...new Set(poseTxt.match(POSE_GARMENT) || [])].filter(w => !attireText.includes(w));
      if (orphan.length) localWarn(`姿势自带服饰件：姿势原文写了${orphan.join('、')}，但着装槽里没有同一件——原文事实有就补进着装描写，没有就改写姿势句去掉${orphan.length > 1 ? '这几件' : '这件'}（只提醒，不改槽位）`);
    }
    // 头部遮挡：全覆盖式头盔（带面甲）把脸和胡须都遮住——本套却写了胡须、或姿势要目光时，提示词必须把面甲掀起
    const fullHelm = attireAll().find(x => /全覆盖式头盔|面甲/.test(txt(x)));
    if (fullHelm && poseV) {
      const hidden = [];
      if (/胡|须/.test(bodyText) && bodyItem) hidden.push(`体型仪态「${bodyItem.name}」`);
      const hairItem = itemsOf('hair')[0];
      if (hairItem && /胡|须/.test(txt(hairItem))) hidden.push(`发式槽「${hairItem.name}」`);
      if (/目光|眼神|目视|凝视|注视|锁定|直视/.test(poseTxt)) hidden.push('姿势里的眼神');
      if (hidden.length) localWarn(`头部遮挡：主装束「${fullHelm.name}」是全覆盖式头盔（带面甲），但本套还写了${hidden.join('、')}——提示词里把面甲掀起（或写成头盔夹在臂弯），让脸、胡须与目光露出来`);
    }
    // 器物防复制：实测「手持青铜雷钵 × 腰挂青鼎」——两件青铜小器物，出图端容易画成同一种东西的两份。命中就丢弃腰饰/配饰并提醒。
    // 腰饰与随身配饰两槽都查（手杖/提灯这类手持物在新库里分在两处）
    const vesselSrc = weaponItem && VESSEL.test(weaponItem.zh || '') ? `兵器「${weaponItem.name}」` : (propContract?.refId && VESSEL.test(propContract.structureZh || '') ? `姿势自带器物的形制句「${propContract.name}」` : null);
    for (const p of [...blockPicks('waist'), ...blockPicks('accessories')]) {
      const noun = p.slot === 'accessories' ? '配饰' : '腰饰';
      const clash = vesselSrc && VESSEL.test(txt(p.item))
        ? `器物防复制：${vesselSrc}与${noun}「${p.item.name}」都是鼎/钵/瓶/炉/塔/钟类小器物（同类器物只出现一件）`
        : HANDHELD_WAIST.test(txt(p.item)) && !(freeHandsOf(poseV) >= 1 && !weaponItem && !poseProp)
          ? `手位冲突：${noun}「${p.item.name}」是手持物（手杖/提灯要占一只手），但本套没有空着的手` : null;
      if (!clash) continue;
      if (p.source === 'pin' || p.source === 'ensemble') pinIssue('reject', `${clash}——这件是钉死或成套锁定的，不替你换：整套被拒，请换掉它`);
      else if (!p.fixed) dropPick(p, `${clash}——${noun}已丢弃，提示词里不要再写${p.item.name}`);
    }

    // ---- 特效 / 配角 ----
    const el = opts.element || weaponItem?.attrs?.element || null;
    const heldType = posture ? (propContract?.noun || null) : (poseV?.held || null);
    const typeOk = it => !it.attrs?.needsType || it.attrs.needsType === (weaponItem ? weaponType(weaponView(weaponItem)) : null) || it.attrs.needsType === heldType;
    let fxItem = itemsOf('fx')[0] || null;                         // 钉死或成套锁定的特效
    if (fxItem && !typeOk(fxItem)) pinIssue('warn', `锁定的特效「${fxItem.name}」要配特定兵器（needsType=${fxItem.attrs.needsType}），本套的兵器对不上（只提醒）`);
    if (!fxItem && !occupied.has('fx') && (isCombat || opts.element || ctx.scene === 'travel_water_wind')) {
      fxItem = pickOne(poolOf('fx'), { extra: it => typeOk(it) && (!el || !it.attrs?.element || it.attrs.element === el), seedOffset: i, scope: 'global' })
        || pickOne(poolOf('fx'), { extra: typeOk, seedOffset: i + 3, scope: 'global' });
      if (fxItem) take(fxItem, 'fx', 'rotation');
    }
    if (weaponItem?.attrs?.element && fxItem?.attrs?.element && fxItem.attrs.element !== weaponItem.attrs.element) localWarn(`元素不一致：兵器「${weaponItem.name}」属 ${weaponItem.attrs.element}，特效「${fxItem.name}」属 ${fxItem.attrs.element}——以原文本意为准备用`);
    const crowdItem = itemsOf('crowd')[0] || (occupied.has('crowd') ? null : pickOne(poolOf('crowd'), { seedOffset: i, scope: 'global' }));
    if (crowdItem && !occupied.has('crowd')) take(crowdItem, 'crowd', 'rotation');
    if (weaponItem?.attrs?.safetyNote) localWarn(`兵器安全合同：${weaponItem.attrs.safetyNote}`);

    // ---- 机位 / 光影 / 孤岛留白（强绑规则＋空间域对齐）：场景推荐项排前面，但候选不够 3 套不重样时自动放宽到全表 ----
    // 视觉槽位：本轮没出现过的优先，其中场景推荐项排最前；候选不够时自然放宽到全表
    const pickVisual = (all, recIds, seed, filter = null) => {
      const rows = rankPool(all, { seedOffset: seed, scope: 'global', pre: filter }).filter(r => !filter || filter(r.it));
      if (!rows.length) return null;
      const quotaOk = withinQuota(rows);
      if (!quotaOk.length) { localWarn(`探索配额已满：${all[0]?.slot || '视觉'} 槽只剩候选积木，本套该槽留空`); return null; }
      const fresh = quotaOk.filter(r => !inFlight.has(r.it.id));
      const base = fresh.length >= MIN_FRESH ? fresh : quotaOk;
      const novelRows = base.filter(r => !usedInBatch.has(r.it.id));
      const poolRows = novelRows.length ? novelRows : base;
      const row = poolRows.find(r => recIds.includes(r.it.id)) || poolRows[0];
      whyOf.set(row.it.id, [...row.why, ...(recIds.includes(row.it.id) ? ['场景推荐项'] : [])]);
      rowUsed.set(row.it.id, row.used);
      return row.it;
    };
    const rec = key => ((key === 'vignette' ? sceneCfg.vignette : sceneCfg.recommendedDimensions?.[ctx.gender]?.[key]) || []).map(x => String(x).split('（')[0]);
    const forceTake = it => { if (it && !picks.some(p => p.id === it.id)) take(it, it.slot, 'bind'); return it; };
    // 机位文案预设了画面前缘有对手（过肩机位）时，本套得有对手类配角、或档案场景里写着对手
    // （2026-12-05 统一自测：单人独处的星空古路场面抽到了「过肩对手景机位」，清单却把「虚化对手肩背」列成硬条款）
    const hasFoe = Boolean((crowdItem && /对手|敌手|敌人|敌修|对峙/.test(txt(crowdItem))) || /对手|敌手|敌人|对峙|迎战/.test(`${ctx.sceneFixed?.action || ''}${ctx.sceneFixed?.place || ''}`));
    const camOk = it => !/半身构图/.test(txt(it)) && CAMERA_POSE_NEED.every(([need, cue]) => !need.test(txt(it)) || cue.test(poseTxt)) && (hasFoe || !/过肩|对手|敌手/.test(txt(it)));   // 留白金标机位由准入的画幅闸拦（rejectReason ⑫）
    let camera = null;
    if (occupied.has('camera')) {
      // 机位被钉死或由成套锁定：不抽，只核对前提（只提醒——选它的人已经定了）
      camera = itemsOf('camera')[0] || null;
      if (camera) {
        const unmet = CAMERA_POSE_NEED.filter(([need, cue]) => need.test(txt(camera)) && !cue.test(poseTxt)).map(([need]) => need.source);
        if (/半身构图/.test(txt(camera))) pinIssue('warn', `锁定的机位「${camera.name}」是半身构图，与全身立绘相悖`);
        if (unmet.length) pinIssue('warn', `锁定的机位「${camera.name}」写死了姿态前提（${unmet.join('、')}），本套姿势对不上`);
        if (needBackView && camera.id !== HARD_BIND.camera) pinIssue('warn', `露背剪裁的强绑规则要机位 ${HARD_BIND.camera}，锁定的却是「${camera.name}」`);
      }
    } else if (needBackView) {
      camera = forceTake(bank.byId.get(HARD_BIND.camera));
      localWarn('强绑规则生效：已选露背剪裁 → 机位自动锁定为 ca_back_34_glance（3/4 侧背回眸）');
    } else {
      // 机位文案写死了姿态前提（坐姿/凭栏/踏波/起跳/回眸/行走/转身/静立）时姿势要对得上；半身机位与全身立绘相悖，不进配方
      camera = pickVisual(poolOf('camera'), rec('cameraAngles'), i, camOk);
      if (camera) take(camera, 'camera', 'rotation');
    }
    // 薄纱必配微逆光：条目文本判据＋光影条目 attrs.binds 相吸对（attrBinds 的 tags 字段存量积木还没打，先走文本）。
    // 只看袖型、下摆、外披三槽——旧抽取器看的是 sleeves_layers 与 hems_legs 两张表（外披件是从袖组拆出来的）。新旧并行对比查出来
    // 把主装束、领口、料子也算上时，男装束配了鲛绡料子就被强绑逆光，12 个语境的光影全成了同一件
    const sheerPicks = picks.filter(p => p.item && ['sleeve', 'hem', 'outerwear'].includes(p.slot) && !/手套|gloves/i.test(effText(p)) && /透纱|蝉翼|薄纱|纱袖|纱裙|sheer|gauze/i.test(effText(p)));
    const bindLights = poolOf('light').filter(l => (l.attrs?.binds || []).some(id => picks.some(p => p.id === id)));
    // 档案写死了面容（appearance.face），或视线要看观者时，不配把人物压成剪影的光影（2026-12-05 统一自测查出：叶凡「眉目英挺、直视观者」配了「强逆光剪影」）
    const faceMatters = Boolean(typeof ctx.appearance?.face === 'string' && ctx.appearance.face.trim()) || /直视观者|直视|回眸|回望|回首|看向观者|凝望观者/.test(`${postureText}${poseTxt || ''}`);
    // 光影与场面时辰对位（用户 2026-12-05「光影要有约束不要滥用」）：档案场面写明了夜晚，就不配黄昏／夕阳这类光；
    // 写明了黄昏或白昼，就不配月光这类光。只认两边文案里都写明的时辰词，没写的照旧抽；钉死的光影也过这一条（slotRules.light）
    const sceneText = `${ctx.sceneFixed?.name || ''}${ctx.sceneFixed?.place || ''}${ctx.sceneFixed?.action || ''}`;
    const lightTimeWhy = it => {
      const t = txt(it);
      if (SCENE_NIGHT.test(sceneText) && LIGHT_DUSK.test(t)) return '场面是夜晚，不配黄昏／夕阳这类光';
      if (SCENE_DUSK_DAY.test(sceneText) && LIGHT_NIGHT.test(t)) return '场面是黄昏或白昼，不配月光这类光';
      return null;
    };
    slotRules.light = lightTimeWhy;
    const lightOk = it => !(faceMatters && /剪影/.test(txt(it))) && !lightTimeWhy(it);
    // 画幅不够大而档案写了场景：先在文案不铺暗背景的光影里挑（有场景的尽量不满幅，用户 2026-12-05）；全都不合才退回原来的挑法——是「尽量」不是硬闸
    const frameOk = it => !(!canvas.roomy && scenePresent && DARKENS_FRAME.test(txt(it)));
    // 光影文案预设了薄纱（微逆光透纱轮廓光：「薄纱衣缘被光打透…纱下肌肤」），着装里没有薄纱就不配：路由表里这件标的就是「纱衣施法」「透纱配逆光」，
    // 它的清单有两款也只在有薄纱时判得出。2026-12-05 验证图 S2 实测：白月这身没有薄纱，配了它，模型照着光影句给人物添了一层纱，把露背盖住。
    // 放开的次序：先不管铺不铺暗背景，最后才放开薄纱前提（添纱会改动着装，铺暗只是满幅）
    const sheerOk = it => sheerPicks.length > 0 || !SHEER_LIGHT.test(txt(it));
    const nm = it => it?.name || it?.id || '';
    const notYetUsed = it => !usedInCall.has(it.id);
    // 机位的条款要轮廓光时（3/4 侧背回眸机位：「轮廓光自背后勾出背部衣料剪裁与腰臀曲线」），光影优先给写了轮廓光／逆光勾边的：
    // 配漫射光时这一款判不出（2026-12-05 白月 S4 配暮色漫射光判不出，S5 配天窗月光柱就过了）。只调先后，不放宽任何准入
    const cameraWantsRim = Boolean(camera && /轮廓光/.test(`${camera.zh || ''}${(camera.check || []).join('')}`));
    const rimOk = it => /轮廓光|逆光|勾边|亮边/.test(txt(it));
    const pickLight = seed => {
      const base = it => lightOk(it) && sheerOk(it);
      // 挑的次序：① 本批没用过的里，机位要轮廓光就先挑写轮廓光的；② 本批没用过的；③ 用过了的里面写轮廓光的；④ 不铺暗背景的都行——
      // 不铺暗背景的光影里先挑本批前几套没用过的：场景推荐项里不铺暗的常常只剩一两件（白月的宗门场景只剩「暮色清润自然漫射光」），
      // 照「推荐项排最前」套套都会撞它——防几千张同质化是硬约束。推荐项用完了才轮到不铺暗、场景也合得来的其他件，都用过才重复
      const prefs = [];
      if (cameraWantsRim) prefs.push(it => rimOk(it) && notYetUsed(it));
      prefs.push(notYetUsed);
      if (cameraWantsRim) prefs.push(rimOk);
      prefs.push(() => true);
      for (const pref of prefs) {
        const hit = pickVisual(poolOf('light'), rec('lighting'), seed, it => base(it) && frameOk(it) && pref(it));
        if (hit) return hit;
      }
      const second = pickVisual(poolOf('light'), rec('lighting'), seed, base);
      if (second) { localWarn(`画幅不够大且有场景，但本书这个场景能用的光影都会把背景铺暗（${nm(second)}：文案带「${(txt(second).match(DARKENS_FRAME) || [''])[0]}」），只好配它——这张多半满幅`); return second; }
      const fallback = pickVisual(poolOf('light'), rec('lighting'), seed, lightOk);
      if (fallback) localWarn(`着装里没有薄纱，但这个场景能配的光影只剩文案预设了薄纱的「${nm(fallback)}」，只好配它——提示词会写到薄纱，模型可能给人物添纱`);
      return fallback;
    };
    let lighting = itemsOf('light')[0] || null;                    // 钉死或由成套锁定的光影；指定留空时不抽
    if (lighting && !frameOk(lighting)) localWarn(`钉死的光影「${nm(lighting)}」文案会把背景铺暗（${(txt(lighting).match(DARKENS_FRAME) || [''])[0]}）：画幅不够大且有场景，这张多半满幅——有场景的尽量不满幅`);
    if (lighting && !sheerOk(lighting)) localWarn(`钉死的光影「${nm(lighting)}」文案预设了薄纱，着装里没有薄纱——提示词会写到薄纱，模型可能给人物添纱`);
    if (lighting && cameraWantsRim && !rimOk(lighting)) localWarn(`钉死的光影「${nm(lighting)}」不带轮廓光，机位「${camera?.name || ''}」的条款要轮廓光——机位的「轮廓光」款多半判不出`);
    if (!lighting && !occupied.has('light')) {
      if (sheerPicks.length || bindLights.length) {
        lighting = forceTake(bank.byId.get(HARD_BIND.light)) || pickLight(i);
        localWarn(`材质联动生效：已选${sheerPicks.length ? '薄纱层次' : bindLights[0].attrs.binds.filter(id => picks.some(p => p.id === id)).join('、')} → 光影自动优先配 ${lighting?.id || HARD_BIND.light}（微逆光透纱轮廓光）`);
      } else {
        lighting = pickLight(i);
        if (lighting) {
          take(lighting, 'light', 'rotation');
          const skipped = (rec('lighting').length ? rec('lighting') : []).map(id => bank.byId.get(id)).filter(it => it && it.id !== lighting.id && !frameOk(it) && lightOk(it) && !rejectReason(it, true));
          if (!canvas.roomy && scenePresent && skipped.length) localWarn(`画幅不够大且有场景：场景推荐的光影「${skipped.map(nm).join('、')}」文案会把背景铺暗，先配了不铺暗的「${nm(lighting)}」——有场景的尽量不满幅`);
          const sheerSkipped = sheerPicks.length ? [] : (rec('lighting').length ? rec('lighting') : []).map(id => bank.byId.get(id)).filter(it => it && it.id !== lighting.id && !sheerOk(it) && lightOk(it) && !rejectReason(it, true));
          if (sheerSkipped.length) localWarn(`着装里没有薄纱：场景推荐的光影「${sheerSkipped.map(nm).join('、')}」文案预设了薄纱，没配`);
          if (cameraWantsRim) {
            if (rimOk(lighting)) localWarn(`机位「${camera.name}」的条款要轮廓光：光影优先配了写轮廓光的「${nm(lighting)}」`);
            else {
              // 防同质化排在前面：写轮廓光的那几件本批前面用过了，这套才配别的（白月这个语境写轮廓光又合格的只有一件）
              const rims = poolOf('light').filter(it => lightOk(it) && sheerOk(it) && rimOk(it) && !rejectReason(it, true));
              localWarn(rims.length
                ? `机位「${camera.name}」的条款要轮廓光，写轮廓光的「${rims.map(nm).join('、')}」本批前面已用过，这套配了「${nm(lighting)}」——机位的「轮廓光」款可能判不出`
                : `机位「${camera.name}」的条款要轮廓光，但这个场景能配的光影里没有写轮廓光的——机位的「轮廓光」款多半判不出`);
            }
          }
        }
      }
    }
    // ---- 留白（画幅闸）：画幅够大时照旧——留白金标是固定项、每张必带，不参与「孤岛留白小景」槽的轮换（否则小景槽会把金标自己再抽一遍）；
    // 画幅不够大时金标句不带、小景槽整槽不抽（准入已拦，钉死的也会在钉死那一步被拒），这里只管别报「只写金标句」这类留白的提醒 ----
    const isGoldMargin = it => !GOLD_MARGIN.has(it.id);
    const airborne = Boolean(poseV) && AIRBORNE_POSE.test(poseTxt) && !GROUNDED_CUE.test(poseTxt);
    const airFooting = airborne && AIR_FOOTING.test(poseTxt);
    const vigOk = it => isGoldMargin(it) && (!airborne || (airFooting && !GROUND_VIG.test(txt(it))));
    let vignette = canvas.roomy ? (itemsOf('vignette')[0] || null) : null;   // 钉死或由成套锁定的留白小景
    if (vignette) {
      if (!isGoldMargin(vignette)) pinIssue('warn', `锁定的「${vignette.name}」是留白金标：金标是每图必带的固定项，不该占孤岛留白小景槽`);
      else if (airborne && !(airFooting && !GROUND_VIG.test(txt(vignette)))) pinIssue('warn', `锁定的留白小景「${vignette.name}」与空中姿势相抵：空中姿势脚下不画地面小景`);
      if (!isEnvCompatible(crowdItem, vignette)) pinIssue('warn', `锁定的留白小景「${vignette.name}」与配角「${crowdItem.name}」的空间环境域对不上`);
    } else if (canvas.roomy && !occupied.has('vignette')) {
      vignette = pickVisual(poolOf('vignette'), rec('vignette'), i, it => vigOk(it) && isEnvCompatible(crowdItem, it));
      if (!vignette && !airborne) vignette = pickVisual(poolOf('vignette'), rec('vignette'), i + 7, vigOk);
      if (vignette) take(vignette, 'vignette', 'rotation');
    }
    if (!canvas.roomy && pinEmpty.has('vignette')) localWarn('画幅不够大：留白小景槽整槽不抽，不必再指定留空');
    if (canvas.roomy && !vignette && !airborne && pinEmpty.has('vignette')) localWarn('留白小景按指定留空：提示词只写留白金标句');
    if (airborne && !vignette) localWarn(!canvas.roomy
      ? '空中姿势（跳跃/俯冲/凌空击技）脚下不画任何立足物'
      : airFooting
        ? '空中姿势脚下不画地面小景，只留纸面留白：本书没有可用的云朵立足点，孤岛留白槽留空，提示词只写留白金标句'
        : '空中姿势（跳跃/俯冲/凌空击技）脚下不画任何立足物，只留纸面留白：孤岛留白槽留空，提示词只写留白金标句，人物悬在纸面留白之中');
    const marginGuard = canvas.roomy ? (bank.byId.get(MARGIN_GUARD[channel]) || null) : null;
    if (canvas.roomy && !marginGuard) localRefuse('marginGuard', `库里找不到本书通道的留白金标 ${MARGIN_GUARD[channel]}`);
    if (canvas.roomy && /高空|浮云|云隙|乌云|天光/.test(`${txt(crowdItem)}${txt(lighting)}`)) {
      localWarn(channel === 'ink'
        ? '顶部留白护栏：含高空/云隙元素，写词须声明「云墨与天光仅收束于画面中上部孤岛云带，顶边与四角保持大片纯白生宣留白」'
        : '顶部留白护栏：含高空/云隙元素，写词须声明「云线与天光仅收束于画面中上部一小片，顶边与四角保持大片纸面本色留白」');
    }
    if (mainFamily === 'martial') localWarn('流派锁生效（martial）：提示词里不要出现「长内袍」三个字——连「不出现长内袍」这种否定句也别写（冒烟实测否定句照样画出甲下长袍）；正向写「腰胯以下依次是短甲裙、护胫、战靴，甲面直接接到靴筒」');

    // ---- 成套后的配方级闸 ----
    // 场景件与档案场景对不对得上：轮换出来的配角/留白/特效/光影原文里写死了地点（灵舟、大殿、渡口…），档案场景却是另一处
    for (const slot of SCENE_FIT_SLOTS) for (const p of blockPicks(slot)) {
      const words = locMisfit(p.item);
      if (words.length && (!p.fixed || p.source === 'pin' || p.source === 'ensemble')) localWarn(`场景件可能对不上：${slot}「${p.item.name}」写到了${words.join('、')}，档案场景是「${ctx.sceneFixed?.name || ''}${ctx.sceneFixed?.place || ''}」——写词时换成贴合的场景件`);
    }
    const live = () => picks.filter(p => p.kind === 'block' ? p.item && p.item.status !== 'suspect' && p.item.status !== 'retired' : true);
    const textOf = p => (p.kind === 'text' ? p.text.zh : p.id === weaponItem?.id && carryText ? carryText : (p.text?.zh || `${p.item.name || ''} ${p.item.zh || ''}`));
    const allText = () => live().map(textOf).join('；') + '；' + (handContract?.sentence || '') + '；' + poseTxt;
    const T = allText();
    for (const g of evalGlobalConflicts(compat.globalConflicts, T, ctx, live(), minor)) {
      if (g.level === 'reject') localRefuse(g.id, g.message); else localWarn(g.message);
    }
    if (banned.length) {
      const hit = banned.filter(w => T.includes(w));
      if (hit.length) {
        const culprits = live().filter(p => banned.some(w => textOf(p).includes(w))).map(p => p.item ? `${p.item.name}（${p.id}）` : `固定句「${p.text.zh}」`);
        localRefuse('book_ban', `命中本书 design-lock 禁用词：${hit.join('、')}${culprits.length ? `，出自 ${culprits.join('、')}` : '（出自手位合同句或姿势原文）'}`);
      }
    }
    // gc_cross_book_motif：专属纹样只许出现在自己的书
    for (const m of motifItems) if (!(m.facets?.books || []).some(b => b === ctx.book || String(b).startsWith('shared_'))) localRefuse('gc_cross_book_motif', `纹样「${m.name}」不属于本书（${(m.facets?.books || []).join('/')}）`);
    // 境界服色（只对玄鉴仙族开，对不上只提醒）
    if (ctx.realmGate && idn.realm?.value) {
      const rule = (bank.routing.realmDressGate?.colorRules || []).find(r => r.book === ctx.book && (r.patterns || []).some(p => String(idn.realm.value).includes(p)));
      if (rule) {
        const mainCloth = [...picks.filter(p => p.slot === 'garment' || p.slot === 'outerwear'), ...picks.filter(p => p.item && p.slot !== 'garment' && coversOf(p.item).includes('garment'))].map(p => p.text?.zh || txt(p.item) || '').join('；');   // 外披、主装束是档案固定句（text）时也要算进去；占了主装束槽的组合件也算
        if (!rule.colors.some(c => mainCloth.includes(c))) localWarn(`境界服色核对：${idn.realm.value} 按书目应着${rule.colors.join('/')}色（${rule.basis}），主装束「${mainItem?.name || '—'}」里没有——原文另有明写就照原文，否则请复核`);
      }
    }
    // 贵族与帝王基本华丽度（只提醒不拦）
    if (motifRank !== null && motifRank >= 2) {
      const splendid = itemsOf('fabric').some(f => (TIER_RANK[f.attrs?.minStatusTier] ?? 0) >= 2) || motifItems.some(m => ['power_reserved', 'sect_identity'].includes(m.attrs?.meaningClass));
      if (!splendid) localWarn('华丽度提醒：人物身份档是贵族及以上，整套没有任何高档料子（noble 起）与制度符号类纹样——常服素大典盛可以，确认是有意为之');
    }
    // 寓意错位（只提醒）：僧道角色配富贵吉祥主纹、文清角色配权力专用纹
    for (const m of motifItems) {
      const mc = m.attrs?.meaningClass;
      if (mc === 'auspice_wealth' && /僧|佛|禅|道/.test(factStr)) localWarn(`寓意错位：僧道角色配了富贵吉祥类纹样「${m.name}」`);
      if (mc === 'power_reserved' && /文修|文官|文清|书生|学者/.test(factStr)) localWarn(`寓意错位：文清角色配了权力专用纹样「${m.name}」`);
    }
    // 同套保暖差
    const warmths = live().filter(p => p.item && Number.isInteger(p.item.attrs?.warmth)).map(p => p.item.attrs.warmth);
    if (warmths.length > 1 && Math.max(...warmths) - Math.min(...warmths) > (compat.warmthWindows?.maxWarmthSpreadInOutfit ?? 2)) localWarn(`保暖差提醒：同套各件 warmth 相差 ${Math.max(...warmths) - Math.min(...warmths)}，超过上限 ${compat.warmthWindows?.maxWarmthSpreadInOutfit ?? 2}（薄纱配冬靴之类）`);

    // ---- 锁定项复核：钉死或成套锁定的件，轮换时本来会被各槽的搭配条件滤掉，这里用同一批条件（slotRules）逐件再过一遍。
    // 复核时把它自己从套里暂时摘出来评（否则「着装里已带鞋靴」这类条件会被它自己触发）；过不了就拒——选它的人得换 ----
    for (const p of [...picks]) {
      if (!p.item || (p.source !== 'pin' && p.source !== 'ensemble')) continue;
      const rule = slotRules[p.slot];
      if (!rule) continue;
      const at = picks.indexOf(p);
      picks.splice(at, 1);
      const why = rule(p.item);
      picks.splice(at, 0, p);
      if (why) pinIssue('reject', `锁定的「${p.item.name}」过不了 ${p.slot} 槽的搭配条件：${why}`);
    }

    // ---- 如实自检：逐项列出查了什么、过没过 ----
    const textConflicts = lintRecipeText(T, compat.textConflictPairs);
    const checks = [];
    const check = (name, ok, detail) => checks.push({ name, ok: Boolean(ok), detail: detail || '' });
    check('手位合同', !weaponItem || fit.ok, weaponItem ? `${poseV?.name || '档案固定姿势'}×${weaponItem.name}（${fit.mode}）` : (poseProp || propContract ? `${poseV?.name || '档案固定姿势'}（姿势自带「${poseProp || propContract.noun}」，兵器槽不另抽）` : '空手'));
    check('流派一致', ['neckline', 'sleeve', 'hem', 'outerwear'].every(s => itemsOf(s).every(x => famOk(x))), mainFamily);
    check('身份词条', live().filter(p => p.item && !p.fixed).every(p => identityAllowed(p.item)), live().filter(p => p.item?.attrs?.identity?.length).map(p => p.item.name).join('、') || '无');
    const feetItems = [...attireAll(), ...itemsOf('footwear'), ...itemsOf('accessories')];
    check('足部合一', !(feetItems.some(isBarefoot) && feetItems.some(hasBootOrShoe)), feetItems.filter(isBarefoot).map(x => x.name).join('、') || '—');
    check('袖型兼容', !(poseV?.needsSleeves && sleeveBare), poseV?.needsSleeves ? '姿势依赖宽袖' : '—');
    check('文本互斥', !textConflicts.some(c => c.severity === 'error'), `${textConflicts.length} 条命中`);
    const candidateN = live().filter(p => p.item && p.item.status === 'candidate').length;
    const quotaN = candidateQuota;
    check('探索配额', candidateN <= quotaN, `${candidateN} 件候选`);
    // 轮换侧的硬闸在 pickOne 里；这里是事后复核——档案里固定了两件候选积木也会在这里被拒
    if (candidateN > quotaN) localRefuse('exploration_quota', `E: exploration quota：本套含 ${candidateN} 件候选积木，超过每图上限 ${quotaN}（${live().filter(p => p.item && p.item.status === 'candidate').map(p => p.id).join('、')}）`);
    const idsNow = live().filter(p => p.item).map(p => p.id);
    check('同件不重复', idsNow.every(id => ![...(twins.get(id) || [])].some(t => idsNow.includes(t))), '');
    // 组合件占槽：它 covers 列出的衣饰槽里不能还有别的轮换件（档案同时固定的两件都保留，不算撞）
    const coverClash = [];
    for (const c of live()) if (c.item) for (const s of coversOf(c.item)) {
      if (s === c.slot || s === 'weapon') continue;
      for (const p of blockPicks(s)) if (p !== c && !(p.fixed && c.fixed)) coverClash.push(`${c.item.name}×${p.item.name}（${s}）`);
    }
    const compositesNow = live().filter(p => p.item && coversOf(p.item).length);
    check('组合件占槽', !coverClash.length, coverClash.join('、') || (compositesNow.length ? compositesNow.map(p => `${p.item.name}：${coversOf(p.item).join('、')}`).join('；') : '无组合件'));
    if (strategy === 'pair_scoring') {
      // 方式 4 的两道硬闸（compatibility.pairScoring.hardGates）：同槽位一件、衣饰两两场合差 <3。轮换侧已在 pickOne 里滤过，这里是事后复核。
      // 同槽位只管轮换出来的件：原文写死的固定项一个槽可以有几件（腰束玉带又腰悬剑），那是事实不是搭配
      const perSlot = {};
      for (const p of live()) if (p.item && !p.fixed) perSlot[p.slot] = (perSlot[p.slot] || 0) + 1;
      const dupSlots = Object.keys(perSlot).filter(s => perSlot[s] > 1);
      const attireNow = live().filter(p => p.item && OCCASION_SLOTS.includes(p.slot)).map(p => p.item);
      const clash = [];
      for (let a = 0; a < attireNow.length; a++) for (let b = a + 1; b < attireNow.length; b++) if (occasionGap(attireNow[a], attireNow[b]) >= OCCASION_GAP) clash.push(`${attireNow[a].name}×${attireNow[b].name}`);
      check('同槽位一件', !dupSlots.length, dupSlots.join('、') || '—');
      check('场合差', !clash.length, clash.join('、') || '—');
      if (dupSlots.length) localRefuse('same_slot', `同槽位硬闸：${dupSlots.map(s => `${s} 槽有 ${perSlot[s]} 件`).join('、')}——同一套里一个槽位只放一件`);
      if (clash.length) localRefuse('occasion_gap', `场合差硬闸：${clash.join('、')} 的场合差 ≥${OCCASION_GAP}`);
      if (compat.pairScoring?.weights) notes.push('成对打分的权重已有值，但两两打分这一步还没实现（这一步只跑两道硬闸）');
    }
    const failed = checks.filter(c => !c.ok);
    for (const c of textConflicts) localWarn(`文本互斥（${c.severity}）${c.id}：${c.message}`);

    const slots = {};
    for (const p of live()) {
      (slots[p.slot] = slots[p.slot] || []).push(p.kind === 'text'
        ? { kind: 'text', text: p.text, fixed: true, confidence: p.confidence ?? null }
        : { kind: 'block', id: p.id, rev: p.rev, status: p.item.status, source: p.source, fixed: Boolean(p.fixed), confidence: p.confidence ?? null, ...(p.text ? { text: p.text } : {}) });
      if (p.kind === 'text') slots[p.slot][slots[p.slot].length - 1].source = p.source;
    }
    for (const p of live()) if (p.item) { usedInCall.add(p.id); for (const t of twins.get(p.id) || []) usedInCall.add(t); }   // 记下本套选过的件，后面的候选避开
    recipes.push({
      index: i + 1, strategy, styleFamily: mainFamily, focusAnchor: focusAnchor || 'silhouette_only',
      canvas: canvas.label, roomy: canvas.roomy,
      slots,
      items: live().filter(p => p.kind === 'block').map(p => ({ kind: 'block', id: p.id, rev: p.rev })),
      pose: poseItem ? { id: poseItem.id, fixed: false } : posture ? { id: null, fixed: true } : null,
      weapon: weaponItem ? { id: weaponItem.id, carryText } : null,
      propContract, handContract,
      visual: { camera: camera?.id || null, lighting: lighting?.id || null, vignette: vignette?.id || null, marginGuard: marginGuard?.id || null },
      textConflicts, checks, selfCheck: { passed: checks.length - failed.length, total: checks.length, failed: failed.map(c => c.name) },
      warnings: rw,
      usage: live().filter(p => p.item).map(p => ({ id: p.id, used: rowUsed.has(p.id) ? rowUsed.get(p.id) : rawUsedOf(p.item, ['pose', 'fx', 'crowd', 'camera', 'light', 'vignette'].includes(p.slot) ? 'global' : 'book') })),
      strategyUsed: ens || !ENSEMBLE_STRATEGY[strategy] ? strategy : 'rotation',   // 成套用不上、退回轮换时如实记
      ensemble: ens ? { id: ens.id, type: ens.type, status: effectiveStatus(bank, ens) } : null,
      candidate: strategy === 'stylist_loop' ? i + 1 : null,        // 方式 6：这是给造型师挑的第几套
      pinned: Object.keys(pin).filter(s => picks.some(p => p.slot === s && p.source === 'pin')),
      pinEmpty: [...pinEmpty], pinIssues, dropped: droppedPicks,
      reasons: [                                                     // 统一输出 outfit.reasons：每件为什么在这套里
        ...(ens ? [{ slot: null, id: ens.id, source: 'ensemble', why: [`以成套「${ens.id}」为骨架（整套 ${effectiveStatus(bank, ens)}）`, `出处：${ens.provenance?.channel === 'original' ? '原文写明' : '过审作品'}·${ens.provenance?.source || '未写'}`] }] : []),
        ...live().filter(p => p.kind === 'block').map(p => ({ slot: p.slot, id: p.id, source: p.source, why: ['rotation', 'bind'].includes(p.source) && whyOf.has(p.id) ? whyOf.get(p.id) : WHY_OF[p.source](p) })),
      ],
    });
  }
  out.ok = errors.length === 0;
  return out;
}
// 非轮换来源的理由
const WHY_OF = {
  sheet: p => [p.confidence === 'stated' ? '原文写死的固定项' : '按档案推定固定的项'],
  appearance: () => ['档案外貌写死的句子'],
  pin: () => ['人工指定（钉死，不轮换）'],
  ensemble: p => [`成套「${p.ensemble}」的成员`],
  bind: () => ['强绑规则'],
  rotation: () => [],
};

// 统一输出（设计稿 5.2）：一套配方 → outfit { strategy, slots: { 槽位: [{ kind, id, rev } | { kind: 'text', text }] }, reasons, warnings }
export function outfitOf(recipe) {
  const slots = {};
  for (const [slot, list] of Object.entries(recipe?.slots || {})) {
    for (const x of list || []) (slots[slot] ||= []).push(x.kind === 'text' ? { kind: 'text', text: x.text } : { kind: 'block', id: x.id, rev: x.rev });
  }
  return { strategy: recipe?.strategy || null, slots, reasons: recipe?.reasons || [], warnings: recipe?.warnings || [] };
}

// 校验一套 outfit（设计稿方式 6「造型师在环」的校验器）：造型师从引擎给的 N 套里挑一套、或在其基础上改写（只能在给它的积木里换），
// 把改写后的 outfit 交回来，这里把它钉死（pin）重新过一遍引擎的全部闸——结构合规、只用准入内的积木、手位合同、探索配额、同件不重复…
// 退出语义：ok 为 true 才能拿去写词；不过带理由（errors），让造型师重试一次；再不过就丢弃并留痕（dropped）。
// outfit＝{ slots: { 槽位: [{ kind:'block', id, rev } | { kind:'text', text:{ zh } }] } }（outfitOf 的形状；没列的槽位照常轮换，要留空写进 outfit.leaveEmpty）
export function validateOutfit(bank, sheet, outfit, opts = {}) {
  const errors = [], warnings = [];
  const bad = m => errors.push(`E: ${m}`);
  if (!outfit || typeof outfit !== 'object' || !outfit.slots || typeof outfit.slots !== 'object' || Array.isArray(outfit.slots)) {
    return { ok: false, errors: ['E: outfit 要写成 { slots: { 槽位: [{ kind, id, rev }] } }（outfitOf 的形状）'], warnings, recipe: null };
  }
  const pin = {}, pinEmpty = [], expectFixed = [];                  // expectFixed：outfit 里带着的档案固定项，引擎会自己加回去，事后核对在不在
  let n = 0;
  for (const slot of Array.isArray(outfit.leaveEmpty) ? outfit.leaveEmpty : []) pinEmpty.push(slot);
  const sheetFixed = new Set((Array.isArray(sheet?.attireFixed) ? sheet.attireFixed : []).filter(f => f?.blockId).map(f => `${f.slot}=${f.blockId}`));
  for (const [slot, list] of Object.entries(outfit.slots)) {
    if (!Array.isArray(list)) { bad(`${slot} 槽要写成数组（outfitOf 的形状：每槽一个列表）`); continue; }
    for (const x of list) {
      if (!x || typeof x !== 'object') { bad(`${slot} 槽里有一项不是对象`); continue; }
      if (x.kind === 'text') {
        if (typeof x.text?.zh !== 'string' || !/[\u4e00-\u9fff]/.test(x.text.zh)) bad(`${slot} 槽的文本项要写成 { kind: 'text', text: { zh: '中文短语' } }`);
        continue;
      }
      if (x.kind !== 'block' || typeof x.id !== 'string') { bad(`${slot} 槽里的项 kind 要是 block 或 text（${JSON.stringify(x).slice(0, 60)}）`); continue; }
      n++;
      if (sheetFixed.has(`${slot}=${x.id}`)) { expectFixed.push(`${slot}=${x.id}`); continue; }   // 档案固定项：引擎自己加，不占「一个槽一件」的名额
      if (pin[slot]) bad(`${slot} 槽放了两件积木（${pin[slot]}、${x.id}）——同一套里一个槽位只放一件轮换的，原文写死的固定项除外`);
      else pin[slot] = x.id;
      if (Number.isInteger(x.rev) && bank.byId.get(x.id)?.rev !== x.rev) warnings.push(`⚠ ${slot}=${x.id} 记的是 rev ${x.rev}，积木库现在是 rev ${bank.byId.get(x.id)?.rev}——按现在的版本过闸`);
    }
  }
  if (!n && !pinEmpty.length) bad('outfit 里既没有积木也没有留空的槽位');
  const r = composeRecipe(bank, sheet, { ...opts, strategy: 'rotation', count: 1, pin, pinEmpty, usageEmpty: opts.usageEmpty ?? true, coverageOnly: false });
  if (!r.context || !r.recipes[0]) { errors.push(...r.errors.filter(e => !errors.includes(e))); return { ok: false, errors, warnings, checks: [], selfCheck: null, context: r.context, recipe: null, outfit: null }; }
  const rc = r.recipes[0];
  for (const e of r.errors) if (!/^locked(#\d+)?：/.test(e) && !errors.includes(e)) errors.push(e);   // locked：开头的是锁定项的问题，下面按 pinIssues 带原文报
  for (const w of r.warnings) if (!warnings.includes(w)) warnings.push(w);   // 引擎的提醒全带上（含这一套的：槽位过薄、场景件对不上、文本互斥…）
  // 钉死的积木必须还在最终配方里：被闸丢弃的、钉不进去的都算不过
  for (const [slot, id] of Object.entries(pin)) {
    if (rc.slots[slot]?.some(x => x.kind === 'block' && x.id === id)) continue;
    const drop = rc.dropped.find(d => d.id === id);
    const issue = rc.pinIssues.find(x => x.message.includes(id));
    bad(`${slot}=${id} 没能留在配方里：${drop ? drop.why : issue ? issue.message : '被闸丢弃或钉不进去'}`);
  }
  for (const k of expectFixed) {
    const [slot, id] = k.split('=');
    if (!(rc.slots[slot] || []).some(x => x.kind === 'block' && x.id === id)) bad(`${k} 是档案固定项，却没能留在配方里（被闸丢弃或已停用）`);
  }
  for (const k of sheetFixed) if (!expectFixed.includes(k)) warnings.push(`⚠ ${k} 是档案固定项，outfit 里没有带：引擎已按档案补回`);
  for (const p of rc.pinIssues) {                                    // 锁定项过闸的问题按级别归类（同一句引擎已作为提醒带出的不重复）
    if (p.level === 'reject') { if (!errors.some(e => e.includes(p.message))) errors.push(`E: ${p.message}`); }
    else if (!warnings.some(w => w.includes(p.message))) warnings.push(`⚠ ${p.message}`);
  }
  // 原文写死的固定项不能被造型师拿掉（推定的可以，只提醒）
  for (const f of r.context.attireFixed || []) {
    if (f.confidence !== 'stated' || !f.blockId) continue;
    if (!(rc.slots[f.slot] || []).some(x => x.kind === 'block' && x.id === f.blockId)) bad(`原文写死的 ${f.slot}=${f.blockId} 不在 outfit 里——原文事实不能拿掉`);
  }
  if (r.context.postureFixed && pin.pose) bad('档案固定了姿势（postureFixed），outfit 不能再给姿势槽换姿势');
  for (const p of rc.dropped) if (!errors.some(e => e.includes(p.id))) warnings.push(`⚠ ${p.slot}=${p.id} 被闸丢弃：${p.why}`);
  return { ok: errors.length === 0, errors, warnings, checks: rc.checks, selfCheck: rc.selfCheck, context: r.context, recipe: rc, outfit: outfitOf(rc) };
}
