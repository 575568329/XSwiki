// 三件套拼草稿（迁移步 3，设计稿第六节「三件套草稿由引擎按槽位模板全自动拼」）：配方 → prompt.txt / checklist.md / archive.md 骨架。
// 写法照设计稿第十一节暂定的 B′：全中文；顺序＝画风用色、构图占幅留白、身份气质、姿势手位、外貌、着装逐件、场景小景、禁止项与文末全图风格锚；
// 道具只正向描述；不压字数；英文合同段不进提示词。草稿是产物不是源头：写词的人再改原文句与写词层适配。
// 只吃引擎输出（composeRecipe 的结果）与库，不读盘、不写盘；设计闸复核用 check-design 的 checkTexts，过不了如实报，不替草稿凑词。
import { checkTexts, loadLock } from '../check-design.mjs';
import { MARGIN_CLAUSE, marginKept } from './engine.mjs';

// 画风三张垫图（SKILL §4.1 垫图表）的开头句与文末风格锚；edge＝画幅不够大、有场景时要的那圈窄边叫什么
export const STYLE = {
  'FE-013': {
    label: '伊吹五月·水墨古风人物',
    open: '伊吹五月式手绘水墨古风人物画（Freehand Ink-Wash Ancient Figure），清雅劲挺的水墨毛笔墨线勾勒眉目与衣褶，透明矿物颜料薄层叠染、水色边缘柔软自然，保留细腻生宣纸纹质感与大片透气留白。',
    medium: 'FE-013 手绘水墨毛笔线稿、透明矿物颜料薄染与生宣纸肌理',
    anchor: '全图保持纯粹伊吹五月式手绘水墨古风质感，禁止现代 CG 光效、厚涂油画、赛璐璐动漫风与写实摄影感。',
    paper: '纯白生宣纸留白',
    edge: '一圈空白生宣纸边',
    wash: '淡墨孤岛景致',
    framingEn: 'Wide distant full-body shot, figure zoomed out centered at 55-60% of canvas height, vignette ink ground fading cleanly into huge empty blank xuan-paper margins on all four sides and corners',
  },
  'FH-040': {
    label: '复古钢笔排线·暗调羊皮纸',
    open: '复古钢笔排线·暗调羊皮纸插画风（Vintage Pen Crosshatching on Dark Parchment），精密钢笔交错排线勾勒轮廓与衣褶明暗，暗调羊皮纸底色上保留大片纸面本色留白。',
    medium: 'FH-040 精密钢笔交错排线与暗调羊皮纸底色',
    anchor: '全图保持复古钢笔排线·暗调羊皮纸插画风质感，禁止现代 CG 光效、厚涂油画、赛璐璐动漫风与写实摄影感。',
    paper: '纸面本色留白',
    edge: '一圈纸面本色空白边',
    wash: '孤岛景致',
  },
  'FD-012': {
    label: '怪谈墨线·近代欧陆暗调',
    // FD-012 的颜料肌理句在书条目里没有成文依据：先按风格名写一句中性墨线描述，待补（见 notes）
    open: '怪谈墨线·近代欧陆暗调插画风（Strange-tale Ink Line, Modern European Dark Tone），墨线勾勒轮廓与衣褶，低饱和近代色薄染，保留大片纸面本色留白。',
    medium: 'FD-012 墨线与低饱和近代色',
    anchor: '全图保持怪谈墨线·近代欧陆暗调插画风质感，禁止现代 CG 光效、厚涂油画、赛璐璐动漫风与写实摄影感。',
    paper: '纸面本色留白',
    edge: '一圈纸面本色空白边',
    wash: '孤岛景致',
  },
};
export const ISOLATION = '参考图仅用于提取笔触、媒介与质感，不得延续参考图的画面内容、构图与人物。';            // SKILL §4.1
// 占幅金标（PLAYBOOK §2.3 第 2 条，防 5.0 Flash 画到 93–97% 满幅压角）；孤岛留白积木的名字不进这一句（2026-12-05 统一自测查出积木名被当括注写进提示词），{景}{纸} 按画风填。
// tight＝画幅不够大时的构图句（用户 2026-12-05「画幅不够大的，没必要加留白提示词。够大的才留白」）：不说缩小、孤岛与大片留白，只说完整入画与头顶空隙；
// tightScene＝画幅不够大而档案场景写了地点或动态时（用户同日补充「有场景的就尽量不要满幅」）：人物照旧不缩小，只请场景景物向边缘收住、四边留一圈窄边——「尽量」，清单里是软条款。
// 「不漫过人物头顶上方」是 2026-12-05 验证图 S3／S4 查出来的：收边句只说了「脚下与身后一带」，模型把楼阁画到头顶以上，上方两角全满；
// 加了这半句，上边带与上方两角的墨量从 100% 降到 0%，整幅清墨 76%→43%（配不铺暗背景的光影时；配「光柱之外沉入暗黑」的天窗月光柱时上方仍全黑，见 S5——所以引擎那边还要先不配铺暗背景的光影）
export const FRAMING = {
  zh: '远景全身立绘，平视视角，人物缩小居中约占竖幅五成半至六成高度、脚下仅一小片{景}向四周晕散消融，画幅四边与四角保留大片{纸}',
  noIsland: '远景全身立绘，平视视角，人物缩小居中约占竖幅五成半至六成高度，脚下不画立足物，画幅四边与四角保留大片{纸}，人物悬在纸面留白之中',
  tight: '全身立绘，平视视角，人物居中，自发顶至双足与衣摆完整入画，头顶上方留出空隙、不贴上缘',
  tightScene: '全身立绘，平视视角，人物居中，自发顶至双足与衣摆完整入画，头顶上方留出空隙、不贴上缘；场景景物向四周渐淡收住、不铺满画幅，不漫过人物头顶上方，画幅四边与四角留出{边}',
};
// 场景句末尾的收边小句（画幅不够大、有场景时；紧挨着景物描述写，比只在构图句里说一遍管用的可能性大）
export const SCENE_EDGE = '场景景物只画人物脚下与身后一带、不漫过人物头顶上方的空处，向画幅边缘渐淡收住、不铺到画幅四边';
// FE-013 水墨落款钤印先验（PLAYBOOK §2.4）：英文元素级负面合同
export const NEGATIVE = { 'FE-013': 'No seals, no red stamps, no calligraphy, no signature, no text, no watermark anywhere in the image.', default: 'No text, no watermark, no signature anywhere in the image.' };
export const MICRO_NOTE = '提示词中凡含「微/略/轻/淡/极淡/一缕」的子句仅作生成参考，盲审不判。';                 // POSES §一
export const RULE_LINE = '判定规则：[硬] 条款任一 fail 即整图 reject；[软] 仅作质量提示不否决。逐项标 pass / fail / partial，并附画面证据。';
export const COMPLETE = { bare: '主角自发顶至双足与衣摆完整入画零裁切。', armed: '主角自发顶至双足、兵器与衣摆完整入画零裁切。' };   // SKILL §4.2 构图完整性；空手的人物不提「兵器」（免得反向暗示）
export const AGE_LABEL = { child: '幼年', teen: '少年', young_adult: '青年', adult: '成年', middle_aged: '中年', elderly: '老年' };
const TIER_ZH = { commoner: '平民', merchant: '富户', noble: '贵族', royal: '帝王皇室' };
const SPLENDOR = { commoner: '人物是凡人，粗布麻衣即可、不要刺绣织金', merchant: '人物是富户，料子可以讲究、但不要权力纹样', noble: '人物是贵族，绫罗绸缎、可有织金刺绣', royal: '人物是帝王皇室，可用明黄与十二章' };
// 原著没写的料子与纹样：给起草模型的指引（资料汇集 6.9、设计稿决策 17）。scopes 是原文没写的项（fabric／motif）
export const freeDesignGuide = (ctx, scopes = ctx.identity.zeroScope) => {
  const what = scopes.map(s => LABEL[s] || s).join('与');
  const who = ctx.identity.realm ? '人物是修士，可按境界高低调整贵重与繁复的程度，但不要写成原著规定' : (SPLENDOR[ctx.identity.tier] || '按人物身份定华丽度');
  const motifRule = scopes.includes('motif') ? '。不要用五爪龙、明黄、十二章（仅帝王皇室），不要用蟒、飞鱼、斗牛、麒麟（仅贵族及以上）' : '';
  return `这个人物的${what}原著没有写明，请按人物身份与《${ctx.bookTitle || ctx.book}》的世界观自行设计——${who}${motifRule}。服制与纹样的语汇要长在本书的世界观里。`;
};
export const LABEL = { hair: '发式', headwear: '发饰', garment: '主装束', neckline: '领口', sleeve: '袖型', hem: '下摆', outerwear: '外披', waist: '腰饰', accessories: '随身配饰', footwear: '鞋履', fabric: '衣料', motif: '纹样', weapon: '兵器', fx: '术法特效', crowd: '配角', camera: '机位', light: '光影', vignette: '留白' };
const LOOK_SLOTS = ['hair', 'headwear'];                                   // 外貌段：进「统一外貌锚点」，不进着装段
const ATTIRE_SLOTS = ['garment', 'neckline', 'sleeve', 'hem', 'outerwear', 'waist', 'accessories', 'footwear', 'fabric', 'motif'];
const CLAUSE_SLOTS = [...LOOK_SLOTS, ...ATTIRE_SLOTS, 'fx', 'camera', 'light', 'vignette'];   // 逐件出盲审条款的槽位（配角、兵器另有专名条款）
// 积木原文把别的槽位写进一句话时，档案句替代后，与档案句不符的积木条款要剔除（「头戴白纱长冠」之类）
const BUNDLE_CUE = /头戴|腰系|腰间系|腰悬|腰畔|脚蹬|足蹬|手持/;
// 积木原文里给写词人看的制作注记（「（须配背侧视角）」）不进提示词
const PRODUCTION_NOTE = /（须[^）]*）/g;
const PLACEHOLDER = text => `〔待起草模型补写：${text}〕`;
// 开放文本字段只有写成中文短语的才进文本（纯 ASCII 标签拼不进中文句；validate-sheet 对这种值报错）
const prose = s => (typeof s === 'string' && /[\u4e00-\u9fff]/.test(s) ? s.trim() : '');
const clean = z => String(z || '').replace(PRODUCTION_NOTE, '').trim();
const sentence = z => { const s = clean(z); return s ? (/[。！？]$/.test(s) ? s : s + '；') : ''; };
// 积木原文当一句话写进段落：分号改逗号，去掉句末标点
const asProse = z => clean(z).replace(/；/g, '，').replace(/[。；]$/, '');
const SKIN_ZH = { fair: '肤色白皙', fair_warm: '肤色白皙带暖', olive: '肤色橄榄', tan: '肤色偏深', bronzed: '肤色古铜', dark: '肤色黝黑' };
const BUILD_ZH = { slender_tall: '身段修长', slender: '身形纤细', average: '身形匀称', sturdy: '体格结实', broad: '肩背宽厚', plump: '体态丰腴' };
const BUILD_ZH_MALE = { slender_tall: '身形颀长', slender: '身形清瘦', plump: '体态富态' };   // 「身段修长」「身形纤细」是写女角的说法，男角换词
const EYE_ZH = { black: '黑瞳', dark: '深色眼瞳', dark_blue: '深蓝眼瞳', grey: '灰色眼瞳', amber: '琥珀色眼瞳', green: '绿色眼瞳', hazel: '榛色眼瞳' };
const HAIR_ZH = { black: '乌黑', dark_brown: '深棕', brown: '棕', chestnut: '栗色', auburn: '赤褐', grey: '花白', silver: '银白', white: '雪白' };
const HAIR_LEN_ZH = { bald: '', buzz: '短发贴头', short: '短发', shoulder: '及肩发', long: '长发', waist: '及腰长发' };
// 姿势粗类（POSES §四.8 唯一硬点：站/坐/跪/蹲/卧/悬）
const poseClassOf = text => {
  const t = String(text || '');
  for (const [re, label] of [[/坐|踞|榻/, '坐'], [/跪/, '跪'], [/蹲/, '蹲'], [/卧|躺/, '卧'], [/悬|凌空|腾空|踏云|御剑|御风而行/, '悬'], [/站|立/, '站']]) if (re.test(t)) return label;
  return '';
};
const fixedLabel = (confidence, evidence, basis) => (confidence === 'stated' ? `（原文 \`${evidence || '出处待补'}\`）` : '（原文未写，推定）');

// 出三件套草稿。bank＝loadBank()；res＝composeRecipe 的输出（取第 index 套）；
// opts：{ sheet 档案, name 中文名, realName 本名, index 套序（默认 1）, lock 设计锁（默认由 check-design 读） }
// 返回 { prompt, checklist, archive, notes, gate, placeholders }
export function composeDrafts(bank, res, opts = {}) {
  const notes = [];
  const rc = res.recipes[(opts.index || 1) - 1];
  if (!rc) return { error: `没有第 ${opts.index || 1} 套配方` };
  const ctx = res.context;
  const sheet = opts.sheet || {};
  const it = id => bank.byId.get(id);
  const styleRef = ctx.styleRef || 'FE-013';
  const style = STYLE[styleRef] || STYLE['FE-013'];
  if (!STYLE[styleRef]) notes.push(`画风垫图 ${styleRef} 没有登记开头句与风格锚，暂按 FE-013 写`);
  if (styleRef === 'FD-012') notes.push('FD-012 的颜料肌理句在书条目里没有成文依据，开头句按风格名写了一句中性描述——请写词的人按书条目定稿');
  const palette = bank.routing.palettesByBook?.[ctx.book] || {};
  const scene = ctx.sceneFixed || {};
  const name = opts.name || ctx.id;
  const title = `${name}${opts.realName ? `（${opts.realName}）` : ''}`;
  // 设计锁：没传就自己读（锚词表用来拼书目辨识度条款；设计闸复核也要它）
  let lock = opts.lock || null;
  if (!lock) { try { lock = loadLock(); } catch { /* 没有设计锁：锚词留空，设计闸复核时再报 */ } }
  const attireFixed = sheet.attireFixed || [];
  const entry = slot => (rc.slots[slot] || []).map(x => (x.kind === 'text'
    ? { kind: 'text', slot, text: x.text, fixed: true, confidence: x.confidence ?? null, source: x.source || 'sheet', basis: attireFixed.find(f => f.slot === slot && !f.blockId)?.basis, evidence: attireFixed.find(f => f.slot === slot && !f.blockId)?.evidence }
    : { ...x, kind: 'block', slot, item: it(x.id), basis: x.fixed ? attireFixed.find(f => f.blockId === x.id)?.basis : undefined, evidence: x.fixed ? attireFixed.find(f => f.blockId === x.id)?.evidence : undefined }));
  const zhOf = x => clean(x.kind === 'text' ? x.text?.zh : (x.text?.zh || x.item?.zh || ''));
  const isFemale = ctx.gender === 'female';
  // 画幅闸：画幅不够大时不加留白提示词（engine.mjs 文件头）。没带画幅信息的结果按够大走
  const canvas = ctx.canvas || null;
  const roomy = !canvas || canvas.roomy;
  const keepChecks = (list, what) => {                             // 画幅不够大时，要纸面留白的款不进清单（判据见 engine.mjs 的 MARGIN_CLAUSE）
    if (roomy) return list;
    const kept = marginKept(list);
    if (kept.length !== list.length) notes.push(`画幅不够大：清单里不出 ${what} 要纸面留白的 ${list.length - kept.length} 款——${list.filter(c => !kept.includes(c)).map(c => `「${c}」`).join('')}`);
    return kept;
  };
  const checksOf = x => {                                                   // 积木的盲审条款；档案句替代原文时剔除与档案句不符的条款；画幅不够大时再不出要纸面留白的款
    const all = x.item?.check || [];
    let kept = all;
    if (x.kind === 'block' && x.text?.zh) {
      kept = all.filter(c => !BUNDLE_CUE.test(c) || BUNDLE_CUE.test(x.text.zh));
      if (kept.length !== all.length) notes.push(`${LABEL[x.slot]}「${x.item.name}」用档案句替代积木原文，盲审条款里剔除了 ${all.length - kept.length} 条与档案句不符的`);
    }
    return keepChecks(kept, `${LABEL[x.slot]}「${x.item?.name || ''}」`);
  };
  const srcOf = x => (x.kind === 'text' && x.source === 'appearance' ? '（档案外貌锚点）'
    : !x.fixed ? '（原文未写，立绘自行设计）' : fixedLabel(x.confidence, x.evidence, x.basis));

  // ---- 身份、外貌、姿势 ----
  const a = sheet.appearance || {};
  const vibes = ctx.vibes || [];
  const idn = ctx.identity || {};
  const role = prose(idn.role) || [idn.faction, idn.rank].filter(Boolean).join('，');
  const who = `一位${AGE_LABEL[ctx.ageStage] || ''}${isFemale ? '女' : '男'}性${role ? `（${role}）` : ''}`;
  const person = [prose(a.face), [a.skin && SKIN_ZH[a.skin], a.build && (isFemale ? BUILD_ZH : { ...BUILD_ZH, ...BUILD_ZH_MALE })[a.build]].filter(Boolean).join('，'), a.eyes && EYE_ZH[a.eyes], prose(a.makeup)].filter(Boolean);
  const vibeText = vibes.join('');
  const hairEntries = LOOK_SLOTS.flatMap(entry);
  const hairText = hairEntries.map(zhOf).join('');
  const colorZh = a.hair?.color ? HAIR_ZH[a.hair.color] : '';
  const lenZh = a.hair?.length ? HAIR_LEN_ZH[a.hair.length] : '';
  const hairPrefix = a.hair?.length === 'bald' ? '光头' : [colorZh && !hairText.includes(colorZh) ? colorZh : '', lenZh && !hairText.includes(lenZh) ? lenZh : ''].join('');
  const hairLine = (hairPrefix ? hairPrefix + '，' : '') + hairEntries.map(x => sentence(zhOf(x))).join('');
  const posture = sheet.postureFixed ? (Array.isArray(sheet.postureFixed) ? sheet.postureFixed[0] : sheet.postureFixed) : null;
  const poseItem = rc.pose && !rc.pose.fixed ? it(rc.pose.id) : null;
  const poseZh = clean(poseItem ? poseItem.zh : [posture?.facing, posture?.legs, posture?.gaze].filter(Boolean).join('；')).replace(/。$/, '');
  // 粗类（POSES §四.8 唯一硬点）：库姿势带 attrs.poseClass（站／步／跃／坐／跪／蹲／卧／悬）；档案固定姿势从四轴文本识别
  const poseClass = (poseItem ? poseItem.attrs?.poseClass : '') || poseClassOf(poseZh) || (posture ? poseClassOf(`${posture.legs || ''}${posture.facing || ''}`) : '');
  const handSentence = rc.handContract?.sentence || '';
  const postureSource = posture ? (posture.confidence === 'stated' ? '原文姿势' : '档案固定姿势') : (poseItem ? '姿势库' : '');
  const postureBasis = posture ? (posture.confidence === 'stated' ? posture.evidence : posture.basis) : (poseItem ? `${poseItem.name}（${poseItem.id}）` : '');

  // ---- prompt.txt（B′ 顺序）----
  const p1 = `${style.open}${palette.contractSentence || ''}${ISOLATION}`;
  const vig = rc.visual.vignette ? it(rc.visual.vignette) : null;
  if (rc.visual.vignette && !vig) notes.push(`留白积木 ${rc.visual.vignette} 在库里找不到，构图句按「脚下不画立足物」写`);
  const fill = s => s.replace(/\{景\}/g, style.wash).replace(/\{纸\}/g, style.paper).replace(/\{边\}/g, style.edge);
  // 有场景＝档案场景写了地点或动态（只有个场景名的不算）：画幅不够大时这类图请景物收边，尽量不满幅（用户 2026-12-05「有场景的就尽量不要满幅」）
  const hasScene = Boolean(scene.place || scene.action);
  const framingZh = roomy ? (vig ? fill(FRAMING.zh) : fill(FRAMING.noIsland)) : hasScene ? fill(FRAMING.tightScene) : FRAMING.tight;
  const framing = roomy && style.framingEn ? `${framingZh}（${style.framingEn}）` : framingZh;
  const poseLine = rc.pose ? `${poseClass ? `（姿势粗类：${poseClass}）` : ''}${poseZh}${posture && handSentence ? `；${handSentence}` : ''}。` : '';
  // 机位原文也进提示词：清单里的机位条款只查提示词写明的事实（与姿势句重复之处由写词的人合并）。
  // 机位原文自带的占幅与环境母题不进草稿（2026-12-05 统一自测查出「人物仅占竖幅四成上下」「环境母题（大殿立柱、青铜巨棺…）」与占幅金标、档案场景打架）；
  // 画幅不够大时要纸面留白的小句（「脚下留白」）也不进
  const cameraZh = rc.visual.camera ? asProse(it(rc.visual.camera)?.zh).split('，').filter(c => !/占(?:竖幅|画面)|环境母题|体量参照/.test(c) && (roomy || !MARGIN_CLAUSE.test(c))).join('，') : '';
  const p2 = `${framing}：${who}${person.length ? '，' + person.join('，') : ''}${vibeText ? '，气质' + vibeText : ''}。${poseLine}${cameraZh ? `机位取${/^[0-9A-Za-z]/.test(cameraZh) ? ' ' : ''}${cameraZh}。` : ''}`;
  const attireParts = [];
  if (hairLine) attireParts.push(hairLine);
  for (const slot of ATTIRE_SLOTS) for (const x of entry(slot)) attireParts.push(sentence(zhOf(x)));
  const zeroSlots = (idn.zeroScope || []).filter(s => ['fabric', 'motif'].includes(s) && !entry(s).length);
  const p3 = attireParts.filter(Boolean).join('').replace(/；$/, '。') + (zeroSlots.length ? PLACEHOLDER(freeDesignGuide(ctx, zeroSlots)) : '');
  // 兵器段的两个来源：rc.weapon（积木件，带 carryText/形制句）；档案文字固定句（kind:'text'，无 id——
  // 2026-12-07 查出：type 固定句只进配方显示，提示词与清单都不渲染，徐公明的「连鞘长剑悬于左腰侧」整句被丢
  const weaponFixTexts = entry('weapon').filter(x => x.kind === 'text').map(x => zhOf(x)).filter(Boolean);
  const weaponText = rc.weapon ? clean(rc.weapon.carryText || it(rc.weapon.id)?.attrs?.gripText || it(rc.weapon.id)?.zh || '') : '';
  const propBits = [weaponFixTexts.join('；'), weaponText, rc.propContract?.structureZh && clean(rc.propContract.structureZh), ...entry('fx').map(x => sentence(zhOf(x)).replace(/[；。]$/, ''))].filter(Boolean);
  if (rc.weapon && handSentence && poseItem) propBits.push(handSentence);          // 道具与手位写在同一句（SKILL §4.2）；固定姿势的手位已跟在姿势句后
  const sceneLine = [scene.name ? `场景为${scene.name}` : '', scene.place].filter(Boolean).join('，');
  const sceneSent = sceneLine ? `${sceneLine}${scene.action ? `：${scene.action}` : ''}。` : '';
  const edgeSent = !roomy && hasScene && sceneLine ? `${SCENE_EDGE}。` : '';   // 收边小句紧跟景物描述
  // 孤岛留白小景的原文进场景段（原文自带「脚下」起头时不再叠一个）
  const vigProse = vig && rc.visual.vignette ? asProse(vig.zh).replace(/^脚下/, '') : '';
  const crowd = entry('crowd')[0];
  const crowdLine = crowd ? `${zhOf(crowd).replace(/[；。]$/, '')}，与主角保持明确构图间距、不抢正脸、不重叠肢体。` : '';
  // 光影原文里「兜帽或帽檐之内没有光线进入、内部纯黑不反光」是给戴帽兜的人物写的：着装与发式里没有兜帽帽檐时这两小句不进草稿（2026-12-05 统一自测查出）
  const headCovered = /兜帽|帽檐|风帽|斗篷|披风|面纱|帽/.test(`${hairText}${attireParts.join('')}`);
  const lightLine = entry('light').map(x => asProse(x.item?.zh || zhOf(x)).split('，').filter(c => headCovered || !/兜帽|帽檐之内|内部纯黑/.test(c)).join('，')).filter(Boolean).map(z => `${z}。`).join('');
  const p4 = `${propBits.length ? `${propBits.join('，')}。` : ''}${sceneSent}${edgeSent}${vigProse ? `脚下${vigProse}。` : ''}${crowdLine}${lightLine}${rc.weapon ? COMPLETE.armed : COMPLETE.bare}`;
  const margin = rc.visual.marginGuard ? it(rc.visual.marginGuard) : null;
  if (rc.visual.marginGuard && !margin) notes.push(`留白金标 ${rc.visual.marginGuard} 在库里找不到，文末金标句没写`);
  const p5 = `${margin ? `${clean(margin.zh)}${margin.en ? `（${clean(margin.en)}）` : ''}。` : ''}${NEGATIVE[styleRef] || NEGATIVE.default} ${style.anchor}`;
  const prompt = [p1, p2, p3, p4, p5].filter(Boolean).join('\n\n') + '\n';
  const placeholders = [...prompt.matchAll(/〔待起草模型补写：/g)].length;
  if (placeholders) notes.push(`提示词里有 ${placeholders} 处待补写的占位（原文没写的${zeroSlots.map(s => LABEL[s]).join('、')}）：由起草的模型按占位里的指引设计后替换，占位不能带进生图`);

  // ---- checklist.md（盲审唯一合同；条款只取提示词里写明的事实；第 1 条书目辨识度的格式被 check-design 依赖）----
  const factionText = idn.faction || '';
  const sceneTag = scene.confidence === 'stated' ? `（原文 \`${scene.evidence || '出处待补'}\`）` : (scene.basis ? `（推定：${scene.basis}）` : '');
  const head = [
    `# ${title} · ${scene.name || ctx.scene} 立绘 · 盲审清单`, '',
    `- **类型标签**：${isFemale ? '女' : '男'}｜${AGE_LABEL[ctx.ageStage] || ''}${vibeText ? '｜' + vibeText : ''}${factionText ? '｜' + factionText : ''}`,
    `- **阶段锁定**：${scene.name || ctx.scene}${sceneTag}。`,
    `- **画风垫图**：${styleRef}（${style.label}）`,
    ...(canvas && !roomy ? [`- **画幅**：${canvas.label}（不够大，不要求大片留白${hasScene ? '；有场景的尽量不满幅——景物铺到画幅边缘只记软条款' : ''}。用户 2026-12-05「画幅不够大的，没必要加留白提示词。够大的才留白」「有场景的就尽量不要满幅」）`] : []),
    `- **姿势来源与粗类**：${postureSource}${postureBasis ? `，依据：${postureBasis}` : ''}${poseClass ? `｜粗类：${poseClass}` : ''}${handSentence ? `｜手位：${handSentence}` : ''}`,
    `- **微字诀注记**：${MICRO_NOTE}`, '', RULE_LINE, '',
  ];
  const anchors = lock?.books?.[ctx.book]?.anchors || {};
  const hitIn = list => (list || []).filter(w => prompt.includes(w));
  const costumeHits = [...hitIn(anchors.costume), ...hitIn(anchors.motif)];
  const sceneHits = hitIn(anchors.scene);
  const namesWhere = pred => [...new Set([...LOOK_SLOTS, ...ATTIRE_SLOTS].flatMap(slot => entry(slot).filter(pred).map(x => x.item?.name || prose(x.text?.zh))))].filter(Boolean);
  const statedNames = namesWhere(x => x.fixed && x.confidence === 'stated');
  const inferredNames = namesWhere(x => x.fixed && x.confidence !== 'stated' && x.source !== 'appearance');
  const clause = [];
  clause.push(`1. [硬] 书目辨识度（≥3 锚）：①服制锚——${[...new Set([...costumeHits, ...statedNames])].join('、') || '（提示词里没有本书服制／纹样锚词，写词的人从 design-lock 的 anchors.costume／motif 里挑贴合人物的补进提示词）'}；②色彩锚——${(palette.contractSentence || '（本书没有色彩谱合同句）').replace(/。$/, '')}；③场景锚——${[...new Set([...sceneHits, scene.place, scene.name])].filter(Boolean).join('、') || '（档案没有写场景，写词的人从 design-lock 的 anchors.scene 里挑）'}。`);
  // 档案里的原文事实也要进清单（2026-12-05 统一自测：自动清单只列积木，黑发披散、头顶悬鼎这类身份事实一条都没有，而已入库的人工清单里它们正是硬条款）
  const factBits = [];
  if (a.eyes) factBits.push(EYE_ZH[a.eyes]);
  const hairFactZh = [a.hair?.color && HAIR_ZH[a.hair.color], a.hair?.length && HAIR_LEN_ZH[a.hair.length]].filter(Boolean).join('、');
  if (hairFactZh) factBits.push(`头发${hairFactZh}`);
  for (const x of hairEntries.filter(x => x.kind === 'text')) factBits.push(zhOf(x));
  if (factBits.length) clause.push(`${clause.length + 1}. [硬] 外貌事实（档案）：${factBits.join('；')}；与其中任一条不符即 fail。`);
  if (scene.action) clause.push(`${clause.length + 1}. ${scene.confidence === 'stated' ? '[硬]' : '[软]'} 场景动态（档案${scene.confidence === 'stated' ? '原文' : '推定'}）：${scene.action}${scene.confidence === 'stated' ? '；画面里的动作与标志性景物与这句不符即 fail' : '；协调即可'}。`);
  if (prose(a.face)) clause.push(`${clause.length + 1}. [软] 面容神态（档案）：${prose(a.face)}；神态相近即可，不以审美口味否决。`);
  if (rc.pose) clause.push(`${clause.length + 1}. [硬] 姿势粗类${poseClass ? `＝${poseClass}` : ''}：${poseZh}；画成与合同粗类不一致即 fail。`);
  // 两只手都按合同判、不加「被挡住不算不符」之类的放宽：2026-12-06 我按用户一句看图评论加过「回眸背身时手写在身前、被躯干挡住不算不符」，
  // 用户看图后叫停（「别加这个要求，就让它正常生成」，两只手都要正常显示），已撤
  if (handSentence) clause.push(`${clause.length + 1}. [硬] 手位合同：${handSentence}；出现第三只手、或任一只手与合同不符即 fail，此项不设 partial。`);
  if (rc.weapon) {
    const w = it(rc.weapon.id);
    const checks = keepChecks((w?.check || []).filter(c => !rc.weapon.carryText || !/握|持|执|手/.test(c)), `兵器·${w?.name || rc.weapon.id}`);
    if (checks.length) clause.push(`${clause.length + 1}. [硬] 兵器·${w.name || rc.weapon.id}（${rc.weapon.id}）：${checks.join('；')}；任一条不符即 fail。`);
  }
  for (const x of entry('weapon').filter(x => x.kind === 'text')) {
    const zh = zhOf(x);
    if (!zh) continue;
    const stated = x.confidence === 'stated';
    clause.push(`${clause.length + 1}. ${stated ? '[硬]' : '[软]'} 兵器（档案固定句）：${zh}${stated ? '；画面与这句不符即 fail' : '；协调即可'}。`);
  }
  for (const slot of CLAUSE_SLOTS) for (const x of entry(slot)) {
    const checks = checksOf(x);
    if (!checks.length) continue;
    clause.push(`${clause.length + 1}. [硬] ${LABEL[slot]}${x.item ? `·${x.item.name}（${x.id}）` : ''}${x.fixed && x.confidence === 'stated' ? `（原文 \`${x.evidence || ''}\`）` : ''}：${checks.join('；')}；任一条不符即 fail。`);
  }
  if (crowd?.item) clause.push(`${clause.length + 1}. [硬] 配角叙事填充规范·${crowd.item.name}（${crowd.id}）：${keepChecks(crowd.item.check || [], `配角·${crowd.item.name}`).join('；')}；配角与主角肢体重叠或抢正脸即 fail。`);
  if (crowd && !crowd.item) clause.push(`${clause.length + 1}. [硬] 配角叙事填充规范：${zhOf(crowd)}；配角与主角肢体重叠或抢正脸即 fail。`);
  // 构图条款：画幅够大时查远景留白；不够大时只查完整入画与头顶留白（校准-占幅口径的硬口径），不要求大片留白。
  // 不够大而档案写了场景：另列一条软条款请景物收边（用户 2026-12-05「有场景的就尽量不要满幅」——「尽量」，不否决）
  clause.push(roomy
    ? `${clause.length + 1}. [硬] 构图完整与远景留白：自发顶至双足与衣摆完整入画无裁切，整体约占竖幅 55%–60%（占幅数值 [软]，不裁切＋头顶留白 [硬]），画幅四边与四角保持${style.paper}，无封闭边框或压角景物。`
    : `${clause.length + 1}. [硬] 构图完整：自发顶至双足与衣摆完整入画无裁切，头顶上方留出空隙、不贴画幅上缘；画幅 ${canvas.label} 不够大，不要求大片留白。`);
  if (!roomy && hasScene) clause.push(`${clause.length + 1}. [软] 场景收边（尽量）：场景景物向画幅边缘渐淡收住、不铺满四边四角、不漫过人物头顶上方，画幅四边与四角留有${style.edge}；「尽量」项——做到与否只作质量提示，不否决。`);
  clause.push(`${clause.length + 1}. [硬] 零文字零印章与画风：全图无印章、红戳、题字、签名或水印；保留 ${style.medium}，禁止厚涂 CG 或赛璐璐风。`);
  if (inferredNames.length) clause.push(`${clause.length + 1}. [软] 推定补足细节：${inferredNames.join('、')}均为依档案推定补足，协调即可。`);
  const checklist = head.join('\n') + clause.join('\n') + '\n';

  // ---- archive.md 骨架（读者可见档案：原文事实第一，不塞生图技术词）----
  const looks = [a.skin && SKIN_ZH[a.skin], a.build && BUILD_ZH[a.build], prose(a.makeup)].filter(Boolean).join('，');
  const identityLine = [prose(idn.role) || [idn.faction, idn.rank].filter(Boolean).join('，'), idn.realm?.value ? `境界 ${idn.realm.value}` : '', sheet.identity?.tier && TIER_ZH[sheet.identity.tier] ? `世俗身份：${TIER_ZH[sheet.identity.tier]}` : ''].filter(Boolean).join('；');
  const statedEv = [...new Set([...LOOK_SLOTS, ...ATTIRE_SLOTS].flatMap(entry).filter(x => x.fixed && x.confidence === 'stated' && x.evidence).map(x => x.evidence))];
  // 推定项的依据给写词的人看（NOTES），读者可见的档案里只标「原文未写，推定」
  for (const x of [...LOOK_SLOTS, ...ATTIRE_SLOTS].flatMap(entry)) {
    if (x.fixed && x.confidence !== 'stated' && x.source !== 'appearance') notes.push(`推定依据：${LABEL[x.slot]}${x.item ? `「${x.item.name}」` : '（档案固定句）'}——${x.basis || '（档案没写推定依据）'}`);
  }
  if (scene.basis && scene.confidence !== 'stated') notes.push(`推定依据：场景「${scene.name || ''}」——${scene.basis}`);
  if (posture?.basis && posture.confidence !== 'stated') notes.push(`推定依据：姿势——${posture.basis}`);
  if (sheet.notes) notes.push(`档案备注（给写词的人）：${sheet.notes}`);
  const hairArch = [hairPrefix, ...hairEntries.map(x => `${zhOf(x)}${srcOf(x)}`)].filter(Boolean).join('，');
  const arch = [
    `# ${title} · 着装档案（${[ctx.bookTitle || ctx.book, role].filter(Boolean).join(' · ')}）`, '',
    `- **类型标签**：${isFemale ? '女' : '男'}｜${AGE_LABEL[ctx.ageStage] || ''}${vibeText ? '｜' + vibeText : ''}${factionText ? '｜' + factionText : ''}`,
    `- **身份**：${identityLine || '（档案未写）'}${sheet.identity?.tierEvidence ? `（身份档出处 \`${sheet.identity.tierEvidence}\`）` : ''}`, '',
    '## 统一外貌锚点', '',
    `- **容貌与体态**：${[prose(a.face), looks].filter(Boolean).join('，') || '（档案未写）'}。`,
    ...(hairArch ? [`- **发式**：${hairArch}。`] : []),
    ...(vibeText ? [`- **气质神态**：${vibes.join('、')}。`] : []), '',
    `## 着装${[idn.faction, statedEv.length ? statedEv.join('；') : ''].filter(Boolean).length ? `（${[idn.faction, statedEv.length ? statedEv.join('；') : ''].filter(Boolean).join(' · ')}）` : ''}`, '',
    ...ATTIRE_SLOTS.flatMap(slot => entry(slot).map(x => `- **${LABEL[slot]}**：${x.item ? `${x.item.name}——` : ''}${zhOf(x)}${srcOf(x)}`)),
    ...(zeroSlots.length ? [`- **${zeroSlots.map(s => LABEL[s]).join('与')}**：原著没有写明，由立绘起草时按人物身份与本书世界观自行设计。`] : []),
    '', '## 成名场景与动态姿势', '',
    `- **场景**：${[scene.name, scene.place, scene.action].filter(Boolean).join('，')}${scene.confidence === 'stated' ? `（原文 \`${scene.evidence || '出处待补'}\`）` : '（原文未写，推定）'}`,
    ...(posture ? [
      '- **姿势（四轴）**：',
      `  - ①朝向视角：${posture.facing}。`,
      `  - ②重心下肢：${posture.legs}。`,
      `  - ③双臂手位（观者视角）：${posture.hands}。`,
      `  - ④视线头颈：${posture.gaze}。`,
      `  - 姿势粗类${poseClass ? `＝${poseClass}` : ''}；来源＝${postureSource}${posture.confidence === 'stated' ? `（原文 \`${posture.evidence || '出处待补'}\`）` : '（原文未写，推定）'}。`,
    ] : poseItem ? [`- **姿势**：${poseZh}${srcOf({ fixed: false })}。`, `  - 姿势粗类${poseClass ? `＝${poseClass}` : ''}；来源＝姿势库 ${poseItem.name}（${poseItem.id}）。`] : []),
    '',
  ];
  const archive = arch.filter((x, i, arr) => !(x === '' && arr[i - 1] === '')).join('\n');
  if (!/[\u4e00-\u9fff]/.test(prose(a.face || '') + looks + hairLine)) notes.push('档案的 appearance 没有可用的外貌描述：人物句只有身份，写词的人按建档记录补容貌与体态');

  // ---- 设计闸复核 ----
  let gate = null;
  try { gate = checkTexts(ctx.book, prompt, checklist, lock || loadLock()); } catch (e) { notes.push(`设计闸复核没跑起来：${e.message}`); }
  return { prompt, checklist, archive, notes: [...new Set(notes)], gate, placeholders };
}
