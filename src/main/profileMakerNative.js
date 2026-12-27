'use strict';

async function nativeProfileMaker(input,setGuildProfile) {
  const W = (window.Vencord || window.Equicord)?.Webpack;
  if (!W) return { ok: false, error: 'Discord chưa sẵn sàng cho Trình tạo hồ sơ.' };
  const scan = predicate => {
    for (const mod of Object.values(W.cache || {})) {

      let e; try { if (!mod || mod.loaded === false) continue; e = mod.exports; } catch { continue; }
      const values = [e];
      if (e && (typeof e === 'object' || typeof e === 'function')) for (const key of Object.keys(e)) try { values.push(e[key]); } catch { /* lazy getter */ }
      for (const v of values) try { if (predicate(v)) return v; } catch { /* broken lazy export */ }
    }
    return null;
  };
  const store = name => scan(v => v && typeof v.getName === 'function' && v.getName() === name);
  const common = (() => { try { return W.Common || W.common; } catch { return null; } })();
  const getCommon = name => { try { return common?.[name]; } catch { return null; } };
  const users = store('UserStore') || getCommon('UserStore');
  const identity = () => {
    if (!input.expectedUserId || users?.getCurrentUser()?.id !== input.expectedUserId) throw new Error('Tài khoản Discord đã thay đổi. Hãy đóng và mở lại Trình tạo hồ sơ.');
    const guard = window.__orbDiscordTraffic;
    if (!guard?.guarded || guard.blocked || Date.now() < (guard.until || 0)) throw new Error('Bảo vệ yêu cầu Discord đang tạm dừng. Hãy kiểm tra tài khoản này trong Nexus Utility trước.');
  };
  const http = scan(v => v && typeof v === 'object' && ['get', 'post', 'put', 'patch', 'del'].every(k => typeof v[k] === 'function')) ||
    ((!W.cache || !Object.keys(W.cache).length) ? getCommon('RestAPI') : null);
  const io = window.__orbProfileMakerIO ||= { until: 0, mutation: false };
  const endpoints = scan(v => v && typeof v.VIRTUAL_CURRENCY_SKU_REDEEM === 'function' && typeof v.VIRTUAL_CURRENCY_USER_BALANCE === 'string');
  const dispatcher = getCommon('FluxDispatcher') || scan(v => v && typeof v.dispatch === 'function' && typeof v.subscribe === 'function' && typeof v.wait === 'function');
  let mutationStarted = false;
  const errorResult = e => {
    const status = Number(e?.status) || null;
    if (status === 429) {
      const h = e?.headers; let header;
      try { header = typeof h?.get === 'function' ? h.get('retry-after') : Object.entries(h || {}).find(([k]) => k.toLowerCase() === 'retry-after')?.[1]; } catch {}
      const positive = value => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : 0;
      const seconds = Math.max(positive(e?.body?.retry_after), positive(header));
      const date = header && !Number.isFinite(Number(header)) ? Date.parse(header) - Date.now() : 0;
      io.until = Math.max(io.until, Date.now() + Math.max(60000, seconds * 1000, Number.isFinite(date) ? date : 0));
    }
    return { ok: false, status, retryAt: io.until,
      error: status === 429 ? 'Discord yêu cầu đợi trước khi kiểm tra lại Cửa hàng.' : String(e?.body?.message || e?.message || 'Discord không thể hoàn tất thao tác này.').slice(0, 300) };
  };
  const request = async (method, url, body, query) => {
    identity();
    if (!http) throw new Error('Kết nối Cửa hàng Discord không khả dụng.');
    if (Date.now() < io.until) throw Object.assign(new Error('Cửa hàng đang trong thời gian chờ.'), { status: 429 });
    const r = await http[method]({ url, ...(body ? { body } : {}), ...(query ? { query } : {}),
      retries: 0, timeout: 12000, failImmediatelyWhenRateLimited: true, rejectWithError: true });
    identity();
    if (!r || r.ok === false || r.status >= 400) throw r || new Error('Phản hồi Discord trống.');
    return r;
  };
  const badgeExperiment = scan(v => v?.definition?.name === '2026-08-badge-management' && typeof v.getConfig === 'function');
  const badgeEnum = scan(v => v && Number.isInteger(v.STAFF) && Number.isInteger(v.PREMIUM_TENURE) && Number.isInteger(v.GAME_VARIETY));
  const badgeCapabilities = () => {
    const config = badgeExperiment?.getConfig({ location: 'OrbFarmerProfileMaker' }, { autoTrackExposure: false });
    return { enabled: config?.enabled === true && !!badgeEnum && typeof endpoints?.USER_BADGE_SETTINGS === 'string',
      tenureHideable: config?.tenureBadgeHideable === true, staffId: badgeEnum?.STAFF, tenureId: badgeEnum?.PREMIUM_TENURE };
  };
  const settingsActions = getCommon('UserSettingsActionCreators')?.PreloadedUserSettingsActionCreators;
  const Proto = settingsActions?.ProtoClass;
  const statusAvailable = !!(Proto?.typeName === 'discord_protos.discord_users.v1.PreloadedUserSettings' &&
    typeof Proto.create === 'function' && typeof Proto.toBinary === 'function' && typeof Proto.fromBinary === 'function' &&
    typeof endpoints?.USER_SETTINGS_PROTO === 'function');
  const decode = value => {
    if (typeof value !== 'string' || value.length > 4000000) throw new Error('Discord trả về cài đặt trạng thái không hợp lệ.');
    return Proto.fromBinary(Uint8Array.from(atob(value), c => c.charCodeAt(0)));
  };
  const encode = value => { let data = ''; for (const b of Proto.toBinary(value)) data += String.fromCharCode(b); return btoa(data); };
  const readStatus = async () => decode((await request('get', endpoints.USER_SETTINGS_PROTO(settingsActions.type))).body?.settings);
  const assertStatusIdle = () => {
    const edit = settingsActions?.getEditInfo?.()?.editInfo;
    if (!statusAvailable || !edit || edit.protoToSave || edit.timeout || edit.rateLimited) throw new Error('Hãy lưu các cài đặt Discord đang chờ trước, sau đó áp dụng trạng thái này.');
  };
  const readBadges = async () => {
    if (typeof endpoints?.USER_BADGES !== 'function') return null;
    const body = (await request('get', endpoints.USER_BADGES('@me'))).body;
    if (!Array.isArray(body?.badges) || body.badges.length > 512) throw new Error('Discord trả về cài đặt huy hiệu không hợp lệ.');
    if (dispatcher) dispatcher.dispatch({ type: 'BADGE_DIRECTORY_FETCH_SUCCESS', userId: input.expectedUserId, badges: body.badges });
    return body.badges;
  };
  const guilds=store('GuildStore');
  const permissions=store('PermissionStore'),permissionBits=scan(v=>v&&v.CHANGE_NICKNAME!==undefined&&v.MANAGE_NICKNAMES!==undefined);
  const canEditServer=id=>{const guild=guilds?.getGuilds?.()?.[id];return !!guild&&(!permissions||typeof permissions.can!=='function'||!permissionBits||permissions.can(permissionBits.CHANGE_NICKNAME,guild));};
  const tagsAvailable=()=>!!guilds&&typeof guilds.getGuilds==='function'&&typeof endpoints?.USER_SET_GUILD_IDENTITY==='string';
  const readTags=()=>!tagsAvailable()?[]:Object.values(guilds.getGuilds()||{}).filter(g=>/^\d{17,22}$/.test(g.id)&&g.features?.has?.('GUILD_TAGS')&&typeof g.profile?.tag==='string'&&g.profile.tag.length>0).map(g=>({guildId:g.id,name:String(g.name||'Máy chủ').slice(0,100),tag:g.profile.tag.slice(0,16),badgeUrl:typeof g.profile.badge==='string'&&/^[a-f0-9]{32}$/.test(g.profile.badge)?`https://cdn.discordapp.com/clan-badges/${g.id}/${g.profile.badge}.png?size=32`:null}));
  const textLimits=(bio='')=>{
    let limit=190;
    try{const experiment=scan(v=>v?.definition?.name==='2026-08-user-bio-max-length'&&typeof v.getConfig==='function');const n=experiment?.getConfig({location:'OrbFarmerProfileMaker'},{autoTrackExposure:false})?.maxLength;if([190,300].includes(n))limit=n;}catch{}
    return{bio:Math.max(limit,typeof bio==='string'&&bio.length>190?300:190),pronouns:40};
  };
  try {
    identity();
    if(input.kind==='targets'||input.kind==='guildProfile'){
      const id=input.guildId;
      if(input.kind==='guildProfile'){
        if(!/^\d{17,22}$/.test(id))throw Error('Hãy chọn một máy chủ hợp lệ.');
        if(typeof guilds?.getGuilds!=='function')throw Error('Danh sách máy chủ Discord hiện không khả dụng. Hãy thử lại khi đã tải xong.');
        if(!canEditServer(id))return{ok:false,serverUnavailable:true,error:'Bạn không còn quyền chỉnh sửa hồ sơ trong máy chủ đó.'};
      }
      const raw=(await request('get','/users/'+input.expectedUserId+'/profile',null,{with_mutual_guilds:false,with_mutual_friends:false,...(input.kind==='guildProfile'?{guild_id:id}:{})})).body;
      if(raw?.user?.id!==input.expectedUserId)throw Error('Discord đã trả về một tài khoản khác.');
      if(input.kind==='guildProfile'){
        if(raw.premium_type!==2)return{ok:false,serverUnavailable:true,error:'Hồ sơ theo từng máy chủ yêu cầu gói Nitro đầy đủ.'};
        if(raw.guild_member_profile?.guild_id!==id||!raw.guild_member)throw Error('Discord không thể xác minh hồ sơ máy chủ đã chọn.');
        return{ok:true,profile:raw};
      }
      const canChooseServer=raw.premium_type===2&&typeof guilds?.getGuilds==='function';
      const servers=canChooseServer?Object.values(guilds.getGuilds()||{}).filter(g=>/^\d{17,22}$/.test(g.id)&&!g.unavailable&&canEditServer(g.id)).slice(0,1000).map(g=>({id:g.id,name:String(g.name||'Máy chủ').slice(0,100),iconUrl:typeof g.icon==='string'&&/^(?:a_)?[a-f0-9]{32}$/.test(g.icon)?'https://cdn.discordapp.com/icons/'+g.id+'/'+g.icon+'.webp?size=64':null})):[];
      return{ok:true,userId:raw.user.id,canChooseServer:canChooseServer&&servers.length>0,servers};
    }
    if (input.kind === 'catalog') {
      const r = await request('get', '/collectibles-categories/v2', null, { include_bundles: true, variants_return_style: 2 });
      return { ok: true, body: r.body };
    }
    if (input.kind === 'popular') {
      const types = { all: ['AVATAR_DECORATION','PROFILE_EFFECT','NAMEPLATE','PROFILE_FRAME'], avatar: ['AVATAR_DECORATION'], effect: ['PROFILE_EFFECT'], nameplate: ['NAMEPLATE'], frame: ['PROFILE_FRAME'] };
      if (!Object.hasOwn(types, input.type) || !Number.isSafeInteger(input.offset) || input.offset < 0 || input.offset > 10000 || typeof input.search !== 'string' || input.search.length > 100 || typeof input.orbOnly !== 'boolean') throw new Error('Danh mục Cửa hàng không hợp lệ.');
      const palette=['PURPLE','BLUE','GREEN','BROWN','YELLOW','ORANGE','RED','PINK','WHITE','BLACK'].map(key=>'COLLECTIBLES_COLOR_'+key),selected=input.colors===undefined?[]:input.colors;
      if(!Array.isArray(selected)||selected.length>10||selected.some(color=>typeof color!=='string'||!palette.includes(color)))throw Error('Màu Cửa hàng không hợp lệ.');
      const r = await request('get', '/shop/search', null, { item_types: types[input.type], colors: palette.filter(color=>selected.includes(color)), themes: [],
        offset: input.offset, limit: 60, sort_type: 'popularity', sort_direction: 'desc', published_collections_only: true,
        ...(input.search ? { search: input.search } : {}), ...(input.orbOnly ? { orbs_eligible: true } : {}) });
      if (!Array.isArray(r.body?.skus) || r.body.skus.length > 60 || r.body.skus.some(s => !/^\d{17,22}$/.test(s)) || r.body.pagination?.offset !== input.offset || r.body.pagination?.limit !== 60 || !Number.isSafeInteger(r.body.pagination?.total) || r.body.pagination.total < 0 || (r.body.pagination.has_more === true && !r.body.skus.length)) throw new Error('Discord trả về thứ tự phổ biến không được hỗ trợ.');
      return { ok: true, skus: r.body.skus, hasMore: r.body.pagination.has_more === true, total: r.body.pagination.total, offset: input.offset };
    }
    if (input.kind === 'colors') {
      const profile = await request('get', '/users/' + input.expectedUserId + '/profile', null, { with_mutual_guilds: false, with_mutual_friends: false });
      return { ok: true, profile: profile.body };
    }
    if (input.kind === 'snapshot') {
      const purchases = await request('get', '/users/@me/collectibles-purchases', null, { variants_return_style: 2 });
      const profile = await request('get', '/users/' + input.expectedUserId + '/profile', null, { with_mutual_guilds: false, with_mutual_friends: false });
      let balance = null;
      if (endpoints) {
        const wallet = await request('get', endpoints.VIRTUAL_CURRENCY_USER_BALANCE);
        balance = wallet.body?.balance;
        if (Number.isSafeInteger(balance) && dispatcher) dispatcher.dispatch({ type: 'VIRTUAL_CURRENCY_BALANCE_FETCH_SUCCESS', balance });
      }
      const self = store('SelfPresenceStore'), custom = self?.getActivities?.()?.find(a => a.type === 4);
      const badges = await readBadges(), proto = statusAvailable ? await readStatus() : null;
      return { ok: true, purchases: purchases.body, profile: profile.body, balance: Number.isSafeInteger(balance) ? balance : null, mutationPending: io.mutation,
        badges, badgeCapabilities: badgeCapabilities(), tags:readTags(),tagAvailable:tagsAvailable(),textLimits:textLimits(profile.body?.user_profile?.bio), status: proto ? (proto.status?.status?.value || 'online') : null,
        customStatus: custom ? { text: String(custom.state || '').slice(0, 128), emoji: typeof custom.emoji?.name === 'string' ? custom.emoji.name.slice(0, 64) : null } : null,
        presence: self?.getStatus?.() || store('PresenceStore')?.getStatus?.(input.expectedUserId) || 'offline' };
    }
    if (!['purchase', 'equip'].includes(input.kind)) throw new Error('Thao tác Trình tạo hồ sơ không xác định.');
    if (io.mutation) throw new Error('Một thao tác hồ sơ vẫn đang được kiểm tra.');
    const settings = store('UserProfileSettingsStore');
    if (!settings || settings.hasUnsavedChanges()) throw new Error('Hãy lưu hoặc hủy các chỉnh sửa hồ sơ đang mở trên Discord trước.');
    io.mutation = true;
    try {
      if (input.kind === 'purchase') {
        if (!/^\d{17,22}$/.test(input.skuId) || !Number.isSafeInteger(input.expectedOrbs) || input.expectedOrbs <= 0) throw new Error('Giao dịch mua Orbs không hợp lệ.');
        if (!endpoints || !dispatcher) throw new Error('Kết nối mua bằng Orbs của Discord hiện không khả dụng.');

        const latest = (await request('get', '/collectibles-categories/v2', null, { include_bundles: true, variants_return_style: 2 })).body;
        const notExpired = p => p.unpublished_at == null || Date.parse(p.unpublished_at) > Date.now();
        const flatten = (p, depth = 0) => !notExpired(p) ? [] : depth < 4 && Array.isArray(p.variants) && p.variants.length
          ? p.variants.flatMap(v => flatten({ ...v, prices: v.prices || p.prices, premium_type: v.premium_type ?? p.premium_type }, depth + 1)) : [p];
        const product = latest?.categories?.filter(notExpired).flatMap(c => (c.products || []).flatMap(p => flatten(p))).find(p => p.sku_id === input.skuId);
        const raw = (await request('get', '/users/' + input.expectedUserId + '/profile', null, { with_mutual_guilds: false, with_mutual_friends: false })).body;
        if (!product || (product.unpublished_at != null && !(Date.parse(product.unpublished_at) > Date.now())) || (product.premium_type > 0 && raw.premium_type !== 2)) throw new Error('Đồ trang trí này không còn khả dụng cho tài khoản này.');
        const tier = (raw.premium_type === 2 && product.prices?.['4']) || product.prices?.['0'];
        const price = tier?.country_prices?.prices?.find(p => p.currency === 'discord_orb' && p.exponent === 0)?.amount;
        if (price !== input.expectedOrbs) throw new Error('Giá Orbs đã thay đổi. Vui lòng xem lại giao dịch mua.');
        const owned = (await request('get', '/users/@me/collectibles-purchases', null, { variants_return_style: 2 })).body;
        if (!Array.isArray(owned)) throw new Error('Không thể xác nhận quyền sở hữu.');
        const active = owned.filter(p => p.expires_at == null || Date.parse(p.expires_at) > Date.now());
        const ownedIds = new Set(active.flatMap(p => [p.sku_id, ...(p.items || []).filter(i => i.expires_at == null || Date.parse(i.expires_at) > Date.now()).map(i => i.sku_id)]));
        if (ownedIds.has(input.skuId) || (product.items || []).some(i => ownedIds.has(i.sku_id))) throw new Error('Bạn đã sở hữu một phần của gói mua này. Hãy làm mới Cửa hàng.');
        identity();
        mutationStarted = true;
        const r = await request('post', endpoints.VIRTUAL_CURRENCY_SKU_REDEEM(input.skuId), { checkout_session_id: input.intentId });
        if (!Array.isArray(r.body)) return { ok: false, unknown: true, error: 'Phản hồi mua hàng không đầy đủ. Hãy làm mới quyền sở hữu trước khi tiếp tục.' };
        dispatcher.dispatch({ type: 'VIRTUAL_CURRENCY_REDEEM_SUCCESS', skuId: input.skuId, entitlements: r.body });
        return { ok: true };
      }
      const s = input.selection;
      const keys = ['avatar', 'effect', 'nameplate', 'frame'];
      if (!s?.slots || keys.some(k => s.slots[k] !== null && !/^\d{17,22}$/.test(s.slots[k]))) throw new Error('Lựa chọn vật phẩm trang trí không hợp lệ.');

      const ownedResponse = await request('get', '/users/@me/collectibles-purchases', null, { variants_return_style: 2 });
      if (!Array.isArray(ownedResponse.body)) throw new Error('Không thể kiểm tra quyền sở hữu.');
      const owned = new Set();
      for (const p of ownedResponse.body) {
        if (p.expires_at != null && !(Date.parse(p.expires_at) > Date.now())) continue;
        owned.add(p.sku_id);
        for (const i of p.items || []) if (i.expires_at == null || Date.parse(i.expires_at) > Date.now()) owned.add(i.sku_id);
      }
      if(input.guildId!==undefined&&input.guildId!==null)return await setGuildProfile({input,request,guilds,dispatcher,owned,canEditServer,markMutation:()=>{mutationStarted=true;}});
      const raw = (await request('get', '/users/' + input.expectedUserId + '/profile', null, { with_mutual_guilds: false, with_mutual_friends: false })).body;
      const p = raw?.user_profile;
      if (!p || raw.user?.id !== input.expectedUserId) throw new Error('Không thể xác minh hồ sơ hiện tại.');
      const hasNitro = raw.premium_type === 2;
      if(s.bannerColor!==undefined&&s.bannerColor!==null&&(typeof s.bannerColor!=='string'||!/^#[\da-f]{6}$/i.test(s.bannerColor)))throw Error('Màu biểu ngữ không hợp lệ.');
      if (typeof input.expectedHasNitro === 'boolean' && input.expectedHasNitro !== hasNitro) throw new Error('Trạng thái Nitro đã thay đổi. Hãy xem lại hồ sơ.');
      const limits=textLimits(p.bio);
      for(const field of ['bio','pronouns'])if(s[field]!==undefined){const v=s[field],invalid=field==='bio'?/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u:/[\u0000-\u001f\u007f]/u;if(typeof v!=='string'||v.length>limits[field]||invalid.test(v))throw new Error('Discord chỉ cho phép tối đa '+limits[field]+' ký tự cho '+(field==='bio'?'tiểu sử':'đại từ nhân xưng')+'.');}
      if(s.tag!==undefined&&(!tagsAvailable()||(s.tag!==null&&(!/^\d{17,22}$/.test(s.tag)||!readTags().some(t=>t.guildId===s.tag)))))throw new Error('Thẻ máy chủ này không còn khả dụng. Hãy làm mới và chọn thẻ khác.');
      if(s.images!==undefined){
        if(!s.images||typeof s.images!=='object'||Array.isArray(s.images)||Object.keys(s.images).some(k=>!['avatar','banner'].includes(k))||!input.images||typeof input.images!=='object'||Array.isArray(input.images)||Object.keys(input.images).some(k=>!Object.hasOwn(s.images,k)))throw new Error('Ảnh hồ sơ không hợp lệ.');
        for(const[k,v]of Object.entries(s.images))if(v===null?input.images[k]!==null:typeof v!=='string'||!/^[a-f0-9]{64}$/.test(v)||typeof input.images[k]!=='string'||input.images[k].length>14000000||!/^data:image\/(png|jpeg|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(input.images[k]))throw new Error('Ảnh hồ sơ tải lên không hợp lệ.');
      }
      let nameStyleBody = null;
      if (s.name !== undefined) {
        const n=s.name;
        if (!n || (n.text !== null && (typeof n.text !== 'string' || !n.text.trim() || n.text.length>32 || /[\u0000-\u001f\u007f]/u.test(n.text)))) throw new Error('Tên hiển thị không hợp lệ.');
        if (n.style !== undefined) {
          const v=n.style,count={1:1,2:2,3:1,4:1,5:1,6:2,7:5,8:4};
          if (v !== null && (!v || ![11,12,3,4,6,7,8,10,13,14,15,16].includes(v.fontId) || !Object.hasOwn(count,v.effectId) || !Array.isArray(v.colors) || (!(v.effectId===1&&v.colors.length===0)&&v.colors.length!==count[v.effectId]) || v.colors.some(c=>typeof c!=='string'||!/^#[a-f\d]{6}$/i.test(c)))) throw new Error('Kiểu tên Discord không hợp lệ.');
          nameStyleBody=v===null?{display_name_font_id:null,display_name_effect_id:null,display_name_colors:null}:{display_name_font_id:v.fontId,display_name_effect_id:v.effectId,display_name_colors:v.colors.map(c=>parseInt(c.slice(1),16))};
          const old=raw.user.display_name_styles;
          if ((v===null&&old==null)||(v&&old&&old.font_id===v.fontId&&old.effect_id===v.effectId&&JSON.stringify(old.colors)===JSON.stringify(nameStyleBody.display_name_colors))) nameStyleBody=null;
        }
      }
      const caps = badgeCapabilities();
      let badgeTarget = null;
      if (s.badges !== undefined) {
        if (!caps.enabled || !s.badges || !['hidden', 'order'].every(k => Array.isArray(s.badges[k]) && s.badges[k].length <= 128 && s.badges[k].every(n => Number.isSafeInteger(n) && n > 0 && n <= 65535) && new Set(s.badges[k]).size === s.badges[k].length)) throw new Error('Trình chỉnh sửa huy hiệu của Discord không khả dụng cho tài khoản này.');
        const catalog = await readBadges(), ownedBadges = catalog.filter(b => b.owned === true);
        const currentOrder = ownedBadges.filter(b => b.badge_id !== caps.staffId).map(b => b.badge_id);
        const known = new Set([...s.badges.order, ...s.badges.hidden]);
        const canHide = b => b.badge_id !== caps.staffId && (b.badge_id !== caps.tenureId || caps.tenureHideable);
        badgeTarget = { order: [...s.badges.order.filter(id => currentOrder.includes(id)), ...currentOrder.filter(id => !s.badges.order.includes(id))],
          hidden: ownedBadges.filter(b => canHide(b) && (known.has(b.badge_id) ? s.badges.hidden.includes(b.badge_id) : b.hidden)).map(b => b.badge_id),
          currentOrder, currentHidden: ownedBadges.filter(b => b.hidden && canHide(b)).map(b => b.badge_id) };
      }
      let statusProto = null;
      if (s.status !== undefined) {
        if (!['online', 'idle', 'dnd', 'invisible'].includes(s.status)) throw new Error('Trạng thái Discord không hợp lệ.');
        assertStatusIdle(); statusProto = await readStatus(); assertStatusIdle();
      }

      const equipped = new Set([raw.user?.avatar_decoration_data?.sku_id, raw.user?.collectibles?.nameplate?.sku_id,
        ...(p.collectibles || []).map(i => i.sku_id), p.profile_effect?.sku_id].filter(Boolean));
      if (keys.some(k => s.slots[k] && !owned.has(s.slots[k]) && !equipped.has(s.slots[k]))) throw new Error('Một đồ trang trí đã chọn chưa được sở hữu. Hãy làm mới Cửa hàng trước.');
      const dispatch = dispatcher;
      if (!dispatch) throw new Error('Kết nối cập nhật hồ sơ của Discord hiện không khả dụng.');
      const collectibles = (p.collectibles || []).filter(i => i.type !== 1 && i.type !== 3).map(i => i.sku_id).filter(id => /^\d{17,22}$/.test(id));
      if (s.slots.effect) collectibles.push(s.slots.effect);
      if (s.slots.frame) collectibles.push(s.slots.frame);
      const body = { collectibles_sku_ids: collectibles };
      const bannerColor=s.bannerColor===null?null:s.bannerColor===undefined?undefined:parseInt(s.bannerColor.slice(1),16);
      const currentBannerColor=Object.hasOwn(p,'accent_color')?p.accent_color:(raw.user.accent_color??null);
      if(bannerColor!==undefined&&bannerColor!==currentBannerColor)body.accent_color=bannerColor;
      for(const field of ['bio','pronouns'])if(s[field]!==undefined&&s[field]!==String(p[field]||''))body[field]=s[field];
      if (input.setColors) {
        if (!Array.isArray(s.colors) || s.colors.length !== 2 || s.colors.some(c => !/^#[a-f\d]{6}$/i.test(c))) throw new Error('Màu hồ sơ không hợp lệ.');
        if (hasNitro) body.theme_colors = s.colors.map(c => parseInt(c.slice(1), 16));
      }

      const applied = { colors: input.setColors === true && hasNitro, bannerColor:s.bannerColor!==undefined, badges: !!badgeTarget, badgeOrder: !!badgeTarget, status: s.status !== undefined, name:s.name!==undefined, nameStyle:s.name?.style!==undefined,tag:s.tag!==undefined,avatar:s.images?.avatar!==undefined,banner:s.images?.banner!==undefined,bio:s.bio!==undefined,pronouns:s.pronouns!==undefined }, warnings = [];
      const imageReceipts={};
      const patch = async (url, value) => {
        mutationStarted = true;const r=await request('patch',url,value);
        if(url==='/users/@me'&&Object.hasOwn(value,'avatar')&&r.body?.id===input.expectedUserId&&Object.hasOwn(r.body,'avatar'))imageReceipts.avatar=r.body.avatar;
        if(url==='/users/@me/profile'&&Object.hasOwn(value,'banner')){
          if(r.body?.user_profile&&Object.hasOwn(r.body.user_profile,'banner'))imageReceipts.banner=r.body.user_profile.banner;
          else if(r.body&&Object.hasOwn(r.body,'banner'))imageReceipts.banner=r.body.banner;
        }
        return r;
      };
      const accountBody = {};
      if(s.images?.avatar!==undefined){
        if(input.images.avatar?.startsWith('data:image/gif')&&![1,2].includes(raw.premium_type)){applied.avatar=false;warnings.push('Ảnh đại diện động yêu cầu Nitro; mẫu thiết lập vẫn giữ ảnh của bạn.');}
        else accountBody.avatar=input.images.avatar;
      }
      if(s.images?.banner!==undefined&&(hasNitro||s.images.banner===null))body.banner=input.images.banner;
      if ((raw.user.avatar_decoration_data?.sku_id || null) !== s.slots.avatar) accountBody.avatar_decoration_sku_id = s.slots.avatar;
      if ((raw.user.collectibles?.nameplate?.sku_id || null) !== s.slots.nameplate) accountBody.nameplate_sku_id = s.slots.nameplate;
      if (s.name !== undefined && (raw.user.global_name || null) !== s.name.text) accountBody.global_name=s.name.text;
      if (nameStyleBody && hasNitro) Object.assign(accountBody,nameStyleBody);
      if (Object.keys(accountBody).length) {
        const a = await patch('/users/@me', accountBody);
        const user = { ...a.body }; const token = user.token; delete user.token;
        if (token) dispatch.dispatch({ type: 'UPDATE_TOKEN', token, userId: user.id });
        dispatch.dispatch({ type: 'CURRENT_USER_UPDATE', user });
      }

      const currentCollectibles = (p.collectibles || []).map(i => i.sku_id);
      const sameSet = (a, b) => a.length === b.length && a.every(v => b.includes(v));
      if (!sameSet(currentCollectibles, collectibles) || ['banner','bio','pronouns','accent_color'].some(k=>Object.hasOwn(body,k)) || (body.theme_colors && JSON.stringify(body.theme_colors) !== JSON.stringify(p.theme_colors))) {
        const r = await patch('/users/@me/profile', body);
        dispatch.dispatch({ type: 'USER_PROFILE_UPDATE_SUCCESS', userId: input.expectedUserId, guildId: undefined, ...r.body });
      }

      const optional = async (url, value, label) => {
        try { await patch(url, value); return true; }
        catch (e) {
          if (!hasNitro && [400, 403].includes(Number(e?.status))) { warnings.push('Discord không chấp nhận ' + label + ' trên tài khoản này; mẫu thiết lập vẫn giữ lựa chọn của bạn.'); return false; }
          throw e;
        }
      };
      if (input.setColors && !hasNitro) {
        const colors = s.colors.map(c => parseInt(c.slice(1), 16));
        applied.colors = JSON.stringify(colors) === JSON.stringify(p.theme_colors) || await optional('/users/@me/profile', { theme_colors: colors }, 'màu hồ sơ');
      }
      if (nameStyleBody && !hasNitro) applied.nameStyle=await optional('/users/@me',nameStyleBody,'kiểu tên hiển thị');
      if(s.images?.banner!==undefined&&!Object.hasOwn(body,'banner'))applied.banner=await optional('/users/@me/profile',{banner:input.images.banner},'ảnh biểu ngữ hồ sơ');
      if(s.tag!==undefined){

        if(s.tag!==null&&!readTags().some(t=>t.guildId===s.tag))throw new Error('Trạng thái khả dụng của thẻ máy chủ đã thay đổi. Hãy làm mới trước.');
        const old=raw.user.primary_guild,oldTag=old?.identity_enabled?old.identity_guild_id:null;
        if(oldTag!==s.tag){mutationStarted=true;const r=await request('put',endpoints.USER_SET_GUILD_IDENTITY,{identity_guild_id:s.tag,identity_enabled:s.tag!==null});dispatcher.dispatch({type:'CURRENT_USER_UPDATE',user:{...users.getCurrentUser(),...r.body}});}
      }
      if (badgeTarget) {
        const hiddenChanged = !sameSet(badgeTarget.hidden, badgeTarget.currentHidden), orderChanged = JSON.stringify(badgeTarget.order) !== JSON.stringify(badgeTarget.currentOrder);
        if (hasNitro && (hiddenChanged || orderChanged)) await patch(endpoints.USER_BADGE_SETTINGS, { ...(hiddenChanged ? { hidden_badges: badgeTarget.hidden } : {}), ...(orderChanged ? { display_order: badgeTarget.order } : {}) });
        else if (!hasNitro) {
          if (hiddenChanged) await patch(endpoints.USER_BADGE_SETTINGS, { hidden_badges: badgeTarget.hidden });
          if (orderChanged) applied.badgeOrder = await optional(endpoints.USER_BADGE_SETTINGS, { display_order: badgeTarget.order }, 'thứ tự huy hiệu');
        }
      }
      if (statusProto && statusProto.status?.status?.value !== s.status) {
        assertStatusIdle();
        const Status = Proto.fields.find(f => f.name === 'status')?.T();
        if (!Status) throw new Error('Cấu trúc trạng thái của Discord đã thay đổi.');
        const nextStatus = Status.fromBinary(Status.toBinary(statusProto.status || Status.create()));
        nextStatus.status = { value: s.status }; nextStatus.statusExpiresAtMs = '0'; nextStatus.statusCreatedAtMs = { value: String(Date.now()) };

        const version = statusProto.versions?.dataVersion;
        const r = await patch(endpoints.USER_SETTINGS_PROTO(settingsActions.type), { settings: encode(Proto.create({ status: nextStatus })), ...(version !== undefined ? { required_data_version: version } : {}) });
        if (r.body?.out_of_date) throw new Error('Cài đặt Discord đã thay đổi trong lúc trang bị. Hãy làm mới trước khi thử lại.');
        const saved = decode(r.body?.settings);
        if (saved.status?.status?.value !== s.status) throw new Error('Discord không xác nhận trạng thái.');

        assertStatusIdle();
        dispatch.dispatch({ type: 'USER_SETTINGS_PROTO_UPDATE', settings: { proto: saved, type: settingsActions.type }, resetEditInfo: true, wasSaved: true, local: false });
      }
      if(applied.avatar||applied.banner||Object.hasOwn(body,'accent_color')){
        const saved=(await request('get','/users/'+input.expectedUserId+'/profile',null,{with_mutual_guilds:false,with_mutual_friends:false})).body;
        if(saved?.user?.id!==input.expectedUserId||!saved.user_profile)throw new Error('Discord không xác nhận các ảnh đã tải lên.');
        if(Object.hasOwn(body,'accent_color')){
          const savedColor=Object.hasOwn(saved.user_profile,'accent_color')?saved.user_profile.accent_color:(saved.user.accent_color??null);
          if(savedColor!==bannerColor)throw Error('Discord không xác nhận màu biểu ngữ. Hãy làm mới trước khi áp dụng lại.');
        }
        for(const k of ['avatar','banner'])if(applied[k]){

          if(k==='banner'&&!hasNitro&&!Object.hasOwn(imageReceipts,'banner')&&!Object.hasOwn(saved.user_profile,'banner')){
            applied.banner=false;
            warnings.push('Discord không xác nhận ảnh biểu ngữ hồ sơ trên tài khoản này; mẫu thiết lập vẫn giữ ảnh của bạn.');
            continue;
          }
          const hash=k==='avatar'?saved.user.avatar:saved.user_profile.banner;
          if(!Object.hasOwn(imageReceipts,k)||imageReceipts[k]!==hash||hash!==null&&(typeof hash!=='string'||!/^(?:a_)?[a-f0-9]{32}$/.test(hash)))throw new Error('Discord không xác nhận '+(k==='avatar'?'ảnh đại diện':'ảnh biểu ngữ')+' từ phản hồi lưu. Hãy làm mới trước khi áp dụng lại.');
          if(s.images[k]!==null&&!hash)throw new Error('Discord không lưu '+(k==='avatar'?'ảnh đại diện':'ảnh biểu ngữ')+'.');applied[k+'Hash']=hash;
        }
      }
      return { ok: true, applied, warnings };
    } finally { io.mutation = false; }
  } catch (e) { return { ...errorResult(e), definitive: !mutationStarted || (input.kind === 'purchase' && e?.status >= 400 && e.status < 500 && e.status !== 408) }; }
}

function snippet(input) { return `(${nativeProfileMaker.toString()})(${JSON.stringify(input)},${require('./profileMakerGuildNative').nativeGuildProfile.toString()})`; }
module.exports = { snippet, nativeProfileMaker };
