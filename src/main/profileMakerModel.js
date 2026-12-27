'use strict';

const TYPES = Object.freeze(['avatar', 'effect', 'nameplate', 'frame']);
const ID = /^\d{17,22}$/;
const isId = value => typeof value === 'string' && ID.test(value);
const text = (value, max = 160) => typeof value === 'string' ? value.slice(0, max) : '';
const color = value => Number.isInteger(value) && value >= 0 && value <= 0xffffff;
const hex = value => '#' + value.toString(16).padStart(6, '0');
const assetBase = 'https://cdn.discordapp.com/media/v1/collectibles-shop/';
const Preferences = require('../shared/profileMakerPreferences');
const Names = require('../shared/profileMakerNames');

function assetUrl(value) {
  if (typeof value !== 'string' || value.length > 1500) return null;
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.hostname !== 'cdn.discordapp.com' || u.port || u.username || u.password) return null;
    if (!/^\/(?:media\/v1\/collectibles-shop\/|avatar-decoration-presets\/|avatars\/|banners\/|embed\/avatars\/|badge-icons\/|clan-badges\/|assets\/)/.test(u.pathname)) return null;
    return u.href;
  } catch { return null; }
}

function colors(value) {
  return Array.isArray(value) && value.length === 2 && value.every(color) ? value.map(hex) : null;
}

function validColors(value) {
  return Array.isArray(value) && value.length === 2 && value.every(c => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c));
}
function profileText(value,field){
  const limit=field==='bio'?300:40,invalid=field==='bio'?/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u:/[\u0000-\u001f\u007f]/u;
  if(typeof value!=='string'||value.length>limit||invalid.test(value))throw new Error('Hãy nhập '+(field==='bio'?'tiểu sử hợp lệ (tối đa 300 ký tự).':'đại từ nhân xưng hợp lệ (tối đa 40 ký tự).'));
  return value;
}

function selection(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Hãy chọn một hồ sơ trước.');
  const slots = {};
  for (const type of TYPES) {
    const sku = value.slots?.[type];
    if (sku !== null && !isId(sku)) throw new Error('Hồ sơ chứa đồ trang trí không hợp lệ.');
    slots[type] = sku;
  }
  if (typeof value.autoColors !== 'boolean' || !validColors(value.colors)) throw new Error('Hãy chọn hai màu hồ sơ hợp lệ.');
  const chosen = { slots, autoColors: value.autoColors, colors: value.colors.map(c => c.toLowerCase()) };
  if (value.autoColorsActive !== undefined) {
    if (typeof value.autoColorsActive !== 'boolean') throw new Error('Lựa chọn màu tự động không hợp lệ.');
    chosen.autoColorsActive = value.autoColorsActive;
  }

  if (value.badges !== undefined) chosen.badges = Preferences.badges(value.badges);
  if (value.status !== undefined) {
    if (!Preferences.statuses.includes(value.status)) throw new Error('Hãy chọn trạng thái Discord hợp lệ.');
    chosen.status = value.status;
  }
  if (value.name !== undefined) chosen.name = Names.name(value.name);
  if (value.bannerColor !== undefined) {
    if(value.bannerColor!==null&&(typeof value.bannerColor!=='string'||!/^#[\da-f]{6}$/i.test(value.bannerColor)))throw Error('Hãy chọn màu biểu ngữ hợp lệ.');
    chosen.bannerColor=value.bannerColor===null?null:value.bannerColor.toLowerCase();
  }
  for(const field of ['bio','pronouns'])if(value[field]!==undefined)chosen[field]=profileText(value[field],field);
  if (value.tag !== undefined) {
    if(value.tag!==null&&!isId(value.tag))throw new Error('Hãy chọn thẻ máy chủ khả dụng.');
    chosen.tag=value.tag;
  }
  if(value.images!==undefined){
    if(!value.images||typeof value.images!=='object'||Array.isArray(value.images)||Object.keys(value.images).some(k=>!['avatar','banner'].includes(k)))throw new Error('Ảnh hồ sơ không hợp lệ.');
    chosen.images={};for(const[k,v]of Object.entries(value.images)){if(v!==null&&(typeof v!=='string'||!/^[a-f0-9]{64}$/.test(v)))throw new Error('Ảnh hồ sơ đã lưu không hợp lệ.');chosen.images[k]=v;}
  }
  return chosen;
}

function normalizeItem(raw) {
  const type = TYPES[raw?.type], skuId = raw?.sku_id;
  if (!type || !isId(skuId)) return null;
  const item = { type, skuId, label: text(raw.label || raw.accessibilityLabel || raw.title, 500) };
  if (type === 'avatar' || type === 'nameplate') {
    item.staticUrl = assetBase + skuId + '/static';
    item.animatedUrl = assetBase + skuId + '/animated';
    if (type === 'nameplate') item.videoUrl = assetBase + skuId + '/video';
  } else if (type === 'effect') {
    item.staticUrl = assetUrl(raw.thumbnailPreviewSrc || raw.thumbnail_preview_src);
    item.reducedMotionUrl = assetUrl(raw.reducedMotionSrc || raw.reduced_motion_src);
    item.effects = (Array.isArray(raw.effects) ? raw.effects : []).slice(0, 24).map(e => ({
      src: assetUrl(e.src), loop: e.loop === true,
      start: Math.max(0, Math.min(120000, Number(e.start) || 0)),
      duration: Math.max(1, Math.min(120000, Number(e.duration) || 1)),
      loopDelay: Math.max(0, Math.min(120000, Number(e.loopDelay) || 0)),
      zIndex: Math.max(0, Math.min(200, Number(e.zIndex) || 0)),
    })).filter(e => e.src);
  } else {
    item.staticUrl = assetBase + skuId + '/static';
    item.innerWidth = Math.max(1, Math.min(4000, Number(raw.inner_width) || 1200));
    item.overflowTop = Math.max(0, Math.min(2000, Number(raw.overflow_top) || 0));
    item.overflowBottom = Math.max(0, Math.min(2000, Number(raw.overflow_bottom) || 0));
    item.overflowHorizontal = Math.max(0, Math.min(1000, Number(raw.overflow_horizontal) || 0));
    item.layers = (Array.isArray(raw.layers) ? raw.layers : []).slice(0, 24).filter(l =>
      isId(l.id) && ['staple', 'rail', 'border'].includes(l.type) && ['front', 'back'].includes(l.order) && ['top', 'bottom', 'center'].includes(l.anchor)
    ).map(l => ({ id: l.id, type: l.type, order: l.order, anchor: l.anchor, responsive: l.responsive === true,
      src: assetBase + skuId + '/' + l.id + '/static' }));

    item.staticUrl = item.layers.find(l => l.order === 'front')?.src || item.layers[0]?.src || null;
  }
  return item;
}

function expires(value, now) {
  if (value == null) return false;
  const date = Date.parse(value);
  return !Number.isFinite(date) || date <= now;
}

function ownership(purchases, now = Date.now()) {
  if (!Array.isArray(purchases)) throw new Error('Discord không trả về danh sách sở hữu hợp lệ.');
  const owned = new Set();
  for (const p of purchases) {
    if (expires(p.expires_at, now)) continue;
    if (isId(p.sku_id)) owned.add(p.sku_id);
    for (const item of p.items || []) if (isId(item.sku_id) && !expires(item.expires_at, now)) owned.add(item.sku_id);

    for (const v of p.variants || []) if ((v.purchased_at || Number.isInteger(v.purchase_type)) && !expires(v.expires_at, now)) {
      if (isId(v.sku_id)) owned.add(v.sku_id);
      for (const item of v.items || []) if (isId(item.sku_id) && !expires(item.expires_at, now)) owned.add(item.sku_id);
    }
  }
  return owned;
}

function prices(raw, hasNitro) {

  const group = (hasNitro && raw?.['4']) || raw?.['0'];
  const list = Array.isArray(group?.country_prices?.prices) ? group.country_prices.prices : [];
  const valid = list.filter(p => Number.isSafeInteger(p.amount) && p.amount >= 0 && p.amount < 100000000 && Number.isInteger(p.exponent) && p.exponent >= 0 && p.exponent <= 4);
  const orb = valid.find(p => p.currency === 'discord_orb' && p.exponent === 0 && p.amount > 0);
  const cash = valid.find(p => /^[a-z]{3}$/.test(p.currency));
  return { orbs: orb?.amount ?? null, cash: cash ? { amount: cash.amount, currency: cash.currency, exponent: cash.exponent } : null };
}

function catalog(body, purchases, hasNitro, now = Date.now()) {
  if (!Array.isArray(body?.categories)) throw new Error('Discord trả về danh mục Cửa hàng không được hỗ trợ.');
  const owned = ownership(purchases, now), byId = new Map();
  function add(p, category, available, depth = 0, family = null) {
    if (!p || !isId(p.sku_id) || !Array.isArray(p.items)) return;
    const pAvailable = available && !expires(p.unpublished_at, now) && !expires(category?.unpublished_at, now);
    if (depth < 4 && Array.isArray(p.variants)) for (const v of p.variants.slice(0, 500)) {
      add({ ...v, styles: v.styles || p.styles, prices: v.prices || p.prices, premium_type: v.premium_type ?? p.premium_type }, category, pAvailable, depth + 1, { skuId: p.sku_id, name: p.name });
    }
    const requiresNitro = Number(p.premium_type) > 0;
    const costs = prices(p.prices, hasNitro);
    const items = p.items.map(normalizeItem).filter(Boolean);
    const grants = [...new Set(p.items.map(i => i?.sku_id).filter(isId))];
    for (const item of items) {
      let entry = byId.get(item.skuId);
      if (!entry) {
        let palette = colors(p.styles?.background_colors || category?.styles?.background_colors);
        if (typeof p.variant_value === 'string' && /^#[0-9a-f]{6}$/i.test(p.variant_value)) {
          const c = parseInt(p.variant_value.slice(1), 16), dark = ((Math.round(((c >> 16) & 255) * .3) << 16) | (Math.round(((c >> 8) & 255) * .3) << 8) | Math.round((c & 255) * .3));
          palette = [hex(c), hex(dark)];
        }
        entry = { ...item, name: text(items.length > 1 ? (p.items.find(i => i.sku_id === item.skuId)?.title || p.name) : p.name) || 'Trang trí',
          category: text(category?.name || 'Bộ sưu tập của bạn'), colors: palette, options: [], owned: owned.has(item.skuId) };
        byId.set(item.skuId, entry);
      } else if (items.length === 1 && available) {
        entry.name = text(p.name) || entry.name;
        entry.category = text(category?.name) || entry.category;
        if (!p.variant_value) entry.colors = colors(p.styles?.background_colors || category?.styles?.background_colors) || entry.colors;
      }

      if (items.length === 1 && (isId(p.base_variant_sku_id) || family)) {
        entry.variantGroupId = isId(p.base_variant_sku_id) ? p.base_variant_sku_id : family.skuId;
        entry.groupName = text(p.base_variant_name || family?.name || p.name);
        entry.variantLabel = text(p.variant_label, 80);
        entry.variantColor = typeof p.variant_value === 'string' && /^#[0-9a-f]{6}$/i.test(p.variant_value) ? p.variant_value.toLowerCase() : null;
        if (entry.variantColor) {
          const c = parseInt(entry.variantColor.slice(1), 16);
          entry.colors = [hex(c), hex((Math.round(((c >> 16) & 255) * .3) << 16) | (Math.round(((c >> 8) & 255) * .3) << 8) | Math.round((c & 255) * .3))];
        }
      }
      if (pAvailable && (costs.orbs || costs.cash)) {
        if (!entry.options.some(o => o.skuId === p.sku_id)) entry.options.push({ skuId: p.sku_id,
          name: text(p.name), ...costs, grants, requiresNitro, bundle: items.length > 1 });
      }
    }
  }
  for (const c of body.categories) for (const p of c.products || []) add(p, c, true);
  for (const p of purchases) if (!expires(p.expires_at, now)) add(p, null, false);
  for (const entry of byId.values()) {
    entry.owned = owned.has(entry.skuId);
    entry.options = entry.options.filter(o => !o.bundle || !o.grants.some(sku => owned.has(sku)));
    entry.available = entry.options.length > 0;
    entry.orbs = Math.min(...entry.options.filter(o => !o.requiresNitro || hasNitro).map(o => o.orbs).filter(Number.isSafeInteger));
    if (!Number.isFinite(entry.orbs)) entry.orbs = null;
  }
  return [...byId.values()];
}

function profile(raw, balance) {
  const u = raw?.user, p = raw?.user_profile;
  if (!u || !isId(u.id) || !p) throw new Error('Không thể đọc hồ sơ Discord hiện tại.');
  const hasNitro = raw.premium_type === 2;
  const all = Array.isArray(p.collectibles) ? p.collectibles : [];
  const effect = all.find(i => i.type === 1)?.sku_id || p.profile_effect?.sku_id;
  const frame = all.find(i => i.type === 3)?.sku_id;
  const avatar = u.avatar_decoration_data?.sku_id;
  const nameplate = u.collectibles?.nameplate?.sku_id;
  const slots = { avatar: isId(avatar) ? avatar : null, effect: isId(effect) ? effect : null,
    nameplate: isId(nameplate) ? nameplate : null, frame: isId(frame) ? frame : null };
  const hash = typeof u.avatar === 'string' && /^(?:a_)?[a-f0-9]{32}$/.test(u.avatar) ? u.avatar : null;
  const banner = typeof p.banner === 'string' && /^(?:a_)?[a-f0-9]{32}$/.test(p.banner) ? p.banner : null;
  const defaultAvatar = Number((BigInt(u.id) >> 22n) % 6n);
  return { id: u.id, username: text(u.username, 80), displayName: text(u.global_name || u.username, 80),
    globalName: typeof u.global_name === 'string' ? text(u.global_name,32) : null, nameStyle: Names.fromNative(u.display_name_styles),
    avatarHash:hash,bannerHash:banner,
    tag: u.primary_guild?.identity_enabled===true&&isId(u.primary_guild.identity_guild_id)?u.primary_guild.identity_guild_id:null,
    currentTag: u.primary_guild?.identity_enabled===true&&isId(u.primary_guild.identity_guild_id)?{guildId:u.primary_guild.identity_guild_id,label:text(u.primary_guild.tag,16),badgeUrl:typeof u.primary_guild.badge==='string'&&/^[a-f0-9]{32}$/.test(u.primary_guild.badge)?`https://cdn.discordapp.com/clan-badges/${u.primary_guild.identity_guild_id}/${u.primary_guild.badge}.png?size=32`:null}:null,
    avatarUrl: hash ? `https://cdn.discordapp.com/avatars/${u.id}/${hash}.${hash.startsWith('a_') ? 'gif' : 'png'}?size=256` : `https://cdn.discordapp.com/embed/avatars/${defaultAvatar}.png`,
    bannerUrl: banner ? `https://cdn.discordapp.com/banners/${u.id}/${banner}.${banner.startsWith('a_') ? 'gif' : 'png'}?size=1024` : null,
    bio: text(p.bio, 1000), pronouns: text(p.pronouns, 80), hasNitro, slots, customTheme: !!colors(p.theme_colors),
    accentColor: Object.hasOwn(p,'accent_color') ? (color(p.accent_color)?hex(p.accent_color):null) : color(u.accent_color) ? hex(u.accent_color) : null,
    badges: (Array.isArray(raw.badges) ? raw.badges : []).slice(0, 48).filter(b => b && typeof b.icon === 'string' && /^[a-f0-9]{32,64}$/i.test(b.icon)).map(b => ({
      id: text(b.id, 80), label: text(b.description || b.id, 300), iconUrl: `https://cdn.discordapp.com/badge-icons/${b.icon}.png` })),
    colors: colors(p.theme_colors) || ['#5865f2', '#29243b'],
    balance: Number.isSafeInteger(balance) && balance >= 0 ? balance : null,

    otherCollectibles: all.filter(i => i.type !== 1 && i.type !== 3 && isId(i.sku_id)).map(i => i.sku_id) };
}

const { themeFor } = require('../shared/profileMakerColors');

const {cheapestCover,price}=require('../shared/profileMakerPricing');

function plan(chosenValue, items, current) {
  const chosen=selection(chosenValue);
  const {lines,missing,totalOrbs,totalCash,savingsOrbs,needsCheckout}=price(chosen,items,current);
  const colors = chosen.autoColors && chosen.autoColorsActive !== false ? themeFor(chosen, items, current.colors) : chosen.colors;
  if (chosen.badges && !current.badgeCatalog) throw new Error('Cài đặt huy hiệu của Discord hiện không khả dụng. Hãy làm mới trước khi trang bị mẫu này.');
  if (chosen.status && !current.status) throw new Error('Cài đặt trạng thái của Discord hiện không khả dụng. Hãy làm mới trước khi trang bị mẫu này.');
  if(chosen.tag!==undefined&&(!current.tagAvailable||(chosen.tag!==null&&!current.availableTags?.some(t=>t.guildId===chosen.tag))))throw new Error('Thẻ máy chủ này không còn khả dụng. Hãy chọn thẻ khác.');
  const textLimits={bio:Math.max([190,300].includes(current.textLimits?.bio)?current.textLimits.bio:190,current.bio?.length>190?300:190),pronouns:40};
  if(chosen.bio!==undefined&&chosen.bio.length>textLimits.bio&&chosen.bio!==current.bio)throw new Error('Tài khoản Discord này chỉ cho phép tối đa '+textLimits.bio+' ký tự trong tiểu sử.');
  return { selection: { ...chosen, colors }, lines, missing, totalOrbs, totalCash,
    savingsOrbs,
    needsCheckout,

    setColors: !(chosen.autoColorsActive === false && !current.customTheme && colors.every((c, i) => c === current.colors[i])), hasNitro: current.hasNitro,
    badgeTarget: chosen.badges ? Preferences.resolveBadges(chosen.badges, current.badgeCatalog) : null,
    textLimits,accountId: current.id };
}

function fingerprint(value) {
  return JSON.stringify({ accountId: value.accountId, guildId:value.guildId??null,selection: value.selection, setColors: value.setColors, hasNitro: value.hasNitro, badgeTarget: value.badgeTarget,textLimits:value.textLimits,
    lines: value.lines.map(l => ({ skuId: l.skuId, orbs: l.orbs, cash: l.cash, grants: l.grants, requiresNitro: l.requiresNitro })) });
}

module.exports = { TYPES, isId, assetUrl, colors, validColors,profileText, selection, normalizeItem, ownership, catalog, profile, themeFor, cheapestCover, plan, fingerprint };
