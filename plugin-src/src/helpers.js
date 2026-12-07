// 展示用的小函数与常量：格式化、分组名、境界色、关系分类、翻页序列、提示词预填、轻量排版
// （生成立绘的选项名与提示词拼法沿用改版前的 GenerateDialog，不是新编的）

export const CN = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十'];
export const fmt = n => (n == null || isNaN(n) ? '' : Number(n).toLocaleString('zh-CN'));
export const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* ---------- 分组名：玄鉴的世代写成「李家N世（X字辈）」 ---------- */
export const dimName = b => (b.familyLabel === '世家' ? '世代' : b.familyLabel || '分组');
export const dimShort = g => String(g || '').replace(/^李家(\d+)世（(.+)）$/, (m, n, z) => `第${CN[+n]}世 ${z}`);
export const dimOf = c => dimShort(c.generation);
export const genNum = g => { const m = String(g || '').match(/^李家(\d+)世/); return m ? +m[1] : null; };

/* ---------- 境界：颜色与短名 ---------- */
// 通用境界阶梯表：generation 恰为境界名的书（凡人/斗破/夜无疆）直接映射，无需按书分支
// 斗气阶梯置顶（'大斗师'不受 startsWith('斗师') 误配——首字不同）
// 夜无疆词组必须放在 '真仙'（凡人 rv-zhenxian）之前：'真仙（七）' 会被 startsWith('真仙') 抢配
// 遮天词组：'大圣路'（夜无疆）前置于 '大圣'、'圣人王' 前置于 '圣人'（否则短词抢配长代）
const CN_REALM_CLS = [['红尘仙', 'rv-zt12'], ['大帝', 'rv-zt11'], ['准帝', 'rv-zt10'], ['大圣路', 'rv-ywds'], ['大圣', 'rv-zt9'], ['圣人王', 'rv-zt8'], ['圣人', 'rv-zt7'], ['大能', 'rv-zt6'], ['仙台', 'rv-zt5'], ['化龙', 'rv-zt4'], ['四极', 'rv-zt3'], ['道宫', 'rv-zt2'], ['轮海', 'rv-zt1'], ['新生境（一）', 'rv-yw1'], ['外显境（二）', 'rv-yw2'], ['灵场境（三）', 'rv-yw3'], ['心灯境（四）', 'rv-yw4'], ['真形境（五）', 'rv-yw5'], ['混元境（六）', 'rv-yw6'], ['真仙（七）', 'rv-yw7'], ['天仙（八）', 'rv-yw8'], ['至强者（九）', 'rv-yw9'], ['大圣路', 'rv-ywds'], ['隐席', 'rv-sm7'], ['大师', 'rv-sm6'], ['达人', 'rv-sm5'], ['大精通', 'rv-sm4'], ['小精通', 'rv-sm3'], ['从业者', 'rv-sm2'], ['新入者', 'rv-sm1'], ['超品', 'rv-p0'], ['一品', 'rv-p1'], ['二品', 'rv-p2'], ['三品', 'rv-p3'], ['四品', 'rv-p4'], ['五品', 'rv-p5'], ['六品', 'rv-p6'], ['七品', 'rv-p7'], ['八品', 'rv-p8'], ['九品', 'rv-p9'], ['斗帝', 'rv-doudi'], ['斗圣', 'rv-dousheng'], ['斗尊', 'rv-douzun'], ['斗宗', 'rv-douzong'], ['斗皇', 'rv-douhuang'], ['斗王', 'rv-douwang'], ['斗灵', 'rv-douling'], ['大斗师', 'rv-dadou'], ['斗师', 'rv-doushi'], ['斗者', 'rv-douzhe'], ['斗之气', 'rv-douzhi'], ['真仙', 'rv-zhenxian'], ['大乘', 'rv-dacheng'], ['合体', 'rv-heti'], ['炼虚', 'rv-lianxu'], ['化神', 'rv-huashen'], ['元婴', 'rv-yuanying'], ['结丹', 'rv-jindan'], ['筑基', 'rv-foundation'], ['练气', 'rv-lianqi'], ['凡人', 'rv-mortal']];
export function realmCls(c) {
  const t = c.cultivation || '';
  const g = c.generation || '';
  for (const [n, cls] of CN_REALM_CLS) if (g === n || g.startsWith(n)) return cls;
  // 诡秘之主：序列 0=真神 1-2=天使 3-4=圣者（金） 5-7=中序列 8-9=低序列
  const seq = (t.match(/序列(\d)/) || [])[1];
  if (seq !== undefined) {
    const n = +seq;
    if (n === 0) return 'rv-immortal';
    if (n <= 2) return 'rv-zhenren';
    if (n <= 4) return 'rv-zifu';
    if (n <= 7) return 'rv-foundation';
    return 'rv-mortal';
  }
  // 凡人修仙传等修仙书：generation 已归一到最高境界（顶部通用表已处理）
  if (g === '真仙') return 'rv-zhenxian';
  if (g === '大乘') return 'rv-dacheng';
  if (g === '合体') return 'rv-heti';
  if (g === '炼虚') return 'rv-lianxu';
  if (g === '化神') return 'rv-huashen';
  if (g === '元婴') return 'rv-yuanying';
  if (g === '结丹') return 'rv-jindan';
  if (g === '筑基') return 'rv-foundation';
  if (g === '练气') return 'rv-lianqi';
  if (/仙位|道胎|器灵/.test(t)) return 'rv-immortal';
  if (/大真人|真人|真君/.test(t)) return 'rv-zhenren';
  if (/紫府|金丹/.test(t)) return 'rv-zifu';
  if (/筑基/.test(t)) return 'rv-foundation';
  if (/胎息/.test(t)) return 'rv-taixi';
  if (/练气|凡人/.test(t)) return 'rv-mortal';
  return 'rv-none';
}
// 这本书体系页的全部阶梯（主阶梯＋独立体系），境界色按它找
export function realmList(systemPage) {
  const out = [];
  const S = systemPage;
  if (!S || !S.ladder) return out;
  for (const r of S.ladder.realms || []) out.push({ key: r.key, name: r.name });
  for (const xl of S.extraLadders || []) for (const r of xl.stages || xl.realms || []) out.push({ key: r.key, name: r.name });
  return out;
}
// 先按体系页的阶梯名对上，对不上的走通用表
export function realmColor(realms, c) {
  const cult = String(c.cultivation || '').trim();
  if (!cult || cult === '-') return 'var(--sub)';
  const head = cult.slice(0, 2);
  const r = (realms || []).find(x => x.name && (cult.startsWith(x.name.slice(0, 2)) || (head.length === 2 && x.name.startsWith(head))));
  return r ? `var(--${r.key},var(--sub))` : `var(--${realmCls(c)},var(--sub))`;
}
// 列表里的境界短名：括号后的细说不要，截到八个字；截断了【】标注就把那半截去掉
export const realmText = c => String(c.cultivation || '').split(/[（(→]/)[0].trim().slice(0, 8).replace(/【[^】]*$/, '').trim();

/* ---------- 关系：按类型分组。只看写法的前半截（括号里的备注不算），前半截认不出再看全句。
   先判敌对与师徒、再判亲缘：「师父」「弑师之敌」里都带着亲缘的字，按字面会被抢分；婚姻与情缘并进亲缘。
   词表是改版前的分类规则与设计稿两边的并集，单个的字容易误伤的（女、伯、叔、亲、家）换成词 ---------- */
const FOE_RE = /敌|仇|杀|对立|背叛|叛|对手|对头|提防/;
const MASTER_RE = /师|徒|弟子/;
const KIN_RE = /妻|夫|婚|连襟|道侣|伴侣|青梅竹马|红颜|恋人|情人|挚爱|倾心|情愫|父|母|兄|弟|姐|妹|哥|嫂|媳|婿|翁|子|孙|祖|姑|舅|甥|侄|伯父|伯伯|大伯|伯公|世伯|叔父|叔叔|叔伯|小叔|二叔|世叔|外公|外婆|公公|婆婆|公婆|爷爷|奶奶|姻|族|宗亲|族亲|亲缘|亲族|血亲|双亲|至亲|亲属|表亲|结亲|亲人|亲生|亲子|亲传|女儿|孙女|幼女|长女|次女|嫡女|庶女|生女|亲女|养女|义女|孤女|父女|母女|子女|侄女|甥女|妻女/;
const ALLY_RE = /成员|会首|同会|同伴|同事|旧识|搭档|伙伴|信仰|引路|合作|同门|同僚|同窗|同乡|同道|上司|下属|君臣|结义|家主|主君|麾下|效力|效忠|侍奉|伯乐|主公|侍女|侍从|家臣|仆|故交|友|盟/;
const typeOf = s => (FOE_RE.test(s) ? '敌对' : MASTER_RE.test(s) ? '师徒' : KIN_RE.test(s) ? '亲缘' : ALLY_RE.test(s) ? '同门与盟友' : '');
// 括号里只写了「敌对」这类词的（「旧识（敌对）」）说明前半截没写全，以它为准；别的备注不参与分类
const FOE_NOTE = /^(死敌|宿敌|仇敌|仇人|敌人|叛徒|敌对|敌|仇)$/;
export const relType = r => {
  const s = String(r || '').replace(/【wiki】\s*$/, '').trim();
  const i = s.search(/[（(【]/);
  if (i <= 0) return typeOf(s) || '其他';
  if (FOE_NOTE.test(s.slice(i + 1).replace(/[）)】]/g, '').trim())) return '敌对';
  return typeOf(s.slice(0, i)) || typeOf(s) || '其他';
};
export const REL_ORDER = ['亲缘', '师徒', '同门与盟友', '敌对', '其他'];
export const TIER = { 1: '主要人物', 2: '次要人物', 3: '其余人物' };

/* ---------- 翻页序列：首尾常驻、当前页邻域、中间省略 ---------- */
export function pageList(n, p) {
  const out = [];
  for (let i = 1; i <= n; i++) {
    if (i === 1 || i === n || Math.abs(i - p) <= 1) out.push(i);
    else if (out[out.length - 1] !== '…') out.push('…');
  }
  return out;
}

/* ---------- 生成立绘：选项与提示词预填 ---------- */
export const STYLES = [['guofeng', '国风厚涂'], ['shuimo', '水墨'], ['dongman', '动漫'], ['juzhao', '剧照']];
export const PREFIX = {
  guofeng: '国风厚涂插画，半写实厚涂画风，油画式笔触，无描线，体积光影厚重，国风游戏CG质感',
  shuimo: '水墨古风插画，水墨晕染，留白意境，宣纸质感，写意笔法',
  dongman: '日系动漫插画，赛璐璐上色，清晰描线，明亮通透色彩',
  juzhao: '电影感写实插画，影视剧照构图，自然光，细腻胶片质感',
};
export const CHANNELS = [['auto', '自动'], ['pollinations', '免费直连'], ['ark', '豆包·Seedream'], ['doubao2api', '本地服务']];
export const MODELS = ['doubao-seedream-4-0-250828', 'doubao-seedream-5-0-flash'];
// 外貌依据的回退链：成年阶段的形象 → visualLine → persona.appearance（深提取档案，剥「名字：」前缀）
export function appearanceOf(c) {
  if (!c) return '';
  const st = c.stages || [];
  const adult = st.length ? st[st.length - 1] : null;
  const p = c.persona;
  const dossier = p && p.appearance ? String(p.appearance).replace(/^[^：:]{1,12}[：:]\s*/, '') : '';
  return (adult && adult.visual) || c.visualLine || dossier || '';
}
export const hasAppearance = c => !!appearanceOf(c);
export const prefill = (c, s) => `${PREFIX[s] || PREFIX.guofeng}，全身立绘：${String(appearanceOf(c) || '（此处填写人物外貌描述）').replace(/[。．.]+$/, '')}。超高细节，发丝级细节`;
export const localLabel = it => { const d = new Date(it.ts || Date.now()); return `${d.getMonth() + 1}-${d.getDate()}`; };

/* ---------- 社区：盖章、举报、分享状态、势力立场 ---------- */
export const STAMPS = [['妙', '传神'], ['绝', '绝美'], ['贴', '贴脸 · 符合原著想象'], ['泪', '泪目'], ['燃', '热血'], ['笑', '有趣']];
export const REPORTS = [['porn', '色情低俗'], ['violence', '暴力血腥'], ['illegal', '内容不合规'], ['impersonation', '冒充或盗用'], ['other', '其他']];
export const SHARE_TXT = { pending: '审核中', pass: '已展示', reject: '未通过' };
const STANCE = { protagonist: '主角一方', ally: '盟友', enemy: '敌对', foe: '敌对', neutral: '中立' };
export const stanceText = f => STANCE[f.stance] || f.stanceTxt || '';
export const stanceCls = f => 'st-' + (f.stance === 'foe' ? 'enemy' : f.stance || 'none');

/* ---------- 着装档案的轻量排版：只认标题、引用、列表、粗体、行内代码；先转义再拼，别的标记当普通文字 ---------- */
const mdInline = s => s.replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
export function mdLite(txt) {
  const out = []; let buf = null;
  const flush = () => {
    if (!buf) return;
    out.push(buf.tag === 'blockquote' ? `<blockquote>${buf.items.join('<br>')}</blockquote>` : buf.tag === 'p' ? `<p>${buf.items.join('<br>')}</p>` : `<${buf.tag}>${buf.items.map(x => `<li>${x}</li>`).join('')}</${buf.tag}>`);
    buf = null;
  };
  for (const raw of String(txt || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) { flush(); continue; }
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) { flush(); const lv = Math.min(4, h[1].length + 1); out.push(`<h${lv}>${mdInline(esc(h[2]))}</h${lv}>`); continue; }
    const q = line.match(/^>\s?(.*)$/);
    if (q) { if (!buf || buf.tag !== 'blockquote') { flush(); buf = { tag: 'blockquote', items: [] }; } buf.items.push(mdInline(esc(q[1]))); continue; }
    const li = line.match(/^[-*]\s+(.*)$/);
    if (li) { if (!buf || buf.tag !== 'ul') { flush(); buf = { tag: 'ul', items: [] }; } buf.items.push(mdInline(esc(li[1]))); continue; }
    if (!buf || buf.tag !== 'p') { flush(); buf = { tag: 'p', items: [] }; }
    buf.items.push(mdInline(esc(line)));
  }
  flush();
  return out.join('');
}

// 复制文本：uTools 用 utools.copyText，浏览器走 clipboard API，再兜底 execCommand；返回是否成功
export async function copyText(t) {
  if (!t) return false;
  try {
    if (typeof utools !== 'undefined' && utools.copyText) { utools.copyText(t); return true; }
    await navigator.clipboard.writeText(t);
    return true;
  } catch {}
  try {
    const ta = document.createElement('textarea');
    ta.value = t; ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    document.body.appendChild(ta);
    let ok = false;
    try { ta.focus(); ta.select(); ta.setSelectionRange(0, t.length); ok = document.execCommand('copy'); } catch {}
    ta.remove();
    return ok;
  } catch { return false; }
}
