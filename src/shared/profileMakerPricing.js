'use strict';

(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.ProfileMakerPricing=api;})(typeof globalThis==='object'?globalThis:this,function(){
const TYPES=Object.freeze(['avatar','effect','nameplate','frame']);

function cheapestCover(targets, options, cost) {
  const full = (1 << targets.length) - 1;
  if (!full) return [];
  const candidates = options.map(option => ({ option, cost: cost(option),
    mask: targets.reduce((m, sku, i) => m | (option.grants.includes(sku) ? 1 << i : 0), 0) })).filter(c => c.mask && c.cost);
  const compare = (a, b) => a[0] - b[0] || a[1] - b[1];
  candidates.sort((a, b) => compare(a.cost, b.cost) || a.option.grants.length - b.option.grants.length || a.option.skuId.localeCompare(b.option.skuId));
  let best = null, bestCost = [Infinity, Infinity], visits = 0;
  function visit(mask, grants, lines, total) {
    if (++visits > 100000) throw new Error('Cửa hàng có quá nhiều tổ hợp mua để tính giá an toàn. Vui lòng thu gọn lựa chọn của bạn.');
    if (compare(total, bestCost) > 0) return;
    if (mask === full) {
      if (compare(total, bestCost) < 0 || !best || lines.length < best.length) { best = lines; bestCost = total; }
      return;
    }
    let choices;
    for (let i = 0; i < targets.length; i++) if (!(mask & (1 << i))) {
      const list = candidates.filter(c => c.mask & (1 << i) && !c.option.grants.some(sku => grants.has(sku)));
      if (!choices || list.length < choices.length) choices = list;
    }
    for (const c of choices || []) visit(mask | c.mask, new Set([...grants, ...c.option.grants]), [...lines, c.option], [total[0] + c.cost[0], total[1] + c.cost[1]]);
  }
  visit(0, new Set(), [], [0, 0]);
  return best?.sort((a, b) => a.skuId.localeCompare(b.skuId)) || null;
}

function price(chosen,items,current){
  const missing = [], available = new Map();
  for (const type of TYPES) {
    const sku = chosen.slots[type];
    if (sku === null) continue;
    const item = items.find(i => i.skuId === sku && i.type === type);
    if (!item) throw new Error('Một vật phẩm trang trí đã chọn không còn trong danh mục. Hãy làm mới hoặc chỉnh sửa mẫu cài sẵn này.');
    if (item.owned || (item.equipped && current.slots[type] === sku)) continue;
    missing.push(sku);
    const options = item.options.filter(o => !o.requiresNitro || current.hasNitro);
    if (!options.length) throw new Error(item.name + ' không khả dụng' + (item.options.some(o => o.requiresNitro) ? ' nếu không có Nitro.' : ' trong Cửa hàng.'));
    for (const o of options) {
      const prior = available.get(o.skuId);
      if (prior && JSON.stringify(prior) !== JSON.stringify(o)) throw new Error('Discord trả về mức giá mâu thuẫn cho lựa chọn này. Vui lòng làm mới Cửa hàng.');
      available.set(o.skuId, o);
    }
  }
  const owned = new Set(items.filter(i => i.owned).map(i => i.skuId));
  const options = [...available.values()].filter(o => !o.grants.some(sku => owned.has(sku)));
  let lines = cheapestCover(missing, options, o => Number.isSafeInteger(o.orbs) && o.orbs > 0 ? [o.orbs, 0] : null);
  let totalCash = null;
  if (!lines) {

    const currencies = [...new Set(options.filter(o => o.cash).map(o => o.cash.currency))];
    const cashPlans = [];
    for (const currency of currencies) {
      const exponent = Math.max(...options.filter(o => o.cash?.currency === currency).map(o => o.cash.exponent));
      const paymentOptions = options.flatMap(o => [
        ...(o.cash?.currency === currency ? [{ ...o, orbs: null }] : []),
        ...(Number.isSafeInteger(o.orbs) && o.orbs > 0 ? [{ ...o, cash: null }] : []),
      ]);
      const result = cheapestCover(missing, paymentOptions, o => o.cash?.currency === currency
        ? [o.cash.amount * 10 ** (exponent - o.cash.exponent), 0]
        : Number.isSafeInteger(o.orbs) && o.orbs > 0 ? [0, o.orbs] : null);
      if (result) cashPlans.push({ lines: result.map(o => o.cash?.currency === currency ? { ...o, orbs: null } : o), currency, exponent });
    }
    if (cashPlans.length > 1) throw new Error('Các mức giá sử dụng đơn vị tiền tệ khác nhau nên không thể so sánh. Vui lòng kiểm tra lựa chọn này trong Cửa hàng Discord.');
    if (!cashPlans.length) throw new Error('Không thể mua chung tổ hợp này. Hãy làm mới hoặc thay đổi các vật phẩm đã chọn.');
    const p = cashPlans[0]; lines = p.lines;
    totalCash = { currency: p.currency, exponent: p.exponent, amount: lines.reduce((sum, o) => sum + (o.orbs === null ? o.cash.amount * 10 ** (p.exponent - o.cash.exponent) : 0), 0) };
  }
  const totalOrbs = lines.reduce((sum, l) => sum + (l.orbs || 0), 0);
  const individual = missing.map(sku => options.filter(o => o.grants.length === 1 && o.grants[0] === sku && Number.isSafeInteger(o.orbs)).map(o => o.orbs));
  const separateTotal = individual.every(prices => prices.length) ? individual.reduce((sum, prices) => sum + Math.min(...prices), 0) : null;
  return {lines,missing,totalOrbs,totalCash,savingsOrbs:!totalCash&&separateTotal!==null?Math.max(0,separateTotal-totalOrbs):0,needsCheckout:lines.some(l=>l.orbs===null)};
}
return Object.freeze({cheapestCover,price});
});
