import fs from 'fs';
import path from 'path';

const base = 'D:/cursorObject/小说Wiki/analysis/liming';
const chDir = path.join(base, 'text', 'chapters');
const roster = new Set(fs.readFileSync(path.join(base, 'roster.txt'), 'utf8').split(/\r?\n/).map(s => s.trim()).filter(Boolean));

const people = ['维多利亚','阿莫恩','莫迪尔','维罗妮卡','弥尔米娜','丹尼尔','夜女士','菲利普','皮特曼','莱特','安德莎','恩雅'];
let allOk = true;
const summary = [];

for (const p of people) {
  const file = path.join(base, 'profiles', p + '.json');
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  const errors = [];
  // evidence verbatim check
  for (const ev of j.evidence) {
    const m = ev.match(/^【第(\d+)章】([\s\S]+)$/);
    if (!m) { errors.push('evidence格式错误: ' + ev); continue; }
    const chFile = path.join(chDir, m[1] + '.txt');
    if (!fs.existsSync(chFile)) { errors.push('章节文件不存在: ' + m[1]); continue; }
    const text = fs.readFileSync(chFile, 'utf8');
    if (!text.includes(m[2])) errors.push('引文未逐字命中@第' + m[1] + '章: ' + m[2].slice(0, 18) + '…');
  }
  // relationships roster check
  for (const r of j.relationships) {
    if (!roster.has(r.name)) errors.push('关系对象不在roster: ' + r.name);
  }
  // genderNote present
  if (!j.genderNote || !/^(男|女|不明)：/.test(j.genderNote)) errors.push('genderNote缺失或格式错误');
  // timeline/stages basic checks
  for (const t of j.timeline) if (!(typeof t.chapter === 'number') || !t.event) errors.push('timeline条目异常');
  for (const s of j.stages) if (!s.title || typeof s.chapterStart !== 'number') errors.push('stages条目异常');

  const counts = {
    persona: Object.keys(j.persona).length,
    personality: j.persona.personality.length,
    evidence: j.evidence.length,
    timeline: j.timeline.length,
    relationships: j.relationships.length,
    stages: j.stages.length
  };
  if (errors.length) { allOk = false; console.log('FAIL ' + p); for (const e of errors) console.log('  - ' + e); }
  else console.log('PASS ' + p);
  summary.push({ name: p, ...counts, gender: j.genderNote.split('：')[0] });
}

console.log('\n=== 统计 ===');
for (const s of summary) {
  console.log(`${s.name}: persona=${s.persona}(性格${s.personality}) evidence=${s.evidence} timeline=${s.timeline} relationships=${s.relationships} stages=${s.stages} gender=${s.gender}`);
}
console.log(allOk ? '\n全部校验通过' : '\n存在问题，见上');
