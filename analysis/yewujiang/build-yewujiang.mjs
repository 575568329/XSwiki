// 《夜无疆》构建：纯兜底范式（百科词条薄，全靠原文提取+逐名核对；连载书 MVP 858 章首录）
// extra-chars.json（merge-extras 产出，rank 为原文境界词）→ plugin/data/yewujiang.json
// 后置：node analysis/gen-system.mjs yewujiang → sync-data.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pinyin } from 'pinyin-pro';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TODAY = '2026-10-30';

const MC = '秦铭';
// 阶梯归一：核对代理记录的原文境界词（含别名/通称）→ 统一 generation 词
// 通用编号阶梯 1-9 × 新生路命名；大圣是跨境界天骄称号，独立成组
const RANK_NORM = {
  '新生境': '新生境（一）', '第一境': '新生境（一）',
  '外显境': '外显境（二）', '第二境': '外显境（二）',
  '灵场境': '灵场境（三）', '和光境': '灵场境（三）', '内景境': '灵场境（三）',
  '第三境': '灵场境（三）', '第三境圆满': '灵场境（三）',
  '心灯境': '心灯境（四）', '抱朴境': '心灯境（四）', '通幽境': '心灯境（四）', '第四境': '心灯境（四）',
  '真形境': '真形境（五）', '纯阳境': '真形境（五）', '纯阳': '真形境（五）', '见神境': '真形境（五）',
  '宗师': '真形境（五）', '大宗师': '真形境（五）', '第五境（纯阳境）': '真形境（五）', '第五境中期': '真形境（五）', '第五境': '真形境（五）',
  '混元境': '混元境（六）', '祖师': '混元境（六）', '祖师境': '混元境（六）', '祖师境九重天': '混元境（六）', '近仙者': '混元境（六）', '第六境': '混元境（六）',
  '真仙': '真仙（七）', '第七境': '真仙（七）',
  '天仙': '天仙（八）', '天神': '天仙（八）', '八境': '天仙（八）', '第八境': '天仙（八）',
  '至强者': '至强者（九）', '第九境': '至强者（九）',
  '大圣': '大圣路（跨境天骄）',
};
const TIER1 = new Set([MC, '孟星海', '黎清月', '乌耀祖', '会长']);
const RANK_HIGH = new Set(['真形境（五）', '混元境（六）', '真仙（七）', '天仙（八）', '至强者（九）', '大圣路（跨境天骄）']);
// 性别定向覆盖：男频叙事的句子级她/他代词统计全数漏判女性（句子常同时含主角"他"）。
// 13 人均为审计代理逐一经原文独立证据（称谓/外貌/裙装/代词）确认：黎清月=道侣、会长=银发女子、
// 梦知语=结拜大姐、姚若仙=四公主、温灵溪=温崇光之女、唐瑾=裘衣女师、唐羽裳=红衣女子、
// 姜苒/司夜璃/苏墨婳/云望舒/旭琳=原文明确、紫电兽=异类化形女；季星然/温崇光经审计确认为男性不标注。
const GENDER_FIX = { 黎清月: '女', 会长: '女', 梦知语: '女', 姚若仙: '女', 温灵溪: '女', 唐瑾: '女', 唐羽裳: '女', 姜苒: '女', 司夜璃: '女', 苏墨婳: '女', 云望舒: '女', 旭琳: '女', 紫电兽: '女', 沐清: '女', 温崇光: '男',
  // 2026-11-02 全员档案轮代理判定：器灵/凶兽无性别清空，异类化形按原文自称
  语雀: '男', 雷霆王鸟: '男', 金榜: '', 老炉: '', 紫眼乌鸦: '', 老黄牛: '' };

const KIND_TXT = { 人名: '原著角色', 尊号: '以称谓行世的角色' };
const TIER_COLOR = { 1: ['#233a6e', '#d8e2f8'], 2: ['#3d2f63', '#e2daf5'], 3: ['#4a4a55', '#e4e4ea'] };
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
  for (const e of extras) {
    const isMC = e.name === MC;
    const gen = RANK_NORM[e.rank] || '';
    const tier = isMC || TIER1.has(e.name) ? 1 : (RANK_HIGH.has(gen) || e.mentions >= 700 ? 2 : 3);
    chars.push({
      name: e.name, tier,
      aliases: e.aliases || [],
      importance: isMC ? 'protagonist' : (tier === 1 ? 'major' : (tier === 2 ? 'major' : 'supporting')),
      identity: (e.note ? e.note + '，' : '') + (e.rank ? '原文境界：' + e.rank : KIND_TXT[e.kind] || '原著角色'),
      faction: '', generation: gen,
      cultivation: e.rank ? e.rank + '（原文载）' : '',
      status: '',
      oneLiner: isMC
        ? '永夜世界的少年主角：以"崔冲和"替身身份在崔家长大，习帛书秘法，沿新生路自新生境步步登高'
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
// 审计补线：三对强关系漏线（曹千秋-李清虚师徒、温崇光-温灵溪父女、秦铭-崔冲霄兄弟，
// 审计二轮 grep 实证后定向补入；profiles 未覆盖的角色借此入网）
const REL_FIX = {
  秦铭: [['崔冲霄', '兄长']],
  曹千秋: [['李清虚', '弟子']],
  李清虚: [['曹千秋', '师父']],
  温崇光: [['温灵溪', '女儿']],
  温灵溪: [['温崇光', '父亲']],
};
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
const GEN_ORDER = ['新生境（一）', '外显境（二）', '灵场境（三）', '心灯境（四）', '真形境（五）', '混元境（六）', '真仙（七）', '天仙（八）', '至强者（九）', '大圣路（跨境天骄）'];
const genList = GEN_ORDER.filter(g => chars.some(c => c.generation === g));
const tiers = { 1: 0, 2: 0, 3: 0 };
chars.forEach(c => tiers[c.tier]++);

const book = {
  id: 'yewujiang',
  title: '夜无疆',
  author: '辰东',
  updatedAt: TODAY,
  chapterCount: 858,
  summary: '辰东连载于起点的东方玄幻：太阳落下再未升起的永夜冻土世界，少年秦铭以替身身份在崔家长大，习帛书秘法，沿新生路九境步步登高，走向永夜尽头的仙路与真相。',
  factions: [],
  generations: genList,
  stats: { tiers },
  factionEntities: [],
  systemPage: { realms: [], xianji: [] },
  characters: chars,
};

// ============ 体系概念图鉴（核对代理原文锚定）============
const CODEX = [
  ['新生路', '秦铭主修的修炼路径：新生→外显→灵场→心灯→真形→混元，六境有专名'],
  ['仙路', '渡劫求仙之路：和光→抱朴→纯阳，自和光境起须渡劫'],
  ['密教路', '密教修行路径：内景→通幽→见神'],
  ['九重天', '每境分九重天，1-3 初期、4-6 中期、7-9 后期，破大关卡（天关）升境'],
  ['祖师境', '第六境的通称，九重天圆满称"近仙者"，真仙之下'],
  ['大圣路', '跨境界天骄称号，可低至宗师五重天、高至第七境'],
  ['金榜', '专司对外战争之榜，可化形言语、只身入局行事'],
  ['老炉', '八卦炉器灵残韵形态，会言语行事的具名存在'],
  ['道尊之路', '异界各境试炼路，道尊位格对标甚至高于大圣'],
];
fs.writeFileSync(path.join(__dirname, 'codex.json'), JSON.stringify(CODEX.map(([n, s]) => ({ n, s })), null, 1), 'utf8');

const DST = path.join(__dirname, '..', '..', 'plugin', 'data', 'yewujiang.json');
fs.writeFileSync(DST, JSON.stringify(book));
console.log(`✓ ${DST} (${(fs.statSync(DST).size / 1024).toFixed(0)}KB)`);
console.log(`人物 ${chars.length}：tier1 ${tiers[1]} / tier2 ${tiers[2]} / tier3 ${tiers[3]}`);
console.log('境界组:', genList.join(' → ') || '（无）');
const noRank = chars.filter(c => !c.generation).map(c => c.name);
if (noRank.length) console.log('无境界词：', noRank.join(','));
