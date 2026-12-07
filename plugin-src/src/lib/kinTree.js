// 族谱图谱的布局库：关系条目 → 亲子对 → 以「族谱中心」为界的直系一脉 → 逐行排位 → 直角折线
// 往上全是祖先，往下只跟这个人的后代（兄弟姐妹那一支不带到）。
// 行按世代定（条目里没有世代的，按配偶同行、亲子差一行、隔代差两行推）；孩子排在父母下面
// （上下来回扫几轮「离亲属最近的位置」，本人和配偶并成一组排）；线走直角折线。
// 一对亲子只画一根，方向按世代定（长辈在上）；条目写法与世代对不上的、存疑的写法画虚线，隔代的画点线；
// 配偶挨着本人画，朱线相连，只画到配偶为止。
import { CN, genNum } from '../helpers.js';

// 条目写法 → 谁是长辈。「名字：父亲」记在晚辈名下，「名字：儿子」记在长辈名下。
// 只认直系与隔代的写法；兄弟、叔侄、姻亲这些横向关系不进图谱。
const PARENT_RE = /^(父亲|母亲|生父|生母|养父|养母|继父|继母|过继父|父\/母)/;
const CHILD_RE = /^(儿子|女儿|子女|长子|次子|三子|四子|五子|六子|幼子|幼女|长女|次女|嫡长子|嫡次子|嫡长女|独子|独女|遗腹子|遗腹女|嗣子|嗣女|养子|养女|继子|继女|庶子|庶女|之子)/;
const GRAND_RE = /^(祖父|祖母|孙子|孙女|外孙|大父（祖父）|爷爷|奶奶)/;
const UNSURE_RE = /^(父子存疑|母女存疑|亲子存疑|疑为父子|疑为母女|父子之说系推断|疑为父祖)/;
// 只看写法，不看条目上的类型标记：类型是按关键词回填的，「夫家长辈」「提防之敌（…夫妇）」都被标成过配偶
const SPOUSE_RE = /^(道侣|妻子|丈夫|配偶|正妻|平妻|续弦|原配|发妻|元配|妻|夫)(?![子兄弟姐妹父母叔伯姑舅侄孙家])/;
const RANK = { grand: 0, unsure: 1, direct: 2 };

// 行高、框高、同排间距、左边留给「第几世」标签的宽度
export const ROW = 58, NH = 28, GAP = 36, LX = 116;

/* chars：全书画人物（带 relationships）；kin：族谱中心的人物 id；opts.anchors：族谱中心的候选（人名，按顺序）
   返回 null ＝ 这本书的关系条目连不成谱系 */
export function kinGraph(chars, kin, opts = {}) {
  const byId = new Map(), byName = new Map();
  for (const c of chars || []) { if (!c || !c.id) continue; byId.set(c.id, c); if (c.name && !byName.has(c.name)) byName.set(c.name, c); }

  /* ---------- 条目 → 配对，记下「按写法谁是长辈」 ---------- */
  const pairs = new Map(), couplings = new Map();
  const see = (elder, child, kind, rel, by) => {
    if (elder === child) return;
    const key = [elder, child].sort().join('|');
    const o = pairs.get(key);
    if (!o) { pairs.set(key, { elder, child, kind, rel: rel || '', by: by || '', clash: false }); return; }
    if (o.elder !== elder) o.clash = true;                       // 两边各写了一条、长辈却不是同一个人
    if (RANK[kind] > RANK[o.kind]) Object.assign(o, { kind, rel: rel || o.rel, by: by || o.by });
  };
  const wed = (a, b, rel, by) => {
    if (a === b) return;
    const key = [a, b].sort().join('|');
    if (!couplings.has(key)) couplings.set(key, { a, b, rel: rel || '', by: by || '' });
  };
  for (const c of byId.values()) {
    for (const rr of c.relationships || []) {
      const rel = String(rr.relation || '').replace(/【wiki】\s*$/, '').trim();
      const t = (rr.id && byId.get(rr.id)) || byName.get(rr.name);
      if (!t || t.id === c.id) continue;
      if (PARENT_RE.test(rel)) see(t.id, c.id, 'direct', rel, c.name);
      else if (CHILD_RE.test(rel)) see(c.id, t.id, 'direct', rel, c.name);
      else if (GRAND_RE.test(rel)) { const down = /^(孙子|孙女|外孙)/.test(rel); see(down ? c.id : t.id, down ? t.id : c.id, 'grand', rel, c.name); }
      else if (UNSURE_RE.test(rel)) see(t.id, c.id, 'unsure', rel, c.name);
      else if (SPOUSE_RE.test(rel)) wed(c.id, t.id, rel, c.name);
    }
  }

  /* ---------- 行号：有世代的按世代；没有的分三步推，先紧的来：配偶同行 → 直系差一行 → 隔代差两行。
       一步里几个说法打架时取票多的（同票取先遇到的）；推出来的行号再往外推，最多八轮 ---------- */
  const lv = new Map();
  for (const c of byId.values()) { const n = genNum(c.generation); if (n != null) lv.set(c.id, n); }
  const all = [...pairs.values()];
  const direct = all.filter(o => o.kind === 'direct'), apart = all.filter(o => o.kind !== 'direct');
  const infer = (list, span) => {
    const votes = new Map();
    const add = (id, v) => {
      if (lv.has(id)) return;
      if (!votes.has(id)) votes.set(id, new Map());
      const m = votes.get(id);
      m.set(v, (m.get(v) || 0) + 1);
    };
    for (const [elder, child] of list) {
      const a = lv.get(elder), b = lv.get(child);
      if (a == null && b != null) add(elder, b - span);
      else if (b == null && a != null) add(child, a + span);
    }
    votes.forEach((m, id) => { let best = null; m.forEach((n, v) => { if (!best || n > best[1]) best = [v, n]; }); lv.set(id, best[0]); });
    return votes.size > 0;
  };
  const wedded = [...couplings.values()].map(s => [s.a, s.b]);
  for (let round = 0; round < 8; round++) {
    const changed = infer(wedded, 0) | infer(direct.map(o => [o.elder, o.child]), 1) | infer(apart.map(o => [o.elder, o.child]), 2);
    if (!changed) break;
  }

  /* ---------- 定向：方向按世代定（长辈在上）。写法与世代对不上的、存疑的写法记 weak ---------- */
  const edges = [];
  for (const o of all) {
    let a = o.elder, z = o.child;
    const la = lv.get(a), lz = lv.get(z);
    if (la == null || lz == null || la === lz) continue;         // 两边都推不出行的、同一行的「亲子」画不成上下
    let clash = o.clash;
    if (la > lz) { [a, z] = [z, a]; clash = true; }
    edges.push({ a, z, span: Math.abs(lv.get(a) - lv.get(z)), weak: clash || o.kind === 'unsure', rel: o.rel, by: o.by });
  }

  /* ---------- 连得上的人归成几「脉」 ---------- */
  const adj = new Map(), deg = new Map(), comp = new Map(), comps = [];
  edges.forEach(e => {
    (adj.get(e.a) || adj.set(e.a, new Set()).get(e.a)).add(e.z);
    (adj.get(e.z) || adj.set(e.z, new Set()).get(e.z)).add(e.a);
  });
  adj.forEach((s, id) => deg.set(id, s.size));
  for (const start of adj.keys()) {
    if (comp.has(start)) continue;
    const list = [start], st = [start];
    comp.set(start, comps.length);
    while (st.length) for (const y of adj.get(st.pop())) if (!comp.has(y)) { comp.set(y, comps.length); st.push(y); list.push(y); }
    list.sort((p, q) => deg.get(q) - deg.get(p) || lv.get(p) - lv.get(q) || (p < q ? -1 : 1));
    comps.push(list);
  }
  comps.sort((p, q) => q.length - p.length);
  if (!comps.length) return null;

  /* ---------- 族谱中心：给定的名单里在谱系上的那些；没给的话，最大的一脉取关系最多的人，再补各辈的枢纽，别的脉各出一个，最多四颗 ---------- */
  const anchors = (opts.anchors || []).map(n => byName.get(n)).filter(c => c && comp.has(c.id)).map(c => c.id);
  if (!anchors.length) {
    anchors.push(comps[0][0]);
    const rows = new Map();
    comps[0].forEach(id => (rows.get(lv.get(id)) || rows.set(lv.get(id), []).get(lv.get(id))).push(id));
    [...rows.keys()].sort((p, q) => p - q).slice(1).forEach(g => { if (deg.get(rows.get(g)[0]) >= 2 && anchors.length < 3) anchors.push(rows.get(g)[0]); });
    comps.slice(1).forEach(list => { if (anchors.length < 4) anchors.push(list[0]); });
  }
  const focus = comp.has(kin) ? kin : anchors[0];

  /* ---------- 这一脉：中心往上全是祖先、往下只跟中心的后代；配偶挨着本人入图 ---------- */
  const up = new Map(), down = new Map();
  edges.forEach(e => { (up.get(e.z) || up.set(e.z, []).get(e.z)).push(e.a); (down.get(e.a) || down.set(e.a, []).get(e.a)).push(e.z); });
  const walk = (start, m) => { const seen = new Set(), st = [start]; while (st.length) for (const y of m.get(st.pop()) || []) if (!seen.has(y)) { seen.add(y); st.push(y); } return seen; };
  const core = new Set([focus, ...walk(focus, up), ...walk(focus, down)]);
  const mateOf = new Map(), links = [];
  for (const s of couplings.values()) {
    const a = core.has(s.a), b = core.has(s.b);
    if (a && b) { links.push({ a: s.a, b: s.b, rel: s.rel }); continue; }
    if (!a && !b) continue;
    const self = a ? s.a : s.b, mate = a ? s.b : s.a;
    if (lv.get(mate) == null) continue;                          // 配偶连哪一行都推不出，就不画
    (mateOf.get(self) || mateOf.set(self, []).get(self)).push(mate);
    links.push({ a: self, b: mate, rel: s.rel });
  }
  const order = [];                                               // 直系按数据顺序，配偶紧跟本人
  for (const id of byId.keys()) if (core.has(id)) { order.push(id); order.push(...(mateOf.get(id) || [])); }

  /* ---------- 排位：一行里各自想到亲属的正下方（本人带配偶并成一组）；挤不下时并成一组、整组居中 ---------- */
  const levels = [...new Set(order.map(id => lv.get(id)))].sort((p, q) => p - q);
  const nodes = new Map();
  levels.forEach(g => {
    let x = LX;
    for (const id of order) {
      if (lv.get(id) !== g) continue;
      const w = Math.max(64, String(byId.get(id).name).length * 13 + 16);
      nodes.set(id, { id, g, w, x: x + w / 2, y: levels.indexOf(g) * ROW + 22, mate: '' });
      x += w + GAP;
    }
  });
  core.forEach(id => (mateOf.get(id) || []).forEach(m => { if (nodes.has(m) && nodes.get(m).g === nodes.get(id).g) nodes.get(m).mate = id; }));
  const kids = new Map(), folks = new Map();
  edges.forEach(e => { if (!core.has(e.a) || !core.has(e.z)) return; (kids.get(e.a) || kids.set(e.a, []).get(e.a)).push(e.z); (folks.get(e.z) || folks.set(e.z, []).get(e.z)).push(e.a); });
  const used = edges.filter(e => core.has(e.a) && core.has(e.z));
  const place = (g, want) => {
    const row = [...nodes.values()].filter(n => n.g === g);
    const items = [];
    for (const n of row) {
      if (n.mate) continue;                                      // 配偶跟本人一组，不单独排
      const extra = row.filter(m => m.mate === n.id);
      const uw = n.w + extra.reduce((s, m) => s + GAP + m.w, 0), d = want(n.id);
      items.push({ n, extra, uw, half: uw / 2, d: (d == null ? n.x : d) + (uw - n.w) / 2 });
    }
  // ghost＝给隔代的长线留出的空当：留在两端点的中间位置、宽度封顶，不然几条长线互相推、越推越宽
  used.filter(e => e.span > 1 && nodes.get(e.a).g < g && nodes.get(e.z).g > g).forEach(e => {
    const A = nodes.get(e.a), Z = nodes.get(e.z), w = Math.min(48, Math.abs(A.x - Z.x) + 24), mid = (A.x + Z.x) / 2;
      items.push({ n: { x: mid, w }, extra: [], uw: w, half: w / 2, d: mid, ghost: true });
    });
    items.sort((p, q) => p.d - q.d);
    const lay = gr => {
      const total = gr.it.reduce((s, it) => s + it.uw, 0) + GAP * (gr.it.length - 1);
      let x = gr.sum / gr.n - total / 2;
      gr.it.forEach(it => {
        it.n.x = x + it.n.w / 2; x += it.n.w + GAP;
        it.extra.forEach(m => { m.x = x + m.w / 2; x += m.w + GAP; });
      });
      const f = gr.it[0], l = gr.it[gr.it.length - 1];
      gr.lo = f.n.x - f.n.w / 2; gr.hi = l.n.x + l.n.w / 2 + (l.uw - l.n.w);
    };
    const gs = items.map(it => { const gr = { it: [it], sum: it.d, n: 1 }; lay(gr); return gr; });
    let i = 0;
    while (i < gs.length - 1) {
      if (gs[i].hi + GAP > gs[i + 1].lo) { const m = { it: gs[i].it.concat(gs[i + 1].it), sum: gs[i].sum + gs[i + 1].sum, n: gs[i].n + gs[i + 1].n }; lay(m); gs.splice(i, 2, m); if (i > 0) i--; }
      else i++;
    }
  };
  const mean = (id, m) => { const l = m.get(id) || []; return l.length ? l.reduce((s, p) => s + nodes.get(p).x, 0) / l.length : null; };
  for (let it = 0; it < 10; it++) {
    levels.forEach(g => place(g, id => mean(id, folks)));
    [...levels].reverse().forEach(g => place(g, id => mean(id, kids)));
  }
  const minL = Math.min(...[...nodes.values()].map(n => n.x - n.w / 2));
  nodes.forEach(n => { n.x += LX - minL; });
  // 收尾：配偶固定到本人右边（不留空当），再从左到右把挤在一起的重叠消掉
  levels.forEach(g => {
    const row = [...nodes.values()].filter(n => n.g === g).sort((p, q) => p.x - q.x);
    for (const n of [...row]) if (n.mate) { row.splice(row.indexOf(n), 1); row.splice(row.findIndex(x => x.id === n.mate) + 1, 0, n); }
    let right = -Infinity;
    for (const n of row) { const l = n.mate ? right + GAP : Math.max(n.x - n.w / 2, right + GAP); n.x = l + n.w / 2; right = l + n.w; }
  });

  /* ---------- 线：相邻世代走直角（长辈底 → 两行之间 → 晚辈顶）；同一长辈的竖干和横总线只画一根，免得半透明线叠深 ---------- */
  const stems = new Map(), paths = [];
  used.forEach(e => {
    const A = nodes.get(e.a), Z = nodes.get(e.z);
    if (e.span !== 1) { paths.push({ a: e.a, z: e.z, rel: e.rel, by: e.by, cls: 'far', d: `M${A.x} ${A.y + NH / 2}C${A.x} ${A.y + 36} ${Z.x} ${Z.y - 36} ${Z.x} ${Z.y - NH / 2}` }); return; }
    const bus = A.y + ROW / 2;
    paths.push({ a: e.a, z: e.z, rel: e.rel, by: e.by, cls: '', d: `M${Z.x} ${bus}V${Z.y - NH / 2}` });
    const key = e.a + (e.weak ? '?' : '');
    (stems.get(key) || stems.set(key, []).get(key)).push(e);
  });
  stems.forEach(es => {
    const A = nodes.get(es[0].a), bus = A.y + ROW / 2;
    const l = Math.min(A.x, ...es.map(e => nodes.get(e.z).x)), r = Math.max(A.x, ...es.map(e => nodes.get(e.z).x));
    paths.push({ a: es[0].a, z: es[0].z, rel: es[0].rel, by: es[0].by, cls: es[0].weak ? 'weak' : '', d: `M${A.x} ${A.y + NH / 2}V${bus}${l === r ? '' : `H${l}M${A.x} ${bus}H${r}`}` });
  });
  // 配偶：同一行的从左边那个的右沿连到右边那个的左沿；不同行的走直角
  for (const s of links) {
    const A = nodes.get(s.a), B = nodes.get(s.b);
    if (!A || !B) continue;
    if (A.g === B.g) {
      const L = A.x <= B.x ? A : B, R = A.x <= B.x ? B : A;
      paths.push({ a: s.a, z: s.b, rel: s.rel, cls: 'spouse', d: `M${L.x + L.w / 2} ${A.y}H${R.x - R.w / 2}` });
    } else {
      const x = A.g < B.g ? A : B, y = A.g < B.g ? B : A;       // 上面的底沿 → 下面那行的中线高度 → 下面那个的侧沿
      paths.push({ a: s.a, z: s.b, rel: s.rel, cls: 'spouse', d: `M${x.x} ${x.y + NH / 2}V${y.y}H${y.x + (y.x >= x.x ? -y.w / 2 : y.w / 2)}` });
    }
  }

  const list = [...nodes.values()];
  const W = Math.max(740, Math.ceil(Math.max(...list.map(n => n.x + n.w / 2)) + 24)), H = levels.length * ROW + 30;
  let total = 0; comps.forEach(l => { total += l.length; });
  const weak = used.filter(e => e.weak).length;
  return {
    nodes: list, paths, levels, anchors, focus, W, H,
    count: core.size, rest: total - core.size, weak,
    name: id => (byId.get(id) || {}).name || id,
    label: g => `第${CN[g] || g}世`,
  };
}
