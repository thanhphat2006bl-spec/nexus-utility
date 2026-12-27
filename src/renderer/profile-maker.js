'use strict';
(() => {

  const template = document.createElement('template');
  template.innerHTML = `
    <section id="pm-view" class="pm-dialog pm-inline workspace-surface" aria-labelledby="pm-title" hidden>
      <header class="pm-header workspace-header">
        <div class="workspace-heading"><span class="workspace-heading-icon"><img class="orb-gif" src="assets/orb-animated.gif" alt=""></span><div><h2 id="pm-title">Trình tạo hồ sơ</h2><p>Xem trước vật phẩm trang trí và lưu các hồ sơ yêu thích của bạn.</p></div></div>
        <div class="workspace-header-actions">
        <button id="pm-open-discord-shop" class="ghost small" type="button" disabled>Mở Cửa hàng Discord</button></div>
      </header>
      <nav class="pm-tabs" role="tablist" aria-label="Trang trí hồ sơ">
        <button id="pm-tab-all" class="pm-tab active" data-tab="all" role="tab" aria-selected="true" aria-controls="pm-catalogue"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/></svg>Tất cả</button>
        <button id="pm-tab-avatar" class="pm-tab" data-tab="avatar" role="tab" aria-selected="false" aria-controls="pm-catalogue" tabindex="-1"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="5"/><path d="M9 3H5a2 2 0 0 0-2 2v4m12-6h4a2 2 0 0 1 2 2v4M3 15v4a2 2 0 0 0 2 2h4m6 0h4a2 2 0 0 0 2-2v-4"/></svg>Trang trí avatar</button>
        <button id="pm-tab-effect" class="pm-tab" data-tab="effect" role="tab" aria-selected="false" aria-controls="pm-catalogue" tabindex="-1"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.3 6.7L21 12l-6.7 2.3L12 21l-2.3-6.7L3 12l6.7-2.3ZM20 2v4m-2-2h4"/></svg>Hiệu ứng hồ sơ</button>
        <button id="pm-tab-nameplate" class="pm-tab" data-tab="nameplate" role="tab" aria-selected="false" aria-controls="pm-catalogue" tabindex="-1"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><circle cx="8" cy="12" r="2"/><path d="M13 10h5m-5 4h3"/></svg>Bảng tên</button>
        <button id="pm-tab-frame" class="pm-tab" data-tab="frame" role="tab" aria-selected="false" aria-controls="pm-catalogue" tabindex="-1"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="2" width="18" height="20" rx="3"/><rect x="7" y="6" width="10" height="12" rx="1"/></svg>Khung hồ sơ</button>
        <button id="pm-tab-presets" class="pm-tab pm-presets-tab" data-tab="presets" role="tab" aria-selected="false" aria-controls="pm-catalogue" tabindex="-1"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12v18l-6-4-6 4Z"/></svg>Hồ sơ đã lưu <span id="pm-preset-count">0</span></button>
      </nav>
      <div id="pm-loading" class="pm-loading"><span class="pm-spinner"></span><h3>Đang tải hồ sơ của bạn</h3><p>Đang tải vật phẩm trang trí và bộ sưu tập từ Discord…</p></div>
      <div id="pm-workspace" class="pm-workspace" hidden>
        <section class="pm-collection" aria-label="Cửa hàng và hồ sơ đã lưu">
          <div id="pm-shop-filters" class="pm-filters">
            <input type="search" id="pm-search" placeholder="Tìm kiếm…" aria-label="Tìm kiếm vật phẩm trang trí" maxlength="100">
            <div id="pm-shop-colors" class="pm-shop-colors" role="group" aria-label="Lọc vật phẩm trang trí theo màu"></div>
            <label class="switch pm-orb-filter"><input id="pm-orb-only" type="checkbox" checked><span class="track"></span><span>Chỉ vật phẩm mua bằng Orbs</span></label>
            <button id="pm-refresh" class="ghost small reload-control" type="button" disabled><i class="i-reload" aria-hidden="true"></i><span>Làm mới</span></button>
          </div>
          <div class="pm-results"><span id="pm-results-count"></span></div>
          <div class="pm-catalogue-scroll">
            <div id="pm-catalogue" class="catalogue" role="tabpanel" aria-labelledby="pm-tab-all"></div>
            <div id="pm-scroll-end" class="pm-scroll-end" aria-hidden="true" hidden></div>
            <div id="pm-empty" class="pm-empty" hidden><h3 id="pm-empty-title"></h3><p id="pm-empty-copy"></p></div>
          </div>
        </section>
        <aside class="pm-preview-panel" aria-label="Bản xem trước hồ sơ của bạn">
          <div class="pm-preview-heading"><h3>Xem trước hồ sơ</h3></div>
          <div class="pm-preview-scroll">
            <div class="pm-profile-viewport"><div class="pm-profile-fit">
            <div class="profile-stage">
              <div id="pm-frame-back" class="frame-layers back"></div>
              <article id="pm-profile" class="profile-card">
                <div class="pm-profile-inner">
                <div class="pm-native-header">
                <div id="pm-banner" class="profile-banner pm-direct-edit pm-photo-edit" aria-label="Chỉnh sửa ảnh bìa"></div>
                <div class="profile-avatar"><img id="pm-avatar" alt="Avatar của bạn"><img id="pm-decoration" alt="" hidden><div id="pm-avatar-edit" class="pm-direct-edit pm-photo-edit" aria-label="Chỉnh sửa avatar"></div><i class="presence pm-direct-edit" aria-label="Chỉnh sửa trạng thái"></i></div>
                <div id="pm-custom-status" class="pm-custom-status" hidden></div>
                </div>
                <div class="profile-content">
                <div class="pm-name-row"><h3 id="pm-display-name" class="pm-direct-edit" aria-label="Chỉnh sửa tên và kiểu chữ"></h3></div>
                <div class="pm-user-tag">
                  <span id="pm-username" class="username"></span><span id="pm-pronouns" class="pronouns pm-direct-edit" aria-label="Chỉnh sửa đại từ"></span>
                  <div class="pm-profile-badges">
                    <span id="pm-server-tag" class="pm-server-tag pm-direct-edit" aria-label="Chỉnh sửa thẻ máy chủ"></span>
                    <div class="pm-badges-editor pm-direct-edit" aria-label="Chỉnh sửa huy hiệu"><div id="pm-badges" class="pm-badges" aria-label="Huy hiệu người dùng"></div></div>
                  </div>
                </div><div id="pm-bio" class="bio pm-direct-edit" aria-label="Chỉnh sửa tiểu sử"></div>
                <div class="pm-native-menu" aria-label="Điều khiển hồ sơ">
                  <button id="pm-status-button" type="button" aria-haspopup="dialog"><span class="pm-menu-icon pm-status-icon" aria-hidden="true"></span><span id="pm-status-label">Trực tuyến</span><svg class="pm-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m6 4 4 4-4 4"/></svg></button>
                  <div class="pm-native-menu-divider" aria-hidden="true"></div>
                  <button id="pm-badges-button" type="button" aria-haspopup="dialog"><span class="pm-menu-icon" aria-hidden="true"><i class="pm-native-badge-icon"></i></span><span>Huy hiệu</span></button>
                </div>
                </div></div>
                <div id="pm-effects" class="effects" aria-hidden="true"></div>
              </article>
              <div id="pm-frame-front" class="frame-layers front"></div>
            </div>
            </div></div>
            <div class="nameplate-preview" aria-label="Xem trước bảng tên"><div id="pm-nameplate-art"></div><img id="pm-small-avatar" alt=""><span id="pm-plate-name" class="pm-direct-edit" aria-label="Chỉnh sửa tên và kiểu chữ"></span><span id="pm-plate-tag" class="pm-server-tag pm-direct-edit" aria-label="Chỉnh sửa thẻ máy chủ"></span></div>
          </div>
          <div class="pm-theme">
            <div class="color-pickers"><button type="button" id="pm-color-one" class="pm-color-button" value="#5865f2" disabled aria-label="Màu chính hồ sơ"><i></i><span id="pm-color-one-label">#5865f2</span></button><button type="button" id="pm-color-two" class="pm-color-button" value="#29243b" disabled aria-label="Màu nhấn hồ sơ"><i></i><span id="pm-color-two-label">#29243b</span></button></div>
            <div class="pm-color-actions"><button id="pm-discord-colors" class="ghost small" type="button" title="Đặt lại về màu Discord hiện tại của bạn">Đặt lại màu</button><button id="pm-deco-colors" class="ghost small" type="button" title="Tự động chọn màu phù hợp với vật phẩm trang trí đã chọn">Phối theo trang trí</button></div>
            <p id="pm-nitro-note"></p>
          </div>
        </aside>
      </div>
      <footer class="pm-footer workspace-footer">
        <button id="pm-reset" class="ghost" type="button" disabled>Đặt lại</button>
        <button id="pm-save" class="ghost" type="button" disabled>Lưu làm mẫu cài sẵn</button>
        <span id="pm-action-note" class="pm-action-note" role="status">Các thay đổi chỉ hiển thị ở bản xem trước cho đến khi bạn áp dụng hồ sơ.</span>
        <div id="pm-selection-price" class="pm-selection-price" hidden><small>Giao diện đã chọn</small><div id="pm-selection-price-value"></div></div>
        <div class="pm-purchase-actions"><button id="pm-purchase" class="ghost" type="button" disabled>Mua</button><button id="pm-share-gif" class="ghost" type="button" disabled>Chia sẻ dạng GIF</button><button id="pm-equip" class="primary" type="button" disabled>Áp dụng</button></div>
      </footer>
    </section>
    <dialog id="pm-save-dialog" class="pm-child-dialog" aria-labelledby="pm-save-title"><form method="dialog" id="pm-save-form"><h2 id="pm-save-title">Lưu làm mẫu cài sẵn</h2><label for="pm-preset-name">Tên mẫu cài sẵn<input id="pm-preset-name" maxlength="60" required placeholder="Ánh trăng đêm" autocomplete="off"></label><label id="pm-overwrite-label" class="pm-check" hidden><input type="checkbox" id="pm-overwrite"> Cập nhật mẫu cài sẵn đang chọn</label><p class="dialog-lead">Các vật phẩm trang trí bạn chưa sở hữu có thể mua sau.</p><div class="dialog-actions"><button value="cancel" class="ghost" formnovalidate>Hủy</button><button value="save" class="primary">Lưu mẫu cài sẵn</button></div></form></dialog>
    <dialog id="pm-purchase-dialog" class="pm-child-dialog" aria-labelledby="pm-confirm-title"><h2 id="pm-confirm-title">Áp dụng hồ sơ</h2><div id="pm-target-group" class="pm-target-group" hidden><label id="pm-target-label">Nơi áp dụng</label><button id="pm-target-toggle" class="pm-target-toggle" type="button" aria-labelledby="pm-target-label pm-target-name" aria-haspopup="listbox" aria-expanded="false" aria-controls="pm-target-options"><span id="pm-target-icon" class="pm-target-icon"></span><span id="pm-target-name"></span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg></button><div id="pm-target-options" class="pm-target-options" hidden><input id="pm-target-search" type="search" placeholder="Tìm máy chủ" aria-label="Tìm máy chủ" autocomplete="off"><div id="pm-target-list" class="pm-target-list" role="listbox" aria-label="Mục tiêu hồ sơ"></div><p id="pm-target-empty" hidden>Không có máy chủ nào khớp với tìm kiếm của bạn.</p></div></div><p id="pm-target-note" class="dialog-lead" aria-live="polite"></p><div id="pm-purchase-lines"></div><div id="pm-purchase-total"></div><p id="pm-purchase-note" class="dialog-lead"></p><div class="dialog-actions"><button id="pm-cancel-purchase" class="ghost" type="button">Hủy</button><button id="pm-confirm-purchase" class="primary" type="button">Áp dụng hồ sơ</button></div></dialog>
    <dialog id="pm-share-dialog" class="pm-child-dialog pm-share-dialog" aria-labelledby="pm-share-title">
      <div class="pm-share-heading"><h2 id="pm-share-title">Chia sẻ dạng GIF</h2><button id="pm-share-options" class="ghost small" type="button" aria-expanded="false" aria-controls="pm-share-options-panel"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/><circle cx="8" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="10" cy="18" r="2"/></svg>Tùy chọn</button></div>
      <p id="pm-share-status" class="dialog-lead" role="status" aria-live="polite">Đang chuẩn bị hồ sơ của bạn…</p><progress id="pm-share-progress" aria-label="Đang chuẩn bị GIF hồ sơ"></progress>
      <section id="pm-share-options-panel" class="pm-share-options-panel" aria-label="Tùy chọn GIF" hidden><h3>Hiển thị trong GIF</h3>
        <label class="switch"><input type="checkbox" data-gif-option="status" checked><span class="track"></span><span>Trạng thái</span></label>
        <label class="switch"><input type="checkbox" data-gif-option="pronouns" checked><span class="track"></span><span>Đại từ</span></label>
        <label class="switch"><input type="checkbox" data-gif-option="tag" checked><span class="track"></span><span>Thẻ máy chủ</span></label>
        <label class="switch"><input type="checkbox" data-gif-option="badges" checked><span class="track"></span><span>Huy hiệu</span></label>
        <label class="switch"><input type="checkbox" data-gif-option="bio" checked><span class="track"></span><span>Tiểu sử</span></label>
        <label class="switch pm-share-watermark"><input type="checkbox" data-gif-option="watermark"><span class="track"></span><span>Hiển thị hình mờ</span></label>
        <p>Các tùy chọn này chỉ thay đổi GIF. Hồ sơ và mẫu cài sẵn của bạn sẽ giữ nguyên.</p><div class="dialog-actions"><button id="pm-share-options-cancel" class="ghost" type="button">Hủy</button><button id="pm-share-options-apply" class="primary" type="button">Áp dụng và tạo lại</button></div>
      </section>
      <div id="pm-share-preview" class="pm-share-preview" hidden><img id="pm-share-image" alt="GIF hồ sơ của bạn"></div><p id="pm-share-size" class="dialog-lead" hidden></p><div class="dialog-actions"><button id="pm-share-cancel" class="ghost" type="button">Hủy</button><button id="pm-share-copy" class="ghost" type="button" disabled>Sao chép liên kết</button><button id="pm-share-save" class="primary" type="button" disabled>Lưu GIF</button></div></dialog>`;
  template.content.append(Object.assign(document.createElement('dialog'), { id: 'pm-profile-info-dialog', className: 'pm-child-dialog' }));
  template.content.append(Object.assign(document.createElement('dialog'), { id: 'pm-media-dialog', className: 'pm-child-dialog pm-media-dialog' }));
  const pickerTemplate = document.createElement('template');
  pickerTemplate.innerHTML = `<dialog id="pm-color-dialog" class="pm-child-dialog pm-color-dialog" aria-labelledby="pm-color-title"><h2 id="pm-color-title">Màu hồ sơ</h2><div id="pm-color-sv" class="pm-color-sv" role="slider" tabindex="0" aria-label="Độ bão hòa và độ sáng" aria-valuemin="0" aria-valuemax="100"><i id="pm-color-handle"></i></div><label class="pm-hue-label" for="pm-color-hue">Sắc độ</label><input id="pm-color-hue" class="pm-color-hue" type="range" min="0" max="360" step="1" aria-label="Sắc độ"><div class="pm-hex-row"><span id="pm-color-sample"></span><label for="pm-color-hex">Hex<input id="pm-color-hex" type="text" maxlength="7" pattern="#[a-fA-F0-9]{6}" autocomplete="off" spellcheck="false"></label></div><div class="dialog-actions"><button id="pm-color-cancel" class="ghost" type="button">Hủy</button><button id="pm-color-apply" class="primary" type="button">Dùng màu này</button></div></dialog>`;
  template.content.append(pickerTemplate.content);
  document.body.append(template.content);
  const $ = id => document.getElementById('pm-' + id);
  const view = $('view');
  const query = selector => view.querySelector(selector);
  const queryAll = selector => view.querySelectorAll(selector);
  const TYPES = ['avatar', 'effect', 'nameplate', 'frame'];
  const Preferences = window.ProfileMakerPreferences;
  const Names = window.ProfileMakerNames;
  const Pricing = window.ProfileMakerPricing;
  const ShopColors = window.ProfileMakerShopColors;
  const state = { data: null, selection: null, tab: 'all', shopColors:[], groups: [], rendered: 0, variants: new Map(), ranks: new Map(), rankLoading: false, busy: false, presetId: null, quote: null, confirmation:null,confirmationRevision:0,gif:null,session: null, accountId: null, epoch: 0, priceCache:null, shopAllowed:false, openingPage:null, externalPurchase:false };
  async function invoke(name, ...args) {
    const session = state.session, epoch = state.epoch;
    if (!session) throw new Error('Hãy mở lại Trình tạo hồ sơ cho tài khoản này.');
    const result = await window.api.invoke('profileMaker:' + name, session, ...args);
    if (session !== state.session || epoch !== state.epoch) throw new Error('Phiên Trình tạo hồ sơ này đã đóng.');
    return result;
  }
  const api = { load: force => invoke('load', force === true), colors: () => invoke('colors'), popular: input => invoke('popular', input), savePreset: value => invoke('savePreset', value),
    deletePreset: id => invoke('deletePreset', id),targets:()=>invoke('targets'), quote: (value, mode,target=null) => invoke('quote', value, mode,target), commit: id => invoke('commit', id),shareGif:(value,options)=>invoke('shareGif',value,options),saveGif:id=>invoke('saveGif',id),copyGifLink:id=>invoke('copyGifLink',id),cancelGif:()=>invoke('cancelGif'),importImage:input=>invoke('importImage',input),image:id=>invoke('image',id),clipboardImage:()=>invoke('clipboardImage') };
  const defaultGifOptions=()=>({status:true,pronouns:true,tag:true,badges:true,bio:true,watermark:false});
  Object.assign(state,{gifOptions:defaultGifOptions(),gifSelection:null,gifRevision:0});
  const imageCache=new Map(),imageLoading=new Set();let previewEffect=null;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const el = (tag, cls, content) => { const n = document.createElement(tag); if (cls) n.className = cls; if (content !== undefined) n.textContent = content; return n; };
  const button = (label, cls, fn) => { const n = el('button', cls, label); n.type = 'button'; n.disabled = state.busy; n.addEventListener('click', fn); return n; };
  const fmt = number => Number(number).toLocaleString();
  const cash = value => { try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: value.currency }).format(value.amount / 10 ** value.exponent); } catch { return value.amount / 10 ** value.exponent + ' ' + value.currency.toUpperCase(); } };
  function orbPrice(amount, cls = '') { const n = el('span', 'pm-orb-price ' + cls); n.append(image('assets/orb-mono.svg'), el('span', '', fmt(amount))); n.setAttribute('aria-label', fmt(amount) + ' Orbs'); return n; }
  const itemFor = sku => state.data?.items.find(i => i.skuId === sku);
  const usable = item => !!(item?.owned || item?.equipped);
  const selectedItems = () => TYPES.map(t => itemFor(state.selection?.slots[t])).filter(Boolean);
  const missing = () => state.selection ? TYPES.map(t => state.selection.slots[t]).filter(Boolean).filter(s => !usable(itemFor(s))) : [];
  function message(text, error = false) { if(text)window.toast(text,error?'err':''); }
  function busy(value) {
    state.busy = value;
    for (const n of queryAll('button,input')) n.disabled = value;
    if (!value) { if (state.data) drawCatalogue(); updateActions(); }
    view.setAttribute('aria-busy', String(value));
    if(state.confirmation){$('target-toggle').disabled=value;for(const row of $('target-list').querySelectorAll('button'))row.disabled=value;$('confirm-purchase').disabled=value||!state.quote;}
    updateGifControls();
    if(state.accountId)document.dispatchEvent(new CustomEvent('orb:profile-work',{detail:{accountId:state.accountId,busy:value}}));
  }
  async function work(fn) {
    if (state.busy) return;
    const epoch = state.epoch;
    busy(true);
    try { await fn(); } catch (e) { if (epoch === state.epoch) message(e.message || 'Trình tạo hồ sơ không thể hoàn tất thao tác này.', true); }
    finally { if (epoch === state.epoch) busy(false); }
  }
  function requireResult(result) { if (!result?.ok) throw new Error(result?.error || 'Discord không xác nhận thao tác này.'); return result; }
  function accept(data, reset = false) {
    state.data = data;
    if (reset || !state.selection) { state.selection = initialSelection(data.profile); state.presetId = null; }
    $('preset-count').textContent = data.presets.length;
    $('workspace').hidden = false; $('loading').hidden = true;
    draw();
  }
  function initialSelection(p) {
    return { slots: { ...p.slots }, autoColors: false, autoColorsActive: false, colors: [...p.colors], bannerColor:p.accentColor??null,
      ...(typeof p.bio==='string'&&p.bio.length<=300?{bio:p.bio}:{}),...(typeof p.pronouns==='string'&&p.pronouns.length<=40?{pronouns:p.pronouns}:{}),
      ...(p.tagAvailable&&(p.tag===null||p.availableTags?.some(t=>t.guildId===p.tag))?{tag:p.tag}:{}),
      name:{text:p.globalName ?? null,...(p.nameStyle!==undefined?{style:structuredClone(p.nameStyle)}:{})},
      ...(p.badgeCatalog && p.badgeCapabilities?.enabled ? { badges: Preferences.currentBadges(p.badgeCatalog) } : {}), ...(p.status ? { status: p.status } : {}) };
  }
  function updateActions() {
    const ready = !!state.data && !state.busy;
    for(const field of queryAll('.pm-direct-edit')){field.setAttribute('aria-disabled',String(!ready));field.tabIndex=ready?0:-1;}
    for(const id of ['server-tag','plate-tag'])if(state.data&&!state.data.profile.tagAvailable){$(id).setAttribute('aria-disabled','true');$(id).tabIndex=-1;}
    const held = !!state.data?.pending?.length || !!state.data?.mutationPending || state.externalPurchase;
    $('open-discord-shop').disabled=state.busy||!state.shopAllowed||!!state.openingPage;
    $('open-discord-shop').textContent=state.openingPage==='shop'?'Đang mở…':'Mở Cửa hàng Discord';
    $('refresh').disabled = state.busy;
    $('status-button').disabled = !ready || !state.data?.profile.status;
    $('badges-button').disabled = !ready;
    $('save').disabled = !ready;
    $('reset').disabled = !ready;
    $('discord-colors').disabled = !ready;
    $('deco-colors').disabled = !ready || !selectedItems().some(i => i.type !== 'nameplate' && i.colors);
    $('color-one').disabled = $('color-two').disabled = !ready;
    updatePrice();const cashOnly=!!state.priceCache?.price?.needsCheckout,unavailable=!!state.priceCache?.error;
    $('purchase').disabled = !ready || held || !missing().length || cashOnly || unavailable;
    $('equip').disabled = !ready || held || cashOnly || unavailable;
    $('share-gif').disabled=!ready||unavailable;
    $('purchase').title=$('equip').title=cashOnly?'Các vật phẩm trang trí chỉ bán bằng tiền mặt phải được mua từ Cửa hàng Discord.':'';
    $('equip').textContent = ready && missing().length ? 'Mua và Áp dụng' : 'Áp dụng';
    query('.pm-footer').classList.toggle('has-cash-selection',cashOnly);
    $('action-note').textContent = cashOnly?'Các vật phẩm trang trí chỉ bán bằng tiền mặt phải được mua từ Cửa hàng Discord.':state.externalPurchase?'Một giao dịch mua khác cho tài khoản này đang được hoàn tất…':held ? 'Hãy làm mới để kiểm tra thao tác trước đó.' : 'Các thay đổi chỉ hiển thị ở bản xem trước cho đến khi bạn áp dụng hồ sơ.';
  }
  function updatePrice() {
    $('selection-price').hidden = !state.data || !state.selection;
    if (!state.data || !state.selection) return;
    const key=JSON.stringify([state.selection.slots,state.data.profile.hasNitro]);
    if(state.priceCache?.data===state.data&&state.priceCache.key===key)return;
    state.priceCache={data:state.data,key};const n=$('selection-price-value');n.replaceChildren();
    try{
      const p=Pricing.price(state.selection,state.data.items,state.data.profile);
      state.priceCache.price=p;
      if(p.totalCash)n.append(el('span','',cash(p.totalCash)));
      if(!p.totalCash||p.totalOrbs){if(p.totalCash)n.append(document.createTextNode(' + '));n.append(orbPrice(p.totalOrbs));}
      $('selection-price').title=p.savingsOrbs?'Tiết kiệm được '+fmt(p.savingsOrbs)+' Orbs nhờ gói combo':'Chi phí các vật phẩm chưa sở hữu trong giao diện này';
      $('selection-price').classList.remove('unavailable');
    }catch(e){state.priceCache.error=e.message;n.textContent='Không khả dụng';$('selection-price').title=e.message;$('selection-price').classList.add('unavailable');}
  }
  function clearTimers() { previewEffect?.stop(); previewEffect=null; }
  function image(src, alt = '') { const n = el('img'); n.src = src; n.alt = alt; n.draggable = false; n.addEventListener('error', () => { n.hidden = true; n.parentElement?.classList.add('asset-unavailable'); }, { once: true }); return n; }
  function drawEffects(item) {
    const key=item&&JSON.stringify([item.skuId,item.effects,item.staticUrl,item.reducedMotionUrl]);
    if(previewEffect?.key===key)return;
    clearTimers(); $('effects').replaceChildren();
    if(item)previewEffect={key,stop:window.ProfileMakerEffects.play($('effects'),item,{image,reducedMotion,introDelay:0,
      assetCache:tileAssets,assets:reducedMotion?null:tileAssets.prepare(item,{priority:true})})};
  }
  function frameLayers(item, stage, back, front, available) {
    stage.style.marginTop = '8px'; stage.style.marginBottom = '8px';
    stage.style.marginInline = '0';
    if (!item) { for(const root of [back,front]){root.replaceChildren();delete root.dataset.frame;}pruneBorders();return; }

    const scale = available / (item.innerWidth + 2 * item.overflowHorizontal);
    stage.style.marginInline = item.overflowHorizontal * scale + 'px';
    stage.style.marginTop = Math.max(8, item.overflowTop * scale + 4) + 'px';
    stage.style.marginBottom = Math.max(8, item.overflowBottom * scale + 4) + 'px';
    for(const [name,value]of Object.entries({width:item.innerWidth,x:item.overflowHorizontal,top:item.overflowTop,bottom:item.overflowBottom}))stage.style.setProperty('--frame-native-'+name,value);
    paintFrameLayers(item,back,front);
  }
  const borderObserver=new ResizeObserver(entries=>{for(const {target}of entries)fitBorder(target);});
  const borderNodes=new Set();
  function fitBorder(n){
    const first=n.firstElementChild;
    if(!n.isConnected||!first?.naturalWidth||!n.clientWidth)return;
    const height=n.clientWidth*first.naturalHeight/first.naturalWidth;
    const count=Math.max(1,Math.ceil(n.clientHeight/height)+1);
    while(n.children.length<count)n.append(image(first.src));
    while(n.children.length>count)n.lastElementChild.remove();
  }
  function pruneBorders(){for(const n of borderNodes)if(!n.isConnected){borderObserver.unobserve(n);borderNodes.delete(n);}}
  function paintFrameLayers(item,back,front){
    pruneBorders();
    const key=JSON.stringify([item.skuId,item.layers]);
    if(back.dataset.frame===key&&front.dataset.frame===key)return;
    const planes=[back,front].map(root=>{root.replaceChildren();root.dataset.frame=key;const plane=el('div','frame-plane');root.append(plane);return plane;});
    for (const layer of item.layers || []) {
      const root = planes[layer.order === 'back' ? 0 : 1];let n;
      if (layer.type === 'staple') n=image(layer.src);
      else if (layer.type === 'rail') { n=el('div'); n.style.backgroundImage=`url("${layer.src}")`; }
      else { n=el('div');const first=image(layer.src);first.addEventListener('load',()=>fitBorder(n),{once:true});n.append(first);borderNodes.add(n);borderObserver.observe(n); }
      n.className='frame-layer frame-'+layer.type+' '+layer.anchor+(layer.responsive?' responsive':'');n.dataset.layer=layer.id;root.append(n);
    }
  }
  function fitProfile() {
    if (!state.selection || view.hidden) return;
    const viewport = query('.pm-profile-viewport'), fit = query('.pm-profile-fit');
    const frame = itemFor(state.selection.slots.frame), width = 300 + (frame ? 2 * frame.overflowHorizontal * 300 / frame.innerWidth : 0);
    if (!width || !viewport.clientHeight) return;
    fit.style.width = width + 'px';
    frameLayers(itemFor(state.selection.slots.frame), query('.profile-stage'), $('frame-back'), $('frame-front'), width);
    const scale = Math.min(1, viewport.clientWidth / width, viewport.clientHeight / Math.max(1, fit.offsetHeight));
    fit.style.transform = `translate(-50%, -50%) scale(${scale})`;
  }
  function drawPreview() {
    const p = state.data.profile, s = state.selection;
    ['one', 'two'].forEach((word, i) => { $('color-' + word).value = s.colors[i]; $('color-' + word).style.setProperty('--swatch', s.colors[i]); $('color-' + word + '-label').textContent = s.colors[i]; $('color-' + word).disabled = state.busy; });
    $('profile').style.setProperty('--c1', s.colors[0]); $('profile').style.setProperty('--c2', s.colors[1]);
    const themed = s.autoColorsActive === true || p.customTheme === true;
    const theme = window.ProfileMakerColors.nativeTheme(s.colors[0], s.colors[1]);
    $('profile').classList.toggle('pm-native-themed', themed);
    $('profile').dataset.theme = theme.mode;
    for (const [name, value] of Object.entries(theme.css)) $('profile').style.setProperty(name, value);
    const avatarUrl=previewImage('avatar',p.avatarUrl);
    $('avatar').src = $('small-avatar').src = avatarUrl;
    const displayName=s.name?(s.name.text||p.username):p.displayName, nameStyle=s.name?.style===undefined?p.nameStyle:s.name.style;
    Names.render($('display-name'),displayName,nameStyle,{animate:!reducedMotion,background:theme.mode==='light'?'#ffffff':'#121214'});
    Names.render($('plate-name'),displayName,nameStyle,{animate:!reducedMotion});
    const selectedTag=s.tag===undefined?p.tag:s.tag,tag=p.availableTags?.find(t=>t.guildId===selectedTag)||(p.currentTag?.guildId===selectedTag?p.currentTag:null);
    for(const id of ['server-tag','plate-tag']){const node=$(id);node.replaceChildren();node.classList.toggle('pm-tag-empty',!tag);if(tag?.badgeUrl)node.append(image(tag.badgeUrl));node.append(el('span','',tag?.label||'Tag'));node.title=tag?'Chỉnh sửa thẻ máy chủ: '+tag.label:'Chọn thẻ máy chủ';node.setAttribute('aria-label',node.title);}
    $('username').textContent = p.username;
    for(const field of ['bio','pronouns']){const value=s[field]===undefined?p[field]:s[field];$(field).textContent=value||(field==='bio'?'Thêm tiểu sử':'Thêm đại từ');$(field).hidden=false;$(field).classList.toggle('pm-text-empty',!value);}
    $('custom-status').hidden = !p.customStatus?.text; $('custom-status').textContent = [p.customStatus?.emoji, p.customStatus?.text].filter(Boolean).join(' ');
    const shownBadges = p.badgeCatalog ? Preferences.visibleBadges(s.badges, p.badgeCatalog, p.badgeCapabilities.canReorder) : p.badges || [];
    $('badges').replaceChildren(); for (const b of shownBadges) if (b.iconUrl) { const icon = image(b.iconUrl, b.label); icon.title = b.label; $('badges').append(icon); }
    $('badges').hidden = !shownBadges.length;
    const presence = s.status || (['online', 'idle', 'dnd', 'offline', 'invisible'].includes(p.presence) ? p.presence : 'offline');
    const presenceLabel='Chỉnh sửa trạng thái: ' + { online: 'Trực tuyến', idle: 'Chờ', dnd: 'Không làm phiền', offline: 'Ngoại tuyến', invisible: 'Ẩn' }[presence];
    query('.profile-avatar .presence').title=presenceLabel;query('.profile-avatar .presence').setAttribute('aria-label',presenceLabel);
    queryAll('.presence').forEach(n => { n.dataset.status = presence; });
    const statusIcon=query('.pm-native-menu .pm-status-icon');statusIcon.dataset.status=presence;
    const glyph=document.createElementNS('http://www.w3.org/2000/svg','svg');glyph.setAttribute('viewBox','0 0 12 12');
    const path=document.createElementNS(glyph.namespaceURI,'path');path.setAttribute('fill-rule','evenodd');
    path.setAttribute('d',presence==='idle'?'M6 12A6 6 0 0 0 9.7 1.28 4.5 4.5 0 1 1 1.28 9.7 5.98 5.98 0 0 0 6 12Z':presence==='dnd'?'M6 0a6 6 0 1 0 0 12A6 6 0 0 0 6 0ZM3 5h6v2H3Z':['invisible','offline'].includes(presence)?'M6 0a6 6 0 1 0 0 12A6 6 0 0 0 6 0Zm0 3a3 3 0 1 1 0 6 3 3 0 0 1 0-6Z':'M6 0a6 6 0 1 0 0 12A6 6 0 0 0 6 0Z');glyph.append(path);statusIcon.replaceChildren(glyph);
    $('status-label').textContent={online:'Trực tuyến',idle:'Chờ',dnd:'Không làm phiền',offline:'Ngoại tuyến',invisible:'Ẩn'}[presence];
    const bannerUrl=previewImage('banner',p.bannerUrl);
    $('banner').style.backgroundImage = bannerUrl ? `url("${bannerUrl}")` : '';
    $('banner').style.backgroundColor = (s.bannerColor===undefined?p.accentColor:s.bannerColor) || s.colors[0];
    const avatar = itemFor(s.slots.avatar);
    $('decoration').hidden = !avatar; if (avatar) { const src=reducedMotion?avatar.staticUrl:avatar.animatedUrl;if($('decoration').getAttribute('src')!==src)$('decoration').src=src; }
    const plate = itemFor(s.slots.nameplate),plateSrc=plate&&(reducedMotion?plate.staticUrl:plate.animatedUrl),plateArt=$('nameplate-art');

    if(plateSrc){if(plateArt.firstElementChild?.getAttribute('src')!==plateSrc)plateArt.replaceChildren(image(plateSrc));}
    else if(plateArt.firstChild)plateArt.replaceChildren();
    $('nitro-note').textContent = p.hasNitro ? '' : 'Các tùy chọn cao cấp sẽ vẫn được lưu trong mẫu cài sẵn của bạn.';

    fitProfile();
    drawEffects(itemFor(s.slots.effect));
    requestAnimationFrame(fitProfile);
  }
  function chooseSlot(type, sku) { if (state.busy) return; if(type==='effect')clearTimers();state.selection.slots[type]=sku;state.presetId=null;draw(); }
  function choose(item) { chooseSlot(item?.type||state.tab, item?.skuId || null); }
  const tileAnimations = new Map();
  let tileAssets=window.ProfileMakerEffects.createAssetCache();
  const tileWarmers=new Map(),nearTiles=new Set();
  const tileWarmObserver=new IntersectionObserver(entries=>{
    for(const entry of entries){if(entry.isIntersecting){nearTiles.add(entry.target);if(document.visibilityState!=='hidden')void tileWarmers.get(entry.target)?.();}else nearTiles.delete(entry.target);}
  },{root:query('.pm-catalogue-scroll'),rootMargin:'120px'});
  function warmVisibleTiles(){if(document.visibilityState!=='hidden'&&!view.hidden)for(const n of nearTiles)void tileWarmers.get(n)?.();}
  document.addEventListener('visibilitychange',warmVisibleTiles);
  function stopTileAnimations() {
    for (const stop of tileAnimations.values()) stop(); tileAnimations.clear();
    for(const n of tileWarmers.keys())tileWarmObserver.unobserve(n);tileWarmers.clear();nearTiles.clear();tileAssets.cancelQueued();
  }
  function miniature(item) {
    const stage = el('div', 'pm-mini-stage'), back = el('div', 'frame-layers back'), front = el('div', 'frame-layers front');
    const profile = image('assets/discord-native/shop-profile.png'); profile.className = 'pm-native-shop-profile';
    stage.append(back, profile, front);
    if (item.type === 'frame') {
      const outer=el('div','pm-frame-miniature'),box=el('div','pm-frame-preview');
      for(const [name,value]of Object.entries({width:item.innerWidth,x:item.overflowHorizontal,top:item.overflowTop,bottom:item.overflowBottom}))outer.style.setProperty('--frame-native-'+name,value);
      paintFrameLayers(item,back,front);box.append(stage);outer.append(box);return outer;
    }
    else if (item.staticUrl) { const fx = image(item.staticUrl); fx.className = 'pm-mini-effect'; fx.loading = 'lazy'; stage.append(fx); }
    return stage;
  }
  function itemCard(group) {
    const type=group?.variants[0]?.type||state.tab;
    const item = group ? group.variants.find(i => i.skuId === state.selection.slots[type]) || group.variants.find(i => i.skuId === state.variants.get(group.id)) || group.variants[0] : null;
    const n = el('article', 'item'), select = button('', 'item-select', () => choose(item)); n.dataset.type = type;
    if (item) n.dataset.sku = item.skuId;
    const chosen = state.selection.slots[type] === (item?.skuId || null);
    n.classList.toggle('chosen', chosen); select.setAttribute('aria-pressed', String(chosen));
    const art = el('div', 'item-art'); if (item?.colors) art.style.setProperty('--tint', item.colors[0]);
    if (item?.staticUrl) {
      if (type === 'frame' || type === 'effect') art.append(miniature(item));
      else if (type === 'avatar') { art.append(image('assets/discord-native/shop-avatar.png')); const img = image(item.staticUrl); img.className = 'pm-tile-decoration'; img.loading = 'lazy'; art.append(img); }
      else {
        const rows=el('div','pm-shop-member-list');rows.setAttribute('aria-hidden','true');
        for(let i=0;i<5;i++){
          const plate=el('div','pm-tile-nameplate'+(i===2?' active':' faded'));plate.dataset.row=String(i);
          if(i===2){const img=image(item.staticUrl);img.className='pm-tile-plate-art';img.loading='lazy';plate.append(img);const avatar=image('assets/discord-native/shop-avatar.png');avatar.className='pm-shop-placeholder-avatar';plate.append(avatar);}
          else plate.append(el('i','pm-shop-placeholder-avatar'));
          plate.append(el('i','pm-shop-placeholder-name'));rows.append(plate);
        }
        art.append(rows);
      }
    } else {
      const none = el('span', 'none-art'); none.setAttribute('aria-hidden', 'true');
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('viewBox', '0 0 24 24');
      const outline = document.createElementNS(svg.namespaceURI, 'rect'); outline.setAttribute('x', '4'); outline.setAttribute('y', '4'); outline.setAttribute('width', '16'); outline.setAttribute('height', '16'); outline.setAttribute('rx', '5');
      const line = document.createElementNS(svg.namespaceURI, 'path'); line.setAttribute('d', 'M8 16 16 8'); svg.append(outline, line); none.append(svg); art.append(none);
    }
    const info = el('div', 'item-info');
    info.append(el('span', 'item-name', group?.name || item?.name || 'Không có'), el('span', 'item-category', item?.category || 'Gỡ vật phẩm trang trí này'));
    const price = item ? item.owned ? 'Đã sở hữu' : item.equipped ? 'Đang dùng' : item.orbs !== null ? fmt(item.orbs) + ' Orbs' : item.options.find(o => o.cash)?.cash ? cash(item.options.find(o => o.cash).cash) : 'Không khả dụng' : 'Không trang trí';
    info.append(item && !item.owned && !item.equipped && item.orbs !== null ? orbPrice(item.orbs, 'item-price') : el('span', 'item-price' + (item?.owned ? ' owned' : ''), price));
    if (chosen) n.append(el('span', 'selected-dot', '✓'));
    select.append(art, info); n.append(select); select.title = item ? [item.name, item.label, price].filter(Boolean).join(' · ') : 'Gỡ vật phẩm trang trí này';
    if (group?.variants.length > 1) {
      const swatches = el('div', 'pm-swatches'); swatches.setAttribute('role', 'group'); swatches.setAttribute('aria-label', 'Màu của ' + group.name);
      for (const variant of group.variants) {
        const swatch = button('', 'pm-swatch', () => { state.variants.set(group.id, variant.skuId); choose(variant); });
        swatch.style.setProperty('--swatch', variant.variantColor || variant.colors?.[0] || '#858696');
        swatch.classList.toggle('active', variant.skuId === item.skuId); swatch.setAttribute('aria-pressed', String(variant.skuId === item.skuId));
        swatch.setAttribute('aria-label', variant.variantLabel || variant.name); swatch.title = (variant.variantLabel || variant.name) + (variant.owned ? ' · Đã sở hữu' : '');
        swatches.append(swatch);
      }
      n.append(swatches);
    }
    if (item && !reducedMotion && (item.type==='effect'||item.animatedUrl)) {
      const cache=tileAssets;
      const warm=(priority=false)=>{
        if(!n.isConnected||view.hidden)return Promise.resolve(null);
        n.dataset.preview=cache.has(item)?'ready':'warming';
        const pending=cache.prepare(item,{priority});
        pending.then(()=>{if(n.isConnected)n.dataset.preview=cache.has(item)?'ready':'uncached';},e=>{if(n.isConnected&&e.name!=='AbortError')n.dataset.preview='unavailable';});
        return pending;
      };

      tileWarmers.set(n,()=>warm().catch(()=>{}));tileWarmObserver.observe(n);
      const staticArtwork=n.querySelector('.pm-tile-decoration,.pm-tile-plate-art');
      let stopEffect=null, playing=false, hover=false,focus=false,generation=0,animatedFrame=null,preparing=null;
      const stop = () => { playing=false;generation++;stopEffect?.();stopEffect=null;
        const img = n.querySelector('.pm-tile-decoration,.pm-tile-plate-art'); if (img&&img!==staticArtwork)img.replaceWith(staticArtwork); const thumb = n.querySelector('.pm-mini-effect'); if (thumb) thumb.hidden = false; };
      const release=()=>{stop();preparing?.abort();preparing=null;animatedFrame?.release();animatedFrame=null;};
      const start = () => {
        if (playing) return; playing = true;const current=++generation;
        const prepared=warm(true);
        const img=n.querySelector('.pm-tile-decoration,.pm-tile-plate-art');
        if(img&&item.animatedUrl){
          preparing=new AbortController();const signal=preparing.signal;
          void (async()=>{let frame;try{
            const assets=await prepared;if(!assets||!playing||current!==generation||!n.isConnected)return;
            frame=await cache.acquire(item.animatedUrl,assets.get(item.animatedUrl),{signal});const animated=frame.node;animated.className=img.className;animated.alt='';animated.draggable=false;
            if(!playing||current!==generation||!n.isConnected){frame.release();return;}
            img.replaceWith(animated);animatedFrame=frame;
          }catch(e){frame?.release();if(playing&&current===generation&&e.name!=='AbortError')n.dataset.preview='unavailable';}})();
          return;
        }
        const stage = n.querySelector('.pm-mini-stage'); if (!stage || item.type !== 'effect') return;
        const thumb = stage.querySelector('.pm-mini-effect'); if (thumb) thumb.hidden = true;
        const root=el('div','pm-tile-effects');stage.append(root);
        const end=window.ProfileMakerEffects.play(root,item,{image,className:'pm-tile-live-effect',introDelay:0,minVisibleRatio:0,assets:prepared,assetCache:cache});
        stopEffect=()=>{end();root.remove();if(thumb)thumb.hidden=false;};
      };
      const sync=()=>{if(hover||focus)start();else release();};
      n.addEventListener('mouseenter',()=>{hover=true;sync();});n.addEventListener('mouseleave',()=>{hover=false;sync();});
      select.addEventListener('focus',()=>{focus=true;sync();});select.addEventListener('blur',()=>{focus=false;sync();});
      tileAnimations.set(n,release);
    }
    return n;
  }
  function presetSelection(p){const s=structuredClone(p.selection);if(s.autoColors&&s.autoColorsActive!==false)s.colors=window.ProfileMakerColors.themeFor(s,state.data.items,state.data.profile.colors);s.autoColors=false;s.autoColorsActive=true;return s;}
  function selectPreset(p) {state.selection=presetSelection(p);state.presetId=p.id;draw();}
  function presetCard(p) {
    const n = el('article', 'preset-card'); n.classList.toggle('active', p.id === state.presetId);
    const art = el('div', 'preset-art'); art.style.setProperty('--p1', p.selection.colors[0]); art.style.setProperty('--p2', p.selection.colors[1]);
    for (const type of ['avatar', 'frame', 'effect']) { const i = itemFor(p.selection.slots[type]); if (i?.staticUrl) { const img = image(i.staticUrl); img.loading = 'lazy'; art.append(img); } }
    const info = el('div', 'preset-info'), list = TYPES.map(t => p.selection.slots[t]).filter(Boolean), unowned = list.filter(s => !usable(itemFor(s)));
    const unavailable = list.some(s => !itemFor(s) || (!usable(itemFor(s)) && !itemFor(s).available));
    let requiresCash=false;try{requiresCash=Pricing.price(p.selection,state.data.items,state.data.profile).needsCheckout;}catch{}
    info.append(el('h3', '', p.name), el('p', '', requiresCash ? 'Hãy mua các vật phẩm chỉ bán bằng tiền mặt tại Cửa hàng Discord.' : unavailable ? 'Một số vật phẩm hiện không khả dụng.' : unowned.length ? unowned.length + ' vật phẩm chưa sở hữu · mua khi sẵn sàng' : 'Sẵn sàng áp dụng'));
    const details = [p.selection.name ? 'Tên' : '', p.selection.badges ? 'Huy hiệu' : '', p.selection.status ? ({ online: 'Trực tuyến', idle: 'Chờ', dnd: 'Không làm phiền', invisible: 'Ẩn' }[p.selection.status]) : ''].filter(Boolean);
    if (details.length) info.append(el('small', 'pm-preset-settings', details.join(' · ')));
    const actions = el('div', 'preset-buttons'); actions.append(button('Xem trước', 'secondary', () => selectPreset(p)));
    const share=button('Chia sẻ dạng GIF','ghost pm-preset-share',()=>shareGif(presetSelection(p)));share.disabled=unavailable||state.busy;actions.append(share);
    const apply = button(unowned.length ? 'Mua và Áp dụng' : 'Áp dụng', 'primary apply', () => { selectPreset(p); prepare(unowned.length ? 'purchaseEquip' : 'equip'); }); apply.disabled = unavailable || requiresCash || state.busy || !!state.data.pending.length;if(requiresCash)apply.title='Các vật phẩm trang trí chỉ bán bằng tiền mặt phải được mua từ Cửa hàng Discord.';actions.append(apply);
    const del = button('×', 'delete', () => work(async () => { const r = requireResult(await api.deletePreset(p.id)); state.data.presets = r.presets; if (state.presetId === p.id) state.presetId = null; drawCatalogue(); $('preset-count').textContent = r.presets.length; message('Đã xóa mẫu cài sẵn.'); })); del.title = 'Xóa: ' + p.name; del.setAttribute('aria-label', 'Xóa mẫu cài sẵn: ' + p.name);
    actions.append(del); info.append(actions); n.append(art, info); return n;
  }
  function listingSummary(rank) {

    $('results-count').textContent='Phổ biến'+(rank?.skus.length?' · gồm '+fmt(rank.total)+' vật phẩm'+($('orb-only').checked?' · Chỉ Orbs':''):'');
    $('results-count').title='Cuộn để xem toàn bộ cửa hàng. '+(state.shopColors.length||$('search').value.trim()?'Các biến thể màu phù hợp được hiển thị riêng lẻ như trên Discord.':'Các biến thể màu được nhóm thành ô màu.')+($('orb-only').checked?' Tắt "Chỉ vật phẩm mua bằng Orbs" để bao gồm cả vật phẩm chỉ bán bằng tiền mặt.':'');
  }
  function appendItems() {
    if (!state.data || state.tab === 'presets') return;
    const rank = state.ranks.get(rankKey());
    if (state.rendered >= state.groups.length && rank?.hasMore && !rank.loading && !rank.error) { void loadPopular(); return; }
    const end = Math.min(state.rendered + 48, state.groups.length), fragment = document.createDocumentFragment();
    for (const group of state.groups.slice(state.rendered, end)) fragment.append(itemCard(group));
    $('catalogue').append(fragment); state.rendered = end; $('scroll-end').hidden = end >= state.groups.length && !rank?.hasMore;
  }
  const rankKey = () => JSON.stringify([state.tab, $('search').value.trim().toLowerCase(), $('orb-only').checked,state.shopColors]);
  function rankedGroups() {
    const result=ShopColors.listing(state.data.items,state.ranks.get(rankKey())?.skus||[],{type:state.tab,orbOnly:$('orb-only').checked,colors:state.shopColors,search:$('search').value});
    for(const group of result)if(!state.variants.has(group.id))state.variants.set(group.id,group.defaultSku);
    return result;
  }
  async function loadPopular() {
    if (!state.data || state.busy || state.rankLoading || state.tab === 'presets' || view.hidden) return;
    const key = rankKey(), epoch = state.epoch;
    let rank = state.ranks.get(key);
    if (!rank) { rank = { skus: [], offset: 0, total: 0, hasMore: true, loading: false, error: null }; state.ranks.set(key, rank); }
    if (!rank.hasMore || rank.loading || rank.error) return;
    rank.loading = true; state.rankLoading = true;
    try {
      const r = requireResult(await api.popular({ type: state.tab, offset: rank.offset, search: $('search').value.trim(), orbOnly: $('orb-only').checked,colors:[...state.shopColors] }));
      if (epoch !== state.epoch) return;
      if (!Array.isArray(r.skus) || r.offset !== rank.offset) throw new Error('Discord trả về thứ tự Phổ biến không được hỗ trợ.');
      const first = !rank.skus.length;
      rank.skus.push(...r.skus); rank.offset += 60; rank.total = r.total; rank.hasMore = r.hasMore; rank.loading = false;
      if (key !== rankKey()) return;
      if (first) drawCatalogue();
      else { state.groups = rankedGroups(); appendItems(); listingSummary(rank); }
    } catch (e) {
      if (epoch !== state.epoch) return;
      rank.loading = false; rank.error = e.message;
      if (key === rankKey()) { message('Không thể tải danh sách Phổ biến của Discord. ' + e.message, true); drawCatalogue(); $('scroll-end').hidden = true; }
    } finally {
      if (epoch === state.epoch) {
        state.rankLoading = false;
        const end = $('scroll-end'), scroll = query('.pm-catalogue-scroll');
        if (!view.hidden&&(key !== rankKey() || (!end.hidden && rank.hasMore && !rank.error && end.getBoundingClientRect().top <= scroll.getBoundingClientRect().bottom + 180))) queueMicrotask(() => loadPopular());
      }
    }
  }
  function drawCatalogue(resetScroll = false) {
    if (!state.data) return;
    const scroll = query('.pm-catalogue-scroll'), top = resetScroll ? 0 : scroll.scrollTop;
    const root = $('catalogue'); stopTileAnimations(); root.replaceChildren();
    const presets = state.tab === 'presets'; $('shop-filters').hidden = presets;
    if (presets) {
      for (const p of state.data.presets) root.append(presetCard(p));
      $('results-count').textContent = state.data.presets.length + ' giao diện đã lưu'; $('scroll-end').hidden = true;
      $('empty').hidden = state.data.presets.length > 0; $('empty-title').textContent = 'Chưa có hồ sơ nào'; $('empty-copy').textContent = 'Chọn các vật phẩm trang trí của bạn, sau đó nhấn Lưu làm mẫu cài sẵn.'; return;
    }
    const rank = state.ranks.get(rankKey());
    state.groups = rankedGroups();
    const previousLimit = resetScroll ? 48 : Math.max(48, state.rendered); state.rendered = 0;
    if(state.tab!=='all')root.append(itemCard(null)); do { appendItems(); } while (state.rendered < Math.min(previousLimit, state.groups.length));
    listingSummary(rank);
    $('empty').hidden = state.groups.length > 0; $('empty-title').textContent = !rank || rank.loading ? 'Đang tải vật phẩm phổ biến…' : rank.error ? 'Danh sách phổ biến không khả dụng' : 'Không tìm thấy vật phẩm trang trí phù hợp'; $('empty-copy').textContent = rank?.error || (!rank || rank.loading ? 'Sử dụng cùng thứ tự sắp xếp với Cửa hàng Discord.' : 'Hãy thử từ khóa khác hoặc tắt bộ lọc "Chỉ vật phẩm mua bằng Orbs".');
    scroll.scrollTop = top;
    if (!rank) queueMicrotask(() => loadPopular());
  }
  function draw() { drawPreview(); drawCatalogue(); updateActions(); }
  async function refresh(force = false) {
    if (force) { state.ranks.clear(); state.variants.clear(); }
    await work(async () => { const r = requireResult(await api.load(force)); accept(r); message(r.pending.length ? 'Một thao tác trước đó chưa được xác nhận. Lịch sử đã được giữ lại; sẽ không có giao dịch mua nào bị lặp lại.' : force ? 'Đã cập nhật Cửa hàng và trạng thái sở hữu.' : ''); });
  }
  function showConfirmation(q) {
    state.quote = q; $('purchase-lines').replaceChildren();
    const spends=q.totalOrbs>0||!!q.totalCash,setting=q.mode!=='purchase';
    $('confirm-title').textContent = q.needsCheckout ? 'Tiếp tục trên Discord' : setting?(spends?'Mua và Áp dụng':'Áp dụng hồ sơ'):'Mua vật phẩm trang trí';
    for (const line of q.lines) { const row = el('div', 'purchase-line'), name = el('span', '', line.name); if (line.bundle) name.append(el('small', '', 'Gói combo · gồm ' + line.grants.length + ' vật phẩm')); row.append(name, line.orbs === null ? el('span', '', cash(line.cash)) : orbPrice(line.orbs)); $('purchase-lines').append(row); }
    $('purchase-total').replaceChildren();$('purchase-total').hidden=q.mode==='equip'&&q.totalOrbs===0&&!q.totalCash; if (q.totalCash) $('purchase-total').append(el('span', '', cash(q.totalCash)));
    if (!q.totalCash || q.totalOrbs) { if (q.totalCash) $('purchase-total').append(document.createTextNode(' + ')); $('purchase-total').append(orbPrice(q.totalOrbs)); }
    if (q.savingsOrbs > 0) { const saving = el('small', 'pm-savings', 'Tiết kiệm gói combo: '); saving.append(orbPrice(q.savingsOrbs)); $('purchase-total').append(saving); }
    $('purchase-note').textContent = q.needsCheckout ? 'Hãy mua các vật phẩm này từ Cửa hàng Discord, sau đó quay lại đây, làm mới và áp dụng giao diện của bạn. Nút này không tiêu tốn Orbs hay tiền.' : setting&&!spends?'Các thiết lập hồ sơ bạn chọn sẽ được áp dụng khi bạn xác nhận.':'Thao tác này sẽ tiêu tốn Orbs thật. Các giao dịch mua trên Cửa hàng Discord là không thể hoàn tác.';
    $('confirm-purchase').textContent = q.needsCheckout ? 'Mở Cửa hàng Discord' : setting?(spends?'Mua và Áp dụng':'Áp dụng hồ sơ'):'Mua';$('confirm-purchase').disabled=false;renderTargets();if(!$('purchase-dialog').open)$('purchase-dialog').showModal();
  }
  async function applyQuote(q) { const r = await api.commit(q.id); if (r?.items) accept(r); if (!r?.ok) throw new Error(r?.error || 'Không thể xác nhận thao tác. Hãy làm mới trước khi thử lại.'); message(r.message || 'Hoàn tất.'); }
  function targetOptions(){return[{id:null,name:'Hồ sơ chính của tôi',iconUrl:state.data?.profile.avatarUrl},...(state.confirmation?.targets.servers||[])];}
  function targetIcon(option){const n=el('span','pm-target-icon'),initials=option.name.trim().split(/\s+/).slice(0,2).map(s=>[...s][0]).join('').toUpperCase();if(option.iconUrl){const img=image(option.iconUrl);img.addEventListener('error',()=>{n.textContent=initials;},{once:true});n.append(img);}else n.textContent=initials;return n;}
  function closeTargetOptions(){ $('target-options').hidden=true;$('target-toggle').setAttribute('aria-expanded','false'); }
  function renderTargets(){
    const c=state.confirmation,selected=targetOptions().find(o=>o.id===(c?.target??null))||targetOptions()[0];
    $('target-group').hidden=!c?.targets.canChooseServer||c.mode==='purchase';$('target-name').textContent=selected.name;$('target-icon').replaceChildren(...targetIcon(selected).childNodes);
    $('target-note').hidden=c?.mode==='purchase';$('target-note').textContent=c?.target?'Chỉ áp dụng cho máy chủ này. Trạng thái, huy hiệu và thẻ máy chủ toàn tài khoản sẽ không thay đổi.':'Thao tác này sẽ cập nhật hồ sơ Discord chính của bạn.';
    const search=$('target-search').value.trim().toLocaleLowerCase();$('target-list').replaceChildren();
    for(const option of targetOptions().filter(o=>!search||o.name.toLocaleLowerCase().includes(search))){
      const b=button('','pm-target-option',()=>{if(state.busy)return;closeTargetOptions();chooseTarget(option.id);});b.disabled=state.busy;b.setAttribute('role','option');b.setAttribute('aria-selected',String(option.id===selected.id));b.tabIndex=option.id===selected.id?0:-1;b.dataset.guildId=option.id||'';
      b.append(targetIcon(option),el('span','pm-target-option-name',option.name),el('span','pm-target-check',option.id===selected.id?'✓':''));$('target-list').append(b);
    }
    $('target-empty').hidden=$('target-list').children.length>0;
  }
  async function chooseTarget(id){
    const c=state.confirmation;if(!c)return;const revision=++state.confirmationRevision;c.target=id;state.quote=null;$('confirm-purchase').disabled=true;renderTargets();
    await work(async()=>{const r=requireResult(await api.quote(c.selection,c.mode,id));if(state.confirmation!==c||state.confirmationRevision!==revision||view.hidden)return;showConfirmation(r.quote);});
  }
  async function prepare(mode) {
    if(state.externalPurchase||state.busy)return;
    try{if(Pricing.price(state.selection,state.data.items,state.data.profile).needsCheckout)return message('Các vật phẩm trang trí chỉ bán bằng tiền mặt phải được mua từ Cửa hàng Discord.',true);}catch(e){return message(e.message,true);}
    const selection=structuredClone(state.selection),revision=++state.confirmationRevision;
    await work(async()=>{
      const targets=mode==='purchase'?{canChooseServer:false,servers:[]}:requireResult(await api.targets());
      const r=requireResult(await api.quote(selection,mode,null));if(view.hidden||state.confirmationRevision!==revision)return;
      state.confirmation={selection,mode,targets,target:null};$('target-search').value='';closeTargetOptions();showConfirmation(r.quote);
    });
  }
  async function shareGif(value=state.selection){
    if(state.busy||!state.data)return;state.gifSelection=structuredClone(value);state.gifOptions=defaultGifOptions();$('share-options-panel').hidden=true;$('share-options').setAttribute('aria-expanded','false');
    if(!$('share-dialog').open)$('share-dialog').showModal();await generateGif();
  }
  function updateGifControls(){
    const editing=!$('share-options-panel').hidden,ready=!!state.gif&&!state.busy&&!editing;
    $('share-save').disabled=!ready;$('share-copy').hidden=true;$('share-copy').disabled=true;
    $('share-options').disabled=state.busy||!state.gifSelection;
    $('share-options-apply').disabled=state.busy;$('share-options-cancel').disabled=state.busy;

    $('share-cancel').disabled=false;
  }
  async function generateGif(){
    if(state.busy||!state.gifSelection)return;const chosen=structuredClone(state.gifSelection),options={...state.gifOptions},epoch=state.epoch,revision=++state.gifRevision;
    state.gif=null;$('share-image').removeAttribute('src');$('share-preview').hidden=true;$('share-size').hidden=true;
    $('share-cancel').textContent='Hủy';$('share-progress').hidden=false;$('share-progress').removeAttribute('value');$('share-status').textContent='Đang chuẩn bị hồ sơ của bạn…';updateGifControls();
    await work(async()=>{
      try{
        const result=requireResult(await api.shareGif(chosen,options));if(state.epoch!==epoch||state.gifRevision!==revision||!$('share-dialog').open)return;
        state.gif=result.gif;$('share-image').src=result.gif.dataUrl;$('share-preview').hidden=false;$('share-progress').hidden=true;
        $('share-status').textContent='GIF đã sẵn sàng. Nhấn nút Lưu GIF để lưu về máy tính của bạn.';
        const size=result.gif.bytes<1024*1024?fmt(Math.ceil(result.gif.bytes/1024))+' KB':(result.gif.bytes/1024/1024).toFixed(1)+' MB';$('share-size').textContent=result.gif.width+' × '+result.gif.height+' px · '+size;$('share-size').hidden=false;$('share-save').disabled=false;$('share-cancel').textContent='Đóng';
      }catch(error){if(state.epoch===epoch&&state.gifRevision===revision&&$('share-dialog').open){$('share-progress').hidden=true;$('share-status').textContent=error.message||'Không thể tạo GIF. Hồ sơ của bạn không bị thay đổi.';$('share-cancel').textContent='Đóng';}}
    });
  }
  function closeGif(){state.gif=null;state.gifSelection=null;state.gifRevision++;$('share-image').removeAttribute('src');$('share-options-panel').hidden=true;void api.cancelGif().catch(()=>{});updateGifControls();}
  function closeGifOptions(){const open=$('share-dialog').open;$('share-options-panel').hidden=true;$('share-options').setAttribute('aria-expanded','false');$('share-preview').hidden=!state.gif;$('share-size').hidden=!state.gif;updateGifControls();if(open)$('share-options').focus();}
  $('share-options').addEventListener('click',()=>{if(state.busy)return;if(!$('share-options-panel').hidden)return closeGifOptions();for(const n of $('share-options-panel').querySelectorAll('[data-gif-option]'))n.checked=state.gifOptions[n.dataset.gifOption];$('share-options-panel').hidden=false;$('share-options').setAttribute('aria-expanded','true');$('share-preview').hidden=true;$('share-size').hidden=true;updateGifControls();$('share-options-panel').querySelector('[data-gif-option]').focus();});
  $('share-options-cancel').addEventListener('click',closeGifOptions);
  $('share-options-apply').addEventListener('click',async()=>{if(state.busy)return;state.gifOptions=Object.fromEntries([...$('share-options-panel').querySelectorAll('[data-gif-option]')].map(n=>[n.dataset.gifOption,n.checked]));closeGifOptions();await generateGif();});
  $('share-gif').addEventListener('click',()=>shareGif());
  $('share-cancel').addEventListener('click',()=>{closeGif();$('share-dialog').close();});
  $('share-dialog').addEventListener('cancel',event=>{if(!$('share-options-panel').hidden){event.preventDefault();closeGifOptions();}else closeGif();});
  $('share-copy').addEventListener('click',()=>{if(!state.gif||state.busy)return;const id=state.gif.id;work(async()=>{const result=requireResult(await api.copyGifLink(id));if(result.copied)message('Đã sao chép liên kết GIF.');});});
  $('share-save').addEventListener('click',()=>{if(!state.gif||state.busy)return;const id=state.gif.id;$('share-save').disabled=true;work(async()=>{try{const result=requireResult(await api.saveGif(id));if(result.saved)message('Đã lưu GIF hồ sơ.');}finally{if(state.gif?.id===id)$('share-save').disabled=false;}});});
  window.api.onIpc?.(data=>{
    if(data?.type!=='profile-gif-progress'||data.session!==state.session||!$('share-dialog').open)return;
    const text={artwork:'Đang tải hình ảnh hồ sơ…',setup:'Đang chuẩn bị hồ sơ…',render:'Đang kết xuất hồ sơ…',encode:'Đang tạo GIF…',upload:'Đang lưu GIF lên Discord…',done:'Đang hoàn tất GIF…'};
    $('share-status').textContent=text[data.stage]||'Đang chuẩn bị hồ sơ của bạn…';if(Number.isFinite(data.progress)){$('share-progress').max=1;$('share-progress').value=Math.max(0,Math.min(1,data.progress));}
  });
  for (const tab of queryAll('[data-tab]')) tab.addEventListener('click', () => {
    if (!state.data || state.busy) return; state.tab = tab.dataset.tab; state.rendered = 0;
    for (const t of queryAll('[data-tab]')) { t.classList.toggle('active', t === tab); t.setAttribute('aria-selected', String(t === tab)); t.tabIndex = t === tab ? 0 : -1; }
    $('catalogue').setAttribute('aria-labelledby', tab.id); drawCatalogue(true);
  });
  $('refresh').addEventListener('click', () => refresh(true));
  let searchTimer;
  function drawShopColors(){for(const n of $('shop-colors').children){const selected=state.shopColors.includes(n.dataset.color);n.setAttribute('aria-pressed',String(selected));n.classList.toggle('active',selected);}}
  for(const color of ShopColors.palette){
    const n=button('', 'pm-shop-color',()=>{
      if(state.busy)return;clearTimeout(searchTimer);
      state.shopColors=ShopColors.normalize(state.shopColors.includes(color.id)?state.shopColors.filter(id=>id!==color.id):[...state.shopColors,color.id]);
      drawShopColors();drawCatalogue(true);
    });
    n.dataset.color=color.id;n.style.setProperty('--shop-swatch',color.color);n.style.setProperty('--shop-check',color.checkColor);
    n.title=color.label;n.setAttribute('aria-label',color.label);n.setAttribute('aria-pressed','false');
    n.innerHTML='<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 8 3 3 7-7"/></svg>';$('shop-colors').append(n);
  }
  $('search').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => drawCatalogue(true), 250); });
  $('orb-only').addEventListener('change', () => drawCatalogue(true));
  const catalogueScroll = query('.pm-catalogue-scroll');
  const moreObserver = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting) && !state.busy) appendItems(); }, { root: catalogueScroll, rootMargin: '160px' });
  moreObserver.observe($('scroll-end'));
  catalogueScroll.addEventListener('scroll', () => { if (!state.busy && catalogueScroll.scrollHeight - catalogueScroll.scrollTop - catalogueScroll.clientHeight < 200) appendItems(); }, { passive: true });
  $('reset').addEventListener('click', () => { state.selection = initialSelection(state.data.profile); state.presetId = null; draw(); });
  $('discord-colors').addEventListener('click', () => work(async () => {
    const r = requireResult(await api.colors());
    const colors=r.colors||r.defaultColors||state.data.profile.colors;
    state.data.profile.colors = [...colors]; state.data.profile.customTheme = r.customTheme; state.data.profile.hasNitro = r.hasNitro;
    state.selection.colors = [...colors]; state.selection.autoColors=false;state.selection.autoColorsActive=false;state.presetId=null;
    drawPreview(); message('Đã đặt lại màu. Các vật phẩm trang trí của bạn vẫn được giữ nguyên.');
  }));
  $('deco-colors').addEventListener('click',()=>{if(!state.selection||state.busy)return;state.selection.colors=window.ProfileMakerColors.themeFor(state.selection,state.data.items,state.data.profile.colors);state.selection.autoColors=false;state.selection.autoColorsActive=true;state.presetId=null;drawPreview();});
  let colorEdit = null;
  function drawColorPicker() {
    const c = colorEdit, value = window.ProfileMakerColors.fromHsv(c.hsv); c.value = value;
    $('color-sv').style.setProperty('--hue', c.hsv.h);
    $('color-handle').style.left = c.hsv.s * 100 + '%'; $('color-handle').style.top = (1 - c.hsv.v) * 100 + '%';
    $('color-sv').setAttribute('aria-valuenow', Math.round(c.hsv.v * 100));
    $('color-sv').setAttribute('aria-valuetext', `Độ bão hòa ${Math.round(c.hsv.s * 100)}%, độ sáng ${Math.round(c.hsv.v * 100)}%`);
    $('color-hue').value = c.hsv.h; $('color-hex').value = value; $('color-hex').setCustomValidity(''); $('color-sample').style.background = value;
    c.update(value);
  }
  function finishColorPicker(apply) {
    const c = colorEdit; colorEdit = null;
    const current=c && c.epoch === state.epoch && state.selection;
    if (current) { if (!apply&&c.cancel)c.cancel();else c.update(apply ? c.value : c.old); if (apply&&c.markPreset!==false) state.presetId = null; }
    if ($('color-dialog').open) $('color-dialog').close();
    if(current&&apply)c.applied?.();
  }
  ['one', 'two'].forEach((word, index) => $('color-' + word).addEventListener('click', () => {
    if (!state.selection || state.busy) return;
    const old=state.selection.colors[index],active=state.selection.autoColorsActive;colorEdit={old,value:old,hsv:window.ProfileMakerColors.toHsv(old),epoch:state.epoch,cancel:()=>{state.selection.colors[index]=old;state.selection.autoColorsActive=active;drawPreview();},update:value=>{state.selection.colors[index]=value;state.selection.autoColors=false;state.selection.autoColorsActive=true;drawPreview();}};
    $('color-title').textContent = index ? 'Màu nhấn hồ sơ' : 'Màu chính hồ sơ'; drawColorPicker(); $('color-dialog').showModal();
  }));
  $('color-hue').addEventListener('input', () => { if (colorEdit) { colorEdit.hsv.h = Number($('color-hue').value); drawColorPicker(); } });
  $('color-hex').addEventListener('input', () => {
    if (!colorEdit) return; const value = $('color-hex').value;
    if (/^#[\da-f]{6}$/i.test(value)) { colorEdit.hsv = window.ProfileMakerColors.toHsv(value); drawColorPicker(); }
  });
  $('color-apply').addEventListener('click', () => { if (!/^#[\da-f]{6}$/i.test($('color-hex').value)) { $('color-hex').setCustomValidity('Hãy nhập mã màu hợp lệ, ví dụ #5865f2.'); $('color-hex').reportValidity(); return; } finishColorPicker(true); });
  $('color-cancel').addEventListener('click', () => finishColorPicker(false));
  $('color-dialog').addEventListener('cancel', e => { e.preventDefault(); finishColorPicker(false); });
  const sv = $('color-sv');
  function moveColor(e) { if (!colorEdit) return; const r = sv.getBoundingClientRect(); colorEdit.hsv.s = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); colorEdit.hsv.v = 1 - Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)); drawColorPicker(); }
  sv.addEventListener('pointerdown', e => { if (e.button !== 0) return; e.preventDefault(); sv.focus(); try { sv.setPointerCapture(e.pointerId); } catch {} moveColor(e); });
  sv.addEventListener('pointermove', e => { if (e.buttons === 1 && sv.hasPointerCapture(e.pointerId)) moveColor(e); });
  sv.addEventListener('keydown', e => { if (!colorEdit || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return; e.preventDefault(); const step = e.shiftKey ? .1 : .01; const c = colorEdit.hsv; if (e.key === 'ArrowLeft') c.s = Math.max(0, c.s - step); if (e.key === 'ArrowRight') c.s = Math.min(1, c.s + step); if (e.key === 'ArrowUp') c.v = Math.min(1, c.v + step); if (e.key === 'ArrowDown') c.v = Math.max(0, c.v - step); drawColorPicker(); });
  $('purchase').addEventListener('click', () => prepare('purchase'));
  function profileInfo(badges) {
    if (state.busy || !state.data) return;
    const d = $('profile-info-dialog'), p = state.data.profile; d.classList.remove('pm-name-dialog'); d.replaceChildren(el('h2', '', badges ? 'Huy hiệu hồ sơ' : 'Trạng thái hồ sơ')); d.setAttribute('aria-label', badges ? 'Huy hiệu hồ sơ' : 'Trạng thái hồ sơ');
    const actions = el('div', 'dialog-actions'); actions.append(button('Hủy', 'ghost', () => d.close()));
    if (badges) {
      if (!p.badgeCatalog || !p.badgeCapabilities.enabled) { d.append(el('p', 'dialog-lead', 'Không thể chỉnh sửa huy hiệu trong phiên Discord này. Hãy cập nhật Discord rồi làm mới.')); }
      else {
        const draft=structuredClone(state.selection.badges||Preferences.currentBadges(p.badgeCatalog)),list=el('div','pm-badge-list'),live=el('span','pm-sr-only');
        live.setAttribute('role','status');list.setAttribute('role','list');let dragged=null;
        const help=el('p','dialog-lead','Kéo để sắp xếp lại, bật/tắt để hiển thị hoặc ẩn. Hiển thị tối đa sáu huy hiệu.'+(p.hasNitro?'':' Nếu yêu cầu Nitro, thứ tự tùy chỉnh vẫn được lưu trong mẫu cài sẵn.'));help.id='pm-badge-drag-help';d.append(help,list,live);
        const clearDrop=()=>{for(const n of list.children)delete n.dataset.drop;};
        const move=(source,target,after=false)=>{const order=Preferences.resolveBadges(draft,p.badgeCatalog).order;draft.order=Preferences.reorder(order,source,target,after);render();live.textContent='Đã chuyển huy hiệu đến vị trí '+(draft.order.indexOf(source)+1)+' trên '+draft.order.length;};
        const render = () => {
          const target = Preferences.resolveBadges(draft, p.badgeCatalog), byId = new Map(p.badgeCatalog.map(b => [b.id, b])); list.replaceChildren();
          const all = [...p.badgeCatalog.filter(b => b.fixed), ...target.order.map(id => byId.get(id))];
          for (const b of all) {
            const row=el('div','pm-badge-detail'),identity=el('div','pm-badge-identity'),label=el('label','switch pm-badge-visibility'),check=el('input');row.dataset.badgeId=b.id;row.setAttribute('role','listitem');
            check.type='checkbox';check.setAttribute('role','switch');check.checked=!target.hidden.includes(b.id);check.disabled=!b.canHide;
            check.setAttribute('aria-label','Hiển thị huy hiệu '+b.label);check.addEventListener('change',()=>{draft.hidden=check.checked?draft.hidden.filter(id=>id!==b.id):[...draft.hidden,b.id];row.classList.toggle('pm-badge-hidden',!check.checked);});
            if(b.iconUrl)identity.append(image(b.iconUrl));identity.append(el('span','',b.label));label.append(check,el('span','track'));
            if (!b.canHide) row.title = 'Discord luôn hiển thị huy hiệu này.';
            row.classList.toggle('pm-badge-hidden',!check.checked);
            if(!b.fixed){
              const grip=button('⠿','ghost pm-badge-grip',()=>{});grip.setAttribute('aria-label','Sắp xếp lại huy hiệu '+b.label);grip.setAttribute('aria-describedby','pm-badge-drag-help');grip.title='Kéo để sắp xếp · Có thể dùng phím mũi tên';row.draggable=true;
              row.append(grip);
              row.addEventListener('dragstart',e=>{if(e.target.closest?.('.pm-badge-visibility')){e.preventDefault();return;}dragged=b.id;e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('application/x-orbfarmer-badge',String(b.id));row.classList.add('dragging');});
              row.addEventListener('dragover',e=>{if(dragged===null||dragged===b.id)return;e.preventDefault();e.dataTransfer.dropEffect='move';clearDrop();row.dataset.drop=e.clientY>=row.getBoundingClientRect().top+row.offsetHeight/2?'after':'before';const bounds=list.getBoundingClientRect();if(e.clientY<bounds.top+24)list.scrollTop-=12;else if(e.clientY>bounds.bottom-24)list.scrollTop+=12;});
              row.addEventListener('drop',e=>{if(dragged===null||e.dataTransfer.getData('application/x-orbfarmer-badge')!==String(dragged))return;e.preventDefault();const source=dragged,after=e.clientY>=row.getBoundingClientRect().top+row.offsetHeight/2;dragged=null;clearDrop();move(source,b.id,after);});
              row.addEventListener('dragend',()=>{dragged=null;row.classList.remove('dragging');clearDrop();});
              grip.addEventListener('keydown',e=>{if(!['ArrowUp','ArrowDown'].includes(e.key))return;e.preventDefault();const order=Preferences.resolveBadges(draft,p.badgeCatalog).order,index=order.indexOf(b.id),delta=e.key==='ArrowUp'?-1:1;if(!order[index+delta])return;move(b.id,order[index+delta],delta>0);list.querySelector('[data-badge-id="'+b.id+'"] .pm-badge-grip')?.focus();});
            }else row.append(el('span','pm-badge-fixed'));
            row.append(identity,label);
            list.append(row);
          }
          if (!all.length) list.append(el('p', 'dialog-lead', 'Chưa có huy hiệu nào.'));
        }; render();
        actions.append(button('Dùng huy hiệu này', 'primary', () => { state.selection.badges = draft; state.presetId = null; d.close(); drawPreview(); }));
      }
    } else if (!p.status) d.append(el('p', 'dialog-lead', 'Không thể chỉnh sửa trạng thái trong phiên Discord này.'));
    else {
      d.append(el('p', 'dialog-lead', 'Chọn trạng thái cho giao diện này. Nhấn Áp dụng để cập nhật trạng thái lên hồ sơ chính; lưu mẫu cài sẵn để dùng sau.'));
      const list = el('div', 'pm-status-options'); let chosen = state.selection.status || p.status;
      for (const value of Preferences.statuses) {
        const choice = button('', 'pm-status-option', () => { chosen = value; for (const n of list.children) { const active = n.dataset.status === chosen; n.classList.toggle('active', active); n.setAttribute('aria-checked', String(active)); } }); choice.dataset.status = value;
        const icon = el('i', 'presence'); icon.dataset.status = value; choice.append(icon, el('span', '', { online: 'Trực tuyến', idle: 'Chờ', dnd: 'Không làm phiền', invisible: 'Ẩn' }[value])); choice.setAttribute('role', 'radio'); choice.setAttribute('aria-checked', String(chosen === value)); choice.classList.toggle('active', chosen === value); list.append(choice);
      }
      list.setAttribute('role', 'radiogroup'); list.setAttribute('aria-label', 'Trạng thái Discord'); d.append(list);
      actions.append(button('Dùng trạng thái này', 'primary', () => { state.selection.status = chosen; state.presetId = null; d.close(); drawPreview(); }));
    }
    d.append(actions); d.showModal();
  }
  function editName() {
    if (state.busy||!state.data) return;
    const d=$('profile-info-dialog'),p=state.data.profile,current=state.selection.name||{text:p.globalName??null,style:p.nameStyle};
    let choice=structuredClone(current.style||{fontId:11,effectId:1,colors:[]}),styleTouched=false,picker=null;
    d.classList.add('pm-name-dialog'); d.setAttribute('aria-label','Tên hồ sơ'); d.replaceChildren(el('h2','','Tên hồ sơ'));
    const preview=el('div','pm-name-editor-preview'),nameLabel=el('label','pm-name-input-label','Tên hiển thị'),input=el('input');
    input.id='pm-name-input';input.maxLength=32;input.value=current.text||'';input.placeholder=p.username;input.autocomplete='off';nameLabel.append(input);
    d.append(preview,nameLabel,el('p','dialog-lead pm-name-hint','Để trống để sử dụng tên người dùng của bạn.'));
    const fields=el('div','pm-name-style-fields'),font=button('','pm-name-selector',()=>togglePicker('font')),effect=button('','pm-name-selector',()=>togglePicker('effect'));
    font.id='pm-name-font';effect.id='pm-name-effect';fields.append(font,effect);d.append(fields);
    const choices=el('div','pm-name-choices');choices.id='pm-name-choices';choices.hidden=true;choices.setAttribute('role','listbox');d.append(choices);
    const colors=el('div','pm-name-colors');d.append(colors);
    const note=el('p','dialog-lead pm-name-hint',p.hasNitro?'Các thay đổi chỉ hiển thị ở bản xem trước cho đến khi bạn nhấn Áp dụng.':'Kiểu Nitro vẫn được lưu trong mẫu cài sẵn ngay cả khi Discord không lưu được cho tài khoản này.');d.append(note);
    function togglePicker(type){picker=picker===type?null:type;render();if(picker)choices.querySelector('[aria-selected=true]')?.focus();}
    function paintSelector(control,type){
      const isFont=type==='font',selected=isFont?Names.fonts.find(f=>f.id===choice.fontId):Names.effects.find(f=>f.id===(choice.effectId===6?2:choice.effectId));
      control.replaceChildren();control.value=String(isFont?choice.fontId:choice.effectId);control.setAttribute('aria-label',type==='font'?'Chọn phông chữ':'Chọn hiệu ứng');control.setAttribute('aria-haspopup','listbox');control.setAttribute('aria-expanded',String(picker===type));control.setAttribute('aria-controls',choices.id);
      const labels=el('span','pm-name-selector-labels');labels.append(el('small','',isFont?'Phông chữ':'Hiệu ứng'),el('strong','',selected?.label||'Mặc định'));
      const sample=el('span','pm-name-selector-preview');Names.render(sample,'Gg',isFont?{fontId:choice.fontId,effectId:1,colors:[]}:choice,{animate:!reducedMotion});control.append(labels,sample,el('span','pm-name-selector-chevron','⌄'));
    }
    function paintChoices(){
      choices.replaceChildren();choices.hidden=!picker;if(!picker)return;const isFont=picker==='font';choices.dataset.type=picker;choices.setAttribute('aria-label',isFont?'Chọn một phông chữ':'Chọn một hiệu ứng');
      for(const item of isFont?Names.fonts:Names.effects){
        const selected=(isFont?choice.fontId:(choice.effectId===6?2:choice.effectId))===item.id;
        const card=button('','pm-name-choice',()=>{
          if(isFont)choice.fontId=item.id;else{choice.effectId=item.id;if(choice.colors.length!==item.count)choice.colors=Names.defaults(item.id);}
          styleTouched=true;picker=null;render();(isFont?font:effect).focus();
        });card.setAttribute('role','option');card.setAttribute('aria-selected',String(selected));card.setAttribute('aria-label',item.label);card.dataset.choiceId=item.id;
        const art=el('span','pm-name-choice-preview');Names.render(art,'Gg',isFont?{fontId:item.id,effectId:1,colors:[]}:{fontId:11,effectId:item.id,colors:Names.defaults(item.id)},{animate:false});card.append(art,el('span','pm-name-choice-label',item.label));
        if(!isFont&&!reducedMotion){const start=()=>art.querySelector('.container_dfb989')?.classList.add('animated_dfb989','loop_dfb989'),stop=()=>art.querySelector('.container_dfb989')?.classList.remove('animated_dfb989','loop_dfb989');card.addEventListener('mouseenter',start);card.addEventListener('mouseleave',stop);card.addEventListener('focus',start);card.addEventListener('blur',stop);}
        choices.append(card);
      }
    }
    choices.addEventListener('keydown',e=>{
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation();const previous=picker;picker=null;render();(previous==='font'?font:effect).focus();return;}
      if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(e.key))return;e.preventDefault();const cards=[...choices.children],current=cards.indexOf(document.activeElement),step=e.key==='ArrowUp'?-3:e.key==='ArrowDown'?3:e.key==='ArrowLeft'?-1:1;cards[e.key==='Home'?0:e.key==='End'?cards.length-1:Math.max(0,Math.min(cards.length-1,current+step))]?.focus();
    });
    const render=()=>{
      colors.replaceChildren();paintSelector(font,'font');paintSelector(effect,'effect');paintChoices();
      Names.render(preview,input.value.trim()||p.username,choice,{animate:!reducedMotion});
      const count=Names.effects.find(e=>e.id===choice.effectId)?.count||2;
      const palette=choice.colors.length?choice.colors:Names.defaults(choice.effectId);
      for(let i=0;i<count;i++){
        const b=button('', 'pm-color-button',()=>{
          const old=palette[i],before=[...choice.colors],touched=styleTouched;picker=null;colorEdit={old,value:old,hsv:window.ProfileMakerColors.toHsv(old),epoch:state.epoch,markPreset:false,cancel:()=>{choice.colors=before;styleTouched=touched;render();},update:value=>{if(!choice.colors.length)choice.colors=[...palette];choice.colors[i]=value;styleTouched=true;render();}};
          $('color-title').textContent='Màu tên '+(i+1);drawColorPicker();$('color-dialog').showModal();
        });b.style.setProperty('--swatch',palette[i]);b.setAttribute('aria-label','Màu tên '+(i+1));b.append(el('i'),el('span','',palette[i]));colors.append(b);
      }
      if(choice.effectId===1)colors.append(button('Màu mặc định','ghost small',()=>{choice.colors=[];styleTouched=true;render();}));
    };
    input.addEventListener('input',()=>{input.setCustomValidity('');render();});
    const reset=button('Đặt lại kiểu','ghost small',()=>{choice={fontId:11,effectId:1,colors:[]};picker=null;styleTouched=true;render();});reset.classList.add('pm-name-reset-style');d.insertBefore(reset,note);
    const actions=el('div','dialog-actions');actions.append(button('Hủy','ghost',()=>d.close()),button('Dùng tên này','primary',()=>{
      const plain=choice.fontId===11&&choice.effectId===1&&choice.colors.length===0;
      try{state.selection.name=Names.name({text:input.value.trim()||null,...(current.style===undefined&&!styleTouched?{}:{style:plain?null:choice})});state.presetId=null;d.close();draw();}
      catch(e){input.setCustomValidity(e.message);input.reportValidity();}
    }));d.append(actions);render();d.showModal();
  }
  function previewImage(kind,current){
    const ref=state.selection.images?.[kind];if(ref===undefined)return current;
    if(ref===null)return kind==='banner'?null:`https://cdn.discordapp.com/embed/avatars/${Number((BigInt(state.data.profile.id)>>22n)%6n)}.png`;
    if(imageCache.has(ref))return imageCache.get(ref);
    if(!imageLoading.has(ref)){
      imageLoading.add(ref);const epoch=state.epoch;
      api.image(ref).then(requireResult).then(r=>{if(epoch!==state.epoch)return;cacheImage(r.image);if(state.selection?.images?.[kind]===ref)drawPreview();}).catch(e=>{if(epoch===state.epoch)message(e.message,true);}).finally(()=>{if(epoch===state.epoch)imageLoading.delete(ref);});
    }
    return current;
  }
  function cacheImage(img){if(imageCache.size>=6)imageCache.delete(imageCache.keys().next().value);imageCache.set(img.assetId,img.dataUrl);}
  function editTag(){
    if(!state.data.profile.tagAvailable)return message('Thẻ máy chủ Discord không khả dụng. Hãy làm mới và thử lại.',true);
    const d=$('profile-info-dialog');d.classList.remove('pm-name-dialog');d.setAttribute('aria-label','Thẻ máy chủ');d.replaceChildren(el('h2','','Thẻ máy chủ'),el('p','dialog-lead','Chọn một trong các thẻ máy chủ khả dụng của bạn.'));
    const search=el('input','pm-tag-search');search.type='search';search.placeholder='Tìm trong thẻ của bạn';search.setAttribute('aria-label','Tìm thẻ máy chủ');
    const list=el('div','pm-tag-list');list.setAttribute('role','radiogroup');list.setAttribute('aria-label','Thẻ máy chủ');
    let chosen=state.selection.tag===undefined?state.data.profile.tag:state.selection.tag;
    const render=()=>{list.replaceChildren();const tags=[{guildId:null,label:'Không có thẻ',serverName:'Ẩn thẻ máy chủ của bạn'},...(state.data.profile.availableTags||[])];
      for(const tag of tags.filter(t=>[t.label,t.serverName].join(' ').toLowerCase().includes(search.value.toLowerCase()))){
        const b=button('','pm-tag-option',()=>{chosen=tag.guildId;render();});b.setAttribute('role','radio');b.setAttribute('aria-checked',String(chosen===tag.guildId));
        const chip=el('span','pm-server-tag');if(tag.badgeUrl)chip.append(image(tag.badgeUrl));chip.append(el('span','',tag.label));b.append(chip,el('span','pm-tag-server-name',tag.serverName));list.append(b);
      }if(!list.childElementCount)list.append(el('p','dialog-lead','Không có thẻ phù hợp.'));
    };search.addEventListener('input',render);const actions=el('div','dialog-actions');actions.append(button('Hủy','ghost',()=>d.close()),button('Dùng thẻ này','primary',()=>{state.selection.tag=chosen;state.presetId=null;d.close();drawPreview();}));d.append(search,list,actions);render();d.showModal();
  }
  function editText(field){
    const bio=field==='bio',label=bio?'Tiểu sử':'Đại từ',p=state.data.profile,limit=bio?Math.max(p.textLimits?.bio||190,p.bio?.length>190?300:190):40;
    const d=$('profile-info-dialog');d.classList.remove('pm-name-dialog');d.setAttribute('aria-label',label);d.replaceChildren(el('h2','',label));
    const input=el(bio?'textarea':'input','pm-text-input');input.id='pm-'+field+'-input';input.maxLength=Math.min(bio?300:40,limit);input.value=state.selection[field]===undefined?p[field]||'':state.selection[field];input.placeholder=bio?'Viết tiểu sử ngắn':'Thêm đại từ của bạn';input.setAttribute('aria-label',label);if(bio)input.rows=5;else input.type='text';
    const count=el('p','pm-text-count');count.id='pm-text-count';input.setAttribute('aria-describedby',count.id);
    const update=()=>{count.textContent=input.value.length+' / '+input.maxLength;input.setCustomValidity('');};input.addEventListener('input',update);
    const actions=el('div','dialog-actions');actions.append(button('Hủy','ghost',()=>d.close()),button(bio?'Dùng tiểu sử này':'Dùng đại từ này','primary',()=>{
      const value=input.value,invalid=bio?/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u:/[\u0000-\u001f\u007f]/u;
      if(value.length>input.maxLength||invalid.test(value)){input.setCustomValidity('Tối đa '+input.maxLength+' ký tự hợp lệ.');input.reportValidity();return;}
      state.selection[field]=value;state.presetId=null;d.close();drawPreview();
    }));d.append(input,count,actions);update();d.showModal();input.focus();input.setSelectionRange(input.value.length,input.value.length);
  }
  function editImage(kind,initialFile){
    const epoch=state.epoch,d=$('media-dialog');let source=null,info=null,zoom=1,cx=0,cy=0,processing=false,revision=0;
    const label=kind==='avatar'?'Avatar':'Ảnh bìa',ratio=kind==='avatar'?1:17/6;
    d.replaceChildren(el('h2','',label),el('p','dialog-lead','PNG, JPG hoặc GIF · tự động điều chỉnh kích thước'));
    const upload=el('input');upload.type='file';upload.accept='image/png,image/jpeg,image/gif';upload.hidden=true;upload.id='pm-image-file';
    const viewport=el('div','pm-crop-viewport '+(kind==='avatar'?'pm-crop-avatar':'pm-crop-banner'));viewport.id='pm-crop-viewport';viewport.style.aspectRatio=String(ratio);viewport.tabIndex=0;viewport.setAttribute('role','img');viewport.setAttribute('aria-label','Cắt ảnh. Kéo hoặc dùng phím mũi tên để điều chỉnh vị trí.');
    const img=el('img');img.alt='Xem trước vùng cắt';img.draggable=false;viewport.append(img);viewport.hidden=true;
    const tools=el('div','pm-crop-tools');tools.hidden=true;
    const range=el('input');range.id='pm-image-zoom';range.type='range';range.min='1';range.max='4';range.step='.01';range.value='1';range.setAttribute('aria-label','Thu phóng ảnh');
    tools.append(el('span','','Thu phóng'),range,button('Đặt lại vùng cắt','ghost small',()=>{zoom=1;cx=info.width/2;cy=info.height/2;range.value='1';render();}));
    const error=el('p','pm-field-error');error.hidden=true;error.setAttribute('role','alert');
    const note=el('p','dialog-lead pm-crop-note',kind==='banner'?'Kéo ảnh để chọn vùng hiển thị. Ảnh động GIF được giữ nguyên. Ảnh bìa yêu cầu Nitro; màu đơn thì không.':'Kéo để căn khung ảnh. Áp dụng avatar động yêu cầu Nitro.');
    const choose=button('Tải lên','primary',()=>upload.click());choose.id='pm-upload-image';
    const paste=button('Dán','ghost',()=>{void pasteImage();});paste.id='pm-paste-image';
    const sourceActions=el('div','pm-media-source-actions');
    const restore=button('Về mặc định','ghost',()=>{if(processing)return;if(state.selection.images)delete state.selection.images[kind];if(kind==='banner')state.selection.bannerColor=state.data.profile.accentColor??null;state.presetId=null;d.close();drawPreview();});restore.id='pm-current-image';
    const remove=button('Gỡ bỏ','danger',()=>{if(processing)return;state.selection.images={...state.selection.images,[kind]:null};state.presetId=null;d.close();drawPreview();});remove.id='pm-remove-image';
    sourceActions.append(choose,paste,restore,remove);
    const bannerColorRow=el('div','pm-banner-color-row');bannerColorRow.hidden=kind!=='banner';
    const bannerColorButton=button('','ghost pm-banner-color-button',()=>{
      if(processing)return;
      const old=state.selection.bannerColor,value=old??state.data.profile.accentColor??state.selection.colors[0];
      colorEdit={old:value,value,hsv:window.ProfileMakerColors.toHsv(value),epoch:state.epoch,
        cancel:()=>{if(old===undefined)delete state.selection.bannerColor;else state.selection.bannerColor=old;drawPreview();},
        update:next=>{state.selection.bannerColor=next;drawPreview();},applied:()=>d.close()};
      $('color-title').textContent='Màu ảnh bìa';drawColorPicker();$('color-dialog').showModal();
    });bannerColorButton.id='pm-banner-color-select';bannerColorButton.setAttribute('aria-label','Chọn màu ảnh bìa');
    const bannerSwatch=el('i',''),bannerHex=el('span','',state.selection.bannerColor??state.data.profile.accentColor??state.selection.colors[0]);bannerSwatch.style.backgroundColor=bannerHex.textContent;bannerColorButton.append(bannerSwatch,bannerHex);
    const bannerColorLabel=el('div','');bannerColorLabel.append(el('span','','Màu ảnh bìa'),el('small','','Được dùng khi không có ảnh bìa.'));bannerColorRow.append(bannerColorLabel,bannerColorButton);
    const dropZone=el('div','pm-image-dropzone','Thả ảnh vào đây hoặc nhấn Ctrl + V để dán');dropZone.id='pm-image-dropzone';
    const actions=el('div','dialog-actions'),cancel=button('Hủy','ghost',()=>{if(!processing)d.close();});
    const use=button(kind==='avatar'?'Dùng avatar này':'Dùng ảnh bìa này','primary',()=>work(async()=>{
      if(!source||!info||epoch!==state.epoch)return;processing=true;for(const control of d.querySelectorAll('button,input'))control.disabled=true;use.textContent='Đang xử lý ảnh…';
      try{const r=requireResult(await api.importImage({kind,dataUrl:source,crop:rect(),sourceSize:info}));if(epoch!==state.epoch)return;cacheImage(r.image);state.selection.images={...state.selection.images,[kind]:r.image.assetId};state.presetId=null;d.close();drawPreview();message(label+' đã được cập nhật trong bản xem trước.');}
      catch(e){if(epoch===state.epoch){error.textContent=e.message;error.hidden=false;}}
      finally{processing=false;if(epoch===state.epoch){for(const control of d.querySelectorAll('button,input'))control.disabled=false;use.textContent=kind==='avatar'?'Dùng avatar này':'Dùng ảnh bìa này';}}
    }));use.id='pm-use-image';use.disabled=true;actions.append(cancel,use);
    function rect(){const base=Math.max(viewport.clientWidth/info.width,viewport.clientHeight/info.height),scale=base*zoom,w=Math.min(info.width,viewport.clientWidth/scale),h=Math.min(info.height,viewport.clientHeight/scale);cx=Math.max(w/2,Math.min(info.width-w/2,cx));cy=Math.max(h/2,Math.min(info.height-h/2,cy));return{x:Math.min(info.width-w,Math.max(0,cx-w/2)),y:Math.min(info.height-h,Math.max(0,cy-h/2)),width:w,height:h};}
    function render(){if(!info)return;const r=rect(),scale=viewport.clientWidth/r.width;img.style.width=info.width*scale+'px';img.style.height=info.height*scale+'px';img.style.left=-r.x*scale+'px';img.style.top=-r.y*scale+'px';viewport.dataset.crop=JSON.stringify(r);}
    const alive=()=>epoch===state.epoch&&d.open&&d.querySelector('#pm-image-file')===upload;
    async function candidate(read){const rev=++revision;source=null;info=null;use.disabled=true;error.hidden=true;
      try{const url=await read();if(!alive()||rev!==revision)return;
        const probe=new Image();await new Promise((resolve,reject)=>{probe.onload=resolve;probe.onerror=()=>reject(Error('Không thể mở ảnh này.'));probe.src=url;});
        if(!alive()||rev!==revision)return;
        source=url;info={width:probe.naturalWidth,height:probe.naturalHeight};
        if(url.startsWith('data:image/jpeg;')){

          const scale=Math.min(1,8192/Math.max(info.width,info.height),Math.sqrt(32000000/(info.width*info.height))),canvas=document.createElement('canvas');
          canvas.width=Math.max(1,Math.round(info.width*scale));canvas.height=Math.max(1,Math.round(info.height*scale));
          canvas.getContext('2d').drawImage(probe,0,0,canvas.width,canvas.height);source=canvas.toDataURL('image/jpeg',.96);info={width:canvas.width,height:canvas.height};
        }
        img.src=source;zoom=1;range.value='1';cx=info.width/2;cy=info.height/2;viewport.hidden=tools.hidden=false;use.disabled=false;render();
      }catch(e){if(alive()&&rev===revision){error.textContent=e.message;error.hidden=false;viewport.hidden=tools.hidden=true;}}
    }
    async function fileImage(file){if(!file||processing)return;await candidate(async()=>{
      if(!['image/png','image/jpeg','image/gif'].includes(file.type))throw Error('Vui lòng chọn ảnh định dạng PNG, JPG hoặc GIF.');
      return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('Không thể đọc tệp này.'));reader.readAsDataURL(file);});
    });}
    async function pasteImage(){if(processing)return;await candidate(async()=>requireResult(await api.clipboardImage()).image.dataUrl);}
    upload.addEventListener('change',()=>{void fileImage(upload.files?.[0]);});
    d.ondragover=e=>{if(processing||!hasFiles(e))return;e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect='copy';dropZone.classList.add('is-drag-over');};
    d.ondragleave=e=>{if(!d.contains(e.relatedTarget))dropZone.classList.remove('is-drag-over');};
    d.ondrop=e=>{e.preventDefault();e.stopPropagation();dropZone.classList.remove('is-drag-over');if(processing)return;if(!hasFiles(e)){error.textContent='Hãy thả một tệp ảnh hoặc sao chép ảnh rồi nhấn nút Dán.';error.hidden=false;return;}const files=[...e.dataTransfer.files];if(files.length!==1){error.textContent='Chỉ thả một ảnh PNG, JPG hoặc GIF duy nhất.';error.hidden=false;return;}void fileImage(files[0]);};
    d.onpaste=e=>{if(processing)return;const files=[...(e.clipboardData?.files||[])];e.preventDefault();e.stopPropagation();if(files.length)void fileImage(files[0]);else void pasteImage();};
    range.addEventListener('input',()=>{zoom=Number(range.value);render();});let drag;
    viewport.addEventListener('pointerdown',e=>{if(!info||processing)return;e.preventDefault();drag={x:e.clientX,y:e.clientY,cx,cy,scale:viewport.clientWidth/rect().width};viewport.setPointerCapture(e.pointerId);});
    viewport.addEventListener('pointermove',e=>{if(!drag)return;cx=drag.cx-(e.clientX-drag.x)/drag.scale;cy=drag.cy-(e.clientY-drag.y)/drag.scale;render();});
    for(const type of ['pointerup','pointercancel','lostpointercapture'])viewport.addEventListener(type,()=>drag=null);
    viewport.addEventListener('keydown',e=>{if(!info||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;e.preventDefault();const step=(e.shiftKey?30:5)*rect().width/viewport.clientWidth;cx+=e.key==='ArrowLeft'?-step:e.key==='ArrowRight'?step:0;cy+=e.key==='ArrowUp'?-step:e.key==='ArrowDown'?step:0;render();});
    d.oncancel=e=>{if(processing)e.preventDefault();};d.append(upload,sourceActions,bannerColorRow,dropZone,viewport,tools,note,error,actions);d.showModal();if(initialFile)void fileImage(initialFile);
  }
  function hasFiles(event){return [...(event.dataTransfer?.types||[])].includes('Files')||event.dataTransfer?.files?.length>0;}
  function directEditor(target,edit){
    target.setAttribute('role','button');target.tabIndex=0;
    const activate=event=>{event?.stopPropagation();if(state.data&&!state.busy&&target.getAttribute('aria-disabled')!=='true')edit();};
    target.addEventListener('click',activate);
    target.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();activate(event);}});
  }
  directEditor(query('.profile-avatar .presence'),()=>profileInfo(false));
  directEditor(query('.pm-badges-editor'),()=>profileInfo(true));
  $('status-button').addEventListener('click',()=>{if(state.data&&!state.busy)profileInfo(false);});
  $('badges-button').addEventListener('click',()=>{if(state.data&&!state.busy)profileInfo(true);});
  directEditor($('plate-name'),editName);
  directEditor($('display-name'),editName);
  directEditor($('bio'),()=>editText('bio'));directEditor($('pronouns'),()=>editText('pronouns'));
  directEditor($('server-tag'),editTag);directEditor($('plate-tag'),editTag);
  const pencil='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 5 5 5M4 20l4-1 12-12a2 2 0 0 0-5-5L3 14l-1 7Z"/></svg>';
  for(const id of ['avatar-edit','banner']){
    const target=$(id),kind=id==='banner'?'banner':'avatar',icon=el('span','pm-photo-pencil');icon.innerHTML=pencil;target.append(icon);directEditor(target,()=>editImage(kind));
    target.addEventListener('dragover',e=>{if(!hasFiles(e))return;e.preventDefault();e.stopPropagation();if(state.data&&!state.busy){e.dataTransfer.dropEffect='copy';target.classList.add('pm-file-drag');}});
    target.addEventListener('dragleave',e=>{if(!target.contains(e.relatedTarget))target.classList.remove('pm-file-drag');});
    target.addEventListener('drop',e=>{e.preventDefault();e.stopPropagation();target.classList.remove('pm-file-drag');if(!state.data||state.busy)return;if(!hasFiles(e))return message('Hãy thả một tệp ảnh hoặc sao chép ảnh rồi nhấn nút Dán.',true);const files=[...e.dataTransfer.files];if(files.length!==1)return message('Chỉ thả một ảnh PNG, JPG hoặc GIF duy nhất.',true);editImage(kind,files[0]);});
  }

  for(const type of ['dragover','drop'])document.addEventListener(type,e=>{if(hasFiles(e)||[...(e.dataTransfer?.types||[])].includes('text/uri-list'))e.preventDefault();});
  for(const type of ['drop','dragend'])document.addEventListener(type,()=>{for(const id of ['avatar-edit','banner'])$(id).classList.remove('pm-file-drag');},true);
  $('equip').addEventListener('click', () => prepare(missing().length ? 'purchaseEquip' : 'equip'));
  $('save').addEventListener('click', () => { const selected = state.data.presets.find(p => p.id === state.presetId); $('preset-name').value = selected?.name || ''; $('overwrite-label').hidden = !selected; $('overwrite').checked = !!selected; $('save-dialog').showModal(); $('preset-name').focus(); });
  $('save-form').addEventListener('submit', e => {
    if (e.submitter?.value !== 'save') return; e.preventDefault(); if (!$('preset-name').reportValidity()) return; $('save-dialog').close();
    work(async () => { const r = requireResult(await api.savePreset({ name: $('preset-name').value, id: $('overwrite').checked ? state.presetId : undefined, selection: structuredClone(state.selection) })); state.data.presets = r.presets; state.presetId = r.preset.id; $('preset-count').textContent = r.presets.length; drawCatalogue(); message('Đã lưu hồ sơ.'); });
  });
  function cancelConfirmation(){state.quote=null;state.confirmation=null;state.confirmationRevision++;closeTargetOptions();}
  $('cancel-purchase').addEventListener('click', () => {cancelConfirmation();$('purchase-dialog').close();});
  $('purchase-dialog').addEventListener('cancel', e => {if(!$('target-options').hidden){e.preventDefault();closeTargetOptions();$('target-toggle').focus();}else cancelConfirmation();});
  $('confirm-purchase').addEventListener('click', () => {if(state.busy)return;const q=state.quote;cancelConfirmation();$('purchase-dialog').close();if(q)work(()=>applyQuote(q));});
  $('target-toggle').addEventListener('click',()=>{if(state.busy)return;const open=$('target-options').hidden;$('target-options').hidden=!open;$('target-toggle').setAttribute('aria-expanded',String(open));if(open){renderTargets();$('target-search').focus();}});
  $('target-search').addEventListener('input',renderTargets);
  $('target-options').addEventListener('keydown',e=>{const rows=[...$('target-list').querySelectorAll('[role=option]')],i=rows.indexOf(document.activeElement);if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)&&rows.length){e.preventDefault();rows[e.key==='Home'?0:e.key==='End'?rows.length-1:e.key==='ArrowDown'?(i+1)%rows.length:i<0?rows.length-1:(i+rows.length-1)%rows.length].focus();}});
  window.addEventListener('beforeunload', () => { clearTimers(); stopTileAnimations(); tileAssets.dispose();tileWarmObserver.disconnect();document.removeEventListener('visibilitychange',warmVisibleTiles);moreObserver.disconnect(); });
  const previewObserver = new ResizeObserver(() => requestAnimationFrame(fitProfile));
  previewObserver.observe(query('.pm-profile-viewport')); previewObserver.observe(query('.pm-profile-fit'));
  query('.pm-tabs').addEventListener('keydown', e => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const tabs = [...queryAll('[data-tab]')], current = tabs.indexOf(document.activeElement);
    if (current < 0) return; e.preventDefault();
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (current + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    tabs[next].click(); tabs[next].focus();
  });
  function hide() {view.hidden=true;cancelConfirmation();if($('purchase-dialog').open)$('purchase-dialog').close();if($('share-dialog').open){closeGif();$('share-dialog').close();}clearTimers();stopTileAnimations();tileAssets.cancelPending();}
  function park() { hide();document.body.append(view); }
  function close() {
    const session = state.session,accountId=state.accountId; state.epoch++; state.session = null; state.accountId = null;
    state.data = null; state.selection = null; state.busy = false; state.quote = null;state.gif=null;$('share-image').removeAttribute('src');state.priceCache=null;clearTimers();stopTileAnimations();
    tileAssets.dispose();tileAssets=window.ProfileMakerEffects.createAssetCache();
    state.groups = []; state.rendered = 0; state.variants.clear(); state.ranks.clear(); state.rankLoading = false; clearTimeout(searchTimer);
    cancelConfirmation();imageCache.clear();imageLoading.clear();pruneBorders();colorEdit = null; for (const child of [$('save-dialog'), $('purchase-dialog'), $('share-dialog'),$('profile-info-dialog'), $('color-dialog'),$('media-dialog')]) if (child.open) child.close();
    state.shopAllowed=false;state.openingPage=null;state.externalPurchase=false;updateActions();park();
    if(accountId)document.dispatchEvent(new CustomEvent('orb:profile-work',{detail:{accountId,busy:false}}));
    if (session) window.api.invoke('profileMaker:close', session).catch(() => {});
  }
  function setShopState(accountId,allowed,opening) {
    if(state.accountId!==accountId)return;state.shopAllowed=allowed===true;state.openingPage=opening;updateActions();
  }
  function setPurchaseState(accountId,pending) { if(state.accountId!==accountId)return;state.externalPurchase=pending===true;updateActions(); }
  $('open-discord-shop').addEventListener('click',()=>{
    if(view.hidden||!state.accountId||!state.shopAllowed||state.openingPage)return;
    document.dispatchEvent(new CustomEvent('orb:open-discord-shop',{detail:{accountId:state.accountId}}));
  });
  async function open(accountId,host) {
    if(!(host instanceof HTMLElement)||host.dataset.accountId!==accountId)return{ok:false,error:'Vui lòng chọn tab Trình tạo hồ sơ của tài khoản này trước.'};
    if(state.accountId===accountId&&(state.session||state.busy)){
      host.append(view);view.hidden=false;if(state.selection)drawPreview();if(state.data)drawCatalogue();return{ok:true};
    }
    close();host.append(view);view.hidden=false;
    const epoch = ++state.epoch; state.accountId = accountId; state.data = null; state.selection = null; state.presetId = null;
    state.session = null; state.busy = false; state.rendered = 0; state.groups = []; state.variants.clear(); state.ranks.clear(); state.rankLoading = false;
    $('search').value = ''; $('orb-only').checked = true;state.shopColors=[];drawShopColors();state.priceCache=null;$('selection-price').hidden=true;
    $('workspace').hidden = true; $('loading').hidden = false; $('preset-count').textContent = '0';
    for (const tab of queryAll('[data-tab]')) { const active = tab.dataset.tab === state.tab; tab.classList.toggle('active', active); tab.setAttribute('aria-selected', String(active)); tab.tabIndex = active ? 0 : -1; }
    $('catalogue').setAttribute('aria-labelledby', 'pm-tab-'+state.tab);
    message(''); busy(true);
    try {
      const result = requireResult(await window.api.invoke('profileMaker:open', accountId));
      if (epoch !== state.epoch) { window.api.invoke('profileMaker:close', result.session).catch(() => {}); return { ok: true }; }
      state.session = result.session; busy(false); await refresh();
    } catch (e) { if (epoch === state.epoch) { $('loading').hidden = true; busy(false); message(e.message, true); } }
    return { ok: true };
  }
  window.ProfileMaker = Object.freeze({ open,hide,park,close,setShopState,setPurchaseState,get preloadType(){return state.tab==='presets'?'all':state.tab;},get accountId(){return state.accountId;},get busyAccountId(){return state.busy?state.accountId:null;} });
})();
