// 潮流包（设计稿第十节）：校验、算权重表。纯函数——读盘只在 lib/bank.mjs 的 loadBank 里做过。
// 口径：潮流包是偏好叠加层，不复制积木本体；只有 enabled 的包生效；同一积木被多个开着的包加权时权重取乘积。
// 引擎里潮流对一件的提携有两处，都只调排序：least-used 轮换的「有效使用次数 = usage / weight」，与一项跟用量无关的偏好分 8×log2(weight)（封顶 24；
// 库里几乎全是零使用，只有前一项时包开着等于没开）。两处都按「这件比轮换队首（不提携时排在最前的那件）领先了多少次」折算、领先 2 次归零
// （见 engine.mjs rankPool）——潮流件连着最多被提携两回，归零后与不开包一字不差，被抽到的频率顶多跟槽里最热门的件持平
// （原本就热门的几乎不变，原本排中游的被提上来；用户 2026-12-05「光影要有约束不要滥用」）。
// 光影另有场面时辰对位（夜晚的场面不配黄昏光、白昼场面不配月光），在引擎的 slotRules.light。
// 这里的提醒管的是包本身写得不克制：权重到顶档、一个包把同一个槽的半个池子都加了权。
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
      const bySlotHere = new Map();                              // 这个包给每个槽加了几件权（防滥用提醒用）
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
        // 防滥用提醒（用户 2026-12-05「光影要有约束不要滥用」）：潮流是倾向，不是换一副默认值。只提醒开着的包（关着的包不生效）
        if (t.enabled && b.weight >= 8) warnings.push(`${at(f + '.weight')} 权重 ${b.weight} 已到顶档（偏好分封顶 24）——一开就几乎全是它，确认是有意为之`);
        bySlotHere.set(it.slot, [...(bySlotHere.get(it.slot) || []), b.ref]);
        stats.boosts++;
      }
      for (const [slot, list] of bySlotHere) {
        const size = (bank.files[slot]?.items || []).filter(x => x.id && !bank.templates.has(x.id)).length;
        if (t.enabled && list.length >= 4 && list.length * 2 >= size) warnings.push(`${at('boost')} 把 ${slot} 槽的 ${list.length}/${size} 件都加了权（${list.slice(0, 4).join('、')}${list.length > 4 ? '…' : ''}）——这是换一副默认值，不是潮流倾向；潮流件最多领先轮换两回，加权面铺到半个槽等于没加`);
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
