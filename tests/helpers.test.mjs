// helpers.js 纯函数单测（展示用的小函数：关系分类、境界色、翻页序列、提示词预填、轻量排版——直接 import 源码，无 Vue 依赖）
// 2026-12-07 界面改版落回后按新接口重写：改版前的势力色表、意象色、戏份分层（FAC_HUE / elemAccent / roleOf 等）
// 新设计不再用，随旧界面一起删了；realmCls 原样保留，原来的断言也保留
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  CHANNELS, REL_ORDER, REPORTS, STAMPS, TIER, dimShort, fmt, genNum, hasAppearance, mdLite, pageList, prefill,
  realmCls, realmColor, realmList, realmText, relType, stanceCls, stanceText,
} from '../plugin-src/src/helpers.js';

const bookUrl = p => new URL('../plugin/data/' + p, import.meta.url);

test('relType：五组（亲缘／师徒／同门与盟友／敌对／其他）', () => {
  for (const r of ['哥哥', '妹妹', '父亲', '母亲', '族亲', '妻子', '丈夫', '道侣', '姑姑', '堂哥', '外公', '红颜知己', '青梅竹马'])
    assert.equal(relType(r), '亲缘', r);
  for (const r of ['导师（历史系教授）', '师父', '徒弟', '弟子', '同宗弟子'])
    assert.equal(relType(r), '师徒', r);
  for (const r of ['死敌（“错误”天使）', '敌对', '仇人', '追杀对象', '提防之敌', '死对头'])
    assert.equal(relType(r), '敌对', r);
  for (const r of ['塔罗会成员“正义”', '廷根同事·塔罗会成员“星星”', '挚友（合租搭档）', '信仰对象“愚者”先生', '同僚', '君臣', '旧识', '并肩战友'])
    assert.equal(relType(r), '同门与盟友', r);
  assert.equal(relType(''), '其他');
  assert.equal(relType(null), '其他');
  assert.equal(relType(undefined), '其他');
  assert.deepEqual(REL_ORDER, ['亲缘', '师徒', '同门与盟友', '敌对', '其他']);
});

test('relType：带着亲缘字眼的写法不被抢分', () => {
  assert.equal(relType('师父'), '师徒');
  assert.equal(relType('弑师之敌'), '敌对');
  assert.equal(relType('弟子'), '师徒');
  assert.equal(relType('叛徒弟子'), '敌对');
  assert.equal(relType('提防之敌（夫妇）'), '敌对');
});

test('relType：括号里的备注不参与分类（只写了「敌对」这类词的除外）；【wiki】后缀不算', () => {
  assert.equal(relType('父亲（郁慕仙叛家投效青池宗）'), '亲缘');
  assert.equal(relType('儿子（其父子,后一同归宗改姓李）'), '亲缘');
  assert.equal(relType('旧识（敌对）'), '敌对');
  assert.equal(relType('“愚者”先生（会首）'), '同门与盟友');
  assert.equal(relType('父亲【wiki】'), '亲缘');
  assert.equal(relType('塔罗会成员“正义”'), '同门与盟友');
});

test('relType：单个的字容易误伤的（女、伯、叔、亲、家）换成词', () => {
  for (const r of ['黑夜女神', '效忠女王', '伯爵大人', '亲自选中', '亲手提拔', '银行家顾问', '冤家', '李家黑袍老妖'])
    assert.notEqual(relType(r), '亲缘', r);
  for (const r of ['女儿', '伯父', '世叔', '亲缘', '亲生儿子', '父女'])
    assert.equal(relType(r), '亲缘', r);
});

test('relType：全库条目里，写法就是基本亲属／师徒／敌对词的都归对组', () => {
  // 改版落回时照设计稿搬来的词表比改版前窄，「哥哥」「姑姑」「弟子」这类漏到过「其他」；拿真库兜一道底
  const cat = JSON.parse(fs.readFileSync(bookUrl('books.json'), 'utf8'));
  const KIN = ['父亲', '母亲', '儿子', '女儿', '哥哥', '弟弟', '姐姐', '妹妹', '祖父', '祖母', '孙子', '孙女', '妻子', '丈夫', '道侣', '叔叔', '伯父', '姑姑', '舅舅', '侄子', '侄女',
    '外公', '外婆', '父母', '兄弟', '姐弟', '兄妹', '父女', '母女', '翁婿', '儿媳', '岳父', '岳母', '嫂子', '嫂嫂', '弟媳', '姐夫', '妹夫', '族亲', '堂兄', '堂弟', '堂哥',
    '表哥', '表弟', '表姐', '表妹', '亲子', '生父', '生母', '养父', '养母', '继父', '继母', '长子', '次子', '幼子', '独子', '长女', '次女', '嫡子', '庶子', '养子', '养女', '义女', '外孙'];
  const MASTER = ['师父', '师傅', '老师', '师兄', '师姐', '师弟', '师妹', '徒弟', '弟子', '门下弟子', '师尊', '师祖', '恩师', '授业恩师'];
  const FOE = ['死敌', '仇人', '仇敌', '敌人', '宿敌', '仇家', '叛徒', '死对头', '杀父仇人', '大敌', '弑师之敌'];
  const hit = { 亲缘: 0, 师徒: 0, 敌对: 0 };
  const bad = [];
  for (const b of cat.books) {
    const bk = JSON.parse(fs.readFileSync(bookUrl(`books/${b.id}/book.json`), 'utf8'));
    for (const c of bk.characters) {
      for (const r of c.relationships || []) {
        const head = String(r.relation || '').replace(/【wiki】\s*$/, '').split(/[（(【]/)[0].trim();
        const want = KIN.includes(head) ? '亲缘' : MASTER.includes(head) ? '师徒' : FOE.includes(head) ? '敌对' : null;
        if (!want) continue;
        hit[want]++;
        if (relType(r.relation) !== want) bad.push(`${b.title}·${c.name}「${r.relation}」→ ${relType(r.relation)}`);
      }
    }
  }
  assert.deepEqual(bad, []);
  assert.ok(hit.亲缘 > 100 && hit.师徒 > 20 && hit.敌对 > 5, '真库没对上几条：' + JSON.stringify(hit));   // 确认真的扫到了全库
});

test('社区接口约定：盖章与举报的代码、生成通道的取值（与 server-community/server.mjs 对得上）', () => {
  for (const [code] of STAMPS) assert.ok(['妙', '绝', '贴', '泪', '燃', '笑'].includes(code), code);
  for (const [code] of REPORTS) assert.ok(['porn', 'violence', 'illegal', 'impersonation', 'other'].includes(code), code);
  for (const [v] of CHANNELS) assert.ok(['auto', 'pollinations', 'ark', 'doubao2api'].includes(v), v);
});

test('realmCls：诡秘序列 0-9 五档映射', () => {
  assert.equal(realmCls({ cultivation: '序列0 愚者' }), 'rv-immortal');
  assert.equal(realmCls({ cultivation: '序列1 时之虫' }), 'rv-zhenren');
  assert.equal(realmCls({ cultivation: '序列4 无暗者' }), 'rv-zifu');
  assert.equal(realmCls({ cultivation: '序列6 安魂师' }), 'rv-foundation');
  assert.equal(realmCls({ cultivation: '序列9 占卜家' }), 'rv-mortal');
});

test('realmCls：玄鉴境界关键词映射（向后兼容）', () => {
  assert.equal(realmCls({ cultivation: '紫府中期【明阳】' }), 'rv-zifu');
  assert.equal(realmCls({ cultivation: '筑基初期' }), 'rv-foundation');
  assert.equal(realmCls({ cultivation: '道胎·仙位' }), 'rv-immortal');
  assert.equal(realmCls({ cultivation: '' }), 'rv-none');
});

test('realmList／realmColor／realmText：先按体系页的阶梯名对，对不上走通用表', () => {
  const page = { ladder: { realms: [{ key: 'zifu', name: '紫府' }] }, extraLadders: [{ stages: [{ key: 'monk', name: '僧侣' }] }] };
  assert.deepEqual(realmList(page).map(x => x.key), ['zifu', 'monk']);
  assert.deepEqual(realmList(null), []);
  assert.equal(realmColor(realmList(page), { cultivation: '紫府中期【明阳】' }), 'var(--zifu,var(--sub))');
  assert.equal(realmColor(realmList(page), { cultivation: '筑基初期' }), 'var(--rv-foundation,var(--sub))');
  assert.equal(realmColor([], { cultivation: '-' }), 'var(--sub)');
  assert.equal(realmColor([], {}), 'var(--sub)');
  assert.equal(realmText({ cultivation: '紫府中期【明阳】' }), '紫府中期【明阳】');   // 八个字以内整个留，标注也算信息
  assert.equal(realmText({ cultivation: '筑基大圆满【太阴】' }), '筑基大圆满');       // 截断了就不留半截标注
  assert.equal(realmText({ cultivation: '金丹（求性）' }), '金丹');
  assert.equal(realmText({}), '');
});

test('fmt：千分位；空值不出 NaN', () => {
  assert.equal(fmt(999), '999');
  assert.equal(fmt(15000), '15,000');
  assert.equal(fmt(0), '0');
  assert.equal(fmt(null), '');
  assert.equal(fmt('x'), '');
});

test('pageList：首尾常驻、当前页邻域、中间省略', () => {
  assert.deepEqual(pageList(10, 1), [1, 2, '…', 10]);
  assert.deepEqual(pageList(10, 10), [1, '…', 9, 10]);
  assert.deepEqual(pageList(10, 5), [1, '…', 4, 5, 6, '…', 10]);   // 当前页左右各一页
  assert.deepEqual(pageList(5, 3), [1, 2, 3, 4, 5]);
  assert.deepEqual(pageList(1, 1), [1]);
});

test('世代短名与世数：玄鉴的「李家N世（X字辈）」', () => {
  assert.equal(dimShort('李家12世（曦字辈）'), '第十二世 曦字辈');
  assert.equal(dimShort('金丹'), '金丹');
  assert.equal(dimShort(''), '');
  assert.equal(genNum('李家9世（通字辈）'), 9);
  assert.equal(genNum('金丹'), null);
  assert.equal(genNum(''), null);
});

test('prefill／appearanceOf：成年阶段的形象优先，其次 visualLine、档案；句末句号收掉', () => {
  const p = prefill({ persona: { appearance: '李曦明：青衫玉冠。' } }, 'guofeng');
  assert.ok(p.startsWith('国风厚涂插画，半写实厚涂画风'), p.slice(0, 20));
  assert.ok(p.includes('全身立绘：青衫玉冠。超高细节'), p);
  const q = prefill({ stages: [{ visual: '少年' }, { visual: '成年后一身白衣' }], visualLine: '不该出现', persona: { appearance: '也不该出现' } }, 'shuimo');
  assert.ok(q.startsWith('水墨古风插画') && q.includes('全身立绘：成年后一身白衣。'), q);
  assert.ok(prefill({ visualLine: '眉眼清冷' }, 'dongman').includes('全身立绘：眉眼清冷。'));
  assert.ok(prefill({}, 'juzhao').includes('（此处填写人物外貌描述）'));
  assert.equal(hasAppearance({}), false);
  assert.equal(hasAppearance({ visualLine: 'x' }), true);
  // 没有这一路风格时回落到国风
  assert.ok(prefill({}, 'nope').startsWith('国风厚涂插画'));
});

test('TIER／势力立场：三层戏份、四种立场', () => {
  assert.deepEqual(TIER, { 1: '主要人物', 2: '次要人物', 3: '其余人物' });
  assert.equal(stanceText({ stance: 'protagonist' }), '主角一方');
  assert.equal(stanceText({ stance: 'foe' }), '敌对');
  assert.equal(stanceText({ stance: 'neutral' }), '中立');
  assert.equal(stanceText({ stance: '', stanceTxt: '世交' }), '世交');
  assert.equal(stanceText({}), '');
  assert.equal(stanceCls({ stance: 'foe' }), 'st-enemy');
  assert.equal(stanceCls({ stance: 'ally' }), 'st-ally');
  assert.equal(stanceCls({}), 'st-none');
});

test('mdLite：只认标题、引用、列表、粗体、行内代码；先转义再拼', () => {
  assert.equal(mdLite('# 标题\n正文 **粗体** `代码`\n- 甲\n- 乙\n> 引用'), '<h2>标题</h2><p>正文 <b>粗体</b> <code>代码</code></p><ul><li>甲</li><li>乙</li></ul><blockquote>引用</blockquote>');
  assert.equal(mdLite('## 小节\n### 更小\n#### 四级\n##### 六个井号也只到四级'), '<h3>小节</h3><h4>更小</h4><h4>四级</h4><h4>六个井号也只到四级</h4>');
  assert.equal(mdLite('第一行\n第二行'), '<p>第一行<br>第二行</p>');
  const bad = mdLite('<script>x</script> **<img src=x>**');
  assert.ok(!bad.includes('<script>') && !bad.includes('<img'), bad);
  assert.equal(mdLite(''), '');
  assert.equal(mdLite(null), '');
});
