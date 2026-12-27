

function createDiscordUiLabels(window) {
  const ids = new Map();
  const W = (window.Vencord || window.Equicord)?.Webpack;
  let formatters = [];
  const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return (english, legacyKeys = []) => {
    const labels = new Set([english]);
    try {
      const messages = W?.Common?.i18n?.Messages;
      for (const key of legacyKeys) if (typeof messages?.[key] === 'string') labels.add(messages[key]);
    } catch { /* Older lazy translations may not be ready. */ }
    if (!ids.get(english)?.size) {
      const keys = new Set();
      const pattern = new RegExp('"([^"\\\\]{1,64})":\\["' + escape(english) + '"\\]', 'g');
      for (const factory of Object.values(W?.wreq?.m || W?.require?.m || {})) {
        try {
          const source = Function.prototype.toString.call(factory).replace(/\\"/g, '"');
          if (!source.includes(english)) continue;
          for (const match of source.matchAll(pattern)) keys.add(match[1]);
        } catch { /* Unknown factory text cannot authorize a match. */ }
      }
      ids.set(english, keys);
    }

    if (!formatters.length) for (const module of Object.values(W?.cache || {})) {
      try {
        if (!module || module.loaded === false) continue;
        const value = module.exports;
        if (!value?.t || typeof value.intl?.string !== 'function') continue;
        formatters.push(value);
      } catch { /* Broken lazy export cannot supply translations. */ }
    }
    for (const value of formatters) {
      try {
        for (const key of ids.get(english)) {
          const descriptor = value.t[key];
          if (!descriptor) continue;
          const label = value.intl.string(descriptor);
          if (typeof label === 'string' && label.trim() && label.length <= 1000) labels.add(label);
        }
      } catch { /* Broken lazy export or unknown descriptor. */ }
    }
    return labels;
  };
}

module.exports = { createDiscordUiLabels };
