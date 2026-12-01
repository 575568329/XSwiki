// 第二批 8 本候选 × 5 源生态探测（2026-10-30）
// 通道：GitHub 细化搜索 / Fandom / 维基百科 / 萌娘百科 / 百度百科人物词条
// 纪律：词条正文只落盘，控制台/汇总只出统计与 ≤60 字摘要
// 输出：_tmp/probes/热榜生态探测-1030/batch2-ecosystem.json（临时区，规则见 _tmp/README.md）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, '..', '_tmp', 'probes', '热榜生态探测-1030');
fs.mkdirSync(OUT, { recursive: true });

const UA_BROWSER = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const tf = async (url, opts = {}, ms = 9000) => {
  const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(ms) });
  return res;
};

const BOOKS = [
  { name: '遮天', seeds: ['叶凡', '狠人大帝', '段德', '黑皇', '庞博', '姬紫月', '无始大帝'] },
  { name: '圣墟', seeds: ['楚风', '妖妖', '林诺依', '老酋长'] },
  { name: '赘婿', seeds: ['宁毅', '苏檀儿', '聂云竹', '陆红提', '刘西瓜'] },
  { name: '夜无疆', seeds: ['秦铭', '黎清月', '周无'] },
  { name: '剑烛大荒', seeds: ['丁松言'] },
  { name: '深空彼岸', seeds: ['王煊', '方雨竹'] },
  { name: '灵境行者', seeds: ['张元清', '江玉饵', '关雅'] },
  { name: '神秘复苏', seeds: ['杨间'] },
];

const result = [];

for (const book of BOOKS) {
  const r = { name: book.name, github: [], fandom: null, wikipedia: null, moegirl: null, baike: { hit: 0, total: 0, roster: [] } };

  // ---- 1) GitHub 细化：书名+wiki / 书名+人物 ----
  for (const extra of ['wiki', '人物']) {
    try {
      const url = 'https://api.github.com/search/repositories?q=' + encodeURIComponent(`${book.name} ${extra}`) + '&sort=stars&per_page=5';
      const res = await tf(url, { headers: { 'User-Agent': 'novel-wiki-collector/1.0', Accept: 'application/vnd.github+json' } });
      if (res.status === 200) {
        const j = await res.json();
        for (const it of (j.items || [])) {
          const desc = String(it.description || '');
          if ((it.full_name.includes(book.name) || desc.includes(book.name)) && !r.github.some(g => g.full === it.full_name)) {
            r.github.push({ full: it.full_name, stars: it.stargazers_count, desc: desc.slice(0, 60) });
          }
        }
      } else console.log(book.name, 'GH HTTP', res.status);
    } catch (e) { console.log(book.name, 'GH ERR', String(e).slice(0, 40)); }
    await sleep(7000);
  }

  // ---- 2) Fandom ----
  try {
    const url = 'https://api.fandom.com/wiki/v1/search?expand=1&lang=zh&q=' + encodeURIComponent(book.name);
    const res = await tf(url, { headers: { 'User-Agent': 'novel-wiki-collector/1.0' } });
    const j = await res.json();
    const items = (j.items || []).slice(0, 3).map(x => ({ title: x.title, url: x.url }));
    r.fandom = items.find(x => (x.title || '').includes(book.name) || decodeURIComponent(x.url || '').includes(book.name)) ? items : null;
  } catch (e) { r.fandom = 'ERR:' + String(e).slice(0, 30); }
  await sleep(400);

  // ---- 3) 维基百科 ----
  try {
    const url = 'https://zh.wikipedia.org/w/api.php?action=query&list=search&srsearch=' + encodeURIComponent(book.name) + '&format=json&srlimit=3';
    const res = await tf(url, { headers: { 'User-Agent': UA_BROWSER } });
    const j = await res.json();
    const hits = (j.query?.search || []).map(x => x.title);
    r.wikipedia = hits.filter(t => t.includes(book.name));
  } catch (e) { r.wikipedia = 'ERR:' + String(e).slice(0, 30); }
  await sleep(400);

  // ---- 4) 萌娘百科 ----
  try {
    const url = 'https://mzh.moegirl.org.cn/api.php?action=query&list=search&srsearch=' + encodeURIComponent(book.name) + '&format=json&srlimit=3';
    const res = await tf(url, { headers: { 'User-Agent': UA_BROWSER } });
    const j = await res.json();
    const hits = (j.query?.search || []).map(x => x.title);
    r.moegirl = hits.filter(t => t.includes(book.name));
  } catch (e) { r.moegirl = 'ERR:' + String(e).slice(0, 30); }
  await sleep(400);

  // ---- 5) 百度百科：作品词条 + 人物种子 ----
  const seeds = [book.name, ...book.seeds];
  r.baike.total = seeds.length;
  for (const seed of seeds) {
    const safe = seed.replaceAll('/', '_');
    const dst = path.join(OUT, 'batch2-baike', safe + '.json');
    try {
      if (!fs.existsSync(dst)) {
        const url = 'https://baike.baidu.com/api/openapi/BaikeLemmaCardApi?scope=103&format=json&appid=379020&bk_key='
          + encodeURIComponent(seed) + '&bk_length=60000';
        const j = await tf(url, { headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15' } }).then(x => x.json());
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.writeFileSync(dst, JSON.stringify(j, null, 1));
      }
      const j = JSON.parse(fs.readFileSync(dst, 'utf8'));
      const ok = !!j.key;
      if (ok) r.baike.hit++;
      r.baike.roster.push({ seed, key: j.key || null, ok, desc: (j.desc || '').slice(0, 50) });
    } catch (e) { r.baike.roster.push({ seed, ok: false, err: String(e).slice(0, 40) }); }
    await sleep(300);
  }

  result.push(r);
  const ghTag = r.github.length ? 'GH✓' + r.github.length : 'GH-';
  const fanTag = r.fandom && r.fandom !== null && !String(r.fandom).startsWith('ERR') ? 'FAN✓' : 'FAN-';
  const wikiTag = Array.isArray(r.wikipedia) && r.wikipedia.length ? 'WIKI✓' : 'WIKI-';
  const moeTag = Array.isArray(r.moegirl) && r.moegirl.length ? 'MOE✓' : 'MOE-';
  console.log(`${book.name}: ${ghTag} ${fanTag} ${wikiTag} ${moeTag} 百科${r.baike.hit}/${r.baike.total}`);
  await sleep(300);
}

fs.writeFileSync(path.join(OUT, 'batch2-ecosystem.json'), JSON.stringify(result, null, 1), 'utf8');
console.log('\n==== 汇总 ====');
for (const r of result) console.log(r.name, JSON.stringify({ gh: r.github.length, fandom: r.fandom ? (String(r.fandom).startsWith('ERR') ? 'unreachable' : 'yes') : 'no', wiki: r.wikipedia, moegirl: r.moegirl, baike: `${r.baike.hit}/${r.baike.total}` }));
