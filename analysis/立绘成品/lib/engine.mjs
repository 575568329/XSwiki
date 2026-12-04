// 引擎（迁移步 3，设计稿第五、六节；身份闸按 docs/服饰纹理与身份-资料汇集-20261204.md 6.5）：读人物档案出配方。
// 纯函数：不读盘、不用随机数，同一输入同一输出（「随机感」只来自 stableHash 的确定性抖动）。用量统计由 lib/usage.mjs 读好传进来。
// 与旧 pick-recipe.mjs 的关系：语义平移——手位合同四级判定、least-used 轮换、世界观三层闸、批内去重、机位前提闸、
// 空中姿势×地面小景闸照旧；数据源换成新库的结构化字段与 sheet.json。旧脚本一行不动（第五步切换前并行）。
// 本步新增：固定项来自档案、槽位按 scenes 打标硬过滤、身份档闸、通用纹样三限制、零描写不配积木、同件拆条不重复抽、探索配额硬闸。
import { foldScenes, expandExtends } from './bank.mjs';
import { sheetContext, validateSheet } from './sheet.mjs';

export const STRATEGIES = ['rotation', 'context_first', 'ensemble_first', 'formula', 'stylist_loop', 'pair_scoring'];
const IMPLEMENTED = new Set(['rotation', 'context_first']);      // 其余四种第四步接入
const EASTERN_WORLD_TAGS = ['eastern_xianxia', 'eastern_wuxia', 'eastern_imperial', 'eastern_tribal'];
const WESTERN_FAMILIES = new Set(['western_combat', 'western_formal']);
const COMBAT_SCENES = new Set(['battle_melee', 'battle_spell', 'battle_aerial', 'standoff', 'western_combat']);
const MIN_FRESH = 4;                       // 批内硬去重的安全余量：剔除在途已用后至少剩 4 个候选才硬剔除
const THIN_POOL = 3;                       // 槽位过薄线：严格池不足 3 条就放宽场景过滤（与覆盖度报告的 ✗ 线一致）
const TIER = { T0: 0, T1: 1, T2: 2, T3: 3 };
const LEVEL_TIER = ['T0', 'T1', 'T2', 'T3'];
// 留白金标二选一（按垫图通道，固定项，不参与轮换）；露背→机位、薄纱→光影两条硬绑
export const MARGIN_GUARD = { ink: 'vm_xuanpaper_pure_margin', pen: 'vm_parchment_blank_margin' };
export const HARD_BIND = { camera: 'ca_back_34_glance', light: 'ls_backlight_sheer' };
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
const foldsTo = (values, canonical, aliases) => [...new Set((values || []).flatMap(v => canonical.includes(v) ? [v] : [].concat(aliases[v] || [])))];
// 双向子串放行（不是相等匹配）：「白发」要能放行「银白发」类词条
const factMatch = (word, facts) => facts.some(f => word.includes(f) || f.includes(word));

// 同件拆条：六项属性（warmth/formality/layer/season/exposure/figure）相同，且名字相同或互为包含（「脚环铜铃赤足」与「脚环铜铃」）的两条
// 视为一件（设计稿「挂账事项的处置」第 3 条，共 5 对鞋履）。性别、书目、世界、场景取并集——等于旧库里两条并存时的实际可用范围；
// 同一套配方里不重复抽
export function buildTwins(bank) {
  const SIX = ['warmth', 'formality', 'layer', 'season', 'exposure', 'figure'];
  const key = it => JSON.stringify(SIX.map(k => k === 'season' ? [...(it.attrs?.season || [])].sort() : it.attrs?.[k] ?? null));
  const groups = new Map();
  for (const it of bank.byId.values()) {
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
    else if (g.id === 'gc_doupao_generic_banned' && (g.books || []).includes(ctx.book) && words(w.anyOf).length) out.push({ id: g.id, level: 'reject', message: `${g.id}：命中本书禁用词 ${words(w.anyOf).join('、')}——${g.resolution}` });
    else if (g.type === 'style_ban' && g.id !== 'gc_luminaire_word_ban' && words(w.anyOf).length) out.push({ id: g.id, level: 'warn', message: `${g.id}：命中「${words(w.anyOf).join('、')}」——${g.resolution}` });
    else if (g.id === 'gc_luminaire_word_ban') {
      // 唯一例外：诡秘之主/神秘学面板的 ls_gaswarm_sourceonly 原文授权句
      const exempt = ['guimizhizhu', 'wojiazaileshenmixuemianban'].includes(ctx.book) ? picks.filter(p => p.id !== 'ls_gaswarm_sourceonly').map(p => p.item ? txt(p.item) : p.text?.zh || '').join('；') : text;
      if (words(w.anyOf, exempt).length) out.push({ id: g.id, level: 'warn', message: `${g.id}：命中「${words(w.anyOf, exempt).join('、')}」——${g.resolution}` });
    }
  }
  return out;
}

// 出配方。入参：bank＝loadBank()；sheet＝档案对象；opts 见下。返回 { ok, errors, warnings, notes, gates, context, recipes, coverage }。
//   opts.strategy   六种搭配方式之一（第四步接入其余四种）      opts.scene／opts.stage   覆盖档案的场景／阶段
//   opts.count      候选套数 1–6（默认 1；各套槽位 seedOffset 错开，天然岔开）
//   opts.usage      { exact, global, probe: Map<id,次数>, inFlight: Set<id>, inFlightRecipes: Map<人物, [id]> }（lib/usage.mjs）
//   opts.usageEmpty 不读用量（测试与对账用）                     opts.full  精简档关闭（发饰印记照抽）
//   opts.weapon／opts.element／opts.facts／opts.exclude   与旧抽取器同名参数同义
//   opts.bannedWords 本书 design-lock 的禁用词（提前拦在配方层）
export function composeRecipe(bank, sheet, opts = {}) {
  const out = { ok: false, errors: [], warnings: [], notes: [], gates: [], context: null, recipes: [], coverage: [] };
  const { errors, warnings, notes, gates } = out;
  const recipes = out.recipes;
  const soft = (gate, m) => { gates.push({ gate, level: 'warn', message: m }); warnings.push(m); };
  const refuse = (gate, m) => { gates.push({ gate, level: 'reject', message: m }); errors.push(`${gate}：${m}`); };

  const strategy = opts.strategy || 'rotation';
  if (!STRATEGIES.includes(strategy)) { errors.push(`E: 未知搭配方式 ${strategy}（可选：${STRATEGIES.join(' / ')}）`); return out; }
  if (!IMPLEMENTED.has(strategy)) { errors.push(`E: 搭配方式 ${strategy} 在第四步接入，现在只有 ${[...IMPLEMENTED].join(' / ')}`); return out; }
  const checked = validateSheet(sheet, { schema: bank.sheetSchema, facets: bank.facets, bank, bid: sheet?.book, cid: sheet?.id });
  if (checked.errors.length) { errors.push(...checked.errors.map(e => `E: 档案不合规：${e}`)); return out; }
  warnings.push(...checked.warnings.map(w => `档案：${w}`));
  const ctx = sheetContext(sheet, { bank, routing: bank.routing, scene: opts.scene, stage: opts.stage });
  out.context = ctx;
  warnings.push(...ctx.warnings);
  if (!ctx.scene) { errors.push('E: 档案没有可用场景：sceneFixed 缺 sceneKey 或用了词表外的键；也可用 --scene 指定'); return out; }
  if (!ctx.world) { errors.push(`E: routing.bookWorlds.books 里没有这本书：${ctx.book}`); return out; }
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
  const count = Math.max(1, Math.min(Number(opts.count || 1) || 1, 6));
  const exclude = new Set(Array.isArray(opts.exclude) ? opts.exclude : []);
  const emptyUsage = () => ({ exact: new Map(), global: new Map(), probe: new Map(), inFlight: new Set(), inFlightRecipes: new Map() });
  const usage = opts.usageEmpty || !opts.usage ? emptyUsage() : opts.usage;
  const twins = buildTwins(bank);
  const channel = CHANNEL_OF_STYLE[ctx.styleRef] || 'pen';         // 垫图通道：FE-013 水墨，其余钢笔
  const allowedWorlds = new Set(ctx.world.startsWith('eastern') ? [...EASTERN_WORLD_TAGS, ...(ctx.worldTags || [])] : [ctx.world, ...(ctx.worldTags || [])]);
  const sharedTag = ctx.world.startsWith('eastern') ? 'shared_eastern' : 'shared_western';
  const isFemale = ctx.gender === 'female';
  // 场景件（配角／留白／特效／光影）原文里写死的强地点词：档案场景文本里没有就算对不上。只调排序不清空槽位；选上了仍对不上在成套闸里提醒
  const SCENE_LOC = /灵舟|舟|船首|船尾|甲板|渡口|大殿|宫殿|宫廷|城头|山巅|街市|暗巷|大漠|雪原|湖畔|池边|海面|法坛|祭坛|擂台|战场|洞府|山门|楼阁|书斋|市集|码头|石板街/g;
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
  const anchorWords = [...new Set(Array.isArray(opts.anchorWords) ? opts.anchorWords.filter(Boolean) : [])];   // 本书设计锁的锚词与提示词键
  const weaponPoolAll = poolOf('weapon').filter(it => it.attrs?.kind === 'weapon');      // safety_rule 是合同句，不是兵器

  const identityAllowed = it => { const w = it.attrs?.identity; return !Array.isArray(w) || !w.length || w.some(m => factMatch(m, facts)); };
  const roleTypeMatch = it => (it.facets?.roleTypes || []).some(r => factMatch(r, facts));
  const orgMatch = it => facts.some(f => f.length >= 2 && txt(it).includes(f));
  const windowFor = slot => {
    const w = compat.warmthWindows?.byClimate?.[ctx.climate];       // 键名如 garmentWarmthMin／footwearWarmthMax
    if (!w) return null;
    return { min: w[`${slot}WarmthMin`], max: w[`${slot}WarmthMax`] };
  };
  const sceneOk = x => isAny(x.facets?.scenes) || foldScenes(x.facets.scenes, facets).includes(ctx.scene);
  const worldOk = x => isAny(x.facets?.worlds) || foldsTo(x.facets.worlds, WORLD_CANON, worldAliases).some(t => allowedWorlds.has(t));
  const genderOk = x => { const g = x.facets?.gender; return isAny(g) || g.includes(ctx.gender); };
  // 「一件」的准入＝自身或任一同件通过（同件拆条的性别/书目/世界/场景取并集）
  const pieceOk = (it, test) => test(it) || [...(twins.get(it.id) || [])].some(id => { const t = bank.byId.get(id); return t && test(t); });

  // 单条积木能不能进这个人物/场景的候选（只管准入，不含打分）。strict＝场景打标硬过滤；放宽只松这一道
  const rejectReason = (it, strict, lenient = false) => {
    const slot = it.slot, f = it.facets || {}, a = it.attrs || {};
    if (it.status === 'suspect' || it.status === 'retired') return `status=${it.status}`;
    if (exclude.has(it.id)) return 'exclude';
    // ① 世界观闸三层：books 白名单 → worlds 放行集 → styleChannel 水墨/钢笔双通道 → 无标签条目的东方词兜底
    if (Array.isArray(f.books) && f.books.length && !f.books.includes(ctx.book) && !f.books.includes(sharedTag)) return 'books';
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
      if ((a.meaningClass === 'sect_identity' || a.meaningClass === 'heraldry') && !orgMatch(it)) return '归属校验';
    }
    return null;
  };
  const isLocked = it => rejectReason(it, true) === 'identity';
  const usedOf = (it, scope) => {
    const book = Math.max(usage.exact.get(it.id) || 0, usage.probe.get(it.id) || 0);
    return scope === 'global' ? Math.max(book, usage.global.get(it.id) || 0) : book;
  };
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

  // 覆盖度：这个人物/场景下每个通配槽位真正可选的积木有几条（与抽取同一套准入，口径一致）；
  // lockedIds＝只因身份词条被挡的（档案给出事实就放行），给索引与体检用
  const wildcardSlots = Object.keys(bank.slots?.wildcard || {});
  for (const slot of wildcardSlots) {
    const live = poolOf(slot).filter(it => it && it.id && !exclude.has(it.id) && (slot !== 'weapon' || it.attrs?.kind === 'weapon'));
    const okIds = live.filter(it => !rejectReason(it, true)).map(it => it.id);
    const lockedIds = live.filter(isLocked).map(it => it.id);
    out.coverage.push({ slot, total: live.length, eligible: okIds.length, identityLocked: lockedIds.length, ids: okIds, lockedIds });
  }
  if (opts.coverageOnly) { out.ok = true; return out; }        // 只要覆盖度（索引与体检用）：同一套准入算完就返回，不抽配方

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
    const occupied = new Set();                                    // 被固定项占住的槽位，不轮换
    const blockPicks = slot => picks.filter(p => p.slot === slot && p.kind === 'block');
    const picksOf = slot => blockPicks(slot);                            // 选中记录（带档案句覆盖），与 itemsOf（只取条目）区分
    const effText = p => (p.kind === 'text' ? p.text.zh : p.text?.zh ? `${p.text.zh} ${p.text.en || ''}` : txtAll(p.item));   // 生效文本：档案句优先于积木原文
    const itemsOf = slot => blockPicks(slot).map(p => p.item);
    const markUsed = it => { usedInBatch.add(it.id); for (const t of twins.get(it.id) || []) usedInBatch.add(t); };
    const take = (it, slot, source, extra = {}) => {
      picks.push({ slot, kind: 'block', id: it.id, rev: it.rev, status: it.status, item: it, source, ...extra });
      markUsed(it);
      if (it.status === 'candidate') candidateUsed = true;
      return it;
    };
    const rankPool = (pool, { extraUsed = new Set(), seedOffset = 0, scope = 'book', strict = true, lenient = false } = {}) => {
      const scored = [];
      for (const it of pool) {
        if (rejectReason(it, strict, lenient)) continue;
        let score = 0;
        if (!strict && pieceOk(it, sceneOk)) score += 30;            // 放宽后仍带本场景打标的排前面
        if (foldsTo(it.facets?.vibes, VIBE_CANON, VIBE_ALIAS).some(v => vibes.includes(v))) score += 22;
        if (opts.element && it.attrs?.element === opts.element) score += 35;
        if (opts.weapon && txtAll(it).includes(opts.weapon)) score += 45;
        if (it.facets?.books?.includes(ctx.book)) score += 18;
        if (roleTypeMatch(it)) score += 15;                          // roleTypes 人物侧没有受控字段：只加分不硬滤（对得上才加）
        if (anchorWords.some(w => txtAll(it).includes(w))) score += 12;   // 带本书设计锚词（design-lock）的积木优先：轮换自然往书的设计语言靠，过得了 check-design 的专属锚一项
        if (SCENE_FIT_SLOTS.has(it.slot) && locMisfit(it).length) score -= 45;   // 原文写死了档案场景里没有的地点（灵舟／大殿／渡口…）：排到最后；选上了仍在成套闸里提醒
        if (it.status === 'verified') score += 8;
        const used = usedOf(it, scope);                             // least-used 轮换：用过越多次越往后排（不设低上限，几千张也不饱和）
        score -= Math.min(used * 4, 60);
        if (typeof it.attrs?.quotaPerBatch === 'number' && it.attrs.quotaPerBatch <= 2) score -= 12;
        if (usedInBatch.has(it.id) || extraUsed.has(it.id)) score -= 80;
        if (penaltyFamilies.has(familyOf(it))) score -= 50;
        score += (stableHash(`${it.id}:${ctx.book}:${ctx.scene}:${vibeStr}:${seedOffset}`) % 9) * 0.5;
        scored.push({ it, score, used, scope });
      }
      return scored.sort((a, b) => b.score - a.score || (a.it.id < b.it.id ? -1 : 1));
    };
    // 抽一个：准入排序 → 槽位专属条件 → 场景过滤放宽（严格池不足 3 条时）→ 探索配额硬闸 → 在途剔除（fresh≥4 才硬剔）→ 批内 novel 优先
    const pickOne = (pool, { extra = null, seedOffset = 0, scope = 'book', extraUsed } = {}) => {
      let rows = rankPool(pool, { seedOffset, scope, extraUsed }).filter(r => !extra || extra(r.it));
      if (rows.length < THIN_POOL) {
        // 场景打标既是约束也是轮换范围：严格池不足 3 条时再硬滤就必撞款，放宽到全池（场景命中的带 +30 分排前面），库存缺口照报
        const strictN = rows.length;
        const relaxed = rankPool(pool, { seedOffset, scope, strict: false, extraUsed }).filter(r => !extra || extra(r.it));
        if (relaxed.length > strictN) {
          rows = relaxed;
          warnThin(pool[0]?.slot || '', strictN, relaxed.length);
        }
      }
      if (!rows.length) {
        // 保暖窗口／季节内没有候选：窗口数值占位待校准，不清空槽位，放宽后提醒写词时自行补齐
        const loose = rankPool(pool, { seedOffset, scope, strict: false, lenient: true, extraUsed }).filter(r => !extra || extra(r.it));
        if (!loose.length) return null;
        rows = loose;
        warnLoose(pool[0]?.slot || '');
      }
      const verifiedRows = rows.filter(r => r.it.status !== 'candidate');
      if (verifiedRows.length) rows = verifiedRows;
      else if (candidateUsed) { localWarn(`探索配额已满：${rows[0].it.slot} 槽只剩候选积木，本套该槽留空`); return null; }
      const fresh = rows.filter(r => !inFlight.has(r.it.id));
      const base = fresh.length >= MIN_FRESH ? fresh : rows;
      const novel = base.filter(r => !usedInBatch.has(r.it.id));
      const row = (novel.length ? novel : base)[0];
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
    // 档案外貌里写死的发式／发饰（appearance.hair.style／ornament，开放文本）：发式槽、发饰槽没被 attireFixed 占住时按事实固定成句，不留给轮换——
    // 轮换出来的发式可能与原文矛盾；被 attireFixed 占住的以积木为准（积木就是照这条事实挑的）
    for (const [slot, text] of [['hair', ctx.appearance?.hair?.style], ['headwear', ctx.appearance?.hair?.ornament]]) {
      const zh = typeof text === 'string' ? text.trim() : '';
      if (!/[\u4e00-\u9fff]/.test(zh) || occupied.has(slot)) continue;
      picks.push({ slot, kind: 'text', text: { zh, en: null }, fixed: true, confidence: null, source: 'appearance' });
      occupied.add(slot);
    }
    // ---- 主装束 → 流派锁与单焦点预算 ----
    let focusAnchor = null, sleeveBare = false;
    if (!occupied.has('garment')) { const it = pickOne(poolOf('garment'), { seedOffset: i }); if (it) take(it, 'garment', 'rotation'); }
    const mainItem = itemsOf('garment')[0] || null;
    const mainText = mainItem ? txt(mainItem) : '';
    const mainFamily = mainItem ? familyOf(mainItem) : 'neutral';
    focusAnchor = bodyFocusAnchorOf(mainItem);
    if (!mainItem) localRefuse('garment', '主装束槽没有可用积木：这本书/这个性别/这个世界下没有合规候选（见覆盖度）');
    if (mainItem && !familyAllowedInWorld(mainFamily, ctx.world)) localRefuse('styleFamilies', `主装束「${mainItem.name}」属 ${mainFamily} 流派，不该出现在 ${ctx.world} 的书里`);
    const famOk = it => isFamilyCompatible(mainFamily, it, familyRules);
    const focusOk = it => { const f = bodyFocusAnchorOf(it); return !(focusAnchor && f && f !== focusAnchor); };
    const highWaistMain = /高腰束带|宽腰封|齐胸/.test(mainText);
    const lowWaistMain = /露腰|crop|低腰/i.test(mainText);
    const DRESS_SLOTS = ['garment', 'neckline', 'sleeve', 'hem', 'outerwear', 'body'];
    const attireAll = () => picks.filter(p => p.item && DRESS_SLOTS.includes(p.slot)).map(p => p.item);

    // 坐姿/玉台专属的下摆与器物：人物实际是坐姿才配。战斗场景在 rejectReason 里一律不配；其余场景看姿势——
    // 档案固定了姿势看四轴文本；没固定就先看可用姿势里有没有坐姿，选了坐姿件后面抽姿势时就必须抽坐姿
    const seatedPosePossible = posture
      ? /坐|跪|踞|榻/.test(postureText)
      : poolOf('pose').some(p => !rejectReason(p, false) && (KINDS_BY_SCENE[ctx.scene] || ['presence', 'leisure']).includes(p.attrs?.kind) && /坐|跪|踞/.test(txt(p)));
    const seatedOk = x => !SEATED_WORDS.test(txt(x)) || seatedPosePossible;
    const needSeated = () => picks.some(p => p.item && ['hem', 'sleeve', 'neckline'].includes(p.slot) && SEATED_WORDS.test(txt(p.item)));

    // ---- 女装子件 / 男装体型仪态（由积木的 gender 标签自然分流）----
    if (!occupied.has('neckline')) {
      const it = pickOne(poolOf('neckline'), { extra: x => famOk(x) && focusOk(x) && !(highWaistMain && bodyFocusAnchorOf(x) === 'waist_bare'), seedOffset: i + 3 })
        || pickOne(poolOf('neckline'), { extra: famOk, seedOffset: i + 11 });
      if (it) { take(it, 'neckline', 'rotation'); if (!focusAnchor) focusAnchor = bodyFocusAnchorOf(it); }
    }
    const neckItem = itemsOf('neckline')[0] || null;
    const bandeauNeck = neckItem && /抹胸|宋抹|bandeau/i.test(txtAll(neckItem));
    const openBackNeck = neckItem && isOpenBack(neckItem);
    if (!occupied.has('sleeve')) {
      const it = pickOne(poolOf('sleeve'), { extra: x => seatedOk(x) && famOk(x) && focusOk(x) && !(bandeauNeck && isSheer(x)), seedOffset: i + 5 })
        || pickOne(poolOf('sleeve'), { extra: x => seatedOk(x) && famOk(x), seedOffset: i + 13 });
      if (it) { take(it, 'sleeve', 'rotation'); if (!focusAnchor) focusAnchor = bodyFocusAnchorOf(it); }
    }
    sleeveBare = itemsOf('sleeve').some(isBareArm);
    if (!occupied.has('hem')) {
      const slitOk = it => !isSideSlit(it) || sideSlitUsed < maxSideSlit;
      const hemStrict = it => seatedOk(it) && famOk(it) && !isConflictingSecondOutfitHem(mainItem, it) && slitOk(it) && !(openBackNeck && isSideSlit(it))
        && !(bandeauNeck && isSheer(it)) && !(lowWaistMain && /高腰束带|腰封|齐胸/.test(txt(it))) && focusOk(it);
      // 兜底放宽的是流派锁与开衩配额；整衣叠穿与坐姿件配站姿是硬伤，兜底也不能放
      const it = pickOne(poolOf('hem'), { extra: hemStrict, seedOffset: i + 7 })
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
    const footOk = x => {
      const dress = attireAll();
      const alreadyBarefoot = dress.some(isBarefoot) || itemsOf('footwear').some(isBarefoot);
      const alreadyShod = dress.some(hasBootOrShoe) || itemsOf('footwear').some(hasBootOrShoe);
      if (alreadyBarefoot && hasBootOrShoe(x)) return false;
      if (alreadyShod && hasBootOrShoe(x)) return false;
      if (mainFamily === 'martial' && /绣履|云头|锦履|鲛绡|赤足/.test(x.name || '')) return false;
      if (mainFamily === 'ethereal_boudoir' && /乌金战靴|草履|木屐/.test(x.name || '')) return false;
      if (mainFamily === 'western_formal' && !/怀表|手杖|靴/.test(x.name || '')) return false;
      if (/甲/.test(mainText) && /手套/.test(x.name || '')) return false;      // 穿甲不配薄皮手套（手上是甲拳套）
      return true;
    };
    if (!occupied.has('footwear')) { const it = pickOne(poolOf('footwear'), { extra: footOk, seedOffset: i + 4 }); if (it) take(it, 'footwear', 'rotation'); }
    if (!occupied.has('outerwear')) { const it = pickOne(poolOf('outerwear'), { extra: famOk, seedOffset: i + 10 }); if (it) take(it, 'outerwear', 'rotation'); }
    // 胡须一致性：体型仪态写了络腮胡/短须，发式就不能再写「无须利落」，反过来也一样；两种胡型不能同时写；甲胄已自带头盔时不再抽第二顶盔
    const bodyText = bodyItem ? txt(bodyItem) : '';
    const beardType = t => (/络腮胡|长须|满髯|连鬓/.test(t) ? 'full' : /胡茬|短须/.test(t) ? 'stubble' : null);
    const attireHasHelm = attireAll().some(x => /头盔|兜鍪|凤翅盔/.test(txt(x)));
    const beardOk = it => {
      const h = txt(it);
      if (/胡|须/.test(bodyText) && /无须|净面|面颊干净/.test(h)) return false;
      if (/无须|净面|面颊干净/.test(bodyText) && /胡|须/.test(h)) return false;
      if (beardType(bodyText) && beardType(h) && beardType(bodyText) !== beardType(h)) return false;
      if (attireHasHelm && /盔|兜鍪/.test(h)) return false;
      return true;
    };
    if (!occupied.has('hair')) {
      const it = pickOne(poolOf('hair'), { extra: x => beardOk(x) && !(mainFamily === 'martial' && /堕马髻|双螺髻|飞仙髻/.test(x.name || '')), seedOffset: i })
        || pickOne(poolOf('hair'), { extra: beardOk, seedOffset: i + 7 });
      if (it) take(it, 'hair', 'rotation');
    }
    if (!occupied.has('headwear') && (opts.full || DRAW_MARK_VIBES.test(vibeStr))) {
      const hairIsHelm = /盔|兜鍪|头盔/.test(txt(itemsOf('hair')[0] || {}));       // 发型槽已是头盔：不再插簪钗（面具/眼镜类不受限）
      const it = pickOne(poolOf('headwear'), { extra: x => !(hairIsHelm && x.attrs?.kind === 'hair_ornament') && !(mainFamily === 'martial' && /步摇|凤冠|霞帔|珍珠|桃花钗|小白花钗/.test(x.name || '')), seedOffset: i + 2 });
      if (it) take(it, 'headwear', 'rotation');
    }
    if (!occupied.has('waist')) { const it = pickOne(poolOf('waist'), { seedOffset: i + 6 }); if (it) take(it, 'waist', 'rotation'); }
    if (!occupied.has('accessories')) { const it = pickOne(poolOf('accessories'), { extra: footOk, seedOffset: i + 9 }); if (it) take(it, 'accessories', 'rotation'); }

    // ---- 料子 / 纹样 ----
    const garmentText = picksOf('garment').map(p => p.text?.zh || txt(p.item)).join('；') + itemsOf('neckline').map(p => txt(p.item)).join('；');     // 衣色只看主服与领口
    const fabricOk = it => {
      const t = txt(it);
      if ((mainFamily === 'martial' || (!isFemale && /英气|妖异/.test(vibeStr))) && /妆花缎|蝉翼|鲛绡|薄纱|蕾丝|软缎|罗/.test(t)) return false;
      if (mainFamily === 'ethereal_boudoir' && /粗麻|厚呢|甲|革|皮/.test(t)) return false;
      if (mainFamily === 'formal_court' && /甲|革|皮/.test(t)) return false;
      if (mainFamily === 'western_formal' && /甲|麻/.test(t)) return false;
      if (mainFamily === 'robe' && /甲|皮|蕾丝/.test(t)) return false;
      return fabricShapeOk(mainFamily, attireAll(), it) && fabricColorOk(garmentText, it);
    };
    if (!occupied.has('fabric')) {
      const it = pickOne(poolOf('fabric'), { extra: fabricOk, seedOffset: i }) || pickOne(poolOf('fabric'), { extra: x => fabricShapeOk(mainFamily, attireAll(), x) && fabricColorOk(garmentText, x), seedOffset: i + 9 });
      if (it) take(it, 'fabric', 'rotation');
    }
    const isGenericMotif = it => it.attrs?.scope === 'generic_prototype' && (it.facets?.books || []).some(b => String(b).startsWith('shared_'));
    if (!occupied.has('motif')) {
      // 通用纹样三限制（资料汇集 6.5 闸 3）：generic_prototype 且挂在 shared_* 下——① 贵族起 ② 每人 1 条 ③ 有本书专属纹样候选时让位
      const live = poolOf('motif').filter(it => !rejectReason(it, true));
      const hasBookExclusive = live.some(it => it.attrs?.scope === 'book_exclusive' && (it.facets?.books || []).includes(ctx.book));
      const motifOk = it => !isGenericMotif(it) || (motifRank !== null && motifRank >= 2 && !hasBookExclusive && !itemsOf('motif').some(isGenericMotif));
      const it = pickOne(poolOf('motif'), { extra: motifOk, seedOffset: i + 1 });
      if (it) take(it, 'motif', 'rotation');
      else if (!zero.has('motif')) localWarn('纹样槽没有可用积木：本书纹样都在身份闸后（限贵族/皇室的配不到），或通用纹样让位后无专属可配，或该场景没有打标');
    }
    const motifItems = itemsOf('motif');

    // ---- 姿势 × 兵器 ----
    // 联合选取（旧抽取器 L774-824）：在手位接得住的（兵器, 姿势）组合里，优先「两件都没在本批在途用过」，其次兵器仍握在手里
    // （same/free 而非免手形态），再按各自打分——通配轮换不会因为「先定了兵器、姿势只剩一个能接」而卡死。
    // 另一类组合：姿势自带器物（横戟/托珠/悬鼎/抱剑…）——姿势文本已把那件东西写全，兵器槽不再另抽
    const needBackView = isFemale && Boolean(openBackNeck);
    const backGlance = v => /回眸|背|back/i.test(`${v?.facing || ''}${v?.name || ''}${v?.zh || ''}`);
    const kindOk = it => (KINDS_BY_SCENE[ctx.scene] || ['presence', 'leisure']).includes(it.attrs?.kind);
    const poseBaseOk = it => kindOk(it) && !(needBackView && !backGlance(poseView(it))) && !(it.attrs?.needsSleeves && sleeveBare)
      && !(needSeated() && !/坐|跪|踞/.test(txt(it)));                 // 选了坐姿/玉台件，姿势就必须是坐姿
    const posePool = poolOf('pose').filter(it => !(minor && (it.attrs?.kind === 'leisure' || foldsTo(it.facets?.vibes, VIBE_CANON, VIBE_ALIAS).includes('妩媚'))));
    const novel = rows => { const n = rows.filter(r => !usedInBatch.has(r.it.id)); return n.length ? n : rows; };
    // 姿势走联合选取，不经 pickOne：这里同样做「严格池不足 3 条就放宽场景过滤」
    const rankRows = (pool, filter, seed, scope, extraUsed = []) => {
      const run = strict => rankPool(pool, { extraUsed: new Set(extraUsed), seedOffset: seed, scope, strict }).filter(r => !filter || filter(r.it));
      const rows = run(true);
      if (rows.length >= THIN_POOL) return rows;
      const relaxed = run(false);
      if (relaxed.length <= rows.length) return rows;
      warnThin(pool[0]?.slot || '', rows.length, relaxed.length);
      return relaxed;
    };
    const pickPoseOnly = seed => (rankRows(posePool, poseBaseOk, seed, 'global')[0] || rankRows(posePool, kindOk, seed + 7, 'global')[0] || null)?.it || null;
    let poseItem = null, weaponItem = null, fit = { ok: true, mode: 'none' }, propContract = null, carryText = null;
    const fixedWeapon = itemsOf('weapon')[0] || null;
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
    } else if (isCombat || opts.weapon) {
      const combos = [];
      if (!fixedWeapon && !opts.weapon) {
        novel(rankRows(posePool, it => poseBaseOk(it) && Boolean(posePropOf(poseView(it))), i, 'global')).slice(0, 4)
          .forEach((pr, pi) => combos.push({ wr: null, pr, cost: (inFlight.has(pr.it.id) ? 10 : 0) + 0.5 + pi * 0.01 }));
      }
      const wRows = fixedWeapon ? [] : novel(rankRows(weaponPoolAll, opts.element ? (it => !it.attrs?.element || it.attrs.element === opts.element) : null, i, 'book')).slice(0, 8);
      wRows.forEach((wr, wi) => {
        const pRows = novel(rankRows(posePool, it => poseBaseOk(it) && !posePropOf(poseView(it)) && handFit(poseView(it), weaponView(wr.it)).ok, i, 'global', [wr.it.id])).slice(0, 4);
        pRows.forEach((pr, pi) => {
          const tier = (inFlight.has(wr.it.id) ? 1 : 0) + (inFlight.has(pr.it.id) ? 1 : 0);
          combos.push({ wr, pr, cost: tier * 10 + (handFit(poseView(pr.it), weaponView(wr.it)).mode === 'handsfree' ? 2 : 0) + (wi + pi) * 0.01 });
        });
      });
      if (fixedWeapon) {
        // 档案固定了兵器（没固定姿势）：姿势只取接得住这件兵器的
        const pr = rankRows(posePool, it => poseBaseOk(it) && handFit(poseView(it), weaponView(fixedWeapon)).ok, i, 'global')[0];
        if (pr) { poseItem = take(pr.it, 'pose', 'rotation'); weaponItem = fixedWeapon; fit = handFit(poseView(poseItem), weaponView(weaponItem)); }
        else { poseItem = pickPoseOnly(i); if (poseItem) take(poseItem, 'pose', 'rotation'); weaponItem = null; localWarn(`档案固定的兵器「${fixedWeapon.name}」没有接得住的姿势：本套改空手姿势，固定兵器不进本套（原文明写兵器时改用 postureFixed 写清持握手位）`); }
      } else {
        let best = null;
        for (const c of combos) if (!best || c.cost < best.cost) best = c;
        if (best) { poseItem = take(best.pr.it, 'pose', 'rotation'); if (best.wr) { weaponItem = best.wr.it; fit = handFit(poseView(poseItem), weaponView(weaponItem)); } }
        else { poseItem = pickPoseOnly(i); if (poseItem) take(poseItem, 'pose', 'rotation'); localWarn('未找到手位接得住的兵器组合，本套改为空手姿势（原文明写兵器时须改写姿势手位）'); }
      }
    } else {
      poseItem = pickPoseOnly(i);
      if (poseItem) take(poseItem, 'pose', 'rotation');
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
    const dropPick = (p, why) => { picks.splice(picks.indexOf(p), 1); localWarn(why); };
    for (const p of [...blockPicks('waist'), ...blockPicks('accessories')]) {
      if (p.fixed) continue;
      const noun = p.slot === 'accessories' ? '配饰' : '腰饰';
      if (vesselSrc && VESSEL.test(txt(p.item))) dropPick(p, `器物防复制：${vesselSrc}与${noun}「${p.item.name}」都是鼎/钵/瓶/炉/塔/钟类小器物——${noun}已丢弃，提示词里不要再写${p.item.name}（同类器物只出现一件）`);
      else if (HANDHELD_WAIST.test(txt(p.item)) && !(freeHandsOf(poseV) >= 1 && !weaponItem && !poseProp)) dropPick(p, `手位冲突：${noun}「${p.item.name}」是手持物（手杖/提灯要占一只手），但本套没有空着的手——${noun}已丢弃，提示词里不要再写${p.item.name}`);
    }

    // ---- 特效 / 配角 ----
    let fxItem = null;
    if (isCombat || opts.element || ctx.scene === 'travel_water_wind') {
      const el = opts.element || weaponItem?.attrs?.element || null;
      const heldType = posture ? (propContract?.noun || null) : (poseV?.held || null);
      const typeOk = it => !it.attrs?.needsType || it.attrs.needsType === (weaponItem ? weaponType(weaponView(weaponItem)) : null) || it.attrs.needsType === heldType;
      fxItem = pickOne(poolOf('fx'), { extra: it => typeOk(it) && (!el || !it.attrs?.element || it.attrs.element === el), seedOffset: i, scope: 'global' })
        || pickOne(poolOf('fx'), { extra: typeOk, seedOffset: i + 3, scope: 'global' });
      if (fxItem) take(fxItem, 'fx', 'rotation');
      if (weaponItem?.attrs?.element && fxItem?.attrs?.element && fxItem.attrs.element !== weaponItem.attrs.element) localWarn(`元素不一致：兵器「${weaponItem.name}」属 ${weaponItem.attrs.element}，特效「${fxItem.name}」属 ${fxItem.attrs.element}——以原文本意为准备用`);
    }
    const crowdItem = pickOne(poolOf('crowd'), { seedOffset: i, scope: 'global' });
    if (crowdItem) take(crowdItem, 'crowd', 'rotation');
    if (weaponItem?.attrs?.safetyNote) localWarn(`兵器安全合同：${weaponItem.attrs.safetyNote}`);

    // ---- 机位 / 光影 / 孤岛留白（强绑规则＋空间域对齐）：场景推荐项排前面，但候选不够 3 套不重样时自动放宽到全表 ----
    // 视觉槽位：本轮没出现过的优先，其中场景推荐项排最前；候选不够时自然放宽到全表
    const pickVisual = (all, recIds, seed, filter = null) => {
      const rows = rankPool(all, { seedOffset: seed, scope: 'global' }).filter(r => !filter || filter(r.it));
      if (!rows.length) return null;
      const fresh = rows.filter(r => !inFlight.has(r.it.id));
      const base = fresh.length >= MIN_FRESH ? fresh : rows;
      const novelRows = base.filter(r => !usedInBatch.has(r.it.id));
      const poolRows = novelRows.length ? novelRows : base;
      return (poolRows.find(r => recIds.includes(r.it.id)) || poolRows[0]).it;
    };
    const rec = key => ((key === 'vignette' ? sceneCfg.vignette : sceneCfg.recommendedDimensions?.[ctx.gender]?.[key]) || []).map(x => String(x).split('（')[0]);
    const forceTake = it => { if (it && !picks.some(p => p.id === it.id)) take(it, it.slot, 'bind'); return it; };
    let camera = null;
    if (needBackView) {
      camera = forceTake(bank.byId.get(HARD_BIND.camera));
      localWarn('强绑规则生效：已选露背剪裁 → 机位自动锁定为 ca_back_34_glance（3/4 侧背回眸）');
    } else {
      // 机位文案写死了姿态前提（坐姿/凭栏/踏波/起跳/回眸/行走/转身/静立）时姿势要对得上；半身机位与全身立绘相悖，不进配方
      const camOk = it => !/半身构图/.test(txt(it)) && CAMERA_POSE_NEED.every(([need, cue]) => !need.test(txt(it)) || cue.test(poseTxt));
      camera = pickVisual(poolOf('camera'), rec('cameraAngles'), i, camOk);
      if (camera) take(camera, 'camera', 'rotation');
    }
    // 薄纱必配微逆光：条目文本判据＋光影条目 attrs.binds 相吸对（attrBinds 的 tags 字段存量积木还没打，先走文本）
    const sheerPicks = picks.filter(p => p.item && ['garment', 'neckline', 'sleeve', 'hem', 'outerwear', 'fabric'].includes(p.slot) && !/手套|gloves/i.test(effText(p)) && /透纱|蝉翼|薄纱|纱袖|纱裙|sheer|gauze/i.test(effText(p)));
    const bindLights = poolOf('light').filter(l => (l.attrs?.binds || []).some(id => picks.some(p => p.id === id)));
    let lighting = null;
    if (sheerPicks.length || bindLights.length) {
      lighting = forceTake(bank.byId.get(HARD_BIND.light)) || pickVisual(poolOf('light'), rec('lighting'), i);
      localWarn(`材质联动生效：已选${sheerPicks.length ? '薄纱层次' : bindLights[0].attrs.binds.filter(id => picks.some(p => p.id === id)).join('、')} → 光影自动优先配 ${lighting?.id || HARD_BIND.light}（微逆光透纱轮廓光）`);
    } else {
      lighting = pickVisual(poolOf('light'), rec('lighting'), i);
      if (lighting) take(lighting, 'light', 'rotation');
    }
    // 留白金标是固定项、每张必带，不参与「孤岛留白小景」槽的轮换——否则小景槽会把金标自己再抽一遍
    const isGoldMargin = it => !GOLD_MARGIN.has(it.id);
    const airborne = Boolean(poseV) && AIRBORNE_POSE.test(poseTxt) && !GROUNDED_CUE.test(poseTxt);
    const airFooting = airborne && AIR_FOOTING.test(poseTxt);
    const vigOk = it => isGoldMargin(it) && (!airborne || (airFooting && !GROUND_VIG.test(txt(it))));
    let vignette = pickVisual(poolOf('vignette'), rec('vignette'), i, it => vigOk(it) && isEnvCompatible(crowdItem, it));
    if (!vignette && !airborne) vignette = pickVisual(poolOf('vignette'), rec('vignette'), i + 7, vigOk);
    if (vignette) take(vignette, 'vignette', 'rotation');
    if (airborne && !vignette) localWarn(airFooting
      ? '空中姿势脚下不画地面小景，只留纸面留白：本书没有可用的云朵立足点，孤岛留白槽留空，提示词只写留白金标句'
      : '空中姿势（跳跃/俯冲/凌空击技）脚下不画任何立足物，只留纸面留白：孤岛留白槽留空，提示词只写留白金标句，人物悬在纸面留白之中');
    const marginGuard = bank.byId.get(MARGIN_GUARD[channel]) || null;
    if (!marginGuard) localRefuse('marginGuard', `库里找不到本书通道的留白金标 ${MARGIN_GUARD[channel]}`);
    if (/高空|浮云|云隙|乌云|天光/.test(`${txt(crowdItem)}${txt(lighting)}`)) {
      localWarn(channel === 'ink'
        ? '顶部留白护栏：含高空/云隙元素，写词须声明「云墨与天光仅收束于画面中上部孤岛云带，顶边与四角保持大片纯白生宣留白」'
        : '顶部留白护栏：含高空/云隙元素，写词须声明「云线与天光仅收束于画面中上部一小片，顶边与四角保持大片纸面本色留白」');
    }
    if (mainFamily === 'martial') localWarn('流派锁生效（martial）：提示词里不要出现「长内袍」三个字——连「不出现长内袍」这种否定句也别写（冒烟实测否定句照样画出甲下长袍）；正向写「腰胯以下依次是短甲裙、护胫、战靴，甲面直接接到靴筒」');

    // ---- 成套后的配方级闸 ----
    // 场景件与档案场景对不对得上：轮换出来的配角/留白/特效/光影原文里写死了地点（灵舟、大殿、渡口…），档案场景却是另一处
    for (const slot of SCENE_FIT_SLOTS) for (const p of blockPicks(slot)) {
      const words = locMisfit(p.item);
      if (words.length && !p.fixed) localWarn(`场景件可能对不上：${slot}「${p.item.name}」写到了${words.join('、')}，档案场景是「${ctx.sceneFixed?.name || ''}${ctx.sceneFixed?.place || ''}」——写词时换成贴合的场景件`);
    }
    const live = () => picks.filter(p => p.kind === 'block' ? p.item && p.item.status !== 'suspect' && p.item.status !== 'retired' : true);
    const textOf = p => (p.kind === 'text' ? p.text.zh : p.id === weaponItem?.id && carryText ? carryText : (p.text?.zh || `${p.item.name || ''} ${p.item.zh || ''}`));
    const allText = () => live().map(textOf).join('；') + '；' + (handContract?.sentence || '') + '；' + poseTxt;
    const T = allText();
    for (const g of evalGlobalConflicts(compat.globalConflicts, T, ctx, live(), minor)) {
      if (g.level === 'reject') localRefuse(g.id, g.message); else localWarn(g.message);
    }
    if (banned.length) { const hit = banned.filter(w => T.includes(w)); if (hit.length) localRefuse('book_ban', `命中本书 design-lock 禁用词：${hit.join('、')}`); }
    // gc_cross_book_motif：专属纹样只许出现在自己的书
    for (const m of motifItems) if (!(m.facets?.books || []).some(b => b === ctx.book || String(b).startsWith('shared_'))) localRefuse('gc_cross_book_motif', `纹样「${m.name}」不属于本书（${(m.facets?.books || []).join('/')}）`);
    // 境界服色（只对玄鉴仙族开，对不上只提醒）
    if (ctx.realmGate && idn.realm?.value) {
      const rule = (bank.routing.realmDressGate?.colorRules || []).find(r => r.book === ctx.book && (r.patterns || []).some(p => String(idn.realm.value).includes(p)));
      if (rule) {
        const mainCloth = picks.filter(p => p.slot === 'garment' || p.slot === 'outerwear').map(p => p.text?.zh || txt(p.item) || '').join('；');   // 外披、主装束是档案固定句（text）时也要算进去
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
    const quotaN = compat.exploration?.unverifiedPerImage ?? 1;
    check('探索配额', candidateN <= quotaN, `${candidateN} 件候选`);
    // 轮换侧的硬闸在 pickOne 里；这里是事后复核——档案里固定了两件候选积木也会在这里被拒
    if (candidateN > quotaN) localRefuse('exploration_quota', `E: exploration quota：本套含 ${candidateN} 件候选积木，超过每图上限 ${quotaN}（${live().filter(p => p.item && p.item.status === 'candidate').map(p => p.id).join('、')}）`);
    const idsNow = live().filter(p => p.item).map(p => p.id);
    check('同件不重复', idsNow.every(id => ![...(twins.get(id) || [])].some(t => idsNow.includes(t))), '');
    const failed = checks.filter(c => !c.ok);
    for (const c of textConflicts) localWarn(`文本互斥（${c.severity}）${c.id}：${c.message}`);

    const slots = {};
    for (const p of live()) {
      (slots[p.slot] = slots[p.slot] || []).push(p.kind === 'text'
        ? { kind: 'text', text: p.text, fixed: true, confidence: p.confidence ?? null }
        : { kind: 'block', id: p.id, rev: p.rev, status: p.item.status, source: p.source, fixed: Boolean(p.fixed), confidence: p.confidence ?? null, ...(p.text ? { text: p.text } : {}) });
      if (p.kind === 'text') slots[p.slot][slots[p.slot].length - 1].source = p.source;
    }
    recipes.push({
      index: i + 1, strategy, styleFamily: mainFamily, focusAnchor: focusAnchor || 'silhouette_only',
      slots,
      items: live().filter(p => p.kind === 'block').map(p => ({ kind: 'block', id: p.id, rev: p.rev })),
      pose: poseItem ? { id: poseItem.id, fixed: false } : posture ? { id: null, fixed: true } : null,
      weapon: weaponItem ? { id: weaponItem.id, carryText } : null,
      propContract, handContract,
      visual: { camera: camera?.id || null, lighting: lighting?.id || null, vignette: vignette?.id || null, marginGuard: marginGuard?.id || null },
      textConflicts, checks, selfCheck: { passed: checks.length - failed.length, total: checks.length, failed: failed.map(c => c.name) },
      warnings: rw,
      usage: live().filter(p => p.item).map(p => ({ id: p.id, used: usedOf(p.item, ['pose', 'fx', 'crowd', 'camera', 'light', 'vignette'].includes(p.slot) ? 'global' : 'book') })),
    });
  }
  out.ok = errors.length === 0;
  return out;
}
