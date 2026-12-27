'use strict';
(function (root, factory) {
  const C = typeof module === 'object' && module.exports ? require('./profileMakerColors') : root.ProfileMakerColors;
  const api = factory(C);
  if (typeof module === 'object' && module.exports) module.exports = api; else root.ProfileMakerNames = api;
})(typeof globalThis === 'object' ? globalThis : this, function (C) {

  const fonts = Object.freeze([
    { id: 11, label: 'gg sans', cls: '' }, { id: 12, label: 'Tempo', cls: 'zillaSlab__89a31' },
    { id: 3, label: 'Sakura', cls: 'cherryBomb__89a31' }, { id: 4, label: 'Jellybean', cls: 'chicle__89a31' },
    { id: 6, label: 'Modern', cls: 'museoModerno__89a31' }, { id: 7, label: 'Medieval', cls: 'neoCastel__89a31' },
    { id: 8, label: '8Bit', cls: 'pixelify__89a31' }, { id: 10, label: 'Vampyre', cls: 'sinistre__89a31' },
    { id: 13, label: 'Monkey Bars', cls: 'playpenSans__89a31' }, { id: 14, label: 'Mainframe', cls: 'orbitron__89a31' },
    { id: 15, label: 'Headbang', cls: 'newRocker__89a31' }, { id: 16, label: 'Journal', cls: 'kalam__89a31' }
  ]);
  const effects = Object.freeze([{id:1,label:'Đơn sắc',cls:'solid_dfb989',count:1},{id:2,label:'Chuyển sắc',cls:'gradient_dfb989',count:2},
    {id:3,label:'Neon',cls:'neon_dfb989',count:1},{id:4,label:'Hoạt hình',cls:'toon_dfb989',count:1},{id:5,label:'Nổi bật',cls:'pop_dfb989',count:1},
    {id:8,label:'Kẹo dẻo',cls:'gummy_dfb989',count:4},{id:7,label:'Lăng kính',cls:'prism_dfb989',count:5}]);
  const hex = n => '#' + n.toString(16).padStart(6, '0');
  const defaults = id => (id === 2 || id === 6 ? [2797222,16762000] : id === 7 ? [0xfe9242,3534206,0xffe047,0xff4cd2,5793266] : id === 8 ? [0xe9a9d5,0xa9ddf0,0xb9a7ee,0xb9eacb] : [2417517]).map(hex);
  function style(value) {
    if (value === null) return null;
    if (!value || !fonts.some(f => f.id === value.fontId) || (!effects.some(e => e.id === value.effectId) && value.effectId !== 6) || !Array.isArray(value.colors)) throw new Error('Vui lòng chọn kiểu tên Discord được hỗ trợ.');
    const count = effects.find(e => e.id === value.effectId)?.count || 2;
    if (!(value.effectId === 1 && value.colors.length === 0) && value.colors.length !== count) throw new Error('Vui lòng chọn màu sắc cho hiệu ứng tên này.');
    if (value.colors.some(c => typeof c !== 'string' || !/^#[\da-f]{6}$/i.test(c))) throw new Error('Vui lòng chọn màu tên hợp lệ.');
    return { fontId: value.fontId, effectId: value.effectId, colors: value.colors.map(c => c.toLowerCase()) };
  }
  function name(value) {
    if (!value || (value.text !== null && typeof value.text !== 'string')) throw new Error('Vui lòng nhập tên hiển thị.');
    const text = value.text?.trim() || null;
    if (text && (text.length > 32 || /[\u0000-\u001f\u007f]/u.test(text))) throw new Error('Tên hiển thị tối đa 32 ký tự và chỉ nằm trên một dòng.');
    return { text, ...(value.style !== undefined ? { style: style(value.style) } : {}) };
  }
  function fromNative(value) {
    if (value == null) return null;
    try { return style({ fontId: value.font_id, effectId: value.effect_id, colors: value.colors.map(hex) }); } catch { return undefined; }
  }
  function toNative(value) { return value == null ? { display_name_font_id: null, display_name_effect_id: null, display_name_colors: null } : { display_name_font_id: value.fontId, display_name_effect_id: value.effectId, display_name_colors: value.colors.map(c => parseInt(c.slice(1), 16)) }; }
  const rgbHex = rgb => '#' + rgb.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
  function adjusted(color, background, ratio) {
    const dark = C.luminance(background) <= .5;
    let hsl = C.hsl(color), current = color;
    for (let i = 0; i < 10; i++) {
      const a = C.luminance(current), b = C.luminance(background), contrast = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
      if (contrast >= ratio || (dark ? hsl[2] >= .95 : hsl[2] <= .05)) break;
      hsl[2] += dark ? .05 : -.05; current = rgbHex(C.fromHsl(...hsl));
    }
    return current;
  }
  function variables(value, background, text) {
    const s = style(value), colors = s.colors.map(c => adjusted(c, s.effectId === 4 ? '#333333' : background, [2,6,7].includes(s.effectId) ? 2.5 : 3));
    const vars = { '--custom-display-name-styles-wrap': 'nowrap', '--custom-display-name-styles-font-opacity': '1' };
    if ([2,6].includes(s.effectId) && colors.length) vars['--custom-display-name-styles-gradient-stops'] = colors.map((c,i) => `${c} ${10+80*i/Math.max(1,colors.length-1)}%`).join(', ');
    else if (s.effectId === 7 && colors.length) {
      vars['--custom-display-name-styles-prism-stops'] = Array.from({length:colors.length+1},(_,i)=>`${colors[i%colors.length]} ${(100*i/colors.length).toFixed(3)}%`).join(', ');
      vars['--custom-display-name-styles-prism-cycle'] = `max(${Array.from(text).length}ch, 38px)`;
    } else if (colors.length) {
      const [h,saturation,l] = C.hsl(colors[0]), at = (s,light) => rgbHex(C.fromHsl(h,s,light));
      Object.assign(vars, { '--custom-display-name-styles-light-1-color': at(saturation,Math.min(1,1.2*l)), '--custom-display-name-styles-light-2-color': at(saturation,Math.min(1,1.6*l)),
        '--custom-display-name-styles-dark-1-color':at(saturation,Math.max(0,.6*l)), '--custom-display-name-styles-dark-2-color':at(saturation,Math.max(0,.2*l)),
        '--custom-display-name-styles-toon-stroke-color':at(saturation,Math.max(.12,.4*l)), '--custom-display-name-styles-neon-stroke-color':at(Math.min(1,1.2*saturation),Math.min(.6,l+.1)) });
    }
    if (colors.length) vars['--custom-display-name-styles-main-color'] = colors[0];
    return { vars, colors };
  }
  function render(element, text, value, options = {}) {
    element.replaceChildren();
    if (!value) { element.textContent = text; return; }
    const s = style(value), doc = element.ownerDocument, make = (tag, cls) => { const n = doc.createElement(tag); n.className = cls; return n; };
    const wrapper = make('span', 'pm-name-styles');
    const root = make('span', 'container_dfb989 inProfile_dfb989 dnsFont__89a31 showEffect_dfb989 ' + (fonts.find(f=>f.id===s.fontId)?.cls || '') + (options.animate === false ? '' : ' animated_dfb989 loop_dfb989'));
    const { vars, colors } = variables(s, options.background || '#121214', text); for (const [key,v] of Object.entries(vars)) root.style.setProperty(key,v);
    const inner = make('span', 'innerContainer_dfb989 ' + (effects.find(e=>e.id===s.effectId)?.cls || 'gradient_dfb989')); inner.dataset.usernameWithEffects = text;
    if (s.effectId === 8) {
      const segmenter = new Intl.Segmenter(undefined,{granularity:'grapheme'}); let index = 0;
      for (const {segment} of segmenter.segment(text)) { const glyph = make('span', /\p{Extended_Pictographic}/u.test(segment) ? 'emoji_dfb989' : options.animate === false ? '' : 'gummyLetter_dfb989'); glyph.textContent = segment;
        if (!/\p{Extended_Pictographic}/u.test(segment) && segment.trim()) { glyph.style.color=colors[index%colors.length]; glyph.style.setProperty('--custom-letter-index',index++); } inner.append(glyph); }
    } else inner.textContent = text;
    root.append(inner); wrapper.append(root); element.append(wrapper);
  }
  return Object.freeze({ fonts, effects, defaults, style, name, fromNative, toNative, variables, render });
});
