// 引擎（迁移步 3，设计稿第五、六节）的回归测试：lib/engine.mjs 读人物档案出配方、lib/usage.mjs 用量统计、
// pick-recipe.mjs --character 命令行。语义平移自旧抽取器的部分（手位合同、世界观三层闸、least-used、批内去重）按旧测试的断言口径重写；
// 本步新增的闸（身份档、通用纹样三限制、零描写、探索配额、同件拆条）按资料汇集 6.5 与设计稿「挂账事项的处置」断言。
// 写操作全部落在系统临时目录；仓库内文件只读（只读人物档案 sheet.json）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadBank, foldScenes } from '../analysis/立绘成品/lib/bank.mjs';
import { composeRecipe, buildTwins, handFit, poseView, weaponView, stableHash, lintRecipeText, STRATEGIES, MARGIN_GUARD, HARD_BIND, BIG_CANVAS, MARGIN_CLAUSE, marginKept, DARKENS_FRAME, SHEER_LIGHT } from '../analysis/立绘成品/lib/engine.mjs';
import { loadUsage, probeKeys } from '../analysis/立绘成品/lib/usage.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TOOLS = path.join(ROOT, 'analysis', '立绘成品');
const bank = loadBank();
const run = (args) => spawnSync('node', [path.join(TOOLS, 'pick-recipe.mjs'), ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const inTemp = label => fs.mkdtempSync(path.join(os.tmpdir(), label));
const item = id => bank.byId.get(id);
const name = id => item(id)?.name || id;
const ids = (rc, slot) => (rc.slots[slot] || []).filter(x => x.kind === 'block').map(x => x.id);
const WESTERN = new Set(['western_combat', 'western_formal']);
const EASTERN_TAGS = ['eastern_xianxia', 'eastern_wuxia', 'eastern_imperial', 'eastern_tribal'];
const worldAliases = bank.facets.dimensions.world.aliases;
const foldWorlds = list => [...new Set((list || []).flatMap(w => bank.facets.dimensions.world.values.includes(w) ? [w] : [].concat(worldAliases[w] || [])))];
// usageEmpty 只在不给用量数据时传：给了 opts.usage 就要真读它
const runRecipe = (sheet, opts = {}) => { const { usage, ...rest } = opts; return usage ? composeRecipe(bank, sheet, { ...rest, usage }) : composeRecipe(bank, sheet, { usageEmpty: true, ...rest }); };

// 十份临时档案：九本书 × 两性 × 十类场景都压到（不落正式目录）
const base = { book: 'xuanjianxianzu', ageStage: 'young_adult', identity: { tier: 'noble' } };
const scene = (key, extra = {}) => [{ name: '测试场景', confidence: 'inferred', basis: '测试', sceneKey: key, ...extra }];
const PANORAMA = {
  '诡秘男·西幻社交': { ...base, id: 't01', book: 'guimizhizhu', gender: 'male', vibes: ['端庄'], identity: { tier: 'noble', role: '侦探', faction: '值夜者' }, sceneFixed: scene('western_society') },
  '诡秘女·西幻社交': { ...base, id: 't02', book: 'guimizhizhu', gender: 'female', vibes: ['端庄'], identity: { tier: 'noble', role: '奥黛丽' }, sceneFixed: scene('western_society') },
  '黎明男·西幻战斗': { ...base, id: 't03', book: 'limingzhijian', gender: 'male', vibes: ['飒爽'], identity: { tier: 'noble', role: '军官', faction: '骑士' }, sceneFixed: scene('western_combat') },
  '面板女·闺阁': { ...base, id: 't04', book: 'wojiazaileshenmixuemianban', gender: 'female', vibes: ['妩媚'], identity: { tier: 'commoner' }, sceneFixed: scene('boudoir_leisure') },
  '玄鉴男·近战': { ...base, id: 't05', gender: 'male', vibes: ['英气'], identity: { tier: 'noble', role: '武修', faction: '李家' }, sceneFixed: scene('battle_melee') },
  '玄鉴女·宗门': { ...base, id: 't06', gender: 'female', vibes: ['清冷'], identity: { tier: 'noble', role: '观化道弟子', faction: '观化道' }, sceneFixed: scene('sect_quiet') },
  '斗破女·斗法': { ...base, id: 't07', book: 'doupocangqiong', gender: 'female', vibes: ['飒爽'], identity: { tier: 'commoner', role: '散修' }, sceneFixed: scene('battle_spell') },
  '遮天女·空战': { ...base, id: 't08', book: 'zhetian', gender: 'female', vibes: ['妖异'], identity: { tier: 'royal', role: '圣女' }, sceneFixed: scene('battle_aerial') },
  '大奉男·宫廷': { ...base, id: 't09', book: 'dafengdagengren', gender: 'male', vibes: ['华贵'], identity: { tier: 'royal', role: '帝王' }, sceneFixed: scene('palace_court') },
  '夜无疆男·行旅': { ...base, id: 't10', book: 'yewujiang', gender: 'male', vibes: ['清冷'], identity: { tier: 'commoner' }, sceneFixed: scene('travel_water_wind') },
  '凡人男·对峙': { ...base, id: 't11', book: 'fanrenxiuxianzhuan', gender: 'male', vibes: ['英气'], identity: { tier: 'commoner', role: '散修' }, sceneFixed: scene('standoff') },
};
const RESULTS = Object.fromEntries(Object.entries(PANORAMA).map(([k, s]) => [k, runRecipe(s)]));
const first = k => RESULTS[k].recipes[0];

// 白月：档案固定项（原文＋推定）、关键词约束、固定姿势、零描写料子——各类固定方式都用上
const baiyueSheet = JSON.parse(fs.readFileSync(path.join(TOOLS, 'books', 'xuanjianxianzu', 'baiyue', 'sheet.json'), 'utf8'));

test('全景：十一份档案都出得来配方，自检零失败，每套都有主装束、姿势、机位与光影；默认画幅（1344x1792）不够大，不带留白金标句、不抽留白小景', () => {
  for (const [k, r] of Object.entries(RESULTS)) {
    assert.equal(r.ok, true, `${k}：${r.errors.join(' | ')}`);
    assert.equal(r.recipes.length, 1);
    const rc = r.recipes[0];
    assert.deepEqual(rc.selfCheck.failed, [], `${k} 自检未过：${rc.selfCheck.failed.join('、')}`);
    assert.ok(ids(rc, 'garment').length, `${k} 没有主装束`);
    assert.ok(rc.pose, `${k} 没有姿势`);
    // 画幅闸（用户 2026-12-05「画幅不够大的，没必要加留白提示词。够大的才留白」）：默认画幅不够大
    assert.equal(rc.canvas, '1344x1792', `${k} 默认画幅`);
    assert.equal(rc.roomy, false, `${k} 默认画幅不该算够大`);
    assert.equal(rc.visual.marginGuard, null, `${k} 画幅不够大不该带留白金标句`);
    assert.equal(rc.visual.vignette, null, `${k} 画幅不够大不该抽留白小景`);
    assert.ok(!rc.slots.vignette, `${k} 配方里不该有留白小景`);
    assert.ok(rc.visual.camera !== 'ca_fullbody_distant_island' && rc.visual.lighting !== 'ls_ink_blank_contrast', `${k} 只服务留白的件不该进配方`);
    assert.ok(r.notes.some(n => n.startsWith('画幅 1344x1792 不够大')), `${k} 要说明画幅闸：${r.notes.join(' | ')}`);
    assert.ok(item(rc.visual.camera) && item(rc.visual.lighting), `${k} 机位与光影必带`);
    // 够大的画幅：留白那一套照旧，金标按垫图通道
    const big = runRecipe(PANORAMA[k], { canvas: BIG_CANVAS });
    assert.equal(big.ok, true, `${k} 大画幅：${big.errors.join(' | ')}`);
    const bc = big.recipes[0];
    assert.equal(bc.roomy, true);
    assert.equal(bc.visual.marginGuard, MARGIN_GUARD[PANORAMA[k].book === 'guimizhizhu' || PANORAMA[k].book === 'limingzhijian' || PANORAMA[k].book === 'wojiazaileshenmixuemianban' ? 'pen' : 'ink'], `${k} 金标按垫图通道`);
    assert.ok(big.notes.every(n => !n.startsWith('画幅')), `${k} 够大的画幅不该报画幅闸`);
  }
});

test('画幅闸：够大的线是长边 2560；金标句与小景只在够大的画幅上出；钉死的留白件在不够大的画幅上被拒并说明；覆盖度不因画幅闸变薄', () => {
  // 线的两侧：1728x2304（2K 的 3:4）不够大，2560x1440（长边正好 2560）够大；横竖只看长边
  for (const [c, roomy] of [['1344x1792', false], ['1728x2304', false], ['2560x1440', true], ['2688x3584', true], ['1792×1344', false]]) {
    const r = runRecipe(PANORAMA['玄鉴女·宗门'], { canvas: c });
    assert.equal(r.ok, true, `${c}：${r.errors.join(' | ')}`);
    assert.equal(r.context.canvas.roomy, roomy, c);
    assert.equal(Boolean(r.recipes[0].visual.marginGuard), roomy, `${c} 金标句${roomy ? '该带' : '不该带'}`);
    assert.equal('vignette' in r.recipes[0].slots, roomy, `${c} 留白小景槽${roomy ? '该抽' : '不该抽'}`);
  }
  // 写错的画幅是用法错
  const bad = runRecipe(PANORAMA['玄鉴女·宗门'], { canvas: 'abc' });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors[0].startsWith('U: --canvas'), bad.errors[0]);
  // 钉死的留白件在不够大的画幅上被拒：说得出是画幅闸、够大的线在哪
  for (const pin of [{ vignette: 'vm_stone_steps_inkfade' }, { camera: 'ca_fullbody_distant_island' }, { light: 'ls_ink_blank_contrast' }]) {
    const r = runRecipe(PANORAMA['玄鉴女·宗门'], { pin });
    assert.equal(r.ok, false, JSON.stringify(pin));
    const msg = r.errors.find(e => e.includes('画幅闸'));
    assert.ok(msg && msg.includes('1344x1792') && msg.includes('2560'), r.errors.join(' | '));
    assert.ok(runRecipe(PANORAMA['玄鉴女·宗门'], { pin, canvas: BIG_CANVAS }).ok, `${JSON.stringify(pin)} 够大的画幅上该钉得进去：${r.errors.join(' | ')}`);
  }
  // 归因：点名这些件，严格／放宽两档都报「画幅闸」
  const ex = runRecipe(PANORAMA['玄鉴女·宗门'], { explainIds: ['vm_stone_steps_inkfade', 'ca_fullbody_distant_island', 'ls_ink_blank_contrast'] }).explained;
  for (const id of Object.keys(ex)) assert.equal(ex[id].strict, '画幅闸', id);
  // 覆盖度是查库存：画幅闸不计入，留白槽照常报可选几条
  const small = runRecipe(PANORAMA['玄鉴女·宗门']), big = runRecipe(PANORAMA['玄鉴女·宗门'], { canvas: BIG_CANVAS });
  assert.equal(small.coverage.find(c => c.slot === 'vignette').eligible, big.coverage.find(c => c.slot === 'vignette').eligible);
  assert.ok(small.coverage.find(c => c.slot === 'vignette').eligible > 0);
  // 留白款判据：只认要纸面留白的款，不碰技法留白、兵器与身体的「空白处」间距、「不触及画幅四边」的完整性款、「头顶保留留白」
  for (const c of ['画幅四边与四角保留大片纯白生宣纸留白', '雾气上端渐淡、化入宣纸留白', '脚下留白、双脚完整入画', '台阶之外归于纯白宣纸留白']) assert.ok(MARGIN_CLAUSE.test(c), c);
  for (const c of ['光带以淡青墨与留白交织绘成', '光束内夹羊皮纸本色留白', '霜白以留白点出', '锤身位于身前外侧空白处', '兵器尖端不触及画幅四边', '头顶保留留白、头部不触画幅上缘', '四角垂穗', '人物出手一侧的前方留出空白画面空间']) assert.ok(!MARGIN_CLAUSE.test(c), c);
  // 真库里条款全是留白款的件只有留白反差光一件（留白小景另算整槽）
  const only = [...bank.byId.values()].filter(it => it.status !== 'retired' && it.slot !== 'vignette' && (it.check || []).length && !marginKept(it.check).length).map(it => it.id);
  assert.deepEqual(only, ['ls_ink_blank_contrast']);
});

test('有场景的尽量不满幅（用户 2026-12-05「有场景的就尽量不要满幅」）：画幅不够大而档案场景写了地点或动态时，文案会把背景铺暗的光影先不配（场景推荐的也一样），全都不合才退回；够大的画幅、没写景物的场景、钉死的都不受影响', () => {
  const text = it => `${it.name}${it.zh}`;
  // 判据：只认写明「四周／之外／其余」的铺暗；人物受光的「背光面沉入青灰」不算
  for (const id of ['ls_moonlight_pillar', 'ls_cloud_slit_gold']) assert.ok(DARKENS_FRAME.test(text(item(id))), `${id} 该算铺暗背景`);
  assert.ok(DARKENS_FRAME.test('橘暖光自画面下侧漫上来映亮下颌，夜雾底色压暗四周'), '「压暗四周」该算');
  assert.ok(!DARKENS_FRAME.test('夕阳暖光自画外低角度斜照，衣料受光面起橘暖高光、背光面沉入青灰'), '人物的背光面不算');
  // 白月的档案场景写了地点与动态：默认画幅下不配铺暗背景的光影（这个场景推荐的「天窗月光柱」「云隙一缕清冷暗金天光」都是），并说明换了谁、为什么
  const small = runRecipe(baiyueSheet, { count: 6 });
  assert.equal(small.ok, true, small.errors.join(' | '));
  for (const rc of small.recipes) assert.ok(rc.visual.lighting && !DARKENS_FRAME.test(text(item(rc.visual.lighting))), `第 ${rc.index} 套小画幅有场景：光影「${item(rc.visual.lighting)?.name}」不该把背景铺暗`);
  // 防同质化：推荐项里不铺暗的只剩「暮色清润自然漫射光」一件，不能套套都撞它——不铺暗的光影里先挑本批没用过的
  assert.ok(new Set(small.recipes.map(rc => rc.visual.lighting)).size >= 4, `六套的光影该有四件以上各不相同：${small.recipes.map(rc => item(rc.visual.lighting)?.name).join('、')}`);
  assert.ok(small.warnings.some(w => w.includes('场景推荐的光影「天窗月光柱、云隙一缕清冷暗金天光」文案会把背景铺暗，先配了不铺暗的「') && w.includes('有场景的尽量不满幅')), small.warnings.join(' | '));
  // 钉死铺暗的光影：尊重钉死，但提醒这张多半满幅
  const pinned = runRecipe(baiyueSheet, { pin: { light: 'ls_moonlight_pillar' } });
  assert.equal(pinned.ok, true, pinned.errors.join(' | '));
  assert.equal(pinned.recipes[0].visual.lighting, 'ls_moonlight_pillar');
  assert.ok(pinned.warnings.some(w => w.startsWith('钉死的光影「天窗月光柱」文案会把背景铺暗')), pinned.warnings.join(' | '));
  // 够大的画幅：留白那一套在，照旧按场景推荐配，不管铺暗背景（选到哪件看排序，这里不钉死具体是哪件）
  const big = runRecipe(baiyueSheet, { canvas: BIG_CANVAS });
  assert.equal(big.ok, true, big.errors.join(' | '));
  assert.ok(big.recipes[0].visual.lighting && big.recipes[0].visual.marginGuard);
  assert.ok(!big.warnings.some(w => w.includes('铺暗')), '够大的画幅不管铺暗背景');
  // 场景只有个名字、没写地点与动态：不算有场景，不管铺暗背景
  const bare = runRecipe(PANORAMA['玄鉴女·宗门']);
  assert.equal(bare.ok, true, bare.errors.join(' | '));
  assert.ok(!bare.warnings.some(w => w.includes('铺暗')), bare.warnings.join(' | '));
});

test('光影前提：文案预设了薄纱的光影只配给有薄纱的着装——着装里没有薄纱时轮换不抽它（场景推荐的也不抽），实在没有别的光影才退回并提醒；钉死的照用、只提醒；有薄纱时硬绑照旧', () => {
  // 判据：只认写到薄纱／纱下肌肤的光影文案；真库里只有微逆光透纱轮廓光这一件（2026-12-05 白月验证图 S2：没有薄纱的着装配了它，模型照着光影句添了一层纱，把露背盖住）
  const sheerLights = [...bank.byId.values()].filter(it => it.slot === 'light' && it.status !== 'retired' && SHEER_LIGHT.test(`${it.name}${it.zh}`)).map(it => it.id);
  assert.deepEqual(sheerLights, ['ls_backlight_sheer']);
  // 白月这身没有薄纱：轮换没抽到薄纱料的几套，光影都不写到薄纱（这个场景推荐的光影里就有「微逆光透纱轮廓光」）；抽到薄纱袖的那几套走硬绑，配它是对的
  const r = runRecipe(baiyueSheet, { count: 6 });
  assert.equal(r.ok, true, r.errors.join(' | '));
  const sheerOutfit = rc => ['sleeve', 'hem', 'outerwear'].some(slot => (rc.slots[slot] || []).some(x => x.id && !/手套/.test(item(x.id).name) && /透纱|蝉翼|薄纱|纱袖|纱裙|sheer|gauze/i.test(`${x.id} ${item(x.id).name}${item(x.id).zh}`)));
  let plain = 0;
  for (const rc of r.recipes) {
    if (sheerOutfit(rc)) { assert.equal(rc.visual.lighting, 'ls_backlight_sheer', `第 ${rc.index} 套：抽到了薄纱料，硬绑照旧`); continue; }
    plain++;
    assert.ok(rc.visual.lighting && !SHEER_LIGHT.test(`${item(rc.visual.lighting).name}${item(rc.visual.lighting).zh}`), `第 ${rc.index} 套：着装没有薄纱，光影「${item(rc.visual.lighting)?.name}」不该写到薄纱`);
  }
  assert.ok(plain >= 4, `六套里该有四套以上没抽到薄纱料（实际 ${plain}）`);
  assert.ok(r.warnings.some(w => w.startsWith('着装里没有薄纱：场景推荐的光影「微逆光透纱轮廓光」文案预设了薄纱，没配')), r.warnings.join(' | '));
  // 钉死：尊重钉死，但提醒提示词会写到薄纱
  const pinned = runRecipe(baiyueSheet, { pin: { light: 'ls_backlight_sheer' } });
  assert.equal(pinned.ok, true, pinned.errors.join(' | '));
  assert.equal(pinned.recipes[0].visual.lighting, 'ls_backlight_sheer');
  assert.ok(pinned.warnings.some(w => w.startsWith('钉死的光影「微逆光透纱轮廓光」文案预设了薄纱，着装里没有薄纱')), pinned.warnings.join(' | '));
  // 有薄纱：硬绑照旧配它
  const sheer = runRecipe({ ...base, id: 'x6', gender: 'female', identity: { tier: 'noble' }, sceneFixed: scene('sect_quiet'), attireFixed: [{ slot: 'sleeve', blockId: 'fa_slv_02', confidence: 'inferred', basis: '测试' }] });
  assert.equal(sheer.recipes[0].visual.lighting, HARD_BIND.light);
  // 退回：把白月这个场景其余能用的光影都排除掉，只剩这一件——才退回配它并提醒（库存再薄也要有光影）
  const others = ['ls_cloud_slit_gold', 'ls_sunset_warm_slant', 'ls_high_window_figure', 'ls_snow_cold_moon', 'ls_dusk_soft_diffuse', 'ls_fire_spring_upglow', 'ls_mist_grey_flat', 'ls_moonlight_pillar', 'ls_rim_silhouette_void', 'ls_dusk_rim_hair'];
  const only = runRecipe(baiyueSheet, { exclude: others });
  assert.equal(only.ok, true, only.errors.join(' | '));
  assert.equal(only.recipes[0].visual.lighting, 'ls_backlight_sheer');
  assert.ok(only.warnings.some(w => w.startsWith('着装里没有薄纱，但这个场景能配的光影只剩文案预设了薄纱的「')), only.warnings.join(' | '));
});

test('机位的条款要轮廓光时，光影优先给写轮廓光的（3/4 侧背回眸机位配暮色漫射光时「轮廓光」款判不出——白月 S4）；钉死的照用只提醒；机位不要轮廓光的不受影响', () => {
  // 白月：露背剪裁强绑 3/4 侧背回眸机位（条款第三款要轮廓光）→ 第 1 套配写轮廓光的光影，并说明；后面几套防同质化先配没用过的，提醒「轮廓光」款可能判不出
  const r = runRecipe(baiyueSheet, { count: 6 });
  assert.equal(r.ok, true, r.errors.join(' | '));
  assert.equal(r.recipes[0].visual.camera, HARD_BIND.camera);
  assert.ok(/轮廓光|逆光|勾边|亮边/.test(item(r.recipes[0].visual.lighting).zh), `第 1 套该配写轮廓光的光影：${r.recipes[0].visual.lighting}`);
  assert.ok(r.warnings.some(w => w.startsWith('机位「3/4 侧背回眸机位」的条款要轮廓光：光影优先配了写轮廓光的「')), r.warnings.join(' | '));
  assert.ok(r.warnings.some(w => w.startsWith('机位「3/4 侧背回眸机位」的条款要轮廓光，写轮廓光的「') && w.includes('本批前面已用过')), r.warnings.join(' | '));
  // 钉死了不写轮廓光的光影：照用，只提醒
  const pinned = runRecipe(baiyueSheet, { pin: { light: 'ls_dusk_soft_diffuse' } });
  assert.equal(pinned.ok, true, pinned.errors.join(' | '));
  assert.equal(pinned.recipes[0].visual.lighting, 'ls_dusk_soft_diffuse');
  assert.ok(pinned.warnings.some(w => w.startsWith('钉死的光影「暮色清润自然漫射光」不带轮廓光，机位「3/4 侧背回眸机位」的条款要轮廓光')), pinned.warnings.join(' | '));
  // 十一份全景档案：机位的条款不要轮廓光的，不多这条规矩、也不提醒；要的，要么配了写轮廓光的光影，要么提醒「轮廓光」款判不出
  for (const [k, r0] of Object.entries(RESULTS)) {
    const cam = item(r0.recipes[0].visual.camera);
    const wants = /轮廓光/.test(`${cam.zh}${(cam.check || []).join('')}`);
    assert.equal(r0.warnings.some(w => w.includes('条款要轮廓光')), wants, `${k}：机位「${cam.name}」${wants ? '要' : '不要'}轮廓光`);
    if (wants) assert.ok(/轮廓光|逆光|勾边|亮边/.test(item(r0.recipes[0].visual.lighting).zh) || r0.warnings.some(w => w.includes('「轮廓光」款')), `${k}：该配写轮廓光的，或提醒判不出`);
  }
});

test('露背剪裁 × 外披（用户 2026-12-06 同意加）：选了露背时外披只配写得露出后背的，裹身遮颈的斗篷不配、没有就留空并说明；钉死的只提醒、不替用户换；档案固定的外披句提醒写词的人；没选露背的照旧', () => {
  // 夜无疆女角·行旅是「黑色裘皮斗篷」进得去的语境：不露背时轮换抽得到它（白月 S5 整图败在裹身的羽氅盖住了交叉系带）
  const yw = { ...base, id: 'x8', book: 'yewujiang', gender: 'female', vibes: ['清冷'], identity: { tier: 'commoner' }, sceneFixed: scene('travel_water_wind') };
  const openBack = { slot: 'neckline', blockId: 'fa_nec_09', confidence: 'inferred', basis: '测试' };
  const plain = runRecipe(yw, { count: 4 });
  assert.equal(plain.ok, true, plain.errors.join(' | '));
  assert.ok(plain.recipes.some(rc => ids(rc, 'outerwear').includes('fa_slv_17')), '不露背时轮换抽得到裹身斗篷');
  assert.ok(!plain.warnings.some(w => w.includes('会盖住')), plain.warnings.join(' | '));
  const bare = runRecipe({ ...yw, attireFixed: [openBack] }, { count: 4 });
  assert.equal(bare.ok, true, bare.errors.join(' | '));
  for (const rc of bare.recipes) assert.ok(!ids(rc, 'outerwear').includes('fa_slv_17'), `第 ${rc.index} 套：露背时不该配裹身斗篷`);
  assert.ok(bare.warnings.some(w => w.includes('选了露背剪裁：外披件都裹住上身、会盖住后背，这套不配外披')), bare.warnings.join(' | '));
  // 钉死：不替用户换，只提醒
  const pinned = runRecipe({ ...yw, attireFixed: [openBack] }, { pin: { outerwear: 'fa_slv_17' } });
  assert.ok(pinned.warnings.some(w => w.startsWith('锁定的外披「黑色裘皮斗篷」裹住上身，会盖住露背剪裁')), pinned.warnings.join(' | '));
  // 档案固定的外披句（白月的羽氅）：引擎改不了，提醒写词的人写成「自肩下滑落」
  const r = runRecipe(baiyueSheet);
  assert.equal(r.ok, true, r.errors.join(' | '));
  assert.ok(r.warnings.some(w => w.startsWith('选了露背剪裁，档案固定的外披「素白底暗金细边淡墨黑云玄纹羽氅式宽袖道袍」披在肩上会盖住后背') && w.includes('自肩下滑落')), r.warnings.join(' | '));
});

test('确定性：同一输入两次输出逐字节相同；抖动来自 stableHash，没有随机数', () => {
  const a = JSON.stringify(runRecipe(PANORAMA['玄鉴男·近战']));
  const b = JSON.stringify(runRecipe(PANORAMA['玄鉴男·近战']));
  assert.equal(a, b);
  assert.equal(stableHash('wp_01:xuanjianxianzu:battle_melee::0'), stableHash('wp_01:xuanjianxianzu:battle_melee::0'));
  assert.notEqual(stableHash('a:1'), stableHash('a:2'));
  // 多套候选：各套槽位 seedOffset 错开，天然岔开
  const three = runRecipe(PANORAMA['玄鉴男·近战'], { count: 3 });
  assert.equal(three.recipes.length, 3);
  const sets = three.recipes.map(rc => JSON.stringify(rc.items));
  assert.equal(new Set(sets).size, 3, '三套候选不该完全一样');
});

test('世界观闸：西幻书零东方流派、零水墨通道、零东方词；东方书反之', () => {
  for (const [k, sheet] of Object.entries(PANORAMA)) {
    const r = RESULTS[k], western = r.context.world === 'western_fantasy';
    const allowed = new Set(western ? ['western_fantasy', ...(r.context.worldTags || [])] : [...EASTERN_TAGS, ...(r.context.worldTags || [])]);
    for (const rc of r.recipes) for (const { slot, list } of flat(rc)) {
      if (list.kind !== 'block') continue;
      const it = item(list.id);
      const w = foldWorlds(it.facets?.worlds);
      assert.ok(!w.length || w.includes('any') || w.some(x => allowed.has(x)), `${k} ${it.id} 的 worlds 越界：${w.join('/')}`);
      const fams = it.facets?.families || [];
      if (fams.length) assert.ok(western ? fams.some(x => WESTERN.has(x)) : (fams.includes('any') || fams.some(x => !WESTERN.has(x))), `${k} ${it.id} 流派串世界`);
      if (it.attrs?.styleChannel && it.attrs.styleChannel !== 'both') assert.equal(it.attrs.styleChannel, western ? 'pen_fh040_fd012' : 'ink_fe013', `${k} ${it.id} 通道错`);
      const t = `${it.name}${it.zh}${it.en}`;
      if (western) assert.ok(!/御云|御剑|掐诀|结印|拂尘|灵伞/.test(t), `${k} ${it.id} 东方词串进西幻书`);
      if (sheet.gender === 'male') assert.ok(!/钗|步摇|凤冠|霞帔|眼影|腮红|蝶纹|桂花簪|花钗|蝴蝶结/.test(t), `${k} ${it.id} 女性妆饰串进男角`);
      if (sheet.gender === 'female') assert.ok(!/光头|戒疤|僧侣|长须|短须|胡须|兜鍪|凤翅盔|乌纱高帽/.test(t), `${k} ${it.id} 男性专有词串进女角`);
    }
  }
});
function* flat(rc) { for (const [slot, list] of Object.entries(rc.slots)) for (const l of list) yield { slot, list: l }; }

test('身份词条闸：没给事实不放行；给了阵营事实才放行；只因身份被挡的条数单报', () => {
  const noFacts = { ...base, id: 'x1', gender: 'male', identity: { tier: 'noble' }, sceneFixed: scene('sect_quiet') };
  const r1 = runRecipe(noFacts);
  for (const rc of r1.recipes) for (const { list } of flat(rc)) if (list.kind === 'block' && !list.fixed) assert.ok(!(item(list.id).attrs?.identity || []).length, `${list.id} 带身份词条却在没有事实时被抽中`);
  const cov = r1.coverage.find(c => c.slot === 'garment');
  assert.ok(!cov.ids.includes('ma_rob_05'), '观化道道袍没有事实不该进候选');
  assert.ok(cov.identityLocked > 0, '只因身份被挡的条数要单报');
  const withFacts = runRecipe({ ...noFacts, identity: { tier: 'noble', role: '观化道弟子', faction: '观化道' } });
  assert.ok(withFacts.coverage.find(c => c.slot === 'garment').ids.includes('ma_rob_05'), '给了「观化道」事实就该放行观化道道袍（双向子串）');
  // 固定项不受标签限制：ma_rob_05 是观化道制式块（male 标签），原文写死就照用，标签与人物不符只说明
  const fixedAny = runRecipe({ ...noFacts, gender: 'female', attireFixed: [{ slot: 'garment', blockId: 'ma_rob_05', confidence: 'stated', evidence: '#940' }] });
  assert.deepEqual(ids(fixedAny.recipes[0], 'garment'), ['ma_rob_05']);
  assert.ok(fixedAny.notes.some(n => n.includes('gender 标签不含 female')), '标签与人物不符要说明');
});

test('固定项不抽：原文与推定固定项原样进配方、槽位不轮换；积木把别的槽位写进一句话时用档案句', () => {
  const r = runRecipe(baiyueSheet);
  const rc = r.recipes[0];
  const garment = rc.slots.garment[0];
  assert.equal(garment.id, 'fa_sil_01');
  assert.equal(garment.fixed, true);
  assert.equal(garment.confidence, 'inferred');
  assert.equal(garment.source, 'sheet');
  assert.equal(garment.text, undefined, '积木没有把别的槽位写进一句话：用积木原文');
  // 只带 type 的固定项：库里没有这件，当固定句写进配方
  const outer = rc.slots.outerwear[0];
  assert.equal(outer.kind, 'text');
  assert.equal(outer.fixed, true);
  assert.equal(outer.confidence, 'inferred');
  assert.equal(outer.source, 'sheet');
  assert.equal(outer.text.zh, '素白底暗金细边淡墨黑云玄纹羽氅式宽袖道袍');
  assert.equal(outer.text.en, null, '档案句没有英文');
  assert.deepEqual(ids(rc, 'waist'), ['ha_wai_04', 'ha_wai_02'], '同一槽两件固定项都在，顺序照档案');
  assert.deepEqual(ids(rc, 'motif'), ['mo_ink_black_clouds']);
  assert.equal(rc.slots.waist[1].confidence, 'inferred');
  assert.equal(rc.slots.motif[0].confidence, 'stated');
  // 没固定的槽照常轮换
  for (const slot of ['sleeve', 'hem', 'hair', 'headwear', 'footwear']) for (const x of rc.slots[slot] || []) assert.equal(x.fixed, slot === 'hair' || slot === 'headwear' || slot === 'footwear', `${slot} 固定与否不符：${JSON.stringify(x)}`);
  assert.ok(!r.warnings.some(w => w.includes('薄纱层次')), '档案句已去掉白纱长冠，不该再按积木英文触发薄纱联动');
  // 坐姿/玉台专属的下摆（玉台露足踝）不配站姿人物
  assert.ok(!/玉台露足踝|台沿/.test(ids(rc, 'hem').map(id => item(id).zh).join('')), `站姿不该配坐姿下摆：${ids(rc, 'hem')}`);
  // 积木把别的槽位写进一句话（ma_rob_05 连带「腰系紫丝绦、头戴白纱长冠」）：档案带了自己的句子就用档案句
  const own = runRecipe({ ...base, id: 'x1b', gender: 'female', identity: { tier: 'noble' }, sceneFixed: scene('sect_quiet'), attireFixed: [
    { slot: 'garment', blockId: 'ma_rob_05', type: '白底金边黑云玄纹道袍', confidence: 'stated', evidence: '#940' }] });
  const fixed = own.recipes[0].slots.garment[0];
  assert.equal(fixed.id, 'ma_rob_05');
  assert.equal(fixed.text.zh, '白底金边黑云玄纹道袍', '用档案自己的句子');
  assert.equal(fixed.text.en, null, '档案句没有英文，不沿用积木英文（里面还有 gauze crown）');
  assert.ok(!own.warnings.some(w => w.includes('薄纱层次')), '档案句已去掉白纱长冠，不该再按积木英文触发薄纱联动');
  // 档案外貌里写死的发式、发饰：槽位没绑积木时按事实固定成句，不轮换
  const hairFact = runRecipe({ ...base, id: 'x1c', gender: 'female', identity: { tier: 'noble' }, sceneFixed: scene('sect_quiet'), appearance: { hair: { style: '乌黑长发挽成清雅高髻', ornament: '仅插一枚素玉简簪' } } });
  const hs = hairFact.recipes[0].slots;
  assert.deepEqual(hs.hair.map(x => [x.kind, x.source, x.text?.zh]), [['text', 'appearance', '乌黑长发挽成清雅高髻']]);
  assert.deepEqual(hs.headwear.map(x => [x.kind, x.source, x.text?.zh]), [['text', 'appearance', '仅插一枚素玉简簪']]);
  assert.equal(hs.hair[0].fixed, true);
});

test('场景件与档案场景对得上：配角／留白／特效／光影原文写死了档案场景里没有的地点就往后排，选上了要提醒', () => {
  const rc = runRecipe(baiyueSheet).recipes[0];
  const sceneText = '观化道高阁临风凝望北地观化道高阁青石长阶北地寒风拂卷宽袖道氅与深紫丝绦，临风凝望远方南北战局';
  const LOC = /灵舟|舟|船首|船尾|甲板|渡口|大殿|宫殿|宫廷|城头|山巅|街市|暗巷|大漠|雪原|湖畔|池边|海面|法坛|祭坛|擂台|战场|洞府|山门|楼阁|书斋|市集|码头|石板街/g;
  for (const slot of ['crowd', 'vignette', 'fx', 'light']) for (const x of rc.slots[slot] || []) {
    const words = [...new Set((item(x.id).zh || '').match(LOC) || [])].filter(w => !sceneText.includes(w));
    assert.equal(words.length, 0, `${slot}「${item(x.id).name}」写到了 ${words.join('、')}，档案场景是高阁青石长阶`);
  }
  assert.ok(!rc.warnings.some(w => w.includes('场景件可能对不上')), rc.warnings.join(' | '));
  // 同一场景换成渡口：舟与渡口是档案场景自己的地点，带这些词的配角不算对不上
  const dock = runRecipe({ ...base, id: 'x1d', gender: 'male', identity: { tier: 'noble', role: '船工' }, sceneFixed: scene('standoff', { place: '渡口码头' }) });
  assert.equal(dock.ok, true);
  for (const x of dock.recipes[0].slots.crowd || []) {
    const words = [...new Set((item(x.id).zh || '').match(LOC) || [])];
    assert.ok(!words.length || dock.recipes[0].warnings.some(w => w.includes('场景件可能对不上')), '对不上却没提醒');
  }
});

test('档案固定姿势：姿势槽不抽，手位合同就是档案的 hands 轴；持物走 heldBlockId', () => {
  const rc = runRecipe(baiyueSheet).recipes[0];
  assert.deepEqual(rc.pose, { id: null, fixed: true });
  assert.equal(rc.slots.pose, undefined);
  assert.equal(rc.handContract.sentence, baiyueSheet.postureFixed.hands);
  assert.equal(rc.handContract.ok, true);
  // 战斗场景＋固定姿势＋没写持物：兵器槽不抽并提醒
  const fight = runRecipe({ ...base, id: 'x2', gender: 'female', identity: { tier: 'noble' }, sceneFixed: scene('battle_melee'), postureFixed: { ...baiyueSheet.postureFixed } });
  assert.equal(ids(fight.recipes[0], 'weapon').length, 0);
  assert.ok(fight.recipes[0].warnings.some(w => w.includes('兵器槽不抽')));
  // heldBlockId 绑免手形态的兵器：合同句追加携行句
  const carry = runRecipe({ ...fight.context && {}, ...base, id: 'x3', gender: 'female', identity: { tier: 'noble' }, sceneFixed: scene('sect_quiet'), postureFixed: { ...baiyueSheet.postureFixed, held: '白玉净瓶', heldBlockId: 'art_03' } });
  assert.deepEqual(ids(carry.recipes[0], 'weapon'), ['art_03']);
  assert.equal(carry.recipes[0].handContract.carry, 'handsfree');
  assert.ok(carry.recipes[0].handContract.sentence.includes('挂腰琉璃玉瓶'));
  // 绑了占手的兵器、hands 轴却没写握持动作：档案自相矛盾，手位合同不过
  const bad = runRecipe({ ...base, id: 'x4', gender: 'female', identity: { tier: 'noble' }, sceneFixed: scene('sect_quiet'), postureFixed: { ...baiyueSheet.postureFixed, held: '长剑', heldBlockId: 'wp_01' } });
  assert.equal(bad.recipes[0].handContract.ok, false);
  assert.ok(bad.recipes[0].selfCheck.failed.includes('手位合同'));
  assert.ok(bad.recipes[0].warnings.some(w => w.includes('档案自相矛盾')));
});

test('姿势库路径（没写 postureFixed）：兵器×姿势联合选取，手位合同四级判定都接得住', () => {
  const rc = first('玄鉴男·近战');
  assert.equal(rc.pose.fixed, false);
  assert.ok(ids(rc, 'pose').length === 1);
  assert.ok(rc.handContract?.sentence.includes('画面左侧的手'));
  assert.equal(rc.handContract.ok, true);
  // 姿势自带器物（横剑格挡）：兵器槽不另抽，借同名兵器的形制句防「一剑两个剑柄」
  assert.equal(rc.weapon, null);
  assert.equal(rc.propContract?.refId, 'wp_01');
  assert.equal(rc.propContract?.noun, '剑');
  assert.ok(rc.propContract.safetyNote, '形制句自带安全合同');
  // 空手接住兵器（free）：占手总数不超 2
  const free = first('斗破女·斗法');
  assert.ok(free.weapon && free.handContract.carry === 'free', `斗法应有兵器：${JSON.stringify(free.weapon)}`);
  const pose = item(ids(free, 'pose')[0]);
  assert.ok(pose.attrs.handUse + item(free.weapon.id).attrs.hand <= 2, 'free 模式手位数不超 2');
  // 旧测试同款：托灵珠的姿势 × 念珠 不是同一件东西
  assert.equal(handFit(poseView(item('ps_32')), weaponView(item('art_24'))).ok, false);
  assert.equal(handFit(poseView(item('ps_32')), weaponView(item('art_24'))).poseHasProp, true);
  // 非战斗场景没有兵器，改空手姿势
  assert.equal(first('夜无疆男·行旅').weapon, null);
  assert.ok(first('夜无疆男·行旅').handContract?.sentence, '行旅场景也要有姿势与手位合同');
  // 档案固定了兵器（没固定姿势）：只取接得住这件兵器的姿势
  const fixedW = runRecipe({ ...PANORAMA['玄鉴男·近战'], attireFixed: [{ slot: 'weapon', blockId: 'wp_01', confidence: 'stated', evidence: '#1' }] });
  assert.ok(ids(fixedW.recipes[0], 'weapon').includes('wp_01') || fixedW.recipes[0].warnings.some(w => w.includes('没有接得住的姿势')));
  if (ids(fixedW.recipes[0], 'weapon').length) assert.equal(fixedW.recipes[0].handContract.ok, true);
});

test('手位合同句：左右手字段填的是同一句「双手…」时只写一遍', () => {
  const rc = first('大奉男·宫廷');
  const pose = item(ids(rc, 'pose')[0]);
  if (pose?.attrs?.left && pose.attrs.left === pose.attrs.right && /^双手/.test(pose.attrs.left)) assert.equal(rc.handContract.sentence, pose.attrs.left);
});

test('硬绑：露背→机位 ca_back_34_glance；薄纱→光影 ls_backlight_sheer', () => {
  const openBack = runRecipe({ ...base, id: 'x5', gender: 'female', identity: { tier: 'noble' }, sceneFixed: scene('sect_quiet'), attireFixed: [{ slot: 'neckline', blockId: 'fa_nec_09', confidence: 'inferred', basis: '测试' }] });
  assert.equal(openBack.recipes[0].visual.camera, HARD_BIND.camera);
  const back = openBack.recipes[0].warnings.find(w => w.includes('强绑规则生效'));
  assert.ok(back, '强绑要提醒');
  // 露背时姿势也只取背向/回眸的
  const pose = item(ids(openBack.recipes[0], 'pose')[0]);
  assert.ok(/回眸|背/.test(`${pose?.attrs?.facing || ''}${pose?.name || ''}`), '露背配正向站姿画不出来');
  const sheer = runRecipe({ ...base, id: 'x6', gender: 'female', identity: { tier: 'noble' }, sceneFixed: scene('sect_quiet'), attireFixed: [{ slot: 'sleeve', blockId: 'fa_slv_02', confidence: 'inferred', basis: '测试' }] });
  assert.equal(sheer.recipes[0].visual.lighting, HARD_BIND.light);
});

test('批内配额：在途满 3 人同流派则主装束换流派；在途满 2 人高开衩则本批不再出开衩', () => {
  const martialIds = bank.files.garment.items.filter(it => it.facets?.families?.[0] === 'martial' && it.facets?.gender?.includes('male')).map(it => it.id);
  const inFlightRecipes = new Map([['a/p', [martialIds[0]]], ['a/q', [martialIds[1]]], ['a/r', [martialIds[2]]]]);
  const r = runRecipe({ ...PANORAMA['玄鉴男·近战'], sceneFixed: scene('sect_quiet'), identity: { tier: 'noble', role: '武修' } }, { usage: { exact: new Map(), global: new Map(), probe: new Map(), inFlight: new Set(), inFlightRecipes } });
  assert.notEqual(r.recipes[0].styleFamily, 'martial', '在途已有 3 人 martial，主装束该换流派');
  assert.ok(r.notes.some(n => n.includes('批内流派配额')));
  const slit = new Map([['a/s', ['fa_hem_12']], ['a/t', ['fa_hem_13']]]);
  const s = runRecipe(PANORAMA['玄鉴女·宗门'], { usage: { exact: new Map(), global: new Map(), probe: new Map(), inFlight: new Set(), inFlightRecipes: slit } });
  for (const id of ids(s.recipes[0], 'hem')) assert.ok(!/高侧开衩|高开衩|侧开衩/.test(`${id} ${name(id)}`), `在途已满 2 人开衩，${id} 不该再出`);
  assert.ok(s.notes.some(n => n.includes('批内开衩配额')));
});

test('least-used 轮换与在途避让：用过越多次越往后排；在途剔除（fresh≥4 才硬剔）', () => {
  const sheet = PANORAMA['诡秘男·西幻社交'];
  const cameras = bank.files.camera.items.map(it => it.id);
  const exact = new Map(cameras.map(id => [id, id === 'ca_frontal_centered' ? 0 : 5]));
  const r = runRecipe(sheet, { usage: { exact, global: new Map(), probe: new Map(), inFlight: new Set(), inFlightRecipes: new Map() } });
  assert.equal(r.recipes[0].visual.camera, 'ca_frontal_centered', '别人都用过 5 次，没用过的排最前');
  // 在途剔除：只用这个人物真正合格的机位来构造，剩下的 fresh 恰好 4 个时硬剔在途
  const eligibleCams = r.coverage.find(c => c.slot === 'camera').ids;
  assert.ok(eligibleCams.length >= 5, `合格机位要有 5 个以上才测得了：${eligibleCams.length}`);
  const hard = new Set(eligibleCams.slice(0, eligibleCams.length - 4));
  const freshFour = eligibleCams.filter(id => !hard.has(id));
  const hardR = runRecipe(sheet, { usage: { exact: new Map(), global: new Map(), probe: new Map(), inFlight: hard, inFlightRecipes: new Map() } });
  assert.ok(freshFour.includes(hardR.recipes[0].visual.camera), `还剩 4 个候选时该硬剔在途：抽到 ${hardR.recipes[0].visual.camera}，fresh=${freshFour.join(',')}`);
  // fresh 不足 4 个就不硬剔（批内硬去重的安全余量）
  const almostAll = new Set(eligibleCams.slice(0, eligibleCams.length - 1));
  const softR = runRecipe(sheet, { usage: { exact: new Map(), global: new Map(), probe: new Map(), inFlight: almostAll, inFlightRecipes: new Map() } });
  assert.ok(eligibleCams.includes(softR.recipes[0].visual.camera), 'fresh 不足 4 个时放宽，仍从合格池里选');
});

test('身份档闸：料子看身份档（富户按贵族算），权力纹样按平民算', () => {
  const mk = tier => runRecipe({ ...base, id: 'x7', gender: 'male', identity: { tier, role: '武修' }, sceneFixed: scene('battle_melee') });
  const rank = { commoner: 0, merchant: 1, noble: 2, royal: 3 };
  const picked = t => { const rc = mk(t).recipes[0]; return { fabric: ids(rc, 'fabric').map(item), motif: ids(rc, 'motif').map(item) }; };
  for (const t of Object.keys(rank)) {
    const { fabric, motif } = picked(t);
    const fabricCap = t === 'merchant' ? 2 : rank[t];
    for (const f of fabric) assert.ok(rank[f.attrs.minStatusTier] <= fabricCap, `${t} 配到了 ${f.id}（要 ${f.attrs.minStatusTier}）`);
    for (const m of motif) assert.ok(rank[m.attrs.minStatusTier] <= rank[t], `${t} 配到了纹样 ${m.id}（要 ${m.attrs.minStatusTier}）`);
    // 通用纹样三限制：贵族起、每人至多 1 条
    const generic = motif.filter(m => m.attrs.scope === 'generic_prototype');
    assert.ok(generic.length <= 1);
    if (rank[t] < 2) assert.equal(generic.length, 0, `${t} 不该配到通用原型纹样`);
  }
  // 帝王级纹样只有 royal 配得到：云龙纹（royal 限定）不会出现在贵族配方里
  const coverageOf = t => mk(t).coverage.find(c => c.slot === 'motif').ids;
  assert.ok(!coverageOf('noble').includes('mo_cloud_dragon'));
  assert.ok(coverageOf('royal').includes('mo_cloud_dragon'));
});

test('通用纹样让位本书专属；零描写不配积木；体纹只走档案固定', () => {
  // 玄鉴有专属纹样（弯月湖波纹等）：贵族配方里的纹样不会是通用原型
  const r = runRecipe({ ...PANORAMA['玄鉴女·宗门'], vibes: ['华贵'] });
  const motifs = ids(r.recipes[0], 'motif').map(item);
  for (const m of motifs) assert.notEqual(m.attrs.scope, 'generic_prototype');
  // 零描写（fabric＋motif）：两槽都不配积木，改发自由发挥指引
  const zero = runRecipe({ ...PANORAMA['面板女·闺阁'], identity: { tier: 'commoner', zeroDescription: true, zeroDescriptionScope: ['fabric', 'motif'] } });
  assert.equal(ids(zero.recipes[0], 'fabric').length, 0);
  assert.equal(ids(zero.recipes[0], 'motif').length, 0);
  assert.ok(zero.notes.some(n => n.includes('自由发挥')));
  // 面纹不轮换：全库面纹类积木不进任何轮换配方
  for (const [k, res] of Object.entries(RESULTS)) for (const { list } of flat(res.recipes[0])) if (list.kind === 'block' && !list.fixed) assert.notEqual(item(list.id).attrs?.kind, 'face_mark', `${k} ${list.id}`);
});

test('探索配额硬闸：每套最多 1 件候选；档案里固定两件候选就拒绝', () => {
  for (const [k, res] of Object.entries(RESULTS)) for (const rc of res.recipes) {
    const c = rc.items.filter(x => item(x.id).status === 'candidate').length;
    assert.ok(c <= 1, `${k} 有 ${c} 件候选`);
  }
  const two = runRecipe({ ...base, id: 'x8', gender: 'male', identity: { tier: 'noble' }, sceneFixed: scene('sect_quiet'), attireFixed: [
    { slot: 'hair', blockId: 'ha_mal_26', confidence: 'inferred', basis: '测试' }, { slot: 'body', blockId: 'ma_bod_03', confidence: 'inferred', basis: '测试' }] });
  assert.equal(two.ok, false);
  assert.ok(two.errors.some(e => e.includes('E: exploration quota')), two.errors.join(' | '));
});

test('同件拆条 5 对已并成一条（2026-12-05）：库里不再有同件对，并掉的那条停用不进轮换，留下的一条取两边的并集、可用范围不变', () => {
  const twins = buildTwins(bank);
  assert.equal(twins.size, 0, `仍识别出同件对：${[...twins].map(([a, s]) => `${a}~${[...s].join(',')}`).join(' | ')}`);
  const merged = [['fa_hem_10', 'ha_wai_11'], ['ha_wai_17', 'fa_hem_21'], ['fa_hem_23', 'ha_wai_13'], ['ha_wai_09', 'fa_hem_24'], ['ha_wai_10', 'fa_hem_25']];
  for (const [gone, keep] of merged) {
    assert.equal(item(gone).status, 'retired', `${gone} 应已停用`);
    assert.match(item(gone).note || '', new RegExp(`已并入 ${keep}`));
    assert.equal(item(keep).status, 'verified', `${keep} 留下`);
    assert.ok(!item(keep).facets.gender?.length, `${keep} 并集后不限性别（并掉的 ${gone} 原本不限）`);
    for (const k of ['warmth', 'formality', 'layer', 'exposure', 'figure']) assert.equal(item(keep).attrs[k], item(gone).attrs[k], `${keep}.${k} 与并掉的那条同值`);
  }
  assert.deepEqual([...item('ha_wai_11').facets.books].sort(), ['xuanjianxianzu', 'zhetian'], '赤足踏波的书目是两条的并集');
  assert.ok(item('fa_hem_21').facets.worlds.includes('eastern_imperial'), '脚环铜铃的世界是两条的并集');
  assert.ok(!/捋须/.test(item('ha_mal_07').zh) && !/stroking/.test(item('ha_mal_07').en), '霜白长须高髻不带手位动作');
  // 男角冷场景：固定白绒鹿皮靴照穿（并集后不限性别）；轮换时鞋履槽出的是留下的那条，停用的 ha_wai_09 不会出现
  const cold = { ...base, id: 'x9', gender: 'male', identity: { tier: 'noble' }, sceneFixed: scene('travel_water_wind', { climate: 'cold' }) };
  const fixed = runRecipe({ ...cold, attireFixed: [{ slot: 'footwear', blockId: 'fa_hem_24', confidence: 'inferred', basis: '测试' }] });
  assert.deepEqual(ids(fixed.recipes[0], 'footwear'), ['fa_hem_24']);
  const rotated = runRecipe(cold, { count: 6 });
  assert.equal(rotated.ok, true, rotated.errors.join(' | '));
  const shoes = rotated.recipes.flatMap(rc => ids(rc, 'footwear'));
  assert.ok(shoes.length && !shoes.includes('ha_wai_09'), `停用的同件不该再出现：${shoes.join('、')}`);
  assert.ok(shoes.includes('fa_hem_24'), `冷场景的轮换里该有白绒鹿皮靴：${shoes.join('、')}`);
  // 全景十一份档案出的配方里不该有停用件
  for (const [k, res] of Object.entries(RESULTS)) for (const rc of res.recipes) {
    for (const id of rc.items.map(x => x.id)) assert.ok(item(id).status !== 'retired', `${k} 的配方里有停用件 ${id}`);
  }
});

test('档案外貌的发色发长是事实；原文只写一句衣色衣型、库里没有对应积木时，固定句就是主装束（2026-12-05 统一自测查出）', () => {
  // 照遮天叶凡的档案：原文「身穿青衣」、黑发、长发（发长是推定）
  const sheet = { ...base, id: 'x16', book: 'zhetian', gender: 'male', ageStage: 'young_adult', vibes: ['端庄', '英气'], appearance: { hair: { color: 'black', length: 'long' } }, identity: { tier: 'noble' }, sceneFixed: scene('standoff'), attireFixed: [{ slot: 'garment', type: '长袍', color: '青色', confidence: 'stated', evidence: '#1360' }] };
  const r = runRecipe(sheet, { count: 6 });
  assert.equal(r.ok, true, r.errors.join(' | '));
  assert.ok(!r.errors.some(e => e.includes('主装束槽没有可用积木')), '固定句占了主装束槽，不该再报没有可用积木');
  for (const rc of r.recipes) {
    assert.equal(rc.slots.garment.length, 1);
    assert.equal(rc.slots.garment[0].kind, 'text');
    assert.equal(rc.slots.garment[0].text.zh, '青色长袍');
    assert.deepEqual(rc.selfCheck.failed, []);
    for (const id of ids(rc, 'hair')) {
      const t = `${item(id).name}${item(id).zh}`;
      assert.ok(!/白发|金发|淡金|花白|银发|紫发|短发|齐耳|剪短|光头|背头|兜鍪|盔/.test(t), `黑发长发、穿青色长袍的人不该配 ${id}「${item(id).name}」`);
    }
  }
  assert.ok(r.recipes.some(rc => ids(rc, 'hair').length), '发式槽照常抽得到件');
  // 短发的人不配长发件；着装带甲时头盔件才进得来
  const shortHair = runRecipe({ ...sheet, id: 'x18', appearance: { hair: { color: 'black', length: 'short' } } }, { count: 6 });
  assert.equal(shortHair.ok, true, shortHair.errors.join(' | '));
  for (const rc of shortHair.recipes) for (const id of ids(rc, 'hair')) assert.ok(!/长发|披发|披头|垂腰|及腰/.test(item(id).zh), `短发的人不该配 ${id}「${item(id).name}」`);
  // 主装束槽真空着时照旧拒绝，理由说全
  const allGarments = [...bank.byId.values()].filter(it => it.slot === 'garment').map(it => it.id);
  const none = runRecipe({ ...base, id: 'x17', gender: 'male', identity: { tier: 'noble' }, sceneFixed: scene('standoff') }, { exclude: allGarments });
  assert.equal(none.ok, false);
  assert.ok(none.errors.some(e => e.includes('主装束槽没有可用积木')), none.errors.join(' | '));
});

test('幼态模式：全槽 T0＋F0，姿势不取 leisure；露肤上限按档案 exposureCap', () => {
  const child = { ...base, id: 'x10', book: 'fanrenxiuxianzhuan', gender: 'female', ageStage: 'child', vibes: ['娇柔'], identity: { tier: 'commoner', role: '女童' }, sceneFixed: scene('standoff') };
  const r = runRecipe(child);
  assert.ok(r.notes.some(n => n.includes('幼态模式')));
  for (const { list } of flat(r.recipes[0])) {
    if (list.kind !== 'block') continue;
    const a = item(list.id).attrs || {};
    if (a.exposure) assert.equal(a.exposure, 'T0', `${list.id} 幼态只能 T0`);
    if (a.figure) assert.equal(a.figure, 'F0', `${list.id} 幼态只能 F0`);
    if (list.slot === 'pose') assert.notEqual(a.kind, 'leisure');
  }
  // 库存缺口如实暴露：东方书的女童在现行库里没有合规主装束（F0∧T0 的东方女装 0 条），整套被拒而不是硬配
  assert.equal(r.ok, false);
  assert.ok(r.errors.some(e => e.includes('主装束槽没有可用积木')));
  const capped = runRecipe({ ...base, id: 'x11', gender: 'female', exposureCap: 'T1', identity: { tier: 'noble' }, sceneFixed: scene('boudoir_leisure') });
  for (const { list } of flat(capped.recipes[0])) if (list.kind === 'block' && item(list.id).attrs?.exposure) assert.ok(['T0', 'T1'].includes(item(list.id).attrs.exposure), `${list.id} 超过档案露肤上限 T1`);
});

test('保暖窗口与场景打标：窗口内优先，池子空了放宽并提醒；覆盖度按严格口径报薄槽', () => {
  const cold = runRecipe({ ...base, id: 'x12', gender: 'male', identity: { tier: 'noble', role: '武修' }, sceneFixed: scene('travel_water_wind', { climate: 'cold' }) });
  const rc = cold.recipes[0];
  for (const slot of ['garment', 'footwear']) for (const id of ids(rc, slot)) {
    const w = item(id).attrs?.warmth;
    if (w != null && w < 3) assert.ok(rc.warnings.some(x => x.includes('保暖窗口与季节约束内没有候选')), `${slot} ${id} 保暖 ${w} 却没有放宽提醒`);
  }
  // 严格池不足 3 条时放宽场景过滤，并说明
  const thin = rc.warnings.filter(w => w.includes('槽位过薄'));
  assert.ok(thin.length > 0 || cold.coverage.every(c => c.eligible >= 3));
  for (const c of cold.coverage) assert.ok(c.eligible <= c.total);
  assert.equal(cold.coverage.length, Object.keys(bank.slots.wildcard).length, '每个通配槽位一行覆盖度');
});

test('文本互斥自检：络腮胡体型配「无须利落」发式会被抓出来', () => {
  const r = runRecipe({ ...base, id: 'x13', gender: 'male', identity: { tier: 'noble' }, sceneFixed: scene('western_combat'), book: 'limingzhijian', vibes: ['飒爽'], role: 'x', attireFixed: [
    { slot: 'body', blockId: 'ma_bod_17', confidence: 'inferred', basis: '测试' }, { slot: 'hair', blockId: 'ha_mal_26', confidence: 'inferred', basis: '测试' }] });
  const rc = r.recipes[0];
  assert.ok(rc.selfCheck.failed.includes('文本互斥'), rc.checks.map(c => c.name + c.ok).join(','));
  assert.ok(rc.textConflicts.some(c => c.id === 'cf_beard_x_clean_shaven' && c.severity === 'error'));
  assert.ok(lintRecipeText('他无须利落，却留着络腮胡', bank.compatibility.textConflictPairs).some(c => c.id === 'cf_beard_x_clean_shaven'));
});

test('本书禁用词与境界服色：命中 design-lock 禁用词拒绝；玄鉴紫府应着白、对不上只提醒', () => {
  const banned = runRecipe({ ...base, id: 'x14', book: 'doupocangqiong', gender: 'female', identity: { tier: 'commoner' }, sceneFixed: scene('sect_quiet'), attireFixed: [{ slot: 'neckline', type: '交领', confidence: 'inferred', basis: '测试' }] }, { bannedWords: ['交领'] });
  assert.equal(banned.ok, false);
  assert.ok(banned.errors.some(e => e.includes('design-lock 禁用词：交领')), banned.errors.join(' | '));
  const white = runRecipe(baiyueSheet);
  assert.ok(!white.warnings.some(w => w.includes('境界服色核对')), '白底道袍配紫府，不该报');
  const redRobe = runRecipe({ ...base, id: 'x15', gender: 'male', identity: { tier: 'noble', realm: { system: 'xuanjianxianzu', value: '紫府' }, role: '观化道弟子', faction: '观化道' }, sceneFixed: scene('sect_quiet'), attireFixed: [{ slot: 'garment', blockId: 'ma_rob_05', type: '道袍', color: '玄黑', confidence: 'inferred', basis: '测试' }] });
  assert.ok(redRobe.recipes[0].warnings.some(w => w.includes('境界服色核对') && w.includes('紫府')));
});

test('档案不合规、没有场景、搭配方式不认识或没有可用成套：都是拒绝并说清原因', () => {
  const bad = composeRecipe(bank, { id: 'x16', book: 'xuanjianxianzu' }, {});
  assert.equal(bad.ok, false);
  assert.ok(bad.errors[0].startsWith('E: 档案不合规'));
  const noScene = composeRecipe(bank, { ...base, id: 'x17', gender: 'female', sceneFixed: [{ name: '测试场景', confidence: 'inferred', basis: '测试' }] }, {});
  assert.ok(noScene.errors.some(e => e.includes('没有可用场景')), noScene.errors.join(' | '));
  // 档案里的开放文本写成蛇形标签（拼不进中文句）：拒绝并说清
  const tagged = composeRecipe(bank, { ...base, id: 'x17b', gender: 'female', sceneFixed: scene('sect_quiet'), appearance: { hair: { style: 'high_bun' } } }, {});
  assert.equal(tagged.ok, false);
  assert.ok(tagged.errors.some(e => e.includes('appearance.hair.style') && e.includes('中文短语')), tagged.errors.join(' | '));
  const unknown = composeRecipe(bank, baiyueSheet, { strategy: 'no_such' });
  assert.ok(unknown.errors[0].startsWith('E: 未知搭配方式'));
  // 方式 2、5：这本书、这个性别、这个场景下没有可用成套时拒绝并说清（细的在 tests/strategies.test.mjs）；方式 4、6 照常出配方
  assert.ok(composeRecipe(bank, baiyueSheet, { strategy: 'ensemble_first' }).errors[0].includes('没有可用的成套'));
  assert.ok(composeRecipe(bank, baiyueSheet, { strategy: 'formula' }).errors[0].includes('没有可用的搭配公式'));
  for (const s of ['stylist_loop', 'pair_scoring']) assert.equal(composeRecipe(bank, baiyueSheet, { strategy: s }).ok, true, s);
  assert.equal(composeRecipe(bank, baiyueSheet, { strategy: 'context_first' }).ok, true);
});

test('命令行 pick-recipe --character：成功 0，拒绝 1，用法错 2，档案读不出 3，--json 可机读', () => {
  const tmp = inTemp('engine-cli-');
  try {
    const dir = path.join(tmp, 'books', 'xuanjianxianzu', 'baiyue');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'sheet.json');
    fs.writeFileSync(file, JSON.stringify(baiyueSheet, null, 2), 'utf8');
    let r = run(['--character', 'xuanjianxianzu/baiyue', '--work', tmp, '--no-usage']);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.includes('=== 配方：玄鉴仙族／baiyue'));
    // 画幅闸：不给 --canvas 按默认画幅 1344x1792（不够大，不留白）；给了够大的画幅才有留白金标句
    assert.ok(r.stdout.includes('画幅 1344x1792（不够大，不留白）') && r.stdout.includes('留白 不抽（画幅 1344x1792 不够大：不带留白金标句、不抽留白小景）'), r.stdout);
    assert.ok(!r.stdout.includes('纯白宣纸四边留白金标'), r.stdout);
    assert.ok(r.stdout.includes('手位合同：'), '人读输出要有手位合同');
    const big = run(['--character', 'xuanjianxianzu/baiyue', '--work', tmp, '--no-usage', '--canvas', '2688x3584']);
    assert.equal(big.status, 0, big.stderr);
    assert.ok(big.stdout.includes('画幅 2688x3584（够大，带留白）') && big.stdout.includes('金标 纯白宣纸四边留白金标'), big.stdout);
    r = run(['--character', 'xuanjianxianzu/baiyue', '--work', tmp, '--no-usage', '--canvas', 'abc']);
    assert.equal(r.status, 2);
    assert.ok(r.stderr.startsWith('U: --canvas'), r.stderr);
    r = run(['--character', 'xuanjianxianzu/baiyue', '--work', tmp, '--no-usage', '--json']);
    assert.equal(r.status, 0, r.stderr);
    const j = JSON.parse(r.stdout);
    assert.equal(j.ok, true);
    assert.equal(j.context.canvas.label, '1344x1792');
    assert.equal(j.recipes[0].canvas, '1344x1792');
    assert.equal(j.recipes[0].slots.garment[0].id, 'fa_sil_01');
    assert.equal(j.recipes[0].slots.outerwear[0].kind, 'text');
    assert.ok(Array.isArray(j.coverage) && j.coverage.length > 10);
    const out = path.join(tmp, 'recipe.json');
    r = run(['--character', 'xuanjianxianzu/baiyue', '--work', tmp, '--no-usage', '--out', out]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).recipes.length, 1);
    // 拒绝：档案固定两件候选
    const two = { ...base, id: 'x18', gender: 'male', identity: { tier: 'noble' }, sceneFixed: scene('sect_quiet'), attireFixed: [{ slot: 'hair', blockId: 'ha_mal_26', confidence: 'inferred', basis: 'b' }, { slot: 'body', blockId: 'ma_bod_03', confidence: 'inferred', basis: 'b' }] };
    fs.mkdirSync(path.join(tmp, 'books', 'xuanjianxianzu', 'x18'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'books', 'xuanjianxianzu', 'x18', 'sheet.json'), JSON.stringify(two), 'utf8');
    r = run(['--character', 'xuanjianxianzu/x18', '--work', tmp, '--no-usage']);
    assert.equal(r.status, 1);
    assert.ok(r.stdout.includes('E: exploration quota'));
    r = run(['--character', 'xuanjianxianzu/nobody', '--work', tmp]);
    assert.equal(r.status, 1);
    assert.ok(r.stderr.startsWith('E: 人物档案不存在'));
    r = run(['--character', 'nope']);
    assert.equal(r.status, 2);
    assert.ok(r.stderr.startsWith('U:'));
    r = run(['--character', 'xuanjianxianzu/baiyue', '--strategy', 'bogus']);
    assert.equal(r.status, 2);
    r = run(['--character', 'xuanjianxianzu/baiyue', '--work', tmp, '--bogus-flag']);
    assert.equal(r.status, 2);
    fs.writeFileSync(file, '{ broken', 'utf8');
    r = run(['--character', 'xuanjianxianzu/baiyue', '--work', tmp]);
    assert.equal(r.status, 3);
    assert.ok(r.stderr.startsWith('E: 档案读不出来'));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('落账 --record：配方进台账 recipe 事件与 meta.json.recipeIds（新格式），不带它只读；重复 imageId 与被拒配方不落', () => {
  const tmp = inTemp('engine-record-');
  try {
    const dir = path.join(tmp, 'books', 'xuanjianxianzu', 'baiyue');
    fs.mkdirSync(dir, { recursive: true });
    // 存量 meta.json 是 1 空格缩进、已有流程状态字段：落账后都要原样保留
    const meta = { book: 'xuanjianxianzu', name: '白月', scene: 'guanhuadao_jiaoshou_li', updated: '2026-12-03T02:55:21', ingested: true, ingested_at: '2026-12-03' };
    fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 1) + '\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'sheet.json'), JSON.stringify(baiyueSheet, null, 2), 'utf8');
    const ledgerDir = path.join(tmp, 'ledger');
    const args = ['--character', 'xuanjianxianzu/baiyue', '--work', tmp, '--no-usage', '--ledger', ledgerDir];
    const metaFile = path.join(dir, 'meta.json');
    const before = fs.readFileSync(metaFile, 'utf8');
    let r = run(args);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readFileSync(metaFile, 'utf8'), before, '不带 --record 一律只读');
    assert.ok(!fs.existsSync(ledgerDir));
    r = run([...args, '--record']);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.ok(r.stdout.includes('✓ 已落账：baiyue-r1'));
    const after = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    assert.equal(after.recipeIds.length, 1);
    assert.equal(after.recipeIds[0].imageId, 'baiyue-r1');
    assert.equal(after.recipeIds[0].strategy, 'rotation');
    assert.deepEqual(after.recipeIds[0].items.map(x => x.id), JSON.parse(run([...args, '--json']).stdout).recipes[0].items.map(x => x.id));
    for (const k of ['book', 'name', 'scene', 'ingested', 'ingested_at']) assert.deepEqual(after[k], meta[k], `${k} 要原样保留`);
    assert.ok(fs.readFileSync(metaFile, 'utf8').split('\n')[1].startsWith(' "'), '沿用存量的 1 空格缩进');
    const ledgerFiles = fs.readdirSync(ledgerDir).filter(f => /^events-\d{4}\.jsonl$/.test(f));
    assert.equal(ledgerFiles.length, 1, '台账按年分文件');
    const events = fs.readFileSync(path.join(ledgerDir, ledgerFiles[0]), 'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(events.length, 1);
    assert.equal(events[0].type, 'recipe');
    assert.equal(events[0].character, 'xuanjianxianzu/baiyue');
    assert.equal(events[0].scene, 'sect_quiet');
    assert.ok(events[0].items.every(x => x.kind === 'block' && Number.isInteger(x.rev)), '台账事件对象统一 {kind,id,rev}');
    assert.equal(events[0].seq, 1);
    // 再落一次是第 2 轮；点名已有 imageId 被拒；被拒的配方不落账
    r = run([...args, '--record']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(fs.readFileSync(metaFile, 'utf8')).recipeIds[1].imageId, 'baiyue-r2');
    r = run([...args, '--record', '--image-id', 'baiyue-r1']);
    assert.equal(r.status, 1);
    assert.ok(r.stderr.includes('已有同一 imageId'));
    const two = { ...base, id: 'x18', gender: 'male', identity: { tier: 'noble' }, sceneFixed: scene('sect_quiet'), attireFixed: [{ slot: 'hair', blockId: 'ha_mal_26', confidence: 'inferred', basis: 'b' }, { slot: 'body', blockId: 'ma_bod_03', confidence: 'inferred', basis: 'b' }] };
    fs.mkdirSync(path.join(tmp, 'books', 'xuanjianxianzu', 'x18'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'books', 'xuanjianxianzu', 'x18', 'sheet.json'), JSON.stringify(two), 'utf8');
    r = run(['--character', 'xuanjianxianzu/x18', '--work', tmp, '--no-usage', '--ledger', ledgerDir, '--record']);
    assert.equal(r.status, 1);
    assert.ok(r.stderr.includes('不落账'));
    assert.ok(!fs.existsSync(path.join(tmp, 'books', 'xuanjianxianzu', 'x18', 'meta.json')));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('第五步切换后的入口：不带 --character 时 pick-recipe 走新引擎的临时语境模式（读新库），带 --character 才读档案；旧抽取器只在 legacy/ 冻结件里', () => {
  const r = run(['--book', 'xuanjianxianzu', '--gender', 'female', '--scene', 'battle_spell', '--vibe', '清冷', '--candidates', '1', '--json']);
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.ok(Array.isArray(out.recipes) && out.recipes[0].slots && out.recipes[0].items, '临时语境：新引擎的输出结构（slots／items／selfCheck），不再有旧的 attire');
  assert.equal(out.context.id, 'adhoc');
  assert.equal(out.context.scene, 'battle_spell');
  const c = run(['--character', 'xuanjianxianzu/baiyue', '--no-usage', '--json']);
  assert.equal(c.status, 0, c.stderr);
  assert.equal(JSON.parse(c.stdout).context.id, 'baiyue');
  const legacy = spawnSync('node', [path.join(TOOLS, 'legacy', 'pick-recipe-v2.1.mjs'), '--book', 'xuanjianxianzu', '--gender', 'female', '--scene', 'battle_spell', '--candidates', '1', '--json'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(legacy.status, 0, legacy.stderr);
  assert.ok(JSON.parse(legacy.stdout).recipes[0].attire, '冻结件仍是旧输出结构');
});

test('用量统计 loadUsage：新格式、旧格式、台账去重、在途、文本探针三层都算到', () => {
  const tmp = inTemp('engine-usage-');
  try {
    const mk = (bid, cid, obj) => { const d = path.join(tmp, 'books', bid, cid); fs.mkdirSync(d, { recursive: true }); for (const [f, v] of Object.entries(obj)) fs.writeFileSync(path.join(d, f), typeof v === 'string' ? v : JSON.stringify(v)); };
    const rec = (imageId, ids_) => ({ imageId, strategy: 'rotation', items: ids_.map(id => ({ id, rev: 1 })) });
    // c1：新格式（与台账同一 imageId，只算台账一份）；c2：旧格式 id 数组，在途；c3：没有 recipeIds，只有提示词（文本探针）
    mk('xuanjianxianzu', 'c1', { 'meta.json': { ingested: true, recipeIds: [rec('img-1', ['wp_01', 'ps_01'])] } });
    mk('xuanjianxianzu', 'c2', { 'meta.json': { recipeIds: ['wp_01'] }, 'prompt.txt': '' });
    mk('xuanjianxianzu', 'c3', { 'meta.json': { ingested: true }, 'prompt.txt': `她${item('ha_hed_01').name}斜插，腰间${item('ha_wai_02').name}。` });
    mk('dafengdagengren', 'c4', { 'meta.json': { ingested: true, recipeIds: [rec('img-9', ['wp_01'])] } });
    const ledgerDir = path.join(tmp, 'ledger');
    fs.mkdirSync(ledgerDir, { recursive: true });
    fs.writeFileSync(path.join(ledgerDir, 'events-2026.jsonl'), [
      { type: 'recipe', imageId: 'img-1', character: 'xuanjianxianzu/c1', items: [{ kind: 'block', id: 'wp_01', rev: 1 }, { kind: 'block', id: 'ps_01', rev: 1 }] },
      { type: 'recipe', imageId: 'img-2', character: 'xuanjianxianzu/c1', items: [{ kind: 'block', id: 'ps_01', rev: 1 }] },
      { type: 'review', imageId: 'img-2', verdict: 'pass' },
    ].map(x => JSON.stringify(x)).join('\n') + '\n');
    const dataRoot = path.join(tmp, 'plugin', 'data');
    fs.mkdirSync(path.join(dataRoot, 'books', 'xuanjianxianzu'), { recursive: true });
    fs.writeFileSync(path.join(dataRoot, 'books', 'xuanjianxianzu', 'portraits.json'), JSON.stringify({ c9: { prompt: `素玉简簪`, archive: '' } }));
    const u = loadUsage(bank, 'xuanjianxianzu', { workRoot: tmp, ledgerDir, dataRoot });
    assert.equal(u.stats.ledgerRecipes, 2);
    assert.equal(u.exact.get('wp_01'), 1 + 1, '台账 img-1 一次＋c2 旧格式一次（c1 的 meta 与台账同 imageId 不重复算）');
    assert.equal(u.exact.get('ps_01'), 2);
    assert.equal(u.global.get('wp_01'), 3, '全库合计含大奉那一份');
    assert.deepEqual([...u.inFlight], ['wp_01']);
    assert.deepEqual(u.inFlightRecipes.get('xuanjianxianzu/c2'), ['wp_01']);
    assert.equal(u.stats.inFlightCharacters, 1);
    assert.ok(u.probe.get('ha_hed_01') >= 1 && u.probe.get('ha_wai_02') >= 1, `文本探针：${JSON.stringify([...u.probe])}`);
    assert.deepEqual(probeKeys({ name: '白玉桂花簪（大）', zh: '' }), ['白玉桂花簪', '白玉桂花簪']);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
