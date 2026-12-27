'use strict';
const crypto = require('crypto');
const M = require('./profileMakerModel');
const { snippet } = require('./profileMakerNative');
const Preferences = require('../shared/profileMakerPreferences');
const ShopColors = require('../shared/profileMakerShopColors');
const Targets = require('./profileMakerTargets');

class ProfileMaker {
  constructor({ store, manager, persistence, media,clipboard,gif, now = Date.now, transport }) {
    Object.assign(this, { store, manager, persistence, media,clipboard,gif, now });
    this.gifOwners=new Map();
    this.transport = transport || ((ctx, input) => ctx.cdp.evaluate(snippet({ ...input, expectedUserId: ctx.discordId }), { timeoutMs: 40000, userGesture: false }));
    this.busy = new Set(); this.cache = new Map(); this.quotes = new Map(); this.rankCache = new Map();
    this.prepared = new Map(); this.preparing = new Map(); this.preparedRevision = new Map();
  }
  context(id) {
    const account = this.store.getAccount(id), inst = this.manager.instances.get(id);
    if (!account || !M.isId(account.discordId) || !inst?.cdp?.connected || inst.status !== 'ready' || inst.supportOnly || inst.reconnecting)
      throw new Error('Hãy khởi chạy tài khoản Discord này và đợi đến khi sẵn sàng.');
    if (inst.trafficHold || inst.requestNote || this.now() < (inst.rateLimitedUntil || 0)) throw new Error('Các yêu cầu Discord đang tạm dừng cho tài khoản này. Hãy kiểm tra trạng thái trong Nexus Utility.');
    const stamp = crypto.createHash('sha256').update(JSON.stringify(account.auth || {})).digest('hex');
    const ctx = { id, account, inst, cdp: inst.cdp, lifecycle: inst.lifecycle, discordId: account.discordId, stamp, profileRevision:inst.profileReadRevision||0 };
    this.check(ctx); return ctx;
  }
  check(ctx) {
    const a = this.store.getAccount(ctx.id), i = this.manager.instances.get(ctx.id);
    const stamp = crypto.createHash('sha256').update(JSON.stringify(a?.auth || {})).digest('hex');
    if (a !== ctx.account || i !== ctx.inst || i.cdp !== ctx.cdp || !ctx.cdp.connected || i.lifecycle !== ctx.lifecycle || a.discordId !== ctx.discordId || stamp !== ctx.stamp || i.status !== 'ready' || i.reconnecting || i.supportOnly)
      throw new Error('Phiên Discord này đã thay đổi. Hãy mở lại Trình tạo hồ sơ cho tài khoản hiện tại.');
    if (i.trafficHold || i.requestNote || this.now() < (i.rateLimitedUntil || 0)) throw new Error('Các yêu cầu Discord đang tạm dừng. Hồ sơ và mẫu thiết lập của bạn vẫn được giữ nguyên.');
    const until = this.persistence.cooldown(ctx.discordId);
    if (until > this.now()) throw Object.assign(new Error('Discord yêu cầu đợi. Hãy thử lại sau ' + new Date(until).toLocaleTimeString() + '.'), { retryAt: until });
  }
  sameContext(a,b) { return !!a&&!!b&&a.account===b.account&&a.inst===b.inst&&a.cdp===b.cdp&&a.lifecycle===b.lifecycle&&a.discordId===b.discordId&&a.stamp===b.stamp&&a.profileRevision===b.profileRevision; }
  preparedState(ctx) {
    this.check(ctx);const cached=this.prepared.get(ctx.id);
    if(cached&&this.sameContext(cached.ctx,ctx)&&this.now()-cached.at<120000)return cached;
    this.prepared.delete(ctx.id);return null;
  }
  invalidatePrepared(id) { this.prepared.delete(id);this.preparedRevision.set(id,(this.preparedRevision.get(id)||0)+1); }
  async preload(id,type='all') {
    let ctx;
    try {
      if(!['all',...M.TYPES].includes(type))throw Error('Hãy chọn danh mục Cửa hàng hợp lệ.');
      ctx=this.context(id);const existing=this.preparing.get(id);
      if(existing&&this.sameContext(existing.ctx,ctx))return existing.promise;
      if(this.busy.has(id))return{ok:false,skipped:true};
    } catch(e) { return{ok:false,error:e.message,retryAt:e.retryAt}; }
    const entry={ctx,revision:this.preparedRevision.get(id)||0,promise:null};this.preparing.set(id,entry);
    entry.promise=(async()=>{
      try {
        const cached=this.preparedState(ctx),state=cached?structuredClone(cached.state):await this.load(ctx),at=cached?.at??this.now();
        await this.popularForContext(ctx,{type,offset:0,search:'',orbOnly:true,colors:[]});this.check(ctx);
        if(this.preparing.get(id)===entry&&entry.revision===(this.preparedRevision.get(id)||0)&&!this.busy.has(id)){
          this.prepared.set(id,{ctx,state:structuredClone(state),at});
          while(this.prepared.size>8)this.prepared.delete(this.prepared.keys().next().value);
        }
        return{ok:true,preparedAt:at,images:[state.profile.avatarUrl,state.profile.bannerUrl].filter(Boolean)};
      } catch(e) { return{ok:false,error:e.message,retryAt:e.retryAt}; }
      finally { if(this.preparing.get(id)===entry)this.preparing.delete(id); }
    })();
    return entry.promise;
  }
  async exclusive(id, fn, {keepPrepared=false}={}) {

    const preparing=this.preparing.get(id);
    if(preparing)try{const ctx=this.context(id);if(this.sameContext(preparing.ctx,ctx)){await preparing.promise;this.check(ctx);}}
    catch(e){return{ok:false,error:e.message,retryAt:e.retryAt};}
    if (this.busy.has(id)) return { ok: false, error: 'Trình tạo hồ sơ đang hoàn tất một thao tác khác. Vui lòng đợi.' };
    this.busy.add(id);
    if(!keepPrepared)this.invalidatePrepared(id);
    try { return await fn(this.context(id)); }
    catch (e) { return { ok: false, error: String(e.message || 'Trình tạo hồ sơ không thể hoàn tất thao tác này.'), retryAt: e.retryAt }; }
    finally { this.busy.delete(id); }
  }
  async call(ctx, input) {
    this.check(ctx);
    const result = await this.transport(ctx, input);
    if (result?.retryAt > this.now()) this.persistence.cooldown(ctx.discordId, result.retryAt);
    try { this.check(ctx); }
    catch (error) {

      if (result?.ok === false) error.native = result;
      throw error;
    }
    if (!result?.ok) throw Object.assign(new Error(result?.error || 'Discord không xác nhận thao tác này.'), { native: result });
    return result;
  }
  async load(ctx, forceCatalog = false) {
    let cached = this.cache.get(ctx.id);
    if (!cached || cached.cdp !== ctx.cdp || cached.lifecycle !== ctx.lifecycle || cached.discordId !== ctx.discordId || forceCatalog || this.now() - cached.at > 10 * 60000) {
      const r = await this.call(ctx, { kind: 'catalog' });
      cached = { body: r.body, at: this.now(), cdp: ctx.cdp, lifecycle: ctx.lifecycle, discordId: ctx.discordId };
      this.cache.set(ctx.id, cached);

      for(const [key,page] of this.rankCache)if(page.accountId===ctx.id)this.rankCache.delete(key);
    }
    const snap = await this.call(ctx, { kind: 'snapshot' });
    const profile = M.profile(snap.profile, snap.balance);
    profile.textLimits={bio:Math.max([190,300].includes(snap.textLimits?.bio)?snap.textLimits.bio:190,profile.bio.length>190?300:190),pronouns:40};
    profile.tagAvailable=snap.tagAvailable===true;
    profile.availableTags=Array.isArray(snap.tags)?snap.tags.slice(0,1000).filter(t=>M.isId(t.guildId)&&typeof t.tag==='string').map(t=>({guildId:t.guildId,label:t.tag.slice(0,16),serverName:String(t.name||'Máy chủ').slice(0,100),badgeUrl:M.assetUrl(t.badgeUrl)})):[];
    profile.presence = ['online', 'idle', 'dnd', 'offline', 'invisible'].includes(snap.presence) ? snap.presence : 'offline';
    profile.status = Preferences.statuses.includes(snap.status) ? snap.status : null;
    profile.badgeCatalog = Array.isArray(snap.badges) ? snap.badges.filter(b => b.owned === true && Preferences.badgeId(b.badge_id)).slice(0, 128).map(b => {
      const tier = b.tiers?.find(t => t.key === b.current_tier);
      return { id: b.badge_id, label: String(b.name || 'Huy hiệu').slice(0, 160), iconUrl: M.assetUrl(tier?.simple_icon_raster_url || b.simple_icon_raster_url),
        hidden: b.hidden === true, fixed: b.badge_id === snap.badgeCapabilities?.staffId,
        canHide: snap.badgeCapabilities?.enabled === true && b.badge_id !== snap.badgeCapabilities?.staffId && (b.badge_id !== snap.badgeCapabilities?.tenureId || snap.badgeCapabilities?.tenureHideable === true) };
    }) : null;
    profile.badgeCapabilities = { enabled: snap.badgeCapabilities?.enabled === true, canReorder: profile.hasNitro };
    profile.customStatus = snap.customStatus && typeof snap.customStatus.text === 'string' ? { text: snap.customStatus.text.slice(0, 128), emoji: typeof snap.customStatus.emoji === 'string' ? snap.customStatus.emoji.slice(0, 64) : null } : null;
    if (profile.id !== ctx.discordId) throw new Error('Discord đã trả về một tài khoản khác.');
    const items = M.catalog(cached.body, snap.purchases, profile.hasNitro, this.now());

    for (const item of items) item.equipped = profile.slots[item.type] === item.skuId;
    const state = { profile, items, presets: this.persistence.list(ctx.discordId), catalogueAt: cached.at,
      pending: this.persistence.pending(ctx.discordId), mutationPending: snap.mutationPending === true };
    state.guildProfiles={};
    for(const id of new Set(state.pending.filter(i=>i.kind==='equip'&&i.guildId).map(i=>Targets.guildId(i.guildId)))){
      try{state.guildProfiles[id]=await this.serverState(ctx,id);}
      catch(error){

        if(error.native?.serverUnavailable===true&&!state.mutationPending){for(const intent of state.pending.filter(i=>i.kind==='equip'&&i.guildId===id))this.persistence.finish(ctx.discordId,intent.id,'refused');}
        else throw error;
      }
    }
    state.pending=this.persistence.pending(ctx.discordId);
    this.reconcile(ctx, state);
    state.pending = this.persistence.pending(ctx.discordId);
    return state;
  }
  matches(intent, state) {
    const p = intent.guildId?state.guildProfiles?.[intent.guildId]:state.profile, a = intent.applied;
    if(!p)return false;
    const checkColors = a ? a.colors : intent.setColors;
    const target = intent.badgeTarget;
    const badgeNow = p.badgeCatalog ? Preferences.currentBadges(p.badgeCatalog) : null;
    return M.TYPES.every(type => p.slots[type] === intent.selection.slots[type]) &&
      (!checkColors || p.colors.every((c, i) => c === intent.selection.colors[i])) &&
      (!(target && (a ? a.badges : true)) || (badgeNow && Preferences.sameSet(badgeNow.hidden, target.hidden))) &&
      (!(target && (a ? a.badgeOrder : true)) || (badgeNow && JSON.stringify(badgeNow.order) === JSON.stringify(target.order))) &&
      (!(intent.selection.status && (a ? a.status : true)) || p.status === intent.selection.status) &&
      (!(intent.selection.name && a?.name !== false) || p.globalName === intent.selection.name.text) &&
      (!(intent.selection.name?.style !== undefined && a?.nameStyle !== false) || JSON.stringify(p.nameStyle) === JSON.stringify(intent.selection.name.style)) &&
      (intent.selection.tag===undefined||a?.tag===false||p.tag===intent.selection.tag) &&
      (intent.selection.bannerColor===undefined||a?.bannerColor===false||p.accentColor===intent.selection.bannerColor) &&
      ['bio','pronouns'].every(k=>intent.selection[k]===undefined||a?.[k]===false||p[k]===intent.selection[k]) &&
      ['avatar','banner'].every(k=>intent.selection.images?.[k]===undefined||a?.[k]===false||
        (intent.selection.images[k]===null?p[k+'Hash']===null:!!a?.[k+'Hash']&&p[k+'Hash']===a[k+'Hash']));
  }
  reconcile(ctx, state) {
    for (const intent of state.pending) {
      const confirmed = intent.kind === 'purchase'
        ? intent.grants.every(s => state.items.some(i => i.skuId === s && i.owned))
        : intent.kind === 'equip' && this.matches(intent, state);
      if (confirmed) this.persistence.finish(ctx.discordId, intent.id, 'confirmed');

      else if (intent.kind === 'equip' && !state.mutationPending) this.persistence.finish(ctx.discordId, intent.id, 'refused');
    }
  }
  refresh(id, force = false) {
    return this.exclusive(id, async ctx => {
      const cached = this.cache.get(id);
      if (force && cached && this.now() - cached.lastRefresh < 15000) throw new Error('Vui lòng đợi vài giây trước khi làm mới lại.');
      if(force)this.invalidatePrepared(id);
      const prepared=!force&&this.preparedState(ctx);
      const state = prepared?structuredClone(prepared.state):await this.load(ctx, force);
      this.cache.get(id).lastRefresh = this.now();
      return { ok: true, ...state };
    },{keepPrepared:true});
  }
  fetchColors(id) {
    return this.exclusive(id, async ctx => {
      const result = await this.call(ctx, { kind: 'colors' });
      const profile = M.profile(result.profile, null);
      if (profile.id !== ctx.discordId) throw new Error('Discord đã trả về một tài khoản khác.');
      return { ok: true, customTheme: profile.customTheme, colors: profile.customTheme ? profile.colors : null, defaultColors:profile.colors,hasNitro: profile.hasNitro };
    });
  }
  targets(id){return this.exclusive(id,async ctx=>({ok:true,...Targets.targets(await this.call(ctx,{kind:'targets'}),ctx.discordId)}),{keepPrepared:true});}
  async serverState(ctx,id){
    const result=await this.call(ctx,{kind:'guildProfile',guildId:Targets.guildId(id)}),profile=Targets.serverProfile(result.profile,id,null);
    if(profile.id!==ctx.discordId||!profile.hasNitro)throw Error('Tài khoản này không thể đặt hồ sơ cho máy chủ đó.');
    return profile;
  }
  popular(id, input) {
    return this.exclusive(id,ctx=>this.popularForContext(ctx,input),{keepPrepared:true});
  }
  async popularForContext(ctx,input) {
      const id=ctx.id;
      if (!['all',...M.TYPES].includes(input?.type) || !Number.isSafeInteger(input.offset) || input.offset < 0 || input.offset > 10000 || typeof input.search !== 'string' || input.search.length > 100 || typeof input.orbOnly !== 'boolean') throw new Error('Hãy chọn danh mục Cửa hàng hợp lệ.');
      const query = { type: input.type, offset: input.offset, search: input.search, orbOnly: input.orbOnly, colors:ShopColors.normalize(input.colors) };
      const key = JSON.stringify([id, ctx.discordId, ctx.lifecycle, ctx.stamp, query]);
      const cached = this.rankCache.get(key);
      if (cached && cached.cdp === ctx.cdp && this.now() - cached.at < 10 * 60000) return cached.result;
      const result = await this.call(ctx, { kind: 'popular', ...query });
      if (this.rankCache.size > 120) this.rankCache.clear();
      this.rankCache.set(key, { accountId:ctx.id, cdp: ctx.cdp, at: this.now(), result });
      return result;
  }
  savePreset(id, input) {
    return this.exclusive(id, async ctx => {
      const chosen = M.selection(input?.selection), state = await this.load(ctx);
      this.validateImages(ctx,chosen);
      const labels = {};
      for (const type of M.TYPES) {
        const sku = chosen.slots[type];
        if (!sku) continue;
        const item = state.items.find(i => i.skuId === sku && i.type === type);
        if (!item) throw new Error('Hãy chọn đồ trang trí hợp lệ trước khi lưu mẫu này.');
        labels[type] = item.name;
      }
      if (chosen.autoColors && chosen.autoColorsActive !== false) chosen.colors = M.themeFor(chosen, state.items, state.profile.colors);
      const preset = this.persistence.save(ctx.discordId, { id: input.id, name: input.name, selection: chosen, labels });
      return { ok: true, preset, presets: this.persistence.list(ctx.discordId) };
    });
  }
  removePreset(id, presetId) {
    return this.exclusive(id, async ctx => {
      this.persistence.remove(ctx.discordId, presetId);
      return { ok: true, presets: this.persistence.list(ctx.discordId) };
    });
  }
  quote(id, value, mode, target = null) {
    return this.exclusive(id, async ctx => {
      if (!['purchase', 'equip', 'purchaseEquip'].includes(mode)) throw new Error('Hãy chọn một thao tác hồ sơ hợp lệ.');
      const guildId=Targets.guildId(target);
      if(guildId&&mode==='purchase')throw Error('Giao dịch mua thuộc về tài khoản của bạn, không thuộc riêng máy chủ.');
      const state = await this.load(ctx);
      if(guildId)await this.serverState(ctx,guildId);
      const plan = {...M.plan(guildId?Targets.serverSelection(value,state.profile):value, state.items, state.profile),guildId};
      if(plan.needsCheckout)throw Error('Đồ trang trí chỉ bán bằng tiền mặt phải được mua trong Cửa hàng Discord. Bạn vẫn có thể xem trước và lưu mẫu này.');
      this.validateImages(ctx,plan.selection,guildId);
      if (state.pending.length || state.mutationPending) throw new Error('Một thao tác trước đó vẫn cần kiểm tra. Hãy làm mới để đối chiếu trước khi tiếp tục.');
      if (mode === 'equip' && plan.lines.length) throw new Error('Mẫu này chứa vật phẩm bạn chưa sở hữu. Hãy chọn Mua & trang bị.');
      if (mode === 'purchase' && !plan.lines.length) throw new Error('Bạn đã sở hữu tất cả đồ trang trí đã chọn.');
      if (!plan.needsCheckout && plan.totalOrbs > 0 && (state.profile.balance === null || state.profile.balance < plan.totalOrbs)) throw new Error('Bạn không có đủ Orbs đã xác nhận cho lựa chọn này.');
      const quote = { id: crypto.randomUUID(), expiresAt: this.now() + 120000, accountId: ctx.discordId,
        mode, ...plan, session: { cdp: ctx.cdp, lifecycle: ctx.lifecycle, stamp: ctx.stamp } };

      for (const [key, q] of this.quotes) if (q.accountId === ctx.discordId || q.expiresAt < this.now()) this.quotes.delete(key);
      this.quotes.set(quote.id, quote);
      const { session, ...publicQuote } = quote;
      return { ok: true, quote: publicQuote };
    });
  }
  commit(id, quoteId) {
    return this.exclusive(id, async ctx => {
      const q = this.quotes.get(quoteId);
      this.quotes.delete(quoteId);
      if (!q || q.accountId !== ctx.discordId || q.expiresAt < this.now() || q.session.cdp !== ctx.cdp || q.session.lifecycle !== ctx.lifecycle || q.session.stamp !== ctx.stamp) throw new Error('Xác nhận này đã hết hạn. Vui lòng xem lại lựa chọn.');
      let state = await this.load(ctx, true);
      if(q.guildId)await this.serverState(ctx,q.guildId);
      const current = {...M.plan(q.guildId?Targets.serverSelection(q.selection,state.profile):q.selection, state.items, state.profile),guildId:q.guildId??null};
      this.validateImages(ctx,current.selection,q.guildId);
      if (M.fingerprint(current) !== M.fingerprint(q)) throw new Error('Lựa chọn, quyền sở hữu, quyền lợi Nitro hoặc giá đã thay đổi. Hãy xem lại xác nhận mới.');
      if (state.pending.length || state.mutationPending) throw new Error('Một thao tác trước đó vẫn đang được kiểm tra.');
      if (q.needsCheckout) {
        throw Error('Đồ trang trí chỉ bán bằng tiền mặt phải được mua trong Cửa hàng Discord.');
      }
      if (q.totalOrbs && (state.profile.balance === null || state.profile.balance < q.totalOrbs)) throw new Error('Số dư Orbs của bạn đã thay đổi. Hãy làm mới trước khi mua.');
      const purchased = [];
      for (const line of current.lines) {
        this.check(ctx);
        const intent = this.persistence.attempt(ctx.discordId, { kind: 'purchase', skuId: line.skuId, expectedOrbs: line.orbs, grants: line.grants });
        try {
          await this.call(ctx, { kind: 'purchase', skuId: line.skuId, expectedOrbs: line.orbs, intentId: intent.id });
        } catch (e) {
          this.persistence.finish(ctx.discordId, intent.id, e.native?.definitive ? 'refused' : 'unknown');
          return { ok: false, error: e.message + (purchased.length ? ' Các giao dịch mua trước đó vẫn được giữ nguyên.' : ''), purchased, needsRefresh: true };
        }
        state = await this.load(ctx);
        if (this.persistence.pending(ctx.discordId).length) return { ok: false, error: 'Discord chưa xác nhận quyền sở hữu. Hãy làm mới để kiểm tra; giao dịch mua này sẽ không bị gửi lại.', purchased, needsRefresh: true };
        purchased.push(line.skuId);
      }
      let warnings = [];
      if (q.mode !== 'purchase') {
        this.check(ctx);
        let intent = this.persistence.attempt(ctx.discordId, { kind: 'equip', guildId:q.guildId??null,selection: q.selection, setColors: q.setColors, badgeTarget: q.badgeTarget });
        try {
          const result = await this.call(ctx, { kind: 'equip',guildId:q.guildId??null, selection: q.selection, images:q.selection.images?this.media.payload(ctx.discordId,q.selection):undefined, setColors: q.setColors, expectedHasNitro: q.hasNitro, intentId: intent.id });
          if (result.applied) intent = this.persistence.receipt(ctx.discordId, intent.id, result.applied);
          warnings = (result.warnings || []).filter(w => typeof w === 'string');
          state = await this.load(ctx);
        } catch (e) {
          this.persistence.finish(ctx.discordId, intent.id, 'unknown');
          return { ok: false, error: 'Cập nhật hồ sơ chưa được xác nhận hoàn toàn. Một số cài đặt hồ sơ có thể đã thay đổi. Hãy làm mới trước khi áp dụng lại. ' + e.message, purchased, needsRefresh: true };
        }
        if (!this.matches(intent, state)) return { ok: false, error: 'Discord chưa xác nhận toàn bộ hồ sơ. Hãy làm mới để kiểm tra kết quả hiện tại.', purchased, needsRefresh: true };
      }
      return { ok: true, purchased, ...state, warnings, message: q.mode === 'purchase' ? 'Đã mua thành công. Hồ sơ của bạn không bị thay đổi.' : (q.guildId?'Đã áp dụng hồ sơ máy chủ.':'Đã áp dụng hồ sơ.') + (warnings.length ? ' ' + warnings.join(' ') : '') };
    });
  }
  invalidate(id) {
    this.cancelGif(id);
    const discordId = this.store.getAccount(id)?.discordId;
    for (const [key, q] of this.quotes) if (q.accountId === discordId) this.quotes.delete(key);
  }
  shareGif(id,value,onProgress,options){return this.exclusive(id,async ctx=>{
    if(!this.gif)throw Error('Tính năng xuất GIF hồ sơ hiện không khả dụng.');const chosen=M.selection(value);this.validateImages(ctx,chosen);
    const state=await this.load(ctx),snapshot=require('./profileMakerGifSnapshot').gifSnapshot(state,chosen,this.media,options);
    const owner=JSON.stringify([id,ctx.discordId,ctx.lifecycle,ctx.stamp]);this.gifOwners.set(id,owner);
    return this.gif.generate(owner,snapshot,{onProgress,discordId:ctx.discordId,isCurrent:()=>this.check(ctx)});
  });}
  copyGifLink(id,token){return this.exclusive(id,async ctx=>{
    if(!this.gif)throw Error('Tính năng xuất GIF hồ sơ hiện không khả dụng.');const owner=JSON.stringify([id,ctx.discordId,ctx.lifecycle,ctx.stamp]);
    return this.gif.copyLink(owner,token,{isCurrent:()=>this.check(ctx),writeText:text=>{this.check(ctx);return(this.clipboard||require('electron').clipboard).writeText(text);}});
  });}
  saveGif(id,token,saveDialog){return this.exclusive(id,async ctx=>{
    if(!this.gif)throw Error('Tính năng xuất GIF hồ sơ hiện không khả dụng.');const owner=JSON.stringify([id,ctx.discordId,ctx.lifecycle,ctx.stamp]);
    return this.gif.save(owner,token,{isCurrent:()=>this.check(ctx),saveDialog});
  });}
  cancelGif(id){const owner=this.gifOwners.get(id);if(owner)this.gif?.cancel(owner);this.gifOwners.delete(id);return{ok:true};}
  validateImages(ctx,chosen,guildId=null){if(chosen.images&&Object.keys(chosen.images).length){if(!this.media)throw Error('Bộ nhớ ảnh hồ sơ hiện không khả dụng.');this.media.validate(ctx.discordId,chosen);if(guildId&&chosen.images.avatar&&this.media.read(ctx.discordId,chosen.images.avatar).bytes.length>8*1024*1024)throw Error('Ảnh đại diện máy chủ Discord có giới hạn 8 MB. Hãy chọn ảnh đại diện nhỏ hơn trước khi đặt hồ sơ này.');}}
  importImage(id,input){return this.exclusive(id,async ctx=>{if(!this.media)throw Error('Bộ nhớ ảnh hồ sơ hiện không khả dụng.');const image=await this.media.import(ctx.discordId,input);this.check(ctx);return{ok:true,image};});}
  image(id,asset){return this.exclusive(id,async ctx=>{if(!this.media)throw Error('Bộ nhớ ảnh hồ sơ hiện không khả dụng.');return{ok:true,image:this.media.preview(ctx.discordId,asset)};});}
  clipboardImage(id){return this.exclusive(id,async ctx=>{

    const clip=this.clipboard||require('electron').clipboard;
    const {inspect,INPUT_LIMIT}=require('./profileMakerMedia');let bytes,mime;
    if(typeof clip?.read==='function'){

      const entries=await clip.read();this.check(ctx);
      for(const type of ['image/gif','image/png','image/jpeg']){
        const item=Array.isArray(entries)?entries.find(item=>Array.isArray(item?.types)&&item.types.includes(type)&&typeof item.getType==='function'):null;
        if(!item)continue;
        const blob=await item.getType(type);this.check(ctx);
        if(!blob||typeof blob.arrayBuffer!=='function'||blob.size>INPUT_LIMIT)throw Error('Không thể tự động chuẩn bị ảnh này.');
        bytes=Buffer.from(await blob.arrayBuffer());this.check(ctx);mime=type;break;
      }
    }else if(typeof clip?.readImage==='function'){
      let image=await clip.readImage();this.check(ctx);
      if(image&&!image.isEmpty()){
        const size=image.getSize(),scale=Math.min(1,2048/Math.max(size.width,size.height));
        if(scale<1)image=image.resize({width:Math.max(1,Math.round(size.width*scale)),height:Math.max(1,Math.round(size.height*scale)),quality:'best'});
        bytes=image.toPNG();mime='image/png';
      }
    }else throw Error('Khay nhớ tạm không khả dụng. Hãy chọn tệp ảnh thay thế.');
    if(!bytes?.length)throw Error('Không có ảnh nào trong khay nhớ tạm. Hãy sao chép một ảnh trước.');
    const info=inspect(bytes);if(info.mime!==mime)throw Error('Định dạng ảnh trong khay nhớ tạm không hợp lệ.');this.check(ctx);
    return{ok:true,image:{...info,dataUrl:'data:'+mime+';base64,'+bytes.toString('base64')}};
  });}
}
module.exports = { ProfileMaker };
