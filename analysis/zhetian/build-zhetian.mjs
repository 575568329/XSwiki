// 《遮天》构建：百科骨架（4 词条）+ 兜底范式（1812 章原文提取+逐名核对）
// extra-chars.json（merge-extras 产出，rank 为原文境界词取最高）→ plugin/data/zhetian.json
// 后置：node analysis/gen-system.mjs zhetian → sync-data.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pinyin } from 'pinyin-pro';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TODAY = '2026-10-31';

const MC = '叶凡';
// 阶梯：五大秘境 → 圣人以上位阶 → 红尘仙（ladder.json 原文实证）
const GEN_ORDER = ['轮海', '道宫', '四极', '化龙', '仙台', '大能', '圣人', '圣人王', '大圣', '准帝', '大帝', '红尘仙'];
const TIER1 = new Set([MC, '庞博', '黑皇', '段德', '姬紫月', '李黑水', '圣皇子', '狠人大帝', '无始大帝', '姜太虚']);
const RANK_HIGH = new Set(['准帝', '大帝', '红尘仙']);
// 性别定向覆盖：男频代词统计漏判女性（夜无疆同款坑），全部经审计代理原文验证。
// 叶瞳经审计为男性（少年叙述）；夏九幽（男装少女）/秦瑶/青诗仙子/火麟儿/叶慧灵为审计纠错补充。
const GENDER_FIX = {};
for (const n of ['姬紫月', '狠人大帝', '安妙依', '姚曦', '李小曼', '瑶池圣女', '神蚕公主', '颜如玉', '龙女', '雨蝶公主', '夏九幽', '秦瑶', '青诗仙子', '火麟儿', '叶慧灵', '姜婷婷', '姬碧月', '羽仙']) GENDER_FIX[n] = '女';
GENDER_FIX['叶瞳'] = '男';
GENDER_FIX['九尾鳄龙'] = ''; // 凶兽，原文以它称（全员档案轮 b6 判定）

// 审计补线：强关系双向补入（二审补涂飞/龙马镜像线）
const REL_FIX = {
  叶凡: [['安妙依', '红颜知己'], ['姚曦', '恩怨纠缠'], ['王腾', '宿敌'], ['姬子', '战友'], ['涂飞', '挚友'], ['龙马', '坐骑']],
  安妙依: [['叶凡', '红颜知己']],
  姚曦: [['叶凡', '恩怨纠缠']],
  王腾: [['叶凡', '宿敌']],
  姬子: [['叶凡', '战友']],
  涂飞: [['叶凡', '挚友'], ['李黑水', '同伴']],
  龙马: [['叶凡', '主人'], ['黑皇', '臭味相投'], ['段德', '同伙']],
  叶瞳: [['姜婷婷', '夫妻']],
};

const KIND_TXT = { 人名: '原著角色', 尊号: '以称谓行世的角色' };
const TIER_COLOR = { 1: ['#5c4a1e', '#f0e6c8'], 2: ['#4a3a5c', '#e6dcf0'], 3: ['#4a4a4a', '#e2e2e2'] };
const sealSvg = (name, tier) => {
  const [bg, fg] = TIER_COLOR[tier] || TIER_COLOR[3];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
<rect width="100" height="100" rx="14" fill="${bg}"/>
<rect x="5.5" y="5.5" width="89" height="89" rx="10" fill="none" stroke="${fg}" stroke-width="1.6" opacity="0.55"/>
<rect x="9" y="9" width="82" height="82" rx="8" fill="none" stroke="${fg}" stroke-width="0.8" opacity="0.3"/>
<text x="50" y="60" font-size="46" fill="#ffffff" text-anchor="middle" font-family="KaiTi,STKaiti,'Noto Serif SC',serif" font-weight="700">${(name || '?')[0]}</text>
</svg>`;
};
const py = s => pinyin(s, { toneType: 'none', type: 'array', nonZh: 'consecutive' }).join('').replace(/[^a-z0-9]/g, '');

// ============ 人物 ============
const chars = [];
{
  const extraFile = path.join(__dirname, 'extra-chars.json');
  const { chars: extras } = JSON.parse(fs.readFileSync(extraFile, 'utf8'));
  // 二审统计修正：灵皇原名被"圣灵皇族/圣灵皇"子串污染（+2 假命中、ch1810 是另一圣灵）
  for (const e of extras) {
    if (e.name === '灵皇') { e.mentions = 31; e.chapterCount = 7; e.firstChapter = 1764; e.lastChapter = 1770; }
  }
  for (const e of extras) {
    const isMC = e.name === MC;
    const gen = GEN_ORDER.includes(e.rank) ? e.rank : '';
    const tier = isMC || TIER1.has(e.name) ? 1 : (RANK_HIGH.has(gen) || e.mentions >= 700 ? 2 : 3);
    chars.push({
      name: e.name, tier,
      aliases: e.aliases || [],
      importance: isMC ? 'protagonist' : (tier <= 2 ? 'major' : 'supporting'),
      identity: (e.note ? e.note + '，' : '') + (e.rank ? '原文境界：' + e.rank : KIND_TXT[e.kind] || '原著角色'),
      faction: '', generation: gen,
      cultivation: e.rank ? e.rank + '（原文载）' : '',
      status: '',
      oneLiner: isMC
        ? '地球来到北斗的荒古圣体：从泰山之巅被九龙拉棺带离，历五大秘境步步登仙，终成红尘仙'
        : `${KIND_TXT[e.kind] || '原著角色'}：原文提及 ${e.mentions} 次${e.rank ? '，境界' + e.rank : ''}`,
      persona: null, relationships: [], timeline: [], evidence: [],
      mentions: e.mentions, chapterCount: e.chapterCount || 0, firstChapter: e.firstChapter, lastChapter: e.lastChapter,
      gender: e.name in GENDER_FIX ? GENDER_FIX[e.name] : (e.gender || ''), oneLinerSafe: '', seal: '',
    });
  }
}
chars.sort((a, b) => a.tier - b.tier || b.mentions - a.mentions);

// ============ 深提取档案合并（profiles/）============
{
  const profDir = path.join(__dirname, 'profiles');
  if (fs.existsSync(profDir)) {
    const byNameP = Object.fromEntries(chars.map(c => [c.name, c]));
    for (const f of fs.readdirSync(profDir)) {
      if (!f.endsWith('.json')) continue;
      let p;
      try { p = JSON.parse(fs.readFileSync(path.join(profDir, f), 'utf8')); } catch { continue; }
      const c = byNameP[p.name];
      if (!c) continue;
      if (p.persona && (p.persona.appearance || p.persona.arc)) c.persona = p.persona;
      if (Array.isArray(p.evidence) && p.evidence.length) c.evidence = p.evidence.slice(0, 4);
      if (Array.isArray(p.timeline) && p.timeline.length) c.timeline = p.timeline
        .map(t => ({ chapter: +t.chapter || 0, event: String(t.event || '').slice(0, 40) })).slice(0, 8);
      if (Array.isArray(p.relationships) && p.relationships.length) {
        const haveR = new Set(c.relationships.map(r => r.name));
        for (const r of p.relationships) {
          if (haveR.has(r.name) || !byNameP[r.name]) continue;
          haveR.add(r.name);
          c.relationships.push({ name: r.name, relation: r.relation || '', id: '' });
        }
        c.relationships = c.relationships.slice(0, 12);
      }
      if (Array.isArray(p.stages) && p.stages.length) {
        c.stages = p.stages.map((s, i) => ({
          id: 'stg' + i, title: s.title, chapterStart: +s.chapterStart || 1,
          chapterEnd: s.chapterEnd ? +s.chapterEnd : (+s.chapterStart || 1),
          situation: s.situation || '', cultivationAt: s.cultivationAt || '',
        }));
      }
    }
  }
}
// 审计补线应用：双向补入关系网（限库内名单）
{
  const byNameR = Object.fromEntries(chars.map(c => [c.name, c]));
  for (const [name, rels] of Object.entries(REL_FIX)) {
    const c = byNameR[name];
    if (!c) continue;
    const haveR = new Set(c.relationships.map(r => r.name));
    for (const [rn, rel] of rels) {
      if (haveR.has(rn) || !byNameR[rn]) continue;
      haveR.add(rn);
      c.relationships.push({ name: rn, relation: rel, id: '' });
    }
    c.relationships = c.relationships.slice(0, 12);
  }
}
// id / 拼音 / 印章 / 防剧透速答 / 关系 id 回填
const SPOILER_RE = /(陨落|身死|战死|被杀|所杀|殒命|死亡|死了|败亡|自尽|身亡|牺牲)/;
const idCount = {};
for (const c of chars) {
  const pid = py(c.name);
  idCount[pid] = (idCount[pid] || 0) + 1;
  c.id = idCount[pid] > 1 ? pid + idCount[pid] : pid;
  c.pinyin = pid;
  c.oneLinerSafe = (c.oneLiner || '').split(/，|。|；/).filter(s => !SPOILER_RE.test(s)).slice(0, 3).join('，') || c.oneLiner;
  c.seal = sealSvg(c.name, c.tier);
}
{
  const byName = Object.fromEntries(chars.map(c => [c.name, c]));
  for (const c of chars) for (const r of c.relationships) { const t = byName[r.name]; if (t) r.id = t.id; }
}

// ============ 阶梯/统计 ============
const genList = GEN_ORDER.filter(g => chars.some(c => c.generation === g));
const tiers = { 1: 0, 2: 0, 3: 0 };
chars.forEach(c => tiers[c.tier]++);

const book = {
  id: 'zhetian',
  title: '遮天',
  author: '辰东',
  updatedAt: TODAY,
  chapterCount: 1812,
  summary: '辰东完结于起点的东方玄幻经典：九龙拉棺自泰山启程，荒古圣体叶凡在北斗历经五大秘境与诸圣争霸，踏成仙路、闯禁区、证道成帝，于红尘中问鼎仙路尽头。',
  factions: [],
  generations: genList,
  stats: { tiers },
  factionEntities: [],
  systemPage: { realms: [], xianji: [] },
  characters: chars,
};

// ============ 荒古图鉴（ladder 原文锚定）============
const CODEX = [
  ['五大秘境', '修士根基：轮海→道宫→四极→化龙→仙台，正向列举全书强证实'],
  ['轮海四景', '轮海境内部：苦海→命泉→神桥→彼岸'],
  ['道宫五神藏', '道宫境五脏神藏：心肝脾肺肾各居其一'],
  ['准帝九重天', '准帝分一重天至九重天，九重圆满可冲击大帝'],
  ['大帝', '证道成帝万古至尊，一位纪元难出几人'],
  ['红尘仙', '大帝之上的位阶，全篇末章出现，叶凡的终点'],
  ['成仙路', '各大生命古星禁区中的仙路，至尊们自斩后栖身之所'],
  ['禁区至尊', '为成仙自斩堕境的存在，黑暗动乱的源头（轮回之主/兽神/白虎道人/灵皇）'],
  ['荒古圣体', '叶凡体质：前期修炼艰难，后期无上战体'],
  ['帝兵', '大帝炼制的兵器，可镇一世，出世即动荡'],
];
fs.writeFileSync(path.join(__dirname, 'codex.json'), JSON.stringify(CODEX.map(([n, s]) => ({ n, s })), null, 1), 'utf8');

const DST = path.join(__dirname, '..', '..', 'plugin', 'data', 'zhetian.json');
fs.writeFileSync(DST, JSON.stringify(book));
console.log(`✓ ${DST} (${(fs.statSync(DST).size / 1024).toFixed(0)}KB)`);
console.log(`人物 ${chars.length}：tier1 ${tiers[1]} / tier2 ${tiers[2]} / tier3 ${tiers[3]}`);
console.log('境界组:', genList.join(' → ') || '（无）');
const noRank = chars.filter(c => !c.generation).map(c => c.name);
if (noRank.length) console.log('无境界词：', noRank.join(','));
