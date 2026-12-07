// xianzu-wiki 关系边 → 我库 relationships 条目的落位规则（merge-wiki-rels.mjs 与 fix-wiki-rels-direction.mjs 共用）
// 方向（2026-12-07 核实并订正；此前 merge-wiki-rels.mjs 把有向边写反了）：
//   parent 边：from 是父母、to 是儿女 → 「父亲／母亲」写在儿女卡上，父母卡上补儿女一侧
//   master 边：from 是师父、to 是徒弟 → 「师父」写在徒弟卡上，师父卡上补「弟子」
//   spouse／sibling 边对称，写在 from 卡上
// 依据：wiki 的 95 条亲子边里两端世代可查的 29 条无一例外是 from 为长辈，其余靠括注也对得上
//（「渊修为玄宣嫡长子」「司徒末自述『我母亲是汲登玉』」…）；师徒边括注同理（「司元白收李尺泾为…弟子」）。

export const DIRECT = /^(父\/母|父亲|母亲|生父|生母|养父|养母|继父|继母)/;
export const TAGGED = /【wiki】\s*$/;
// 建库时手写的儿女一侧叫法（当年类型被粗分成了 ally），与新写的 child 算同一种
export const CHILD = /^(第[一二三四五六七八九十]+[子女]|嫡?长[子女]|次[子女]|[三四五]子|[三四五]女|幼[子女]|独[子女]|遗腹子|嗣[子女]|儿[子女]|女儿|养[子女]|庶[子女]|长孙|孙[子女]|侄[子女]|外甥)/;
const RANK = /(第[一二三四五六七八九十]+[子女]|嫡长子|嫡长女|长子|长女|次子|次女|三子|三女|四子|四女|五子|幼子|幼女|独子|独女|遗腹子)/;

export const noteOf = n => (n ? `（${n.trim().replace(/[;；]\s*$/, '')}）` : '');
export const rels = c => c.relationships || [];
// 同一个人的同一种关系只留一条；直系写法（父亲／过继父…）互相顶替，儿女一侧的写法互相顶替，
// 其余（如「叔祖父」与「师父」）可以并存
export const sameKind = (a, b) => (a.relationType || '') === (b.relationType || '') || (DIRECT.test(a.relation) && DIRECT.test(b.relation)) || (b.relationType === 'child' && CHILD.test(a.relation));
// 写一条；已有同类条目就不写。返回 { added, existing }
export function put(c, e) {
  const existing = rels(c).filter(x => x.name === e.name && sameKind(x, e));
  if (existing.length) return { added: false, existing };
  c.relationships = [...rels(c), e];
  return { added: true, existing: [] };
}
// 按落位单写一条。anyName 的（配偶／兄弟姐妹这类说明力弱的边）：卡上已有指向对方的任何条目就不写，不盖过已有的具体关系
export function applyOp(o) {
  if (o.anyName) { const existing = rels(o.card).filter(x => x.name === o.entry.name); if (existing.length) return { added: false, existing }; }
  return put(o.card, o.entry);
}

// 名字索引（正名＋别名 → 人物）
export function indexNames(d) {
  const idx = new Map();
  for (const c of d.characters) {
    if (!idx.has(c.name)) idx.set(c.name, c);
    for (const a of c.aliases || []) if (!idx.has(a)) idx.set(a, c);
  }
  return idx;
}

// 两端都在我库里的 wiki 边
export function wikiEdges(wiki, idx) {
  const wch = new Map(wiki.characters.map(c => [c.id, c]));
  const out = [];
  for (const r of wiki.relationships) {
    const fw = wch.get(r.from_id), tw = wch.get(r.to_id);
    if (!fw || !tw) continue;
    const f = idx.get(fw.name), t = idx.get(tw.name);
    if (!f || !t || f.id === t.id) continue;
    out.push({ r, f, t, fw, tw });
  }
  return out;
}

const genderOf = (w, o) => ((w && w.gender) || (o && o.gender) || '');
const isGirl = (w, o) => /^(female|女)/i.test(genderOf(w, o));
// 儿女一侧的叫法：注里写了排行就用排行，没有就按性别
const childLabel = (note, w, o) => { const m = RANK.exec(note || ''); if (m) return m[1]; return genderOf(w, o) ? (isGirl(w, o) ? '女儿' : '儿子') : '子女'; };
const pair = (a, b) => a.id + '|' + b.id;

// wiki 自己写岔的配偶边（2026-12-07 做族谱图谱时发现）：按 wiki 自己的亲子边，一人是另一人的长辈
// （「李渊平 — 任氏」，可任氏是李渊平之兄长湖的妻子、玄宣的母亲）；或者一方的儿女正是另一方的配偶
// （「萧久庆 — 李清晓」，可李清晓嫁的是萧久庆之子萧宪）。这类不吸收，已在库的由订正脚本删掉
export function spouseConflicts(edges) {
  const wed = new Set(edges.filter(e => e.r.type === 'spouse').flatMap(e => [pair(e.f, e.t), pair(e.t, e.f)]));
  const parentsOf = new Map();
  edges.filter(e => e.r.type === 'parent').forEach(e => (parentsOf.get(e.t.id) || parentsOf.set(e.t.id, []).get(e.t.id)).push(e.f.id));
  const eldersOf = (id, depth = 0) => { const out = new Set(); for (const p of parentsOf.get(id) || []) { out.add(p); if (depth < 8) eldersOf(p, depth + 1).forEach(x => out.add(x)); } return out; };
  const bad = new Set();
  for (const { r, f, t } of edges) {
    if (r.type !== 'spouse') continue;
    const kin = edges.filter(e => e.r.type === 'parent');
    if (eldersOf(t.id).has(f.id) || eldersOf(f.id).has(t.id)) bad.add(r.id);
    else if (kin.some(e => (e.f.id === f.id && wed.has(pair(e.t, t))) || (e.f.id === t.id && wed.has(pair(e.t, f))))) bad.add(r.id);
  }
  return bad;
}

// 对称边（spouse／sibling）：写在 from 卡上；from 卡上已有指向对方的任何条目就不写
export function symmetricPlan(edges) {
  const ops = [], notes = [];
  const bad = spouseConflicts(edges);
  for (const { r, f, t } of edges) {
    if (r.type === 'spouse') {
      if (bad.has(r.id)) { notes.push(`${f.name} — ${t.name} 的配偶边与 wiki 的亲子边对不上，不吸收`); continue; }
      ops.push({ card: f, entry: { name: t.name, relation: '道侣/配偶【wiki】', id: t.id, relationType: 'spouse' }, why: '配偶', anyName: true, edge: { f, t, note: r.note || '' } });
    }
    else if (r.type === 'sibling') ops.push({ card: f, entry: { name: t.name, relation: '兄弟姐妹【wiki】', id: t.id, relationType: 'sibling' }, why: '兄弟姐妹', anyName: true, edge: { f, t, note: r.note || '' } });
  }
  return { ops, notes };
}

// 亲子边的落位。返回 { ops: [{ card, entry, why, edge }], notes: [...] }
//   edge = { f, t, role, note, unsure }；f 长辈、t 儿女
export function parentPlan(edges) {
  const P = edges.filter(e => e.r.type === 'parent');
  const notes = [];
  // 拿不准的父子边有三种：wiki 里两人同时还有一条兄弟边的（如唦摩里→荠木既标父子又标兄弟，注是「传族位于公子荠木」，
  // 应是木焦蛮传位给儿子）；同一个儿女有多条父亲边时，注里有「推断／存疑／推测」的；与儿女本人卡上原有条目对不上的
  const sib = new Set(edges.filter(e => e.r.type === 'sibling').flatMap(e => [pair(e.f, e.t), pair(e.t, e.f)]));
  const byKid = new Map();
  P.forEach(e => { if (e.r.parent_role === 'father' || sib.has(pair(e.f, e.t))) (byKid.get(e.t.id) || byKid.set(e.t.id, []).get(e.t.id)).push(e); });
  const UNSURE = new Set();
  for (const es of byKid.values()) {
    const clash = es.filter(e => e.r.parent_role !== 'father' || sib.has(pair(e.f, e.t)));
    clash.forEach(e => { UNSURE.add(e.r.id); if (e.r.parent_role === 'father') notes.push(`${e.f.name} → ${e.t.name} 标了父子，但 wiki 里两人另有一条兄弟边，按存疑写`); });
    const rest = es.filter(e => !clash.includes(e));
    if (rest.length < 2) continue;
    const own = rest.filter(e => rels(e.t).some(x => x.id === e.f.id && DIRECT.test(x.relation) && !TAGGED.test(x.relation)));
    const sure = rest.filter(e => !/推断|存疑|推测/.test(e.r.note || '') && (own.length ? own.includes(e) : true));
    rest.forEach(e => { if (!sure.includes(e)) UNSURE.add(e.r.id); });
    notes.push(`${es[0].t.name} 有 ${rest.length} 条父亲边：${rest.map(e => e.f.name + (sure.includes(e) ? '（定）' : '（存疑）')).join('、')}`);
  }
  const ops = [];
  for (const { r, f, t, fw, tw } of P) {
    const role = r.parent_role, note = r.note || '', unsure = UNSURE.has(r.id);
    const loose = !role || role === 'unknown'; // role 空着或 unknown：按注里的说法写，不写成「父亲」
    const edge = { f, t, role, note, unsure };
    let text;
    if (role === 'mother') text = unsure ? '母子存疑' : '母亲';
    else if (role === 'father') text = unsure ? (/推断/.test(note) ? '父子之说系推断' : '父子存疑') : '父亲';
    else if (role === 'adoptive') text = '过继父';
    else if (/高祖/.test(note)) text = '高祖';
    else if (/祖孙/.test(note)) text = '疑为父祖';
    else text = loose ? '疑为父子' : '父/母';
    ops.push({ card: t, entry: { name: f.name, relation: text + noteOf(note) + '【wiki】', id: f.id, relationType: 'parent' }, why: '长辈是谁', edge });
    // 长辈卡：儿女一侧（拿不准的、role 未定的不补）
    if ((role === 'father' || role === 'mother') && !unsure) ops.push({ card: f, entry: { name: t.name, relation: childLabel(note, tw, t) + noteOf(note) + '【wiki】', id: t.id, relationType: 'child' }, why: '儿女一侧', edge });
    else if (role === 'adoptive') ops.push({ card: f, entry: { name: t.name, relation: (isGirl(tw, t) ? '嗣女' : '嗣子') + noteOf(note) + '【wiki】', id: t.id, relationType: 'child' }, why: '嗣子女一侧', edge });
  }
  return { ops, notes };
}

// 师徒边的落位：from 师父、t 徒弟
export function masterPlan(edges) {
  const ops = [];
  for (const { r, f, t } of edges.filter(e => e.r.type === 'master')) {
    const note = r.note || '';
    ops.push({ card: t, entry: { name: f.name, relation: '师父' + noteOf(note) + '【wiki】', id: f.id, relationType: 'master' }, why: '师父是谁', edge: { f, t, note } });
    ops.push({ card: f, entry: { name: t.name, relation: '弟子' + noteOf(note) + '【wiki】', id: t.id, relationType: 'master' }, why: '徒弟一侧', edge: { f, t, note } });
  }
  return { ops, notes: [] };
}
