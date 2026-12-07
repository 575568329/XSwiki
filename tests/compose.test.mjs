// 三件套拼草稿（迁移步 3D，设计稿第六节「三件套草稿由引擎按槽位模板全自动拼」、第十一节暂定的 B′ 写法）的回归测试：
// lib/compose.mjs 与 pick-recipe --character --draft 命令行。仓库内文件只读（人物档案 sheet.json、设计锁）；
// 写操作落在系统临时目录，不碰人物正式目录。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadBank } from '../analysis/立绘成品/lib/bank.mjs';
import { composeRecipe, BIG_CANVAS, MARGIN_CLAUSE, marginKept } from '../analysis/立绘成品/lib/engine.mjs';
import { composeDrafts, freeDesignGuide } from '../analysis/立绘成品/lib/compose.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TOOLS = path.join(ROOT, 'analysis', '立绘成品');
const bank = loadBank();
const run = args => spawnSync('node', [path.join(TOOLS, 'pick-recipe.mjs'), ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const inTemp = label => fs.mkdtempSync(path.join(os.tmpdir(), label));
const baiyueSheet = JSON.parse(fs.readFileSync(path.join(TOOLS, 'books', 'xuanjianxianzu', 'baiyue', 'sheet.json'), 'utf8'));
const scene = (key, extra = {}) => [{ name: '测试场景', confidence: 'inferred', basis: '测试', sceneKey: key, ...extra }];
// 出配方再拼草稿；opts.recipe 给引擎、opts.compose 给拼草稿（name／realName／index／lock）。
// 这里的用例多数查的是留白那一套，默认按够大的画幅出（画幅闸：默认画幅 1344x1792 不够大、不留白，见下面「画幅闸」用例）；要小画幅写 recipe: { canvas: undefined }
const make = (sheet, opts = {}) => { const { recipe, compose } = opts; return { res: composeRecipe(bank, sheet, { usageEmpty: true, canvas: BIG_CANVAS, ...recipe }), sheet }; };
const draftOf = (made, opts = {}) => composeDrafts(bank, made.res, { sheet: made.sheet, ...opts.compose });
const paras = prompt => prompt.trim().split(/\n\n/);
const ids = (rc, slot) => (rc.slots[slot] || []).filter(x => x.kind === 'block').map(x => x.id);
const TAG = /[\u4e00-\u9fff][a-z]+_[a-z_]+|[a-z]+_[a-z_]+[\u4e00-\u9fff]/;      // 蛇形标签粘在中文上
const TECH = ['占幅', '金标', '机位', 'prompt', '负面合同', '积木', '配方', '引擎', 'check-design', '过审 prompt'];
const ZERO_BOTH = { id: 'z1', book: 'xuanjianxianzu', gender: 'female', ageStage: 'young_adult', identity: { tier: 'commoner', zeroDescription: true, zeroDescriptionScope: ['fabric', 'motif'] }, sceneFixed: scene('sect_quiet') };

test('白月：B′ 顺序五段，全中文，风格锚在文末只出现一次；没有标签、制作注记、英文合同段', () => {
  const made = make(baiyueSheet);
  assert.equal(made.res.ok, true, made.res.errors.join(' | '));
  const d = draftOf(made, { compose: { name: '白月', realName: '殷白月' } });
  assert.equal(d.error, undefined);
  const p = paras(d.prompt);
  assert.equal(p.length, 5, `应为五段：\n${d.prompt}`);
  assert.ok(p[0].startsWith('伊吹五月式手绘水墨古风人物画'), '第一段是画风定位块');
  assert.ok(p[0].includes('画面以鉴铜青灰、素白与淡墨为基调'), '第一段带本书色彩谱合同句');
  assert.ok(p[0].includes('参考图仅用于提取笔触、媒介与质感，不得延续参考图'), '第一段带风格隔离声明');
  assert.ok(p[1].startsWith('远景全身立绘，平视视角'), '第二段是构图占幅留白');
  assert.ok(p[1].includes('：一位青年女性（观化道紫府女真人，卫悬因门下弟子），面容姣好清丽'), '身份气质接在构图句后');
  assert.ok(p[1].includes('，气质清冷端庄。'), '气质');
  assert.ok(p[1].includes('（姿势粗类：站）御风临阶'), '姿势带粗类（站，不是「立」）');
  assert.ok(p[1].includes(`；${baiyueSheet.postureFixed.hands}。`), '档案固定姿势：手位跟在姿势句后');
  assert.ok(p[1].includes('机位取 3/4 侧背机位，人物背向镜头约四分之三侧身'), '机位原文进提示词（清单的机位条款只查写明的事实）');
  assert.ok(p[2].startsWith('乌黑长发，乌发梳成高耸发鬓'), '第三段从发式起（外貌→着装逐件）');
  assert.ok(p[2].includes('素白底暗金细边淡墨黑云玄纹羽氅式宽袖道袍'), '档案固定句原样进提示词');
  assert.ok(p[3].startsWith('场景为观化道高阁临风凝望，北地观化道高阁青石长阶：'), '第四段是场景小景');
  const vig = bank.byId.get(made.res.recipes[0].visual.vignette);
  assert.ok(vig && p[3].includes(`脚下${vig.zh.replace(/；/g, '，')}。`), `孤岛留白小景原文进场景段：${p[3]}`);
  assert.ok(p[3].endsWith('主角自发顶至双足与衣摆完整入画零裁切。'), '构图完整性收尾；空手的人物不提兵器');
  assert.ok(!p[3].includes('灵舟'), '配角不该抽到与档案场景对不上的灵舟船尾');
  assert.ok(p[4].includes('No seals, no red stamps, no calligraphy, no signature, no text, no watermark anywhere in the image.'), '英文元素级负面合同');
  assert.ok(p[4].trim().endsWith('全图保持纯粹伊吹五月式手绘水墨古风质感，禁止现代 CG 光效、厚涂油画、赛璐璐动漫风与写实摄影感。'), '文末全图风格锚在最末');
  assert.equal(d.prompt.split('全图保持纯粹伊吹五月').length, 2, '风格锚只出现一次');
  assert.equal(d.prompt.split('参考图仅用于提取笔触').length, 2, '风格隔离声明只出现一次');
  assert.ok(!TAG.test(d.prompt), `蛇形标签拼进了提示词：${d.prompt.match(TAG)?.[0]}`);
  assert.ok(!/（须配/.test(d.prompt), '积木原文里的制作注记不进提示词');
  assert.ok(!/CONTRACT:/.test(d.prompt), '英文合同段不进提示词');
});

test('原文没写的料子／纹样：占位放在着装段末尾，带自由发挥指引，占位数如实报', () => {
  const d = draftOf(make(baiyueSheet));
  assert.equal(d.placeholders, 1);
  const p = paras(d.prompt);
  assert.ok(p[2].endsWith('〕'), `占位在着装段末尾：${p[2].slice(-40)}`);
  assert.ok(p[2].includes('〔待起草模型补写：这个人物的衣料原著没有写明'), '白月只缺衣料');
  assert.ok(!p[2].includes('衣料与纹样原著没有写明'), '纹样原文有写（#940），不在占位里');
  assert.ok(p[2].includes('请按人物身份与《玄鉴仙族》的世界观自行设计——人物是修士，可按境界高低调整'), '指引按书名、按修士身份写');
  assert.ok(!p[2].includes('不要用五爪龙'), '只缺衣料时不提纹样的禁用清单');
  assert.ok(d.notes.some(n => n.includes('1 处待补写的占位') && n.includes('衣料')), d.notes.join(' | '));
  const both = draftOf(make(ZERO_BOTH));
  assert.equal(both.placeholders, 1, '料子纹样都缺：合成一处占位');
  assert.ok(both.prompt.includes('这个人物的衣料与纹样原著没有写明') && both.prompt.includes('不要用五爪龙') && both.prompt.includes('人物是凡人，粗布麻衣即可'));
});

test('盲审清单：书目辨识度排第一（check-design 依赖的格式）；条款只列配方里的积木；槽位用中文名；推定项归软条款', () => {
  const made = make(baiyueSheet);
  const d = draftOf(made, { compose: { name: '白月', realName: '殷白月' } });
  assert.ok(d.gate?.pass, `设计闸应通过：${JSON.stringify(d.gate?.problems)}`);
  const lines = d.checklist.split('\n').filter(l => /^\d+\. \[/.test(l));
  assert.ok(lines[0].startsWith('1. [硬] 书目辨识度（≥3 锚）：①服制锚——'), lines[0]);
  for (const w of ['羽氅', '紫丝绦', '淡墨黑云玄纹']) assert.ok(lines[0].includes(w), `书目辨识度应含 ${w}：${lines[0]}`);
  assert.ok(lines[0].includes('②色彩锚——画面以鉴铜青灰、素白与淡墨为基调') && lines[0].includes('③场景锚——'), lines[0]);
  assert.ok(d.checklist.includes('[硬] 姿势粗类＝站：御风临阶'), '粗类写站');
  assert.ok(d.checklist.includes(`[硬] 手位合同：${baiyueSheet.postureFixed.hands}`));
  // 档案事实也进清单（2026-12-05 统一自测补）：发色发长是硬条款，推定的场景动态与面容神态是软条款
  assert.ok(d.checklist.includes('[硬] 外貌事实（档案）：头发乌黑、长发；'), '档案的发色发长进清单');
  assert.ok(d.checklist.includes('[软] 场景动态（档案推定）：'), '推定的场景动态是软条款');
  assert.ok(d.checklist.includes('[软] 面容神态（档案）：面容姣好清丽'), '面容神态是软条款');
  assert.ok(d.checklist.includes('[硬] 腰饰·紫丝绦（ha_wai_04）（原文 `#947`）：'), '原文固定项带出处');
  assert.ok(d.checklist.includes('[硬] 纹样·淡墨黑云玄纹（mo_ink_black_clouds）（原文 `#940`）：'));
  assert.ok(d.checklist.includes('[硬] 配角叙事填充规范·'), '配角条款用专名');
  assert.ok(d.checklist.includes('[硬] 构图完整与远景留白：') && d.checklist.includes('[硬] 零文字零印章与画风：全图无印章') && d.checklist.includes('保留 FE-013 手绘水墨毛笔线稿'));
  assert.ok(d.checklist.includes('[软] 推定补足细节：'), '推定项归软条款');
  assert.ok(!/\] (crowd|camera|light|vignette|hair|headwear|garment|neckline|sleeve|hem|outerwear|waist|accessories|footwear|fabric|motif|fx)·/.test(d.checklist), '槽位键不漏进清单');
  assert.ok(!TAG.test(d.checklist), `蛇形标签漏进清单：${d.checklist.match(TAG)?.[0]}`);
  // 逐件条款里的积木都在配方里；配方里的积木（兵器另走携行句）原文都写进了提示词
  const rc = made.res.recipes[0];
  const inRecipe = new Set(Object.values(rc.slots).flat().filter(x => x.kind === 'block').map(x => x.id));
  for (const m of d.checklist.matchAll(/\] \[硬\] [^：]+?（([a-z]+_[a-z0-9_]+)）/g)) assert.ok(inRecipe.has(m[1]), `清单里的 ${m[1]} 不在配方里`);
  const strip = z => z.replace(/（须[^）]*）/g, '').replace(/；/g, '，');
  for (const [slot, list] of Object.entries(rc.slots)) for (const x of list) {
    if (x.kind === 'text') { assert.ok(d.prompt.includes(x.text.zh), `档案句没进提示词：${x.text.zh}`); continue; }
    assert.ok(strip(d.prompt).includes(strip(x.text?.zh || bank.byId.get(x.id).zh)), `${slot} ${x.id} 的原文没进提示词`);
  }
  for (const id of [rc.visual.camera, rc.visual.lighting, rc.visual.vignette].filter(Boolean)) assert.ok(strip(d.prompt).includes(strip(bank.byId.get(id).zh)), `视觉积木 ${id} 的原文没进提示词`);
});

test('画幅闸（用户 2026-12-05「画幅不够大的，没必要加留白提示词。够大的才留白」）：默认画幅下构图句只说完整入画与头顶空隙，不带金标句、不抽留白小景；清单不出现要纸面留白的款，构图条款只查完整与头顶留白', () => {
  const made = make(baiyueSheet, { recipe: { canvas: undefined } });          // 不给画幅＝引擎按默认画幅 1344x1792
  assert.equal(made.res.ok, true, made.res.errors.join(' | '));
  assert.equal(made.res.context.canvas.roomy, false);
  const rc = made.res.recipes[0];
  assert.equal(rc.visual.marginGuard, null, '画幅不够大不带留白金标句');
  assert.equal(rc.visual.vignette, null, '画幅不够大不抽留白小景');
  const d = draftOf(made, { compose: { name: '白月', realName: '殷白月' } });
  assert.ok(d.gate?.pass, `设计闸应通过：${JSON.stringify(d.gate?.problems)}`);
  const p = paras(d.prompt);
  assert.equal(p.length, 5, `仍是五段：\n${d.prompt}`);
  // 画风开头句是画风描述，不动；构图句换成只说完整入画与头顶空隙。白月的档案写了场景地点与动态：人物照旧不缩小，只请景物收边、四边留一圈窄边
  //（用户 2026-12-05「有场景的就尽量不要满幅」）；「不漫过人物头顶上方」是验证图 S3／S4 查出来的——不说这半句，模型把楼阁画到头顶以上，上方两角全满
  assert.ok(p[0].includes('保留细腻生宣纸纹质感与大片透气留白'), '画风开头句里的「透气留白」是画风描述，不随画幅闸去掉');
  assert.ok(p[1].startsWith('全身立绘，平视视角，人物居中，自发顶至双足与衣摆完整入画，头顶上方留出空隙、不贴上缘；场景景物向四周渐淡收住、不铺满画幅，不漫过人物头顶上方，画幅四边与四角留出一圈空白生宣纸边：一位青年女性（观化道紫府女真人'), p[1].slice(0, 130));
  assert.ok(p[1].includes('机位取 3/4 侧背机位'), '机位原文照进');
  assert.ok(p[3].includes('北地寒风拂卷宽袖道氅与深紫丝绦，临风凝望远方南北战局。场景景物只画人物脚下与身后一带、不漫过人物头顶上方的空处，向画幅边缘渐淡收住、不铺到画幅四边。'), `收边小句紧跟景物描述：${p[3].slice(0, 150)}`);
  assert.ok(p[3].endsWith('主角自发顶至双足与衣摆完整入画零裁切。'), '构图完整性收尾照旧');
  assert.ok(p[4].startsWith('No seals, no red stamps'), `文末不再有留白金标句：${p[4].slice(0, 60)}`);
  for (const w of ['远景全身', '占竖幅', '晕散消融', '保留大片', '纯白生宣纸留白', 'Wide distant', '脚下留白', '金标']) assert.ok(!d.prompt.includes(w), `画幅不够大，提示词不该有「${w}」`);
  // 清单：画幅写明；构图条款只查完整入画与头顶留白；景物收边是软条款（尽量，不否决）；没有留白小景条款；全库的要纸面留白的款一条都不出现
  assert.ok(d.checklist.includes('- **画幅**：1344x1792（不够大，不要求大片留白；有场景的尽量不满幅——景物铺到画幅边缘只记软条款。'), d.checklist);
  assert.ok(d.checklist.includes('[硬] 构图完整：自发顶至双足与衣摆完整入画无裁切，头顶上方留出空隙、不贴画幅上缘；画幅 1344x1792 不够大，不要求大片留白。'), d.checklist);
  assert.ok(d.checklist.includes('[软] 场景收边（尽量）：场景景物向画幅边缘渐淡收住、不铺满四边四角、不漫过人物头顶上方，画幅四边与四角留有一圈空白生宣纸边；「尽量」项——做到与否只作质量提示，不否决。'), d.checklist);
  const softLine = d.checklist.split('\n').find(l => l.includes('场景收边'));
  assert.ok(/^\d+\. \[软\] /.test(softLine), `收边必须是软条款：${softLine}`);
  assert.ok(!d.checklist.includes('构图完整与远景留白') && !/^\d+\. \[[硬软]\] 留白·/m.test(d.checklist), d.checklist);
  assert.ok(d.checklist.includes('[硬] 零文字零印章与画风：'), '其余条款照旧');
  for (const it of bank.byId.values()) for (const c of it.check || []) if (MARGIN_CLAUSE.test(c)) assert.ok(!d.checklist.includes(c), `画幅不够大，清单不该有留白款「${c}」（${it.id}）`);
  assert.ok(made.res.notes.some(n => n.startsWith('画幅 1344x1792 不够大')), '引擎要说明画幅闸');
  // 同一份档案给够大的画幅：留白那一套照旧
  const big = draftOf(make(baiyueSheet), { compose: { name: '白月', realName: '殷白月' } });
  assert.ok(big.prompt.includes('远景全身立绘，平视视角，人物缩小居中约占竖幅五成半至六成高度') && big.prompt.includes('画幅四边与四角保留大片纯白生宣纸留白'));
  assert.ok(big.checklist.includes('[硬] 构图完整与远景留白：') && !big.checklist.includes('- **画幅**'));
});

test('画幅闸与别的件：件自己的要纸面留白的款在不够大的画幅上不进清单（提示词里机位的「脚下留白」小句也不进），够大时照旧；写错的画幅是用法错', () => {
  // 钉死特效「踏波浅青水墨涟漪」（第 3 款「消失于宣纸留白」）与机位「正向居中平视全身」（第 4 款「脚下留白、双脚完整入画」）
  const sheet = { ...ZERO_BOTH, identity: { tier: 'noble' } };
  const clauseOf = (d, id) => { const line = d.checklist.split('\n').find(l => l.includes(`（${id}）`)); assert.ok(line, `清单缺 ${id} 的条款`); return { line, parts: line.slice(line.indexOf('：') + 1).replace(/；任一条不符即 fail。$/, '').split('；') }; };
  for (const [canvas, label, fxN, camN] of [[undefined, '小画幅', 2, 3], [BIG_CANVAS, '大画幅', 3, 4]]) {
    const made = make(sheet, { recipe: { canvas, pin: { fx: 'fx_06', camera: 'ca_frontal_centered' } } });
    assert.equal(made.res.ok, true, `${label}：${made.res.errors.join(' | ')}`);
    const d = draftOf(made);
    const fx = clauseOf(d, 'fx_06'), cam = clauseOf(d, 'ca_frontal_centered');
    assert.equal(fx.parts.length, fxN, `${label} 特效条款 ${fx.parts.length} 款：${fx.line}`);
    assert.equal(cam.parts.length, camN, `${label} 机位条款 ${cam.parts.length} 款：${cam.line}`);
    assert.equal(fx.line.includes('消失于宣纸留白'), canvas != null, `${label}：${fx.line}`);
    assert.equal(cam.line.includes('脚下留白'), canvas != null, `${label}：${cam.line}`);
    assert.equal(d.prompt.includes('脚下留白'), canvas != null, `${label}：机位原文的「脚下留白」小句`);
    assert.ok(d.prompt.includes('水纹向外侧宣纸留白处渐渐淡去'), `${label}：特效原文照进提示词（动句会把主描述一起切掉，原文不拆）`);
    assert.equal(d.notes.filter(n => n.startsWith('画幅不够大：清单里不出')).length, canvas == null ? 2 : 0, d.notes.join(' | '));
    // 这份合成档案的场景只有个名字、没写地点与动态：不算「有场景」，小画幅上也不请景物收边
    assert.ok(!d.checklist.includes('场景收边') && !d.prompt.includes('向画幅边缘渐淡收住'), `${label}：没有景物可收，不该出收边句`);
  }
  const bad = make(sheet, { recipe: { canvas: 'abc' } });
  assert.equal(bad.res.ok, false);
  assert.ok(bad.res.errors[0].startsWith('U: --canvas'), bad.res.errors[0]);
});

test('档案骨架：读者可见，不带生图技术词与推定依据；原文／推定／库配分得清；备注只给写词的人', () => {
  const d = draftOf(make(baiyueSheet), { compose: { name: '白月', realName: '殷白月' } });
  const a = d.archive;
  assert.ok(a.startsWith('# 白月（殷白月） · 着装档案（玄鉴仙族 · 观化道紫府女真人，卫悬因门下弟子）'), a.split('\n')[0]);
  for (const w of TECH) assert.ok(!a.includes(w), `档案里不该有「${w}」`);
  assert.ok(!a.includes('推定依据') && !a.includes(baiyueSheet.notes), '推定依据与档案备注是给写词的人的，不进档案');
  assert.ok(d.notes.some(n => n.startsWith('推定依据：主装束「软缎鱼尾包臀长裙」——')) && d.notes.some(n => n.includes('档案备注（给写词的人）')), d.notes.join(' | '));
  assert.ok(a.includes('- **身份**：观化道紫府女真人，卫悬因门下弟子；境界 紫府；世俗身份：平民'), '身份行：角色、境界、世俗身份档都翻成中文');
  assert.ok(a.includes('- **发式**：乌黑长发，乌发梳成高耸发鬓，云鬓贴颊（原文未写，推定），一支素玉简簪斜插发髻，无雕无饰（原文未写，推定）。'), a.split('\n').find(l => l.startsWith('- **发式**')));
  assert.ok(a.includes('- **腰饰**：紫丝绦——紫丝绦系腰垂下双穗（原文 `#947`）'), '原文写死的带出处');
  assert.ok(a.includes('（原文未写，立绘自行设计）'), '轮换出来的件不标成推定');
  assert.ok(a.includes('- **外披**：素白底暗金细边淡墨黑云玄纹羽氅式宽袖道袍（原文未写，推定）'), '档案固定句不带多余的破折号');
  assert.ok(a.includes('- **衣料**：原著没有写明，由立绘起草时按人物身份与本书世界观自行设计。'));
  assert.ok(a.includes('①朝向视角：御风临阶') && a.includes('③双臂手位（观者视角）：') && a.includes('姿势粗类＝站'), '四轴照档案');
  assert.ok(!TAG.test(a) && !a.includes('；。'), '没有标签、没有「；。」');
});

test('姿势库路径与兵器：粗类从姿势句识别；兵器与手位同段；带兵器才提「兵器与衣摆完整入画」', () => {
  const spell = make({ id: 'c2', book: 'doupocangqiong', gender: 'female', ageStage: 'young_adult', vibes: ['飒爽'], identity: { tier: 'commoner', role: '散修' }, sceneFixed: scene('battle_spell') });
  const rc = spell.res.recipes[0];
  assert.ok(rc.weapon && !rc.pose.fixed, `斗法应有兵器和库姿势：${JSON.stringify({ weapon: rc.weapon, pose: rc.pose })}`);
  const d = draftOf(spell);
  const p = paras(d.prompt);
  assert.ok(/（姿势粗类：(站|步|跃|坐|跪|蹲|卧|悬)）/.test(p[1]), `姿势句前应有粗类：${p[1].slice(-120)}`);
  assert.ok(p[1].includes(bank.byId.get(ids(rc, 'pose')[0]).zh.replace(/（须[^）]*）/g, '')), '库姿势原文进提示词');
  assert.ok(!p[1].includes('。。'), '姿势句末不加重复句号');
  assert.ok(p[3].includes(rc.handContract.sentence), '兵器与手位写在同一句（同段）');
  assert.ok(p[3].endsWith('主角自发顶至双足、兵器与衣摆完整入画零裁切。'));
  assert.ok(d.checklist.includes('- **姿势来源与粗类**：姿势库，依据：') && d.archive.includes('来源＝姿势库 '), '清单与档案写明姿势来自姿势库');
  // 没写 postureFixed 的人物：档案里不出现四轴
  assert.ok(!d.archive.includes('①朝向视角'), '库姿势不伪造四轴');
});

test('西幻书：按钢笔通道的垫图写开头句与留白用纸，不带水墨专属句', () => {
  const d = draftOf(make({ id: 'c3', book: 'guimizhizhu', gender: 'male', ageStage: 'adult', vibes: ['端庄'], identity: { tier: 'noble', role: '侦探', faction: '值夜者' }, sceneFixed: scene('western_society') }));
  assert.ok(d.prompt.startsWith('复古钢笔排线·暗调羊皮纸插画风'), d.prompt.slice(0, 40));
  assert.ok(!d.prompt.includes('生宣'), '钢笔通道不写生宣');
  assert.ok(!d.prompt.includes('No seals'), '钤印负面合同只给水墨垫图');
  assert.ok(d.prompt.includes('No text, no watermark, no signature anywhere in the image.'));
  assert.ok(d.prompt.trim().endsWith('全图保持复古钢笔排线·暗调羊皮纸插画风质感，禁止现代 CG 光效、厚涂油画、赛璐璐动漫风与写实摄影感。'));
  assert.ok(d.checklist.includes('FH-040（复古钢笔排线·暗调羊皮纸）'));
});

test('自由发挥指引：按身份档与境界写约束，只约束原文没写的项', () => {
  const ctx = { book: 'dafengdagengren', bookTitle: '大奉打更人', identity: { tier: 'royal', realm: null, zeroScope: ['fabric', 'motif'] } };
  assert.ok(freeDesignGuide(ctx).includes('人物是帝王皇室，可用明黄与十二章') && freeDesignGuide(ctx).includes('不要用五爪龙'));
  assert.ok(freeDesignGuide({ ...ctx, identity: { ...ctx.identity, realm: { value: '三品' } } }).includes('人物是修士'));
  assert.ok(!freeDesignGuide(ctx, ['fabric']).includes('不要用五爪龙'), '只缺料子时不管纹样');
  assert.ok(freeDesignGuide(ctx, ['fabric']).includes('这个人物的衣料原著没有写明'));
});

test('命令行 --draft：默认写 _tmp/work/drafts 或 --out-dir，已有文件不覆盖，--in-place 写人物目录；待补占位没补时退出码 1', () => {
  const tmp = inTemp('compose-cli-');
  try {
    const dir = path.join(tmp, 'books', 'xuanjianxianzu', 'baiyue');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'sheet.json'), JSON.stringify(baiyueSheet, null, 2), 'utf8');
    const out = path.join(tmp, 'drafts');
    const base = ['--character', 'xuanjianxianzu/baiyue', '--work', tmp, '--no-usage', '--draft', '--out-dir', out, '--name', '白月'];
    let r = run(base);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    for (const f of ['prompt.txt', 'checklist.md', 'archive.md', 'NOTES.md']) assert.ok(fs.existsSync(path.join(out, f)), `缺 ${f}`);
    const notes = fs.readFileSync(path.join(out, 'NOTES.md'), 'utf8');
    for (const s of ['# 三件套草稿说明（给写词的人）', '## 引擎提醒', '## 拼草稿说明', '## 设计闸复核', '- ✓ 通过', '档案备注（给写词的人）']) assert.ok(notes.includes(s), `NOTES 缺「${s}」`);
    assert.ok(fs.readFileSync(path.join(out, 'archive.md'), 'utf8').startsWith('# 白月 · 着装档案（玄鉴仙族'));
    assert.ok(r.stdout.includes('设计闸复核：✓ 通过') && r.stdout.includes('草稿未就绪：提示词里还有 1 处待补占位'), r.stdout.slice(-300));
    r = run(base);
    assert.equal(r.status, 1);
    assert.ok(r.stderr.includes('不覆盖'), r.stderr);
    r = run([...base, '--force']);
    assert.equal(r.status, 1, '--force 确认覆盖后照写；占位没补仍是 1');
    // --in-place：写进人物目录（这里指到临时工作区），名字取 meta.json 的 name
    fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ book: 'xuanjianxianzu', name: '白月' }, null, 1) + '\n', 'utf8');
    r = run(['--character', 'xuanjianxianzu/baiyue', '--work', tmp, '--no-usage', '--draft', '--in-place']);
    assert.equal(r.status, 1);
    assert.ok(fs.readFileSync(path.join(dir, 'archive.md'), 'utf8').startsWith('# 白月 · 着装档案'), '人物目录里写出档案骨架');
    r = run(['--character', 'xuanjianxianzu/baiyue', '--work', tmp, '--no-usage', '--draft', '--in-place']);
    assert.equal(r.status, 1);
    assert.ok(r.stderr.includes('不覆盖'), '--in-place 同样不覆盖已有文件');
    // 默认输出位置：仓库根 _tmp/work/drafts/<书>/<人物>（临时区），不是人物目录——从源码里的默认路径核对
    const src = fs.readFileSync(path.join(TOOLS, 'lib', 'character-cli.mjs'), 'utf8');
    assert.ok(src.includes("path.join(ROOT, '_tmp', 'work', 'drafts', bid, cid)"), '默认草稿目录应落在 _tmp/work/drafts');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('命令行 --record 与 --draft 一起给：先落账再拼草稿——草稿因待补占位退出码 1，账照落（2026-12-05 统一自测查出原先落账被跳过）', () => {
  const tmp = inTemp('compose-cli-rec-');
  try {
    const dir = path.join(tmp, 'books', 'xuanjianxianzu', 'baiyue');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'sheet.json'), JSON.stringify(baiyueSheet, null, 2), 'utf8');
    const ledgerDir = path.join(tmp, 'ledger');
    const out = path.join(tmp, 'drafts');
    const args = ['--character', 'xuanjianxianzu/baiyue', '--work', tmp, '--no-usage', '--ledger', ledgerDir, '--count', '1', '--record', '--image-id', 'baiyue-r1', '--draft', '--out-dir', out, '--name', '白月'];
    const r = run(args);
    assert.equal(r.status, 1, '占位没补，草稿仍未就绪');
    assert.ok(r.stdout.includes('✓ 已落账：baiyue-r1'), r.stdout.slice(-400) + r.stderr);
    assert.ok(r.stdout.includes('草稿未就绪'), r.stdout.slice(-400));
    const ledgerFile = path.join(ledgerDir, `events-${new Date().getFullYear()}.jsonl`);
    const recipes = () => fs.readFileSync(ledgerFile, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(e => e.type === 'recipe');
    assert.equal(recipes().length, 1);
    assert.equal(recipes()[0].imageId, 'baiyue-r1');
    assert.equal(recipes()[0].character, 'xuanjianxianzu/baiyue');
    assert.equal(recipes()[0].canvas, '1344x1792', '配方事件记下画幅（画幅闸：之后归因、评审对款都看它）');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')).recipeIds[0].imageId, 'baiyue-r1');
    assert.ok(fs.existsSync(path.join(out, 'prompt.txt')), '草稿照样拼出来');
    // 再跑一次、指定同一 imageId：已有配方，落账拒绝、不重复入账，也就不往下拼草稿（不指定 imageId 时默认顺延成 r2，是另一份配方）
    const again = run(args);
    assert.equal(again.status, 1);
    assert.ok(again.stderr.includes('已有同一 imageId'), again.stderr);
    assert.equal(recipes().length, 1);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('拼草稿里自相矛盾的地方（2026-12-05 统一自测，照遮天叶凡的档案）：机位原文的占幅与环境母题不进草稿、留白积木名不进构图句、面容是事实时不配剪影光影、没有兜帽不带兜帽小句、男角不说「身段修长」、没有「脚下脚下」', () => {
  const sheet = {
    id: 'yefantest', book: 'zhetian', gender: 'male', ageStage: 'young_adult', vibes: ['端庄', '英气'],
    appearance: { hair: { color: 'black', length: 'long', style: '一头乌黑长发全然披散垂落' }, eyes: 'black', build: 'slender_tall', face: '眉目英挺，神色沉稳坚毅' },
    identity: { tier: 'noble' }, attireFixed: [{ slot: 'garment', type: '长袍', color: '青色', confidence: 'stated', evidence: '#1360' }],
    sceneFixed: [{ name: '星空古路·星河独立', sceneKey: 'standoff', place: '高天穹下的星空古地，脚下是平阔古路', action: '青衣青年负手独立', confidence: 'stated', evidence: '#1352' }],
    postureFixed: { facing: '斜侧身而立，平视', legs: '双足错立', hands: '双手负于身后', gaze: '目光沉静，直视观者', held: '', confidence: 'stated', evidence: '#215' },
  };
  const empty = ['crowd', 'fx', 'waist', 'headwear', 'accessories', 'body'];
  // 钉死查出问题的那两件：机位「大远景环境比例锚机位」（原文带「人物仅占竖幅四成上下」「环境母题（大殿立柱…）」）、留白「青石阶孤岛淡墨消融」（原文以「脚下」起头）
  const made = make(sheet, { recipe: { count: 1, pinEmpty: empty, pin: { camera: 'ca_wide_arena_scale', vignette: 'vm_stone_steps_inkfade' } } });
  assert.equal(made.res.ok, true, made.res.errors.join(' | '));
  const d = composeDrafts(bank, made.res, { sheet, name: '叶凡' });
  assert.equal(d.error, undefined);
  const p = paras(d.prompt);
  assert.equal((d.prompt.match(/占竖幅/g) || []).length, 1, `占幅只说一次（金标那一句）：${p[1].slice(-160)}`);
  assert.ok(!/环境母题|体量参照/.test(d.prompt), '机位原文的环境母题不进草稿');
  assert.ok(!p[1].includes('青石阶孤岛淡墨消融'), `留白积木名不当括注写进构图句：${p[1]}`);
  assert.ok(d.prompt.includes('脚下数级青石阶'), '留白原文照进场景段');
  assert.ok(!/脚下脚下/.test(d.prompt), '不叠「脚下脚下」');
  assert.ok(!/兜帽|帽檐之内|内部纯黑/.test(d.prompt), '没有兜帽的人物不带兜帽小句');
  assert.ok(p[1].includes('身形颀长') && !p[1].includes('身段修长'), '男角的体型说法');
  // 轮换出来的 6 套里，光影都不该是把人物压成剪影的（面容与视线是档案事实）
  const rotated = make(sheet, { recipe: { count: 6, pinEmpty: empty } }).res;
  assert.equal(rotated.ok, true, rotated.errors.join(' | '));
  const lights = rotated.recipes.flatMap(rc => (rc.visual.lighting ? [rc.visual.lighting] : []));
  assert.ok(lights.length, '总得抽到光影');
  for (const id of lights) assert.ok(!/剪影/.test(bank.byId.get(id).zh), `面容是事实，不配剪影光影：${id}`);
});

test('兵器文字固定句进提示词与清单（徐公明案：type 固定句无 id，此前整句被丢）', () => {
  const sheet = JSON.parse(JSON.stringify(baiyueSheet));
  sheet.gender = 'male';
  sheet.attireFixed = [
    { slot: 'garment', type: '一身洗旧素白麻衣交领长袍，通体无纹无饰', confidence: 'inferred', basis: '测试' },
    { slot: 'weapon', type: '连鞘长剑悬于左腰侧，乌漆鞘体素净、鞘口半掩于腰带之下，剑穗垂静', confidence: 'stated', evidence: 'ch178' },
  ];
  sheet.postureFixed = { facing: '身形笔直肃立，观者视角四分之三侧', legs: '双脚平立完整入画', hands: '双手自然垂立体侧，十指舒展朝下', gaze: '视线低垂', held: '', confidence: 'inferred', basis: '测试姿势' };
  const made = make(sheet, { recipe: { count: 1, pinEmpty: ['motif', 'crowd'] } });
  assert.equal(made.res.ok, true, made.res.errors.join(' | '));
  const d = draftOf(made, { compose: { name: '徐公明' } });
  assert.equal(d.error, undefined, d.error);
  assert.ok(d.prompt.includes('连鞘长剑悬于左腰侧'), `兵器固定句要进提示词：${d.prompt.slice(0, 400)}`);
  assert.ok(!d.checklist.includes('undefined'), '清单不出现 undefined 占位');
  assert.ok(/\[硬\] 兵器（档案固定句）：连鞘长剑/.test(d.checklist), `清单要出兵器固定句条款：
${d.checklist}`);
});
