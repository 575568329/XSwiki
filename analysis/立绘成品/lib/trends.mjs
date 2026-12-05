// 潮流包（设计稿第十节）：校验、算权重表。纯函数——读盘只在 lib/bank.mjs 的 loadBank 里做过。
// 口径：潮流包是偏好叠加层，不复制积木本体；只有 enabled 的包生效；同一积木被多个开着的包加权时权重取乘积。
// 引擎的 least-used 排序用「有效使用次数 = usage / weight」；库里几乎全是零使用，只靠这一项时包开着等于没开，
// 所以引擎另给一项与用量无关的偏好分 6×log2(weight)（封顶 12，见 engine.mjs rankPool）。两处都只调排序。
const isObject = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const GOLD_MARGIN = /^(vm_xuanpaper|vm_parchment)/;         // 留白金标是固定项，不参与轮换，加权没有意义

// 校验全部潮流包。错误行首带「文件:条目id:字段路径」（与 validate-bank 同一写法）
export function validateTrends(bank) {
  const errors = [], warnings = [];
  for (const p of bank.trendProblems || []) errors.push(`blocks/trend：${p}`);
  const schema = bank.trendSchema || {};
  const idRe = new RegExp(schema.idPattern || '^trend_[a-z0-9_-]+$');
  const asOfRe = new RegExp(schema.asOfPattern || '^[0-9]{4}-(0[1-9]|1[0-2])$');
  const stats = { packs: (bank.trends || []).length, enabled: 0, boosts: 0, newCandidates: 0 };
  for (const t of bank.trends || []) {
    const at = f => `blocks/trend/${t.file}:${t.id}:${f}`;
    for (const k of schema.required || ['id', 'kind', 'asOf', 'enabled']) if (t[k] === undefined || t[k] === null || t[k] === '') errors.push(`${at(k)} 缺必填字段`);
    if (typeof t.id !== 'string' || !idRe.test(t.id)) errors.push(`${at('id')} 不合 id 写法（/${idRe.source}/）`);
    if (t.file !== `${t.id}.json`) errors.push(`blocks/trend/${t.file}:${t.id}:id 文件名须与 id 一致（应为 ${t.id}.json）`);
    if (t.kind !== 'trend') errors.push(`${at('kind')} 固定填 trend：${t.kind}`);
    if (typeof t.asOf !== 'string' || !asOfRe.test(t.asOf)) errors.push(`${at('asOf')} 要写成 YYYY-MM：${t.asOf}`);
    if (typeof t.enabled !== 'boolean') errors.push(`${at('enabled')} 要是布尔值：${t.enabled}`);
    else if (t.enabled) stats.enabled++;
    if (t.boost !== undefined && !Array.isArray(t.boost)) errors.push(`${at('boost')} 要是数组`);
    for (const [i, b] of (Array.isArray(t.boost) ? t.boost : []).entries()) {
      const f = `boost[${i}]`;
      if (!isObject(b) || typeof b.ref !== 'string') { errors.push(`${at(f)} 要写成 { ref, weight, why }`); continue; }
      if (!(typeof b.weight === 'number' && b.weight > 0)) errors.push(`${at(f + '.weight')} 要是大于 0 的数：${b.weight}`);
      if (typeof b.why !== 'string' || !b.why.trim()) errors.push(`${at(f + '.why')} 要写依据`);
      const it = bank.byId.get(b.ref);
      if (!it || bank.templates.has(b.ref)) { errors.push(`${at(f + '.ref')} 引用了积木库里没有的积木：${b.ref}`); continue; }
      if (it.status === 'suspect' || it.status === 'retired') warnings.push(`${at(f + '.ref')} 加权的「${it.name}」已 ${it.status}，进不了配方，加权不起作用`);
      if (GOLD_MARGIN.test(b.ref)) warnings.push(`${at(f + '.ref')} ${b.ref} 是留白金标（固定项，不轮换），加权不起作用`);
      stats.boosts++;
    }
    if (t.newCandidates !== undefined && !Array.isArray(t.newCandidates)) errors.push(`${at('newCandidates')} 要是数组`);
    for (const [i, c] of (Array.isArray(t.newCandidates) ? t.newCandidates : []).entries()) {
      const f = `newCandidates[${i}]`;
      if (!isObject(c) || typeof c.ref !== 'string') { errors.push(`${at(f)} 要写成 { ref, note }`); continue; }
      if (typeof c.note !== 'string' || !c.note.trim()) errors.push(`${at(f + '.note')} 要写说明`);
      const it = bank.byId.get(c.ref);
      if (!it || bank.templates.has(c.ref)) { errors.push(`${at(f + '.ref')} 引用了积木库里没有的积木：${c.ref}`); continue; }
      if (it.status !== 'candidate') warnings.push(`${at(f + '.ref')} 指向的「${it.name}」已不是候选（${it.status}）——newCandidates 只登记候选件，转正后这一条可以删`);
      stats.newCandidates++;
    }
    if (t.note !== undefined && typeof t.note !== 'string') errors.push(`${at('note')} 要是字符串`);
  }
  return { errors, warnings, stats };
}

// 权重表：id → weight。只算 enabled 的包；同一积木被多个包加权取乘积。没有开着的包就是空表（排序回到原值）
export function boostWeights(bank) {
  const w = new Map();
  for (const t of bank.trends || []) {
    if (!t.enabled || !Array.isArray(t.boost)) continue;
    for (const b of t.boost) {
      if (typeof b?.ref !== 'string' || !(typeof b.weight === 'number' && b.weight > 0)) continue;   // 坏条目由 validateTrends 报，这里跳过
      w.set(b.ref, (w.get(b.ref) || 1) * b.weight);
    }
  }
  return w;
}
