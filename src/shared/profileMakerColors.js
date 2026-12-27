'use strict';

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ProfileMakerColors = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  const valid = c => typeof c === 'string' && /^#[\da-f]{6}$/i.test(c);
  const rgb = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
  const hex = c => '#' + c.map(v => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');
  const srgb = n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4;
  const encoded = n => n <= .0031308 ? 12.92 * n : 1.055 * n ** (1 / 2.4) - .055;
  function lab(c) {
    const [r, g, b] = rgb(c).map(v => srgb(v / 255));
    const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b);
    const m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b);
    const s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b);
    return [.2104542553 * l + .793617785 * m - .0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + .4505937099 * s,
      .0259040371 * l + .7827717662 * m - .808675766 * s];
  }
  function linear([L, a, b]) {
    const l = (L + .3963377774 * a + .2158037573 * b) ** 3;
    const m = (L - .1055613458 * a - .0638541728 * b) ** 3;
    const s = (L - .0894841775 * a - 1.291485548 * b) ** 3;
    return [4.0767416621 * l - 3.3077115913 * m + .2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s,
      -.0041960863 * l - .7034186147 * m + 1.707614701 * s];
  }
  function averaged(values) {
    if (values.every(c => c.toLowerCase() === values[0].toLowerCase())) return values[0].toLowerCase();
    const samples = values.map(lab), n = samples.length;
    const mean = [0, 1, 2].map(i => samples.reduce((sum, p) => sum + p[i], 0) / n);
    const chroma = Math.hypot(mean[1], mean[2]);
    const desired = samples.reduce((sum, p) => sum + Math.hypot(p[1], p[2]), 0) / n;

    if (chroma < desired * .6 && desired > .025) {
      const direction = chroma > .012 ? mean : samples.reduce((a, b) => Math.hypot(a[1], a[2]) >= Math.hypot(b[1], b[2]) ? a : b);
      const length = Math.hypot(direction[1], direction[2]) || 1;
      mean[1] = direction[1] / length * desired * .6; mean[2] = direction[2] / length * desired * .6;
    }

    let lo = 0, hi = 1;
    for (let i = 0; i < 20; i++) {
      const scale = (lo + hi) / 2, test = linear([mean[0], mean[1] * scale, mean[2] * scale]);
      if (test.every(v => v >= -.000001 && v <= 1.000001)) lo = scale; else hi = scale;
    }
    return hex(linear([mean[0], mean[1] * lo, mean[2] * lo]).map(v => encoded(Math.max(0, v)) * 255));
  }
  function themeFor(chosen, items, fallback) {
    const palettes = ['avatar', 'effect', 'frame'].map(type => items.find(i => i.type === type && i.skuId === chosen?.slots?.[type])?.colors)
      .filter(p => Array.isArray(p) && p.length === 2 && p.every(valid));
    if (!palettes.length) return [...fallback];
    return [0, 1].map(i => averaged(palettes.map(p => p[i])));
  }
  function toHsv(c) {
    const [r, g, b] = rgb(c).map(v => v / 255), max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    const h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { h: h * 60, s: max ? d / max : 0, v: max };
  }
  function fromHsv({ h, s, v }) {
    h = ((h % 360) + 360) % 360; s = Math.max(0, Math.min(1, s)); v = Math.max(0, Math.min(1, v));
    const c = v * s, x = c * (1 - Math.abs(h / 60 % 2 - 1)), m = v - c;
    const parts = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return hex(parts.map(n => (n + m) * 255));
  }

  function mode(primary) {
    const [r, g, b] = rgb(primary);
    return 1 - (.299 * r + .587 * g + .114 * b) / 255 > .5 ? 'dark' : 'light';
  }
  function hsl(c) {
    const [r, g, b] = rgb(c).map(v => v / 255), max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    const L = (max + min) / 2;
    if (!d) return [NaN, 0, L];
    const H = (max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60;
    return [H, d / (1 - Math.abs(2 * L - 1)), L];
  }
  function fromHsl(h, s, l) {
    if (!Number.isFinite(h)) return [l * 255, l * 255, l * 255].map(Math.round);
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(h / 60 % 2 - 1)), m = l - c / 2;
    const parts = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return parts.map(v => Math.round((v + m) * 255));
  }
  function luminance(c) { const [r, g, b] = rgb(c).map(v => srgb(v / 255)); return .2126 * r + .7152 * g + .0722 * b; }
  function nativeTints(primary, secondary, dark) {
    let [lighter, darker] = luminance(primary) > luminance(secondary) ? [primary, secondary] : [secondary, primary];
    const darkHue = hsl(darker)[0]; if (darkHue === 0 || Number.isNaN(darkHue)) darker = lighter;
    const textHue = hsl(dark ? lighter : darker)[0], blue = textHue >= 200 && textHue <= 300;
    const baseHue = hsl(dark ? darker : lighter)[0];
    return { base: fromHsl(baseHue, 1, dark ? .05 : .9), text: fromHsl(textHue, 1, blue ? (dark ? .8 : .25) : (dark ? .95 : .15)) };
  }
  function nativeTheme(primary, secondary) {
    const theme = mode(primary), dark = theme === 'dark', { base, text } = nativeTints(primary, secondary, dark);
    const mono = dark ? 0 : 255, ink = dark ? 255 : 0;
    const rgba = (c, alpha) => `rgba(${c.join(',')},${alpha})`;
    const tint = `rgb(${text.join(',')})`;
    const mix = (c, t, amount) => `color-mix(in oklab,${c} 100%,${t} ${amount}%)`;
    return { mode: theme, base, text, css: {
      '--pm-profile-overlay': rgba([mono, mono, mono], .6),
      '--pm-profile-overlay-solid': dark ? '#000' : '#fff',
      '--pm-profile-ink': rgba([ink, ink, ink], .96),
      '--pm-profile-muted': rgba([ink, ink, ink], .76),
      '--pm-profile-heading': mix(dark ? 'hsl(0 0% 98.431%)' : 'hsl(240 5.882% 16.667%)', tint, 25),
      '--pm-profile-interactive': mix(dark ? 'hsl(231.429 4.348% 68.431%)' : 'hsl(234 5.319% 36.863%)', tint, 25),
      '--pm-profile-section': mix(rgba([mono, mono, mono], .45), rgba(base, .45), 50),
      '--pm-profile-hover': mix('rgba(151,151,159,.12156862745)', rgba(base, .12156862745), 50),
      '--pm-profile-status-online': dark ? '#23a55a' : '#24934e',
      '--pm-profile-status-dnd': dark ? '#f23f43' : '#da373c'
    } };
  }
  return Object.freeze({ themeFor, mode, nativeTheme, toHsv, fromHsv, hsl, fromHsl, luminance });
});
