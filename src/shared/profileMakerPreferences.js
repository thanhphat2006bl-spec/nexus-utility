'use strict';

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ProfileMakerPreferences = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  const statuses = Object.freeze(['online', 'idle', 'dnd', 'invisible']);
  const badgeId = n => Number.isSafeInteger(n) && n > 0 && n <= 65535;
  function badges(value) {
    if (!value || !['order', 'hidden'].every(k => Array.isArray(value[k]) && value[k].length <= 128 && value[k].every(badgeId) && new Set(value[k]).size === value[k].length)) throw new Error('Vui lòng chọn huy hiệu hồ sơ hợp lệ.');
    return { order: [...value.order], hidden: [...value.hidden] };
  }
  function currentBadges(catalog) {
    return { order: catalog.filter(b => !b.fixed).map(b => b.id), hidden: catalog.filter(b => b.hidden && b.canHide).map(b => b.id) };
  }
  function resolveBadges(value, catalog) {
    const desired = badges(value), byId = new Map(catalog.map(b => [b.id, b]));

    const known = new Set([...desired.order, ...desired.hidden]);
    const order = [...desired.order.filter(id => byId.has(id) && !byId.get(id).fixed), ...catalog.filter(b => !b.fixed && !desired.order.includes(b.id)).map(b => b.id)];
    const hidden = catalog.filter(b => b.canHide && (known.has(b.id) ? desired.hidden.includes(b.id) : b.hidden)).map(b => b.id);
    return { order, hidden };
  }
  function visibleBadges(value, catalog, canReorder = true) {
    const resolved = resolveBadges(value || currentBadges(catalog), catalog), hidden = new Set(resolved.hidden), byId = new Map(catalog.map(b => [b.id, b]));
    return [...catalog.filter(b => b.fixed), ...(canReorder ? resolved.order.map(id => byId.get(id)) : catalog.filter(b => !b.fixed))].filter(b => !hidden.has(b.id)).slice(0, 6);
  }
  function sameSet(a, b) { return a.length === b.length && a.every(v => b.includes(v)); }
  function reorder(order,source,target,after=false) {
    const result=[...order];if(source===target||!result.includes(source)||!result.includes(target))return result;
    result.splice(result.indexOf(source),1);result.splice(result.indexOf(target)+(after?1:0),0,source);return result;
  }
  return Object.freeze({ statuses, badgeId, badges, currentBadges, resolveBadges, visibleBadges, sameSet, reorder });
});
