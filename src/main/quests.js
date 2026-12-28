const { installDiscordTraffic, prepareDiscordTraffic, suspendQuestifyForGuard, refreshDiscordQuests } = require("./discordTraffic");
const { quietPrivateClientUi } = require('./privateClientUi');
const { createQuestRegionHelpers } = require('./questRegionFilter');

const JS_SAFE_WEBPACK = `(() => {
  let W = (window.Vencord || window.Equicord)?.Webpack;
  if (!W) {
    let req = null;
    try {
      if (window.webpackChunkdiscord_app) {
        window.webpackChunkdiscord_app.push([[Symbol()], {}, r => { req = r; }]);
      }
    } catch (_) {}
    const c = req ? req.c : {};
    W = {
      cache: c,
      find: (predicate) => {
        for (const id in c) {
          try {
            const mod = c[id];
            if (!mod || !mod.exports) continue;
            if (predicate(mod.exports)) return mod.exports;
            if (typeof mod.exports === 'object') {
              for (const k in mod.exports) {
                try { if (predicate(mod.exports[k])) return mod.exports[k]; } catch (_) {}
              }
            }
          } catch (_) {}
        }
        return null;
      },
      findByProps: (...props) => {
        for (const id in c) {
          try {
            const mod = c[id];
            if (!mod || !mod.exports) continue;
            const exp = mod.exports;
            if (exp && props.every(p => exp[p] !== undefined)) return exp;
            if (exp && typeof exp === 'object') {
              if (exp.default && props.every(p => exp.default[p] !== undefined)) return exp.default;
              for (const k in exp) {
                try { if (exp[k] && props.every(p => exp[k][p] !== undefined)) return exp[k]; } catch (_) {}
              }
            }
          } catch (_) {}
        }
        return null;
      },
      findStore: (name) => {
        for (const id in c) {
          try {
            const mod = c[id];
            if (!mod || !mod.exports) continue;
            const exp = mod.exports;
            if (exp && typeof exp.getName === 'function' && exp.getName() === name) return exp;
            if (exp && typeof exp === 'object') {
              if (exp.default && typeof exp.default.getName === 'function' && exp.default.getName() === name) return exp.default;
              for (const k in exp) {
                try { if (exp[k] && typeof exp[k].getName === 'function' && exp[k].getName() === name) return exp[k]; } catch (_) {}
              }
            }
          } catch (_) {}
        }
        return null;
      },
      findByCode: (...codes) => {
        for (const id in c) {
          try {
            const mod = c[id];
            if (!mod || !mod.exports) continue;
            const exp = mod.exports;
            if (typeof exp === 'function' && codes.every(code => Function.prototype.toString.call(exp).includes(code))) return exp;
            if (exp && typeof exp === 'object') {
              for (const k in exp) {
                try {
                  if (typeof exp[k] === 'function' && codes.every(code => Function.prototype.toString.call(exp[k]).includes(code))) return exp[k];
                } catch (_) {}
              }
            }
          } catch (_) {}
        }
        return null;
      }
    };
  }
  const scan = predicate => {
    const check = value => { try { return predicate(value) ? value : null; } catch { return null; } };
    for (const id of Object.keys(W.cache || {})) {
      try {
        const module = W.cache[id];
        if (!module || module.loaded === false || module.exports == null) continue;
        const exports = module.exports;
        const direct = check(exports);
        if (direct) return direct;
        if (typeof exports !== "object") continue;
        for (const key of Object.keys(exports)) {
          try { const found = check(exports[key]); if (found) return found; } catch { /* lazy export */ }
        }
      } catch { /* lazy module */ }
    }
    return null;
  };
  const lookup = (method, args, predicate) => {
    try { const found = W[method](...args); if (found) return found; } catch { /* scan safely below */ }
    return scan(predicate);
  };
  return {
    find: predicate => lookup("find", [predicate], predicate),
    findStore: name => lookup("findStore", [name], value => value && typeof value.getName === "function" && value.getName() === name),
    findByCode: (...codes) => lookup("findByCode", codes, value => typeof value === "function" && codes.every(code => Function.prototype.toString.call(value).includes(code))),
    findByProps: (...props) => lookup("findByProps", props, value => value && props.every(prop => value[prop] !== undefined))
  };
})()`;

const JS_GET_USER = `(() => {
  try {
    const cache = (window.__orbWpCache = window.__orbWpCache || {});
    let store = cache.userStore || null;
    const V = window.Vencord || window.Equicord;
    if (!store && V && V.Webpack) {
      const Common = V.Webpack.Common || V.Webpack.common;
      if (Common && Common.UserStore) store = Common.UserStore;
    }
    if (!store && !(cache.userStoreMissAt && Date.now() - cache.userStoreMissAt < 10000)) {
      try { store = (${JS_SAFE_WEBPACK}).findStore("UserStore") || null; } catch (e) { store = null; }
      if (!store) {
        store = (${JS_SAFE_WEBPACK}).find(x => {
          if (!x || typeof x.getCurrentUser !== "function") return false;
          try {
            const u = x.getCurrentUser();
            return !!(u && u.id);
          } catch (e) {
            return false;
          }
        }) || null;
      }
      if (!store) cache.userStoreMissAt = Date.now();
    }
    if (store && typeof store.getCurrentUser === "function") {
      cache.userStore = store;
      const u = store.getCurrentUser();
      return u && u.id ? u : null;
    }
    return null;
  } catch (e) { return null; }
})()`;

const JS_GET_QUEST_STORE = `(() => {
  try {
    const cache = (window.__orbWpCache = window.__orbWpCache || {});
    if (cache.questStore) return cache.questStore;
    if (cache.questStoreMissAt && Date.now() - cache.questStoreMissAt < 10000) return null;
    const V = window.Vencord || window.Equicord;
    if (V && V.Webpack) {
      const Common = V.Webpack.Common || V.Webpack.common;
      const c = Common && (Common.QuestStore || Common.QuestsStore);
      if (c) { cache.questStore = c; return c; }
    }
    try {
      const s = (${JS_SAFE_WEBPACK}).findStore("QuestStore") || (${JS_SAFE_WEBPACK}).findStore("QuestsStore");
      if (s) { cache.questStore = s; return s; }
    } catch (e) {}
    try {
      const s = (${JS_SAFE_WEBPACK}).findByProps("getQuest", "quests") || (${JS_SAFE_WEBPACK}).findByProps("quests", "isFetchingCurrentQuests");
      if (s) { cache.questStore = s; return s; }
    } catch (e) {}
    cache.questStoreMissAt = Date.now();
    return null;
  } catch (e) { return null; }
})()`;

const JS_EXTRACT_QUESTS = `((store) => {
  if (!store) return [];
  if (typeof store.getQuests === 'function') {
    try {
      const q = store.getQuests();
      if (q instanceof Map) return Array.from(q.values());
      if (Array.isArray(q)) return q;
      if (q && typeof q === 'object') return Object.values(q);
    } catch (_) {}
  }
  if (store.quests) {
    const q = store.quests;
    if (q instanceof Map) return Array.from(q.values());
    if (Array.isArray(q)) return q;
    if (typeof q.values === 'function') {
      try { return Array.from(q.values()); } catch (_) {}
    }
    if (q && typeof q === 'object') return Object.values(q);
  }
  return [];
})`;

const JS_GET_QUEST_COUNT = `((store) => {
  if (!store) return 0;
  if (store.quests) {
    if (typeof store.quests.size === 'number') return store.quests.size;
    if (Array.isArray(store.quests)) return store.quests.length;
    if (typeof store.quests === 'object') return Object.keys(store.quests).length;
  }
  if (typeof store.getQuests === 'function') {
    try {
      const q = store.getQuests();
      if (q instanceof Map) return q.size;
      if (Array.isArray(q)) return q.length;
      if (q && typeof q === 'object') return Object.keys(q).length;
    } catch (_) {}
  }
  return 0;
})`;

/**
 * Extract normalized Discord quest asset identifiers and resolved CDN URLs.
 * Shared across renderer-injected state/candidate snippets and main-process Global Quests.
 */
function extractQuestMedia(quest) {
  const q = quest && typeof quest === "object" ? quest : {};
  const cfg = q.config && typeof q.config === "object" ? q.config : q;
  const questId = q.id || cfg.id || null;
  const rawApp = (cfg.application && typeof cfg.application === "object" ? cfg.application : null) ||
    (q.application && typeof q.application === "object" ? q.application : null) || {};
  const rawAssets = (cfg.assets && typeof cfg.assets === "object" ? cfg.assets : null) ||
    (q.assets && typeof q.assets === "object" ? q.assets : null) || {};

  const cleanAsset = value => {
    const raw = typeof value === "string"
      ? value
      : (value && typeof value === "object" && typeof value.url === "string" ? value.url : "");
    const trimmed = raw.trim();
    if (!trimmed || trimmed.toUpperCase() === "PLACEHOLDER") return null;
    return trimmed;
  };

  const toQuestAssetUrl = asset => {
    const trimmed = cleanAsset(asset);
    if (!trimmed) return null;
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    const clean = trimmed.replace(/^\/+/, "");
    const qIdx = clean.indexOf("?");
    const pathPart = qIdx >= 0 ? clean.slice(0, qIdx) : clean;
    const queryPart = qIdx >= 0 ? clean.slice(qIdx) : "";
    const encodedPath = pathPart.split("/").filter(Boolean).map(encodeURIComponent).join("/");
    if (!encodedPath) return null;
    const hasExt = /\.[a-z0-9]{2,5}$/i.test(pathPart);
    if (/^(?:quests|app-icons|application-assets)\//i.test(pathPart)) {
      return "https://cdn.discordapp.com/" + encodedPath + (hasExt ? "" : ".png") + queryPart;
    }
    if (!questId) return null;
    const idStr = String(questId);
    if (pathPart.startsWith(idStr + "/")) {
      return "https://cdn.discordapp.com/quests/" + encodedPath + (hasExt ? "" : ".png") + queryPart;
    }
    return "https://cdn.discordapp.com/quests/" + encodeURIComponent(idStr) + "/" +
      encodedPath + (hasExt ? "" : ".png") + queryPart;
  };

  const appIdRaw = rawApp.id ?? cfg.application_id ?? cfg.applicationId ?? q.application_id ?? q.applicationId ?? null;
  const appId = appIdRaw != null ? cleanAsset(String(appIdRaw)) : null;
  const rawAppIcon = cleanAsset(rawApp.icon) ||
    cleanAsset(rawApp.icon_hash) ||
    cleanAsset(rawApp.iconHash) ||
    cleanAsset(cfg.application_icon) ||
    cleanAsset(cfg.applicationIcon) ||
    null;

  const toAppIconUrl = icon => {
    const trimmed = cleanAsset(icon);
    if (!trimmed) return null;
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    const clean = trimmed.replace(/^\/+/, "");
    const qIdx = clean.indexOf("?");
    const pathPart = qIdx >= 0 ? clean.slice(0, qIdx) : clean;
    const queryPart = qIdx >= 0 ? clean.slice(qIdx) : "";
    const encodedPath = pathPart.split("/").filter(Boolean).map(encodeURIComponent).join("/");
    if (!encodedPath) return null;
    const hasExt = /\.[a-z0-9]{2,5}$/i.test(pathPart);
    if (/^(?:quests|app-icons|application-assets)\//i.test(pathPart)) {
      return "https://cdn.discordapp.com/" + encodedPath + (hasExt ? "" : ".png") + queryPart;
    }
    if (!appId) return null;
    const ext = hasExt ? "" : (pathPart.startsWith("a_") ? ".gif" : ".png");
    return "https://cdn.discordapp.com/app-icons/" + encodeURIComponent(String(appId)) + "/" +
      encodedPath + ext + (queryPart || "?size=128");
  };

  const gameTileDirect = cleanAsset(rawAssets.gameTile) || cleanAsset(rawAssets.game_tile) || null;
  const gameTileDark = cleanAsset(rawAssets.gameTileDark) || cleanAsset(rawAssets.game_tile_dark) || null;
  const gameTileLight = cleanAsset(rawAssets.gameTileLight) || cleanAsset(rawAssets.game_tile_light) || null;
  const gameTileAsset = gameTileDirect || gameTileDark || gameTileLight || null;

  const logotypeAsset = cleanAsset(rawAssets.logotype) ||
    cleanAsset(rawAssets.logotypeDark) || cleanAsset(rawAssets.logotype_dark) ||
    cleanAsset(rawAssets.logotypeLight) || cleanAsset(rawAssets.logotype_light) || null;

  const questBarHeroAsset = cleanAsset(rawAssets.questBarHero) || cleanAsset(rawAssets.quest_bar_hero) ||
    cleanAsset(rawAssets.questBarHeroDark) || cleanAsset(rawAssets.quest_bar_hero_dark) ||
    cleanAsset(rawAssets.questBarHeroLight) || cleanAsset(rawAssets.quest_bar_hero_light) || null;

  const heroAsset = cleanAsset(rawAssets.hero) || cleanAsset(rawAssets.hero_banner) ||
    cleanAsset(rawAssets.heroBanner) || questBarHeroAsset || cleanAsset(rawAssets.banner) || null;
  const bannerAsset = cleanAsset(rawAssets.banner) || heroAsset || null;

  const gameTileUrl = toQuestAssetUrl(gameTileAsset);
  const gameTileDarkUrl = toQuestAssetUrl(gameTileDark);
  const gameTileLightUrl = toQuestAssetUrl(gameTileLight);
  const appIconUrl = toAppIconUrl(rawAppIcon);
  const logotypeUrl = toQuestAssetUrl(logotypeAsset);
  const heroUrl = toQuestAssetUrl(heroAsset);
  const bannerUrl = toQuestAssetUrl(bannerAsset);

  const iconUrl = gameTileUrl || appIconUrl || logotypeUrl || null;
  const iconFallbackUrl = [gameTileUrl, gameTileDarkUrl, gameTileLightUrl, appIconUrl, logotypeUrl, heroUrl]
    .find(u => u && u !== iconUrl) || null;

  return {
    appId,
    rawAppIcon,
    appIconUrl,
    gameTileAsset,
    gameTileDark,
    gameTileLight,
    logotypeAsset,
    questBarHeroAsset,
    heroAsset,
    bannerAsset,
    gameTileUrl,
    logotypeUrl,
    heroUrl,
    bannerUrl,
    iconUrl,
    iconFallbackUrl
  };
}

const JS_EXTRACT_QUEST_MEDIA = `(${extractQuestMedia.toString()})`;

const JS_GET_SINGLE_QUEST = `((store, id) => {
  if (!store || !id) return null;
  if (typeof store.getQuest === 'function') {
    try {
      const q = store.getQuest(id);
      if (q) return q;
    } catch (_) {}
  }
  if (store.quests) {
    if (typeof store.quests.get === 'function') {
      try {
        const q = store.quests.get(id);
        if (q) return q;
      } catch (_) {}
    }
    if (store.quests[id]) return store.quests[id];
  }
  return null;
})`;

const JS_GET_SESSION = `(() => {
  const user = ${JS_GET_USER};
  if (!user || !user.id) return null;
  try {
    const auth = (${JS_SAFE_WEBPACK}).findByProps("getToken");
    if (auth && typeof auth.getToken === "function") {
      let token = null;
      try { token = auth.getToken(); } catch {}
      return { userId: String(user.id), token: typeof token === "string" ? token : null, nativeToken: true };
    }
    let token = null;
    try {
      const raw = window.localStorage.getItem("token");
      if (raw) { try { token = JSON.parse(raw); } catch { token = raw; } }
    } catch {}
    return { userId: String(user.id), token: typeof token === "string" ? token : null, nativeToken: false };
  } catch { return null; }
})()`;

const PROBE = `(() => {
  const V = window.Vencord || window.Equicord;
  const user = ${JS_GET_USER};
  let loadErrorCode = null;
  if (/^chrome-error:\\/\\/chromewebdata\\/?$/.test(window.location.href || "")) {
    try {
      const text = document.querySelector('#error-code')?.textContent || document.body?.textContent || '';
      loadErrorCode = text.match(/\\bERR_[A-Z0-9_]{1,80}\\b/)?.[0] || null;
    } catch { /* Keep unknown loading errors safely distinguishable. */ }
  }
  const hasWebpack = !!(window.webpackChunkdiscord_app || (V && V.Webpack));
  return {
    url: window.location.href || "",
    title: document.title || "",
    vencord: !!(V || hasWebpack),
    vencordName: window.Vencord ? "Vencord" : window.Equicord ? "Equicord" : "Native Discord",
    desktop: !!(window.DiscordNative || window.VencordNative || window.EquicordNative),
    webpack: hasWebpack,
    loadErrorCode,
    questify: true,
    loggedIn: !!user,
    user: user ? { id: user.id, username: user.username } : null
  };
})()`;

const JS_FIND_ORB_BALANCE = `(() => {
  const V = window.Vencord || window.Equicord;

  const fromStore = () => {
    try {
      const store = (${JS_SAFE_WEBPACK}).findStore("VirtualCurrencyStore");
      if (!store || typeof store.getCurrentBalance !== "function") return null;
      const value = store.getCurrentBalance();
      return typeof value === "number" ? value : null;
    } catch (e) { return null; }
  };

  const known = fromStore();
  if (known !== null) return { balance: known, source: "VirtualCurrencyStore.getCurrentBalance" };

  // Ask for it, then let a later poll read the answer. The first ask often
  // lands before the session is ready and comes back empty, so back off in
  // steps rather than sitting on a flat minute -- a flat retry left the orb and
  // Nitro figures showing dashes for a whole minute after starting an account.
  const state = (window.__qomOrb = window.__qomOrb || { attempts: 0, nextAt: 0 });
  const now = Date.now();
  const traffic = window.__orbDiscordTraffic;
  if (!state.pending && !traffic?.blocked && now >= (traffic?.until || 0) && now >= state.nextAt) {
    let fetchBalance = null;
    try { fetchBalance = (${JS_SAFE_WEBPACK}).findByCode("VIRTUAL_CURRENCY_BALANCE"); } catch (e) { /* not loaded yet */ }
    if (typeof fetchBalance === "function") {
      // Only count it once something was actually asked; if the module is not
      // loaded yet, try again on the very next poll.
      const backoff = [15000, 30000, 60000, 120000];
      state.nextAt = now + (backoff[state.attempts] || 120000);
      state.attempts++;
      state.pending = Promise.resolve().then(() => fetchBalance()).catch(() => {}).finally(() => { state.pending = null; });
    }
  }
  return { balance: null, source: null, pendingFetch: true, attempts: state.attempts };
})()`;

const JS_GET_NATIVE_HTTP = `(() => {
  const cache = (window.__orbWpCache = window.__orbWpCache || {});
  if (cache.http) return cache.http;
  const W = (window.Vencord || window.Equicord)?.Webpack;
  if (W?.Common?.RestAPI && ['get', 'post', 'put', 'patch', 'del'].every(key => typeof W.Common.RestAPI[key] === 'function')) {
    cache.http = W.Common.RestAPI;
    return cache.http;
  }
  if (cache.httpMissAt && Date.now() - cache.httpMissAt < 10000) return null;
  // Resolve loaded HTTP exports without exhausting an early lazy factory.
  // Superagent is a callable library with the same method names, but accepts
  // URL strings rather than Discord's request-options objects. Exclude it.
  const http = W && (${JS_SAFE_WEBPACK}).find(value => value && typeof value === 'object' &&
    ['get', 'post', 'put', 'patch', 'del'].every(key => typeof value[key] === 'function'));
  if (http) { cache.http = http; return http; }
  cache.httpMissAt = Date.now();
  const fallback = !W?.cache || !Object.keys(W.cache).length;
  return fallback ? W?.Common?.RestAPI : null;
})()`;
const JS_INSTALL_TRAFFIC = `(${installDiscordTraffic.toString()})(window, ${JS_GET_NATIVE_HTTP})`;
const JS_SUSPEND_QUESTIFY_FOR_GUARD = `(${suspendQuestifyForGuard.toString()})(window)`;
function requestGuardReadySnippet(expectedUserId, trafficHold = null) {
  return `(${prepareDiscordTraffic.toString()})(window, () => ${JS_INSTALL_TRAFFIC}, () => ${JS_GET_USER}, ${JSON.stringify(expectedUserId)}, () => ${JS_SUSPEND_QUESTIFY_FOR_GUARD}, ${JSON.stringify(trafficHold)})`;
}
const JS_RESOLVE_FETCH_QUESTS = `(() => {
  const cache = (window.__orbWpCache = window.__orbWpCache || {});
  if (cache.fetchQuests) return cache.fetchQuests;
  if (cache.fetchQuestsMissAt && Date.now() - cache.fetchQuestsMissAt < 30000) return null;
  const W = (window.Vencord || window.Equicord)?.Webpack;
  if (!W) return null;
  try {
    const props = (${JS_SAFE_WEBPACK}).findByProps("fetchCurrentQuests");
    if (typeof props?.fetchCurrentQuests === "function") { cache.fetchQuests = props.fetchCurrentQuests; return cache.fetchQuests; }
  } catch (_) {}
  try {
    const codeMod = (${JS_SAFE_WEBPACK}).findByCode("QUESTS_FETCH_CURRENT_QUESTS_BEGIN");
    let fn = null;
    if (typeof codeMod === "function") fn = codeMod;
    else if (codeMod && typeof codeMod === "object") {
      if (typeof codeMod.fetchCurrentQuests === "function") fn = codeMod.fetchCurrentQuests;
      else if (typeof codeMod.default === "function") fn = codeMod.default;
      else {
        for (const k of Object.keys(codeMod)) {
          if (typeof codeMod[k] === "function" && codeMod[k].toString().includes("QUESTS_FETCH_CURRENT_QUESTS_BEGIN")) { fn = codeMod[k]; break; }
        }
        if (!fn) fn = Object.values(codeMod).find(v => typeof v === "function") || null;
      }
    }
    if (fn) { cache.fetchQuests = fn; return fn; }
  } catch (_) {}
  cache.fetchQuestsMissAt = Date.now();
  return null;
})()`;

const JS_REFRESH_QUESTS = `(${refreshDiscordQuests.toString()})(window, QuestStore, ${JS_RESOLVE_FETCH_QUESTS})`;
const QUEST_REFRESH = `try { void ${JS_REFRESH_QUESTS}; } catch (e) { /* keep the existing store */ }`;

function reloadQuestsSnippet(expectedUserId) {
  return `(async () => {
    const user = ${JS_GET_USER};
    if (!${JSON.stringify(expectedUserId)} || String(user?.id || '') !== ${JSON.stringify(String(expectedUserId || ""))})
      return { ok: false, error: 'Hãy kiểm tra tài khoản Discord đã chọn trước khi tải lại nhiệm vụ.' };
    const traffic = window.__orbDiscordTraffic;
    const snapshot = () => traffic?.snapshot() || null;
    if (!traffic?.guarded || window.__orbQuestGuardStopPending || window.__orbQuestGuardWaiting)
      return { ok: false, error: 'Bảo vệ yêu cầu Discord chưa sẵn sàng. Hãy khởi động lại tài khoản này trước khi tải lại nhiệm vụ.' };
    if (traffic.blocked || Date.now() < (traffic.until || 0))
      return { ok: false, error: 'Các yêu cầu Discord đang tạm dừng. Hãy đợi hết thời gian chờ rồi chọn Tiếp tục.', traffic: snapshot() };
    const QuestStore = ${JS_GET_QUEST_STORE};
    if (QuestStore?.isFetchingCurrentQuests && !window.__qomQuestFetch?.pending)
      return { ok: false, error: 'Discord đang tải danh sách nhiệm vụ. Vui lòng đợi; hàng đợi của bạn vẫn được giữ.' };
    const fetchQuests = ${JS_RESOLVE_FETCH_QUESTS};
    const previousRead = traffic.questRead;
    const refreshed = await (${refreshDiscordQuests.toString()})(window, QuestStore, fetchQuests, { manual: true });
    const state = window.__qomQuestFetch;
    const retryAt = Math.max(state?.manualNextAt || 0, state?.failures ? state.nextAt || 0 : 0, traffic.until || 0);
    if (String((${JS_GET_USER})?.id || '') !== ${JSON.stringify(String(expectedUserId || ""))})
      return { ok: false, error: 'Tài khoản Discord đã thay đổi trong lúc tải lại nhiệm vụ.', retryAt };
    return { ok: refreshed && (traffic.questRead !== previousRead ? traffic.questRead?.ok === true : true),
      error: refreshed ? null : state?.error ? 'Không thể tải lại nhiệm vụ. Danh sách và hàng đợi hiện tại vẫn được giữ. Vui lòng thử lại sau.' : 'Vui lòng đợi một lát trước khi tải lại nhiệm vụ.',
      retryAt, traffic: snapshot() };
  })()`;
}

function getStateSnippet(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const currentCountry = opts.currentCountry ?? null;
  const regionEntries = opts.regionMap || null;
  return `(async () => {
  // questsLoaded starts false on purpose: everything downstream treats "not
  // loaded" as the safe answer, so a state that fails before reaching the quest
  // block reads as still loading rather than as an account with nothing in it.
  const res = { vencord: false, desktop: false, user: null, questify: null, settings: null, quests: [], orbs: null, questsLoaded: false, errors: [] };
  try {
    const V = window.Vencord || window.Equicord;
    res.vencord = !!V;
    res.desktop = !!(window.DiscordNative || window.VencordNative || window.EquicordNative);
    if (!V) return res;
    res.traffic = window.__orbDiscordTraffic?.snapshot() || null;

    try {
      const user = ${JS_GET_USER};
      res.user = user ? {
        id: user.id,
        username: user.username,
        globalName: user.globalName || null,
        avatar: user.avatar || null
      } : null;
    } catch (e) { res.errors.push("user:" + e); }

    try {
      res.questify = { present: false, active: [] };
    } catch (e) { res.errors.push("questify:" + e); }

    try {
      const QuestStore = ${JS_GET_QUEST_STORE};
      ${QUEST_REFRESH}
      let all = (${JS_EXTRACT_QUESTS})(QuestStore);
      const directState = (window.__qomDirectFetch = window.__qomDirectFetch || { nextAt: 0, pending: null, quests: null, doneAt: 0, error: null });
      if (all.length === 0 && !window.__qomQuestFetch?.pending && !window.__orbDiscordTraffic?.blocked && Date.now() >= (window.__orbDiscordTraffic?.until || 0)) {
        try {
          const http = ${JS_GET_NATIVE_HTTP};
          if (http && typeof http.get === 'function' && !directState.pending && Date.now() >= directState.nextAt) {
            directState.nextAt = Date.now() + 60000;
            directState.pending = Promise.resolve().then(() => http.get({ url: '/quests/@me' })).then(apiRes => {
              const fetched = apiRes?.body?.quests || (Array.isArray(apiRes?.body) ? apiRes.body : null);
              if (Array.isArray(fetched)) {
                directState.quests = fetched;
                directState.doneAt = Date.now();
                directState.error = null;
                if (fetched.length > 0) {
                  try {
                    const Dispatcher = (window.Vencord || window.Equicord)?.Webpack?.Common?.FluxDispatcher;
                    if (Dispatcher && typeof Dispatcher.dispatch === 'function') {
                      Dispatcher.dispatch({ type: 'QUESTS_FETCH_CURRENT_QUESTS_SUCCESS', quests: fetched });
                    }
                  } catch (_) {}
                }
              }
            }).catch(err => {
              directState.error = String(err?.status || err?.message || 'fetch-failed');
              directState.nextAt = Date.now() + 120000;
            }).finally(() => { directState.pending = null; });
          }
        } catch (_) {}
      }
      if (all.length === 0 && Array.isArray(directState.quests) && directState.quests.length > 0) {
        all = directState.quests;
      }
      res.questsLoaded = (!!QuestStore || directState.doneAt > 0) &&
        (all.length > 0 || !!(window.__qomQuestFetch && window.__qomQuestFetch.doneAt) || directState.doneAt > 0);
      if (all.length > 0) {

        // Which tier this account is actually paid at, read off its own claim
        // history rather than from any rule about what counts as Nitro.
        //
        // The obvious signal does not work: three accounts here carry
        // premiumType 2 -- Nitro bought with orbs -- and every one of their
        // claims was paid the base amount, while the account with a paid
        // subscription was paid the premium amount 49 times out of 51. Discord
        // decides this server-side at claim time and orbQuantityClaimed is the
        // only record of what it decided, so that is what we read.
        const getRewards = q => {
          const rc = q.config && (q.config.rewardsConfig || q.config.rewards_config);
          return (rc && Array.isArray(rc.rewards)) ? rc.rewards : [];
        };
        const getStatus = q => q.userStatus || q.user_status || {};
        const history = all
          .map(q => {
            const s = getStatus(q);
            const r = getRewards(q)[0];
            const claimedAt = s.claimedAt || s.claimed_at;
            const got = s.orbQuantityClaimed != null ? s.orbQuantityClaimed : s.orb_quantity_claimed;
            const base = r ? (r.orbQuantity != null ? r.orbQuantity : r.orb_quantity) : null;
            const prem = r ? (r.premiumOrbQuantity != null ? r.premiumOrbQuantity : r.premium_orb_quantity) : null;
            if (!s || !claimedAt || got == null || !r) return null;
            if (prem == null || prem === base) return null;
            return { at: claimedAt, got, base, premium: prem };
          })
          .filter(Boolean)
          .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
          // Only the recent ones: a subscription that started last month leaves
          // older claims at the base rate, and they are not what happens next.
          .slice(0, 5);
        const premiumHits = history.filter(c => c.got === c.premium).length;
        const orbTier = history.length ? (premiumHits * 2 > history.length ? "premium" : "base") : "unknown";
        res.orbTier = orbTier;
        res.orbTierSamples = history.length;

        const regionHelpers = (${createQuestRegionHelpers.toString()})();
        res.quests = all.map(quest => {
          const reward = getRewards(quest)[0] || null;
          const st = getStatus(quest);
          const orbBase = reward && (reward.orbQuantity != null || reward.orb_quantity != null) ? (reward.orbQuantity != null ? reward.orbQuantity : reward.orb_quantity) : 0;
          const orbPremium = reward && (reward.premiumOrbQuantity != null || reward.premium_orb_quantity != null) ? (reward.premiumOrbQuantity != null ? reward.premiumOrbQuantity : reward.premium_orb_quantity) : null;
          const orbClaimed = st && (st.orbQuantityClaimed != null || st.orb_quantity_claimed != null)
            ? (st.orbQuantityClaimed != null ? st.orbQuantityClaimed : st.orb_quantity_claimed)
            : null;
          // What this quest is worth to this account: what it actually paid if
          // it is already claimed, otherwise the tier this account is on.
          const orbQuantity = orbClaimed != null
            ? orbClaimed
            : (orbTier === "premium" && orbPremium != null ? orbPremium : orbBase);
          const cfg = quest.config || {};
          const rawApp = cfg.application || quest.application || {};
          const media = (${JS_EXTRACT_QUEST_MEDIA})(quest);
          const appName = rawApp.name || cfg.application_name || (cfg.messages && (cfg.messages.gameTitle || cfg.messages.game_title || cfg.messages.questName || cfg.messages.quest_name)) || null;
          const tasks = (cfg.taskConfigV2 && cfg.taskConfigV2.tasks) || (cfg.taskConfig && cfg.taskConfig.tasks) || (cfg.task_config_v2 && cfg.task_config_v2.tasks) || (cfg.task_config && cfg.task_config.tasks) || {};
          const taskTypes = Object.keys(tasks);
          const firstType = ['WATCH_VIDEO','WATCH_VIDEO_ON_MOBILE','PLAY_ON_DESKTOP_V2','PLAY_ON_DESKTOP','STREAM_ON_DESKTOP','PLAY_ACTIVITY'].find(type=>taskTypes.includes(type)) || taskTypes[0] || null;
          const task = firstType ? tasks[firstType] : null;
          const consoleTypes = ['PLAY_ON_XBOX', 'PLAY_ON_PLAYSTATION', 'PLAY_ON_CONSOLE'];
          const pcTypes = ['PLAY_ON_DESKTOP', 'PLAY_ON_DESKTOP_V2', 'STREAM_ON_DESKTOP', 'WATCH_VIDEO', 'WATCH_VIDEO_ON_MOBILE', 'PLAY_ACTIVITY'];
          const isConsoleOnly = taskTypes.some(t => consoleTypes.includes(t)) && !taskTypes.some(t => pcTypes.includes(t));
          const hasVideo = taskTypes.some(t => t.includes('VIDEO'));
          const hasActivity = taskTypes.includes('PLAY_ACTIVITY');
          const hasAchievement = taskTypes.includes('ACHIEVEMENT_IN_ACTIVITY');
          const hasStream = taskTypes.includes('STREAM_ON_DESKTOP');
          const hasDesktop = taskTypes.some(t => ['PLAY_ON_DESKTOP', 'PLAY_ON_DESKTOP_V2'].includes(t));
          const supported = hasVideo || hasActivity || hasDesktop || hasStream || isConsoleOnly;
          const supportReason = hasVideo ? 'video' : hasDesktop ? 'desktop-game' : hasStream ? 'stream-voice' : hasActivity ? 'activity-voice' : isConsoleOnly ? 'console' : hasAchievement ? 'achievement-manual' : 'unsupported';
          const status = quest.userStatus || quest.user_status || {};
          const expiresAtVal = cfg.expiresAt || cfg.expires_at || null;
          const enrolledAtVal = status.enrolledAt || status.enrolled_at || null;
          const completedAtVal = status.completedAt || status.completed_at || null;
          const claimedAtVal = status.claimedAt || status.claimed_at || null;
          const questName = (cfg.messages && (cfg.messages.questName || cfg.messages.quest_name)) || quest.name || quest.id;

          const discordReg = regionHelpers.extractDiscordRegionRestrictions(quest);
          const regEval = regionHelpers.evaluateQuestRegion(quest, ${JSON.stringify(regionEntries)}, ${JSON.stringify(currentCountry)});

          return {
            id: quest.id,
            name: questName,
            orbQuantity,
            orbBase,
            orbPremium,
            orbClaimed,
            premiumOrbQuantity: orbPremium,
            // The field is "type", not "rewardType" -- reading the wrong name
            // gave null for every quest, which is why the table fell back to
            // the word "reward" for anything that does not pay orbs. Measured
            // on a live client: 4 = orbs, 3 = a profile collectible, 1 = an
            // in-game code redeemed on the game's own site.
            rewardType: reward ? (reward.type != null ? reward.type : null) : null,
            rewardName: reward && reward.messages ? (reward.messages.name || null) : null,
            taskType: task?.type || firstType || null,
            taskTypes,
            consoleOnly: isConsoleOnly,
            supported,
            supportReason,
            taskTarget: task ? task.target : null,
            enrolledAt: enrolledAtVal,
            completedAt: completedAtVal,
            claimedAt: claimedAtVal,
            expiresAt: expiresAtVal,
            expired: !!expiresAtVal && new Date(expiresAtVal).getTime() < Date.now(),
            progress: status.progress || null,
            isOrb: orbQuantity > 0,
            outOfRegion: regEval.outOfRegion,
            vpnRequired: regEval.vpnRequired,
            targetCountry: regEval.targetCountry,
            targetCountryName: regEval.targetCountryName,
            targetCountryFlag: regEval.targetCountryFlag,
            vpnNote: regEval.vpnNote,
            currentCountry: regEval.currentCountry,
            locationRestriction: {
              allowList: discordReg.allowList,
              blockList: discordReg.blockList,
            },
            targeting: {
              countries: discordReg.targetedCountries,
            },
            iconUrl: media.iconUrl,
            iconFallbackUrl: media.iconFallbackUrl,
            heroUrl: media.heroUrl,
            application: (media.appId || appName || media.rawAppIcon)
              ? { id: media.appId, name: appName || questName, icon: media.rawAppIcon, iconUrl: media.appIconUrl }
              : null,
            assets: {
              banner: media.bannerAsset,
              hero: media.heroAsset,
              questBarHero: media.questBarHeroAsset,
              gameTile: media.gameTileAsset,
              gameTileDark: media.gameTileDark,
              gameTileLight: media.gameTileLight,
              logotype: media.logotypeAsset,
              iconUrl: media.iconUrl,
              iconFallbackUrl: media.iconFallbackUrl,
              heroUrl: media.heroUrl,
              bannerUrl: media.bannerUrl,
              gameTileUrl: media.gameTileUrl,
              logotypeUrl: media.logotypeUrl,
              appIconUrl: media.appIconUrl
            }
          };
        });
      }
    } catch (e) { res.errors.push("quests:" + e); }

    try {
      const p = V.Settings && V.Settings.plugins && V.Settings.plugins.Questify;
      res.settings = {
        questifyEnabled: p ? (p.enabled || false) : false,
        autoComplete: p && p.autoCompleteQuestTypes ? Object.assign({}, p.autoCompleteQuestTypes) : null
      };
    } catch (e) { res.errors.push("settings:" + e); }

    try {
      const found = ${JS_FIND_ORB_BALANCE};
      res.orbs = {
        balance: found.balance,
        source: found.source,
        // Orbs sitting in completed quests that nobody has claimed yet. This one
        // does come from the quest list, and it is about quests, not the wallet.
        pending: res.quests.reduce((sum, q) => sum + (q.completedAt && !q.claimedAt ? (q.orbQuantity || 0) : 0), 0)
      };
    } catch (e) { res.errors.push("orbs:" + e); }
  } catch (e) { res.errors.push("fatal:" + e); }
  return res;
})()`;
}

const JS_GET_STATE = getStateSnippet();

function ensureQuestifySnippet(expectedUserId = null, trafficHold = null) {
  return `(async () => {
  const V = window.Vencord || window.Equicord;
  if (!V) return { ok: false, error: "no-vencord" };
  if (!V.Settings) return { ok: false, error: "no-settings" };
  if (window.__orbQuestGuardStopPending) return { ok: false, error: "Discord quest shutdown is not ready; quests remain stopped" };
  let traffic;
  const initialUserId = (${JS_GET_USER})?.id;
  const expectedUserId = ${JSON.stringify(expectedUserId)};
  if (expectedUserId && String(initialUserId || '') !== String(expectedUserId)) return { ok: false, error: 'Discord account changed during setup' };
  // Registration precedes HTTP readiness after reload. These bounded local
  // module checks never send or retry an HTTP request.
  // Main setup has already installed the guard through cancellable checks.
  // Its bound commit must not start another asynchronous renderer wait.
  const maxAttempts = expectedUserId ? 1 : 31;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try { traffic = ${JS_INSTALL_TRAFFIC}; } catch {}
    if (traffic?.guarded) break;
    if (attempt === maxAttempts - 1 || typeof setTimeout !== 'function') break;
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  if (!traffic?.guarded) return { ok: false, error: "discord-request-guard-unavailable" };
  if (initialUserId && (${JS_GET_USER})?.id !== initialUserId) return { ok: false, error: 'Discord account changed during setup' };
  // Restore existing waits before enabling the plugin, in this same synchronous
  // turn. Recovery must never clear a cooldown or a 401/403 hold.
  const trafficHold = ${JSON.stringify(trafficHold)};
  if (trafficHold) traffic.restore(trafficHold);
  if (!V.Settings.plugins) V.Settings.plugins = {};
  if (V.Settings.plugins.Questify) {
    V.Settings.plugins.Questify.enabled = false;
    V.Settings.plugins.Questify.resumeInterruptedQuests = false;
  }
  return { ok: true, changed: [], resumeQuestIds: [], reloadNeeded: false };
})()`;
}
const JS_ENSURE_QUESTIFY = ensureQuestifySnippet();

const QUEST_PRELUDE = `
  const V = window.Vencord || window.Equicord;
  if (!V) { out.error = "no-vencord"; return out; }
  const QuestStore = ${JS_GET_QUEST_STORE};
  if (!QuestStore) { out.error = "quest-store-not-loaded"; return out; }
  if (window.__orbDiscordTraffic?.blocked || Date.now() < (window.__orbDiscordTraffic?.until || 0)) {
    out.error = "Các yêu cầu Discord đang tạm dừng. Hãy kiểm tra Discord trước khi tiếp tục."; return out;
  }

  let enrollFn = null;
  try { enrollFn = (${JS_SAFE_WEBPACK}).findByCode('type:"QUESTS_ENROLL_BEGIN",'); } catch (e) {}
  let dispatcher = null;
  try { dispatcher = (${JS_SAFE_WEBPACK}).find(m => m && typeof m.dispatch === "function" && typeof m.register === "function"); } catch (e) {}
  let inflight = null;
  try { inflight = (${JS_SAFE_WEBPACK}).find(m => m && typeof m.isEnrolling === "function"); } catch (e) {}

  const clearInFlight = id => {
    try { if (dispatcher) dispatcher.dispatch({ type: "QUESTS_ENROLL_FAILURE", questId: id }); } catch (e) {}
  };

  const withTimeout = (p, ms) => Promise.race([
    p,
    new Promise((_, rej) => setTimeout(() => rej(new Error("timed-out")), ms))
  ]);

  // Support both taskConfigV2 and legacy taskConfig schemas so older quests
  // never appear with an empty task list.
  const taskTypesOf = quest => {
    const cfg = quest?.config || {};
    const tasks = cfg.taskConfigV2?.tasks || cfg.taskConfig?.tasks || cfg.task_config_v2?.tasks || cfg.task_config?.tasks;
    return tasks ? Object.keys(tasks) : [];
  };
  const ctaFor = quest => {
    const first = taskTypesOf(quest)[0];
    return ["ACHIEVEMENT_IN_ACTIVITY","PLAY_ACTIVITY","WATCH_VIDEO","WATCH_VIDEO_ON_MOBILE"].includes(first) ? "START_QUEST" : "ACCEPT_QUEST";
  };

  const ENROLL_SPACING_MS = 2500;

  // questContent becomes the "location" field of POST /quests/<id>/enroll, and
  // that field is an int32 enum. Sending the string "quests" made Discord answer
  // 400 Invalid Form Body ("Value \\"quests\\" is not int32") on every single
  // quest, which its enroll helper reports only as "unknown_error" -- so it
  // looked like a rate limit or an unsupported quest type. The enum lives in a
  // loaded webpack module; 2 = QUEST_HOME_TILE_FOOTER, the surface a user clicks
  // from the Quests page.
  const QUEST_CONTENT_FALLBACK = 2;
  const resolveQuestContent = () => {
    try {
      const cache = V.Webpack.cache;
      if (!cache) return QUEST_CONTENT_FALLBACK;
      for (const id of Object.keys(cache)) {
        let exp = null;
        try { exp = cache[id] && cache[id].exports; } catch (e) { continue; }
        if (!exp || typeof exp !== "object") continue;
        if (typeof exp.QUEST_HOME_TILE_FOOTER === "number") return exp.QUEST_HOME_TILE_FOOTER;
        for (const prop of Object.keys(exp)) {
          let val = null;
          try { val = exp[prop]; } catch (e) { continue; }
          if (val && typeof val === "object" && typeof val.QUEST_HOME_TILE_FOOTER === "number") {
            return val.QUEST_HOME_TILE_FOOTER;
          }
        }
      }
    } catch (e) { /* fall through */ }
    return QUEST_CONTENT_FALLBACK;
  };
  const questContent = resolveQuestContent();
  out.questContent = questContent;

  const enrollQuest = async quest => {
    const existingStatus = quest.userStatus || quest.user_status;
    if (existingStatus && (existingStatus.enrolledAt || existingStatus.enrolled_at)) return { enrolled: true };
    if (!enrollFn) {
      // Fallback: direct REST enroll when Discord changes the webpack enroll module.
      let hadHttp = false;
      try {
        const facade = (V?.Webpack?.Common || V?.Webpack?.common)?.RestAPI;
        const resolve = facade?.[Symbol.for('vencord.lazy.get')];
        const http = (typeof resolve === 'function' ? resolve.call(facade) : facade) || ${JS_GET_NATIVE_HTTP};
        if (http && typeof http.post === 'function') {
          hadHttp = true;
          const res = await withTimeout(http.post({
            url: '/quests/' + encodeURIComponent(quest.id) + '/enroll',
            body: {
              location: questContent,
              is_targeted: false,
              metadata_raw: quest?.config?.metadata_raw ?? quest?.metadata_raw ?? null,
            },
          }), 10000);
          if (res?.body?.enrolled_at || res?.body?.enrolledAt) return { enrolled: true, freshlyEnrolled: true, status: res?.status ?? 200 };
          if (res?.status >= 400) {
            if (res.status === 403) out.rejectedByDiscord = true;
            return { enrolled: false, reason: 'enroll-http-' + res.status, status: res.status };
          }
          return { enrolled: false, reason: 'enroll-failed', status: Number.isInteger(res?.status) ? res.status : null };
        }
      } catch (e) {
        if (e?.message === 'timed-out') return { enrolled: false, reason: 'enroll-timeout', status: null };
        const status = Number.isInteger(e?.status) ? e.status : (Number.isInteger(e?.body?.status) ? e.body.status : null);
        if (status != null && status >= 400) {
          if (status === 403) out.rejectedByDiscord = true;
          return { enrolled: false, reason: 'enroll-http-' + status, status };
        }
        if (hadHttp) return { enrolled: false, reason: 'enroll-failed', status: null };
      }
      return { enrolled: false, reason: "no-enroll-module", status: null };
    }
    try { if (inflight && inflight.isEnrolling(quest.id)) clearInFlight(quest.id); } catch (e) {}
    const cta = ctaFor(quest);
    const payload = {
      questContent: questContent,
      questContentCTA: cta,
      sourceQuestContent: questContent,
      sourceQuestContentCTA: cta,
      questContentPosition: 0,
      questContentRowIndex: 0
    };
    const enrollStartedAt = Date.now();
    let r = null;
    try {
      r = await withTimeout(enrollFn(quest.id, payload), 10000);
    } catch (e) {
      clearInFlight(quest.id);
      if (e?.message === 'timed-out') return { enrolled: false, reason: "enroll-timeout", status: null };
      const errStatus = Number.isInteger(e?.status) ? e.status : (Number.isInteger(e?.body?.status) ? e.body.status : null);
      if (errStatus != null && errStatus >= 400) {
        if (errStatus === 403) out.rejectedByDiscord = true;
        return { enrolled: false, reason: "enroll-http-" + errStatus, status: errStatus };
      }
      return { enrolled: false, reason: "enroll-failed", status: null };
    }
    if (r && (r.type === "success" || r.type === "previous_in_flight_request")) {
      for (let i = 0; i < 16; i++) {
        await new Promise(res => setTimeout(res, 500));
        const cur = (${JS_GET_SINGLE_QUEST})(QuestStore, quest.id);
        const curStatus = cur?.userStatus || cur?.user_status;
        if (curStatus && (curStatus.enrolledAt || curStatus.enrolled_at)) return { enrolled: true, freshlyEnrolled: true, status: 200 };
      }
      return { enrolled: false, reason: "enroll-no-userstatus", status: null };
    }
    if (r && r.type === "captcha_failed") return { enrolled: false, reason: "captcha", status: Number.isInteger(r.status) ? r.status : null };
    // Discord's enroll helper swallows the HTTP status and only ever reports
    // "unknown_error". This is NOT proof of a rate limit: quests that simply
    // cannot be accepted from a desktop client (mobile-only video quests, for
    // one) answer exactly the same way, and refusing them is per-quest, not
    // account-wide. Real rate limits are detected on the wire in
    // instanceManager (HTTP 429 on /quests/<id>/enroll), which is the only
    // place the retry_after is visible.
    const traffic = window.__orbDiscordTraffic;
    const trafficStatus = (traffic?.lastEnroll && String(traffic.lastEnroll.questId) === String(quest.id) && traffic.lastEnroll.at >= enrollStartedAt - 1000 && Number.isInteger(traffic.lastEnroll.status) && traffic.lastEnroll.status >= 400)
      ? traffic.lastEnroll.status
      : null;
    const status = Number.isInteger(r?.status) ? r.status : (Number.isInteger(r?.body?.status) ? r.body.status : trafficStatus);
    const reason = (status != null && status >= 400 && (!r?.type || r.type === "unknown_error"))
      ? "enroll-http-" + status
      : (r && r.type ? "enroll-" + r.type : "enroll-failed");
    out.rejectedByDiscord = true;
    return { enrolled: false, reason, status };
  };

  // Share the snapshot's refresh, including its pending fetch and empty/error
  // delays. A timed-out caller must not start a second underlying request.
  const questCount = (${JS_GET_QUEST_COUNT})(QuestStore);
  if (!questCount) {
    try {
      let timer;
      try { await Promise.race([${JS_REFRESH_QUESTS}, new Promise(res => { timer = setTimeout(res, 20000); })]); }
      finally { clearTimeout(timer); }
      out.fetched = (${JS_GET_QUEST_COUNT})(QuestStore);
    } catch (e) { out.fetchError = String(e); }
    if (!(${JS_GET_QUEST_COUNT})(QuestStore) && !window.__qomQuestFetch?.doneAt) {
      out.error = "Nhiệm vụ chưa tải xong. Hàng đợi vẫn được giữ nguyên."; return out;
    }
  }
`;

const QUEUE_ORDER_KEYS = ["reward", "speed", "date"];

function normalizeQueueOrder(order) {
  const seen = [];
  for (const key of Array.isArray(order) ? order : []) {
    if (QUEUE_ORDER_KEYS.includes(key) && !seen.includes(key)) seen.push(key);
  }
  for (const key of QUEUE_ORDER_KEYS) if (!seen.includes(key)) seen.push(key);
  return seen;
}

function listCandidatesSnippet(orbOnly, queueOrder, options = {}) {
  const order = normalizeQueueOrder(queueOrder);
  const opts = options && typeof options === 'object' ? options : {};
  const currentCountry = opts.currentCountry ?? null;
  const regionEntries = opts.regionMap || null;
  const includeConsoleIds = Array.isArray(opts.includeConsoleIds) ? opts.includeConsoleIds.map(String) : [];
  return `(async () => {
  const out = { ok: false, candidates: [], active: [], skippedConsole: 0, error: null };
  ${QUEST_PRELUDE}
  const regionHelpers = (${createQuestRegionHelpers.toString()})();
  const includeConsoleSet = new Set(${JSON.stringify(includeConsoleIds)});

  const now = Date.now();
  const activeEntries = [];
  out.active = [];
  out.claimable = [];

  // Ranking by reward has to rank by what this account will actually be paid,
  // so it reads the tier the same way the state snapshot does: off the claim
  // history, since the premium flag on the user does not predict the payout.
  const allQuests = (${JS_EXTRACT_QUESTS})(QuestStore);
  const paidHistory = allQuests
    .map(quest => {
      const s = quest.userStatus;
      const r = (quest.config && quest.config.rewardsConfig && quest.config.rewardsConfig.rewards || [])[0];
      if (!s || !s.claimedAt || s.orbQuantityClaimed == null || !r) return null;
      if (r.premiumOrbQuantity == null || r.premiumOrbQuantity === r.orbQuantity) return null;
      return { at: s.claimedAt, got: s.orbQuantityClaimed, premium: r.premiumOrbQuantity };
    })
    .filter(Boolean)
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
    .slice(0, 5);
  const paysPremium = paidHistory.length > 0 &&
    paidHistory.filter(c => c.got === c.premium).length * 2 > paidHistory.length;
  out.orbTier = paidHistory.length ? (paysPremium ? "premium" : "base") : "unknown";

  for (const quest of allQuests) {
    const cfg = quest.config || {};
    const reward = (cfg.rewardsConfig && cfg.rewardsConfig.rewards && cfg.rewardsConfig.rewards[0]) || null;
    const orbBase = reward && reward.orbQuantity != null ? reward.orbQuantity : 0;
    const orbPremium = reward && reward.premiumOrbQuantity != null ? reward.premiumOrbQuantity : null;
    const orb = paysPremium && orbPremium != null ? orbPremium : orbBase;
    if (${orbOnly ? "true" : "false"} && orb <= 0) continue;
    const status = quest.userStatus || quest.user_status || {};
    const expiresAt = cfg.expiresAt || cfg.expires_at;
    if (expiresAt && new Date(expiresAt).getTime() < now) continue;
    if (status.completedAt || status.completed_at) {
      if (!(status.claimedAt || status.claimed_at)) {
        const cTasks = cfg.taskConfigV2?.tasks || cfg.taskConfig?.tasks || cfg.task_config_v2?.tasks || cfg.task_config?.tasks;
        const cTypes = cTasks ? Object.keys(cTasks) : taskTypesOf(quest);
        out.claimable.push({
          id: quest.id,
          name: (cfg.messages && cfg.messages.questName) || quest.id,
          orb,
          taskTypes: cTypes,
          taskType: cTypes[0] || null,
        });
      }
      continue;
    }
    if (activeEntries.some(e => e.questId === quest.id)) continue;

    let can = true;
    if (!can) continue;

    const tasks = cfg.taskConfigV2?.tasks || cfg.taskConfig?.tasks || cfg.task_config_v2?.tasks || cfg.task_config?.tasks;
    const taskTypes = taskTypesOf(quest);
    const preferredType = ['WATCH_VIDEO','WATCH_VIDEO_ON_MOBILE','PLAY_ON_DESKTOP_V2','PLAY_ON_DESKTOP','STREAM_ON_DESKTOP','PLAY_ACTIVITY'].find(type=>taskTypes.includes(type)) || taskTypes[0];
    const firstTask = tasks?.[preferredType] || null;
    const consoleTypes = ['PLAY_ON_XBOX', 'PLAY_ON_PLAYSTATION', 'PLAY_ON_CONSOLE'];
    const pcTypes = ['PLAY_ON_DESKTOP', 'PLAY_ON_DESKTOP_V2', 'STREAM_ON_DESKTOP', 'WATCH_VIDEO', 'WATCH_VIDEO_ON_MOBILE', 'PLAY_ACTIVITY'];
    const isConsoleOnly = taskTypes.some(t => consoleTypes.includes(t)) && !taskTypes.some(t => pcTypes.includes(t));
    const hasVideo = taskTypes.some(t => t.includes('VIDEO'));
    const hasActivity = taskTypes.includes('PLAY_ACTIVITY');
    const hasAchievement = taskTypes.includes('ACHIEVEMENT_IN_ACTIVITY');
    const hasStream = taskTypes.includes('STREAM_ON_DESKTOP');
    const hasDesktop = taskTypes.some(t => ['PLAY_ON_DESKTOP', 'PLAY_ON_DESKTOP_V2'].includes(t));
    const supported = hasVideo || hasActivity || hasDesktop || hasStream || isConsoleOnly;
    const supportReason = hasVideo ? 'video' : hasDesktop ? 'desktop-game' : hasStream ? 'stream-voice' : hasActivity ? 'activity-voice' : isConsoleOnly ? 'console' : hasAchievement ? 'achievement-manual' : 'unsupported';

    const discordReg = regionHelpers.extractDiscordRegionRestrictions(quest);
    const regEval = regionHelpers.evaluateQuestRegion(quest, ${JSON.stringify(regionEntries)}, ${JSON.stringify(currentCountry)});
    if (regEval.outOfRegion) continue;
    if (isConsoleOnly && !includeConsoleSet.has(String(quest.id))) {
      out.skippedConsole++;
      continue;
    }
    const vpnRequired = regEval.vpnRequired;

    const rawApp = cfg.application || quest.application || {};
    const media = (${JS_EXTRACT_QUEST_MEDIA})(quest);
    const appName = rawApp.name || (cfg.messages && (cfg.messages.gameTitle || cfg.messages.questName)) || quest.id;

    out.candidates.push({
      id: quest.id,
      name: (cfg.messages && cfg.messages.questName) || quest.id,
      iconUrl: media.iconUrl,
      iconFallbackUrl: media.iconFallbackUrl,
      heroUrl: media.heroUrl,
      application: (media.appId || appName || media.rawAppIcon)
        ? { id: media.appId, name: appName, icon: media.rawAppIcon, iconUrl: media.appIconUrl }
        : null,
      orb,
      taskTypes,
      taskTarget: firstTask && firstTask.target != null ? firstTask.target : null,
      enrolled: !!(status.enrolledAt || status.enrolled_at),
      supported,
      supportReason,
      outOfRegion: regEval.outOfRegion,
      vpnRequired,
      targetCountry: regEval.targetCountry,
      targetCountryName: regEval.targetCountryName,
      targetCountryFlag: regEval.targetCountryFlag,
      vpnNote: regEval.vpnNote,
      currentCountry: regEval.currentCountry,
      locationRestriction: {
        allowList: discordReg.allowList,
        blockList: discordReg.blockList,
      },
      targeting: {
        countries: discordReg.targetedCountries,
      },
      progress: Math.max(0, ...Object.values(status.progress || {}).map(p => Number(p && typeof p === "object" ? p.value : p) || 0)),
      expiresAt: expiresAt || null,
      consoleOnly: isConsoleOnly,
      assets: {
        banner: media.bannerAsset,
        hero: media.heroAsset,
        questBarHero: media.questBarHeroAsset,
        gameTile: media.gameTileAsset,
        gameTileDark: media.gameTileDark,
        gameTileLight: media.gameTileLight,
        logotype: media.logotypeAsset,
        iconUrl: media.iconUrl,
        iconFallbackUrl: media.iconFallbackUrl,
        heroUrl: media.heroUrl,
        bannerUrl: media.bannerUrl,
        gameTileUrl: media.gameTileUrl,
        logotypeUrl: media.logotypeUrl,
        appIconUrl: media.appIconUrl
      }
    });
  }

  // Discord allows only a handful of enrollments per cooldown, so each one has
  // to be worth spending. Quests already enrolled always come first -- they
  // cost no enrollment at all -- and after that the user's own ranking decides,
  // each rule only breaking the tie the one above it left.
  const expiryOf = c => (c.expiresAt ? new Date(c.expiresAt).getTime() : Infinity);
  // An unknown length must not masquerade as the shortest quest on the page.
  const lengthOf = c => (c.taskTarget != null ? c.taskTarget : Infinity);
  const COMPARATORS = {
    date: (a, b) => expiryOf(a) - expiryOf(b),
    reward: (a, b) => b.orb - a.orb,
    speed: (a, b) => lengthOf(a) - lengthOf(b)
  };
  const ranking = ${JSON.stringify(order)}.map(key => COMPARATORS[key]);
  out.order = ${JSON.stringify(order)};
  out.candidates.sort((a, b) => {
    if (a.enrolled !== b.enrolled) return a.enrolled ? -1 : 1;
    // VPN gerektiren görevler daima en sona atılsın!
    if (a.vpnRequired !== b.vpnRequired) return a.vpnRequired ? 1 : -1;
    for (const cmp of ranking) {
      const d = cmp(a, b);
      if (d) return d;
    }
    return 0;
  });

  // An old enrollment can outlive its expiry or supported quest type. Only
  // resume eligible work, in the same order as the account's queue ranking.
  out.enrolled = out.candidates.filter(candidate => candidate.enrolled)
    .map(candidate => ({ id: candidate.id, name: candidate.name }));

  out.ok = true;
  return out;
})()`;
}

function enrollOneSnippet(questId, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const currentCountry = opts.currentCountry ?? null;
  const regionEntries = opts.regionMap || null;
  return `(async () => {
  const out = { ok: false, enrolled: false, queued: false, reason: null, status: null, error: null };
  const id = ${JSON.stringify(questId)};
  const starts = window.__orbQuestStarts || (window.__orbQuestStarts = new Map());
  if (starts.has(id)) { out.reason = 'start-pending'; return out; }
  const operation = { canceled: false };
  starts.set(id, operation);
  const userId = (${JS_GET_USER})?.id;
  const canceled = () => {
    if (operation.canceled) { out.reason = 'canceled'; return true; }
    if (!userId || (${JS_GET_USER})?.id !== userId) { out.reason = 'identity-changed'; return true; }
    return false;
  };
  try {
  ${QUEST_PRELUDE}
  if (canceled()) return out;

  const quest = (${JS_GET_SINGLE_QUEST})(QuestStore, ${JSON.stringify(questId)});
  if (!quest) { out.error = "quest-gone"; return out; }
  out.name = (quest.config && quest.config.messages && quest.config.messages.questName) || quest.id;
  out.wasEnrolled = !!(quest.userStatus && quest.userStatus.enrolledAt);

  const regionHelpers = (${createQuestRegionHelpers.toString()})();
  const regEval = regionHelpers.evaluateQuestRegion(quest, ${JSON.stringify(regionEntries)}, ${JSON.stringify(currentCountry)});
  if (regEval.outOfRegion) {
    out.reason = 'out-of-region';
    out.error = regEval.vpnNote || 'Nhiệm vụ này không khả dụng ở khu vực IP hiện tại.';
    return out;
  }

  if (taskTypesOf(quest).includes('ACHIEVEMENT_IN_ACTIVITY')) {
    const guard = window.__orbDiscordTraffic;
    const workerFailure = () => {
      try {
        const facade = (V.Webpack.Common || V.Webpack.common)?.RestAPI;
        if (!facade) return 'worker-http-missing';
        const resolve = facade[Symbol.for('vencord.lazy.get')];
        const http = typeof resolve === 'function' ? resolve.call(facade) : facade;
        if (!http) return 'worker-http-pending';
        if (typeof http !== 'object' || !['get','post','put','patch','del'].every(key => typeof http[key] === 'function')) return 'worker-http-invalid';
        if (!guard?.guarded || !guard.protects?.(http)) return 'worker-http-unguarded';
        return null;
      } catch { return 'worker-http-unresolved'; }
    };
    let failure = workerFailure();
    for (const delay of [250, 500, 1000]) {
      if (!failure) break;
      await new Promise(resolve => setTimeout(resolve, delay));
      if (canceled()) return out;
      if (window.__orbDiscordTraffic !== guard || guard?.blocked || Date.now() < (guard?.until || 0)) {
        out.error = 'Bảo vệ yêu cầu Discord đã thay đổi trong lúc chờ tiến trình nhiệm vụ.';
        return out;
      }
      failure = workerFailure();
    }
    if (failure) {
      out.error = "Hỗ trợ nhiệm vụ trong ứng dụng Discord này chưa sẵn sàng. Hãy khởi động lại Nexus Utility trước khi thử lại.";
      out.failure = failure;
      out.workerUnavailable = true;
      return out; // Before enrolling, authorizing an application or starting work.
    }
  }

  const result = await enrollQuest(quest);
  out.enrolled = !!result.enrolled;
  out.status = result.status ?? null;
  if (canceled()) return out;
  if (!out.enrolled) {
    // Deliberately no probe request here. Asking /quests/0/enroll whether we are
    // throttled spends one of the very few enrollments the bucket allows, and on
    // a healthy bucket that is pure waste. The caller reads the 429 off the wire
    // instead, where the retry_after is visible for free.
    out.reason = result.reason || "enroll-failed";
    out.ok = true;
    return out;
  }

  // Otomatik Platform Seçimi (Eğer Discord "Choose your platform" modalı açtıysa PC/Desktop otomatik seç)
  try {
    const dialogs = Array.from(document.querySelectorAll('[role="dialog"], [class*="modal_"]'));
    for (const d of dialogs) {
      const text = (d.textContent || '').toLowerCase();
      if (text.includes('platform') || text.includes('choose your platform') || text.includes('oynayacağın yer') || text.includes('platform seç')) {
        const buttons = Array.from(d.querySelectorAll('button, [role="button"]'));
        const pcBtn = buttons.find(b => {
          const t = (b.textContent || b.getAttribute('aria-label') || '').toLowerCase();
          return t.includes('desktop') || t.includes('pc') || t.includes('bilgisayar') || t.includes('masaüstü');
        });
        if (pcBtn) pcBtn.click();
      }
    }
  } catch (e) {}

  out.queued = true;
  out.ok = true;
  return out;
  } finally {
    if (starts.get(id) === operation) starts.delete(id);
  }
})()`;
}

const PAGE_CONTENT_FILTER_JS = `
  const uiLabels = (${require('./discordUiLabels').createDiscordUiLabels.toString()})(window);
  const contentHidden = new Map();
  const restoreContentElement = (el, original) => {
    if (original.value) el.style.setProperty("display", original.value, original.priority);
    else el.style.removeProperty("display");
  };
  const restorePageContent = () => {
    for (const [el, original] of contentHidden) restoreContentElement(el, original);
    contentHidden.clear();
  };
  const filterPageContent = () => {
    const targets = new Set();
    const normalize = text => (text || "").replace(/\\s+/g, " ").trim();
    const keep = '[class*="questTile"], [class*="productCardContainer"], iframe, input';
    const promoLabels = new Set([...uiLabels("Snag a sweet deal with Nitro")].map(normalize));
    const launchLabels = new Set([...uiLabels("Play Now", ["PLAY_NOW"]), ...uiLabels("Download", ["DOWNLOAD"])].map(normalize));
    for (const popup of document.querySelectorAll('[role="dialog"][class*="popover_"]')) {
      const heading = popup.querySelector('h1,h2,h3,[role="heading"]');
      if (!heading || !promoLabels.has(normalize(heading.textContent)) || popup.querySelector(keep)) continue;
      const trap = popup.closest('[class*="clickTrapContainer_"]');
      // The portal may host other dialogs (including a claim/CAPTCHA or a
      // purchase). Hide its wrapper only when this is its sole dialog.
      const isolated = trap && !trap.querySelector(keep) && trap.querySelectorAll('[role="dialog"]').length === 1;
      targets.add(isolated ? trap : popup);
    }
    if (/^\\/quest-home(?:\\/|$)/.test(window.location.pathname)) {
      for (const button of document.querySelectorAll('[class*="questTile"] button, [class*="questTile"] a, [class*="questTile"] [role="button"]')) {
        const label = normalize(button.getAttribute("aria-label") || button.textContent);
        if (launchLabels.has(label) || /^(Play Now|Download)$/i.test(label)) targets.add(button);
      }
    }
    // React can reuse a launch button for Claim Reward, or reuse a popup for
    // another offer. Restore nodes that no longer match before hiding new ones.
    for (const [el, original] of contentHidden) {
      if (!targets.has(el)) { restoreContentElement(el, original); contentHidden.delete(el); }
    }
    for (const el of targets) {
      if (!contentHidden.has(el)) {
        if (el.style.display === "none") continue;
        contentHidden.set(el, { value: el.style.getPropertyValue("display"), priority: el.style.getPropertyPriority("display") });
      }
      el.style.setProperty("display", "none", "important");
    }
    return contentHidden.size;
  };
`;

const CLAIM_FILTER_JS = `
  const questIdOf = el => {
    const key = Object.keys(el).find(k => k.startsWith("__reactFiber$"));
    let fiber = key ? el[key] : null;
    for (let i = 0; fiber && i < 30; i++) {
      const props = fiber.memoizedProps;
      if (props && props.quest && props.quest.id) return props.quest.id;
      fiber = fiber.return;
    }
    return null;
  };

  // Everything on the quest page that is not a quest tile: the server rail, the
  // channel sidebar, the hero banner, the promos. Hiding it leaves the claimable
  // quests alone on screen. Targeted by role and by stable class fragments --
  // Discord's hashes change between builds, but these stems do not.
  const CHROME_SELECTORS = [
    '[class*="guilds_"]',
    '[class*="sidebar_"]',
    '[class*="panels_"]',
    '[class*="questHomeHeader"]',
    '[class*="heroWrapper"]',
    '[class*="heroContainer"]',
    '[class*="bannerContainer"]',
    '[class*="carousel"]',
    '[class*="upsell"]',
    '[class*="promo"]',
    'nav[class*="questNav"]'
  ];

  const conceal = el => {
    if (!el || el.style.display === "none") return false;
    el.style.setProperty("display", "none", "important");
    el.dataset.qomHidden = "1";
    return true;
  };

  const reveal = el => {
    if (!el) return;
    el.style.removeProperty("display");
    delete el.dataset.qomHidden;
  };

  const hide = el => {
    // Chrome only: never take out a block that still holds a quest we mean to show,
    // or any dialog / CAPTCHA container.
    if (
      !el ||
      el.matches('[class*=questTile], [role="dialog"], [aria-modal="true"]') ||
      el.querySelector('[class*=questTile], [role="dialog"], [aria-modal="true"], iframe[src*="captcha"], iframe[src*="hcaptcha"]')
    ) return false;
    return conceal(el);
  };

  // The element that holds every tile. Its children are the grid cells, so this
  // is both where the siblings to hide live and what a tile's cell is measured
  // against.
  const tileGrid = tiles => {
    if (!tiles.length) return null;
    let root = tiles[0];
    while (root.parentElement && root.parentElement.querySelectorAll("[class*=questTile]").length < tiles.length) {
      root = root.parentElement;
    }
    return root.parentElement || root;
  };

  // A tile is not the grid item -- it sits inside a wrapper that is. Hiding the
  // tile alone left the wrapper behind holding an empty cell, which is what
  // showed up as blank slots before the first quest.
  const cellOf = (tile, grid) => {
    let node = tile;
    while (node.parentElement && node.parentElement !== grid && node.parentElement !== document.body) {
      node = node.parentElement;
    }
    return node;
  };

  // Names are hashed and get renamed between builds -- the "INTRODUCING DISCORD
  // ORBS" hero was heroWrapper, not heroContainer, and the selector list missed
  // it. So also work structurally: hide the tile container's other children,
  // whatever they happen to be called.
  const hideBlocksAroundTiles = grid => {
    if (!grid) return 0;
    let hidden = 0;
    for (const child of Array.from(grid.children)) if (hide(child)) hidden++;
    return hidden;
  };

  const applyClaimFilter = wanted => {
    let hidden = 0, shown = 0, chrome = 0, unknown = 0;

    const tiles = Array.from(document.querySelectorAll("[class*=questTile]"));
    if (!tiles.length) {
      for (const el of document.querySelectorAll("[data-qom-hidden]")) reveal(el);
      if (typeof restorePageContent === "function") restorePageContent();
      return { hidden: 0, shown: 0, chrome: 0, unknown: 0 };
    }
    const grid = tileGrid(tiles);
    const seen = tiles.map(el => ({ el, id: questIdOf(el) }));
    // A tile whose id the fiber walk missed must not stay on screen just
    // because we could not name it -- but if the walk broke for every tile,
    // hiding them all would leave a blank page, so only trust it once one id
    // came back.
    const resolvable = seen.some(t => t.id);

    for (const { el, id } of seen) {
      const cell = cellOf(el, grid);
      if (id ? wanted.has(id) : !resolvable) {
        reveal(cell);
        reveal(el);
        shown++;
      } else {
        conceal(cell);
        hidden++;
        if (!id) unknown++;
      }
    }

    for (const selector of CHROME_SELECTORS) {
      for (const el of document.querySelectorAll(selector)) if (hide(el)) chrome++;
    }
    chrome += hideBlocksAroundTiles(grid);

    return { hidden, shown, chrome, unknown };
  };
`;

const JS_FILTER_CLAIMS = ids => `(() => {
  ${CLAIM_FILTER_JS}
  ${PAGE_CONTENT_FILTER_JS}
  const wanted = new Set(${JSON.stringify(ids)});
  if (window.__qomClaimFilter) window.__qomClaimFilter.stop();
  if (window.__qomChrome) window.__qomChrome.stop("claim view opened");

  let pending = null;
  let everOnPage = false;
  const onQuestPage = () => /^\\/quest-home(?:\\/|$)/.test(window.location.pathname);
  const run = () => {
    // Leaving the quest page means the human is done claiming. Nothing outside
    // the page can be relied on to tell us -- the manager may have been closed
    // -- and a filter left on is what turns the client into a gutted window
    // with no server rail and most of its quests missing. Off-page it must also
    // not apply at all: the chrome selectors would strip a normal client.
    if (!onQuestPage()) {
      if (!everOnPage) return { waiting: "not on the quest page yet" };
      window.__qomClaimFilter.stop();
      return { stopped: "navigated away" };
    }
    everOnPage = true;
    const result = applyClaimFilter(wanted);
    if (result.shown > 0 || document.querySelector("[class*=questTile]")) {
      result.content = filterPageContent();
    }
    return result;
  };
  // Discord repaints the list constantly, so reapply -- debounced, or the
  // observer feeds itself the style changes it just made.
  const observer = new MutationObserver(() => {
    if (pending) return;
    pending = setTimeout(() => { pending = null; run(); }, 250);
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["aria-label", "class", "role"] });

  // Last resort for a client left sitting on the quest page: undo ourselves
  // rather than stay applied for the life of the session.
  const ttl = setTimeout(() => window.__qomClaimFilter && window.__qomClaimFilter.stop(), 20 * 60 * 1000);

  window.__qomClaimFilter = {
    stop() {
      observer.disconnect();
      if (pending) clearTimeout(pending);
      clearTimeout(ttl);
      restorePageContent();
      for (const el of document.querySelectorAll("[class*=questTile]")) el.style.removeProperty("display");
      // Only put back what we took away: the marker says it was us.
      for (const el of document.querySelectorAll("[data-qom-hidden]")) {
        el.style.removeProperty("display");
        delete el.dataset.qomHidden;
      }
      delete window.__qomClaimFilter;
    }
  };
  return run();
})()`;

const JS_GET_NITRO_OFFERS = `(async () => {
  const V = window.Vencord || window.Equicord;
  const out = { ok: false, offers: [], error: null };
  try {
    const http = ${JS_GET_NATIVE_HTTP};
    if (!http || typeof http.get !== 'function') { out.error = 'Mô-đun yêu cầu cửa hàng chưa sẵn sàng. Vui lòng thử lại khi Discord đã sẵn sàng.'; return out; }
    const res = await http.get({
      url: "/collectibles-shop?tab=orbs&include_bundles=true&variants_return_style=2&skip_num_categories=0",
      retries: 0, failImmediatelyWhenRateLimited: true
    });
    const seen = new Set();
    const walk = node => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) { node.forEach(walk); return; }
      if (node.sku_id && node.name && node.prices) {
        let orbs = null;
        const stack = [node.prices];
        while (stack.length) {
          const item = stack.pop();
          if (!item || typeof item !== "object") continue;
          if (Array.isArray(item)) { stack.push(...item); continue; }
          if (item.currency === "discord_orb" && typeof item.amount === "number") { orbs = item.amount; break; }
          stack.push(...Object.values(item));
        }
        // This endpoint contains Nitro credits as well as cosmetics.
        // Recognize Nitro credits across all languages (Turkish "3 Günlük Nitro Kredisi", English "3-day nitro credit", etc.).
        const nameLower = (node.name || "").toLowerCase();
        const isNitro = nameLower.includes("nitro");
        if (isNitro && Number.isInteger(orbs) && orbs > 0 && !seen.has(node.sku_id)) {
          seen.add(node.sku_id);
          out.offers.push({ skuId: node.sku_id, name: node.name, orbs });
        }
      }
      for (const key of Object.keys(node)) walk(node[key]);
    };
    walk(res.body);
    out.offers.sort((a, b) => a.orbs - b.orbs);
    out.ok = true;
  } catch (e) {
    out.error = (e && e.body ? JSON.stringify(e.body) : String(e)).slice(0, 200);
  }
  return out;
})()`;

function redeemSkuSnippet(skuId) {
  return `(async () => {
  const V = window.Vencord || window.Equicord;
  const out = { ok: false, error: null };
  const store = (${JS_SAFE_WEBPACK}).findStore("VirtualCurrencyStore");
  out.balanceBefore = store && typeof store.getCurrentBalance === "function" ? store.getCurrentBalance() : null;

  const redeem = (${JS_SAFE_WEBPACK}).findByCode("VIRTUAL_CURRENCY_SKU_REDEEM");
  if (typeof redeem !== "function") { out.error = "redeem-action-not-found"; return out; }

  let failure = null;
  let entitlements = null;
  try {
    await redeem({
      skuId: ${JSON.stringify(skuId)},
      // The endpoint takes it as checkout_session_id; the shop passes its
      // checkout load id, and any correlation id is accepted.
      loadId: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now())),
      onRedeemSucceed: list => { entitlements = list; },
      onRedeemFail: err => { failure = err; }
    });
  } catch (e) {
    failure = e;
  }

  if (failure) {
    out.error = (failure && (failure.message || failure.body && JSON.stringify(failure.body)) || String(failure)).slice(0, 300);
    out.status = failure && failure.status;
    return out;
  }

  // The action refetches the balance, but not instantly.
  for (let i = 0; i < 12; i++) {
    await new Promise(r => setTimeout(r, 500));
    const now = store.getCurrentBalance();
    if (typeof now === "number" && now !== out.balanceBefore) { out.balanceAfter = now; break; }
  }
  if (out.balanceAfter === undefined) out.balanceAfter = store.getCurrentBalance();

  out.entitlements = (entitlements || []).map(e => ({ id: e.id, skuId: e.sku_id, endsAt: e.ends_at || null }));
  out.ok = true;
  return out;
})()`;
}

const JS_STOP_ALL_QUESTS = `(() => {
  for (const operation of (window.__orbQuestStarts?.values() || [])) operation.canceled = true;
  return { ok: true, stopped: [], stoppedIds: [], error: null };
})()`;

function stopOneSnippet(questId, expectedUserId = null) {
  return `(() => {
  if (${JSON.stringify(expectedUserId)} && (${JS_GET_USER})?.id !== ${JSON.stringify(expectedUserId)}) return { ok: false, error: 'identity-changed' };
  const operation = window.__orbQuestStarts?.get(${JSON.stringify(questId)});
  if (operation) operation.canceled = true;
  return { ok: true, stopped: true, error: null };
})()`;
}

const JS_CLEAR_CLAIM_FILTER = `(() => {
  if (!window.__qomClaimFilter) return { cleared: false };
  window.__qomClaimFilter.stop();
  return { cleared: true };
})()`;

const JS_SILENCE_DEVICE_POPUP = `(() => {
  try {
    const V = window.Vencord || window.Equicord;
    const FD = V && V.Webpack && V.Webpack.Common && V.Webpack.Common.FluxDispatcher;
    if (!FD) return { ok: false, reason: "no dispatcher" };
    const store = V.Webpack.findStore ? (${JS_SAFE_WEBPACK}).findStore("ConnectedDeviceStore") : null;
    const before = store && store.getState ? store.getState().neverShowModal === true : null;
    if (before === true) return { ok: true, already: true };
    FD.dispatch({ type: "CONNECTED_DEVICE_NEVER_SHOW_MODAL" });
    const after = store && store.getState ? store.getState().neverShowModal === true : null;
    return { ok: true, already: false, confirmed: after };
  } catch (e) {
    return { ok: false, reason: String(e) };
  }
})()`;

const JS_QUIET_NOTIFICATIONS = `(() => {
  try { return (${quietPrivateClientUi.toString()})(window,document,()=>(${JS_SAFE_WEBPACK}).findStore('NoticeStore')); }
  catch(e){return{ok:false,reason:String(e)};}
})()`;

const JS_SHOW_WINDOW = `(() => {
  try {
    const w = window.DiscordNative && window.DiscordNative.window;
    if (!w) return { shown: false, reason: "no DiscordNative" };
    w.restore();
    w.focus();
    return { shown: true };
  } catch (e) {
    return { shown: false, reason: String(e) };
  }
})()`;

const JS_OPEN_CLAIMS = `(async () => {
  const V = window.Vencord || window.Equicord;
  const QuestStore = ${JS_GET_QUEST_STORE};
  const quests = QuestStore ? (${JS_EXTRACT_QUESTS})(QuestStore) : [];
  const toClaim = quests.filter(quest => quest.userStatus && quest.userStatus.completedAt && !quest.userStatus.claimedAt);
  const out = {
    ok: true,
    toClaim: toClaim.map(q => q.id),
    names: toClaim.map(q => (q.config && q.config.messages && q.config.messages.questName) || q.id)
  };
  if (!out.toClaim.length) return out;

  try {
    // Route through Discord's own router: assigning location.href reloads the
    // whole client, which would throw away the filter we are about to inject
    // (and take ~20s to come back).
    const router = V.Webpack.Common && V.Webpack.Common.NavigationRouter;
    if (!/\\/quest-home/.test(window.location.href || "")) {
      if (router && typeof router.transitionTo === "function") {
        router.transitionTo("/quest-home");
      } else {
        window.location.href = window.location.origin + "/quest-home";
      }
    }
    if (window.location.hash) window.location.hash = "";
    await new Promise(res => setTimeout(res, 2000));
  } catch (e) {
    out.error = String(e);
  }
  return out;
})()`;

function openShopSnippet(orbs = false) {
  return `(async () => {
  const V = window.Vencord || window.Equicord;
  const out = { ok: false, url: null, tried: [] };
  // Only routes worth trying. /store is deliberately absent: it moves the URL
  // and renders nothing, which is the worst of both.
  // Native Routes.COLLECTIBLES_SHOP_WITH_TAB and ShopTab.ORBS: /shop?tab=orbs.
  // Never silently drop a requested Orbs tab through the generic fallback.
  const routes = ${JSON.stringify(orbs ? ['/shop?tab=orbs'] : ['/shop', '/collectibles-shop'])};
  const requestedTab = ${JSON.stringify(orbs ? 'orbs' : null)};
  const routeMatches = route => {
    const actual = new URL(window.location.href), target = new URL(route, actual.origin);
    return actual.pathname === target.pathname && (!requestedTab || actual.searchParams.get('tab') === requestedTab);
  };
  const shopIsOnScreen = () =>
    !!document.querySelector('[class*="productCard"], [class*="collectible"], [class*="shopPage"], [class*="storefront"]');
  try {
    const router = V && V.Webpack && V.Webpack.Common && V.Webpack.Common.NavigationRouter;
    if (!router || typeof router.transitionTo !== "function") {
      out.error = "no-router";
      return out;
    }
    let moved = null;
    for (const route of routes) {
      out.tried.push(route);
      router.transitionTo(route);
      // The route change is synchronous; the page under it is not, and the
      // catalogue is fetched. Give it time rather than a single look.
      for (let i = 0; i < 12; i++) {
        await new Promise(r => setTimeout(r, 400));
        out.url = window.location.href || "";
        if (!routeMatches(route)) break;   // route/tab not recognised
        if (shopIsOnScreen()) {
          out.ok = true;
          out.route = route;
          return out;
        }
      }
      if (out.url && routeMatches(route)) moved = route;
    }
    if (moved) {
      // Landed somewhere plausible with nothing we recognise on it.
      out.ok = true;
      out.route = moved;
      out.unverified = true;
      return out;
    }
    out.error = "no-shop-route";
  } catch (e) {
    out.error = String(e);
  }
  return out;
})()`;
}
const JS_OPEN_SHOP = openShopSnippet();
const JS_OPEN_ORBS_SHOP = openShopSnippet(true);

const JS_RESET_FETCH_THROTTLES = `(() => {
  const had = { orbs: !!window.__qomOrb, quests: !!window.__qomQuestFetch };
  // Retained for compatibility with old callers; reconnect/loading timeouts
  // cannot erase pending work or server-requested backoff.
  return had;
})()`;

const JS_OPEN_QUESTS = `(async () => {
  const V = window.Vencord || window.Equicord;
  const out = { ok: false, url: null, route: "/quest-home" };
  const questsOnScreen = () =>
    !!document.querySelector('[class*="questTile"], [class*="questCard"], [class*="questHome"], [class*="questsList"], [class*="quest_"], [class*="quest"], [data-quest-id], [class*="tiles_"], [aria-label*="Quest"], [aria-label*="Görev"]');
  try {
    const router = V && V.Webpack && V.Webpack.Common && V.Webpack.Common.NavigationRouter;
    if (!router || typeof router.transitionTo !== "function") {
      out.error = "no-router";
      return out;
    }
    router.transitionTo("/quest-home");
    for (let i = 0; i < 15; i++) {
      await new Promise(r => setTimeout(r, 400));
      out.url = window.location.href || "";
      if (out.url.indexOf("/quest-home") === -1) break;
      if (questsOnScreen()) {
        out.ok = true;
        return out;
      }
    }
    if (out.url && out.url.indexOf("/quest-home") !== -1) {
      // The route took but nothing recognisable is on it. An account with no
      // quests at all looks exactly like this, so it is not an error.
      out.ok = true;
      out.unverified = true;
      return out;
    }
    out.error = "no-quest-route";
  } catch (e) {
    out.error = String(e);
  }
  return out;
})()`;

const CLIENT_CHROME_SELECTORS = [
  "guilds_", "sidebar_", "panels_",
  "guilds", "sidebar", "panels",
  'nav[aria-label*="Servers"]', 'nav[aria-label*="Sunucular"]', 'aside[class*="sidebar"]'
];

const stripToPageSnippet = (route, extra, filterContent = true) => `(() => {
  ${PAGE_CONTENT_FILTER_JS}
  const SELECTORS = ${JSON.stringify(CLIENT_CHROME_SELECTORS.map(sel => (sel.startsWith('[') || sel.startsWith('nav') || sel.startsWith('aside')) ? sel : '[class*="' + sel + '"]'))};
  const EXTRA = ${JSON.stringify(extra || [])};
  const KEEP = '[class*="questTile"], [class*="productCardContainer"]';
  const ROUTE = ${JSON.stringify(route)};
  const FILTER_CONTENT = ${JSON.stringify(filterContent)};
  if (window.__qomClaimFilter) window.__qomClaimFilter.stop();
  if (window.__qomChrome) window.__qomChrome.stop("replaced");

  const conceal = el => {
    if (!el || el.style.display === "none") return false;
    el.style.setProperty("display", "none", "important");
    el.dataset.qomHidden = "1";
    return true;
  };

  let pending = null;
  let everOnPage = false;
  const onPage = () => window.location.pathname === ROUTE || window.location.pathname.startsWith(ROUTE + "/");
  const run = () => {
    if (!onPage()) {
      if (!everOnPage) return { waiting: "not on " + ROUTE + " yet" };
      window.__qomChrome.stop("navigated to " + window.location.href);
      return { stopped: "navigated away" };
    }
    everOnPage = true;
    let hidden = 0;
    let banners = 0;
    for (const selector of SELECTORS) {
      for (const el of document.querySelectorAll(selector)) if (conceal(el)) hidden++;
    }
    for (const selector of EXTRA) {
      for (const el of document.querySelectorAll(selector)) {
        if (el.querySelector(KEEP)) continue;
        if (conceal(el)) banners++;
      }
    }
    return { hidden, banners, content: FILTER_CONTENT ? filterPageContent() : null };
  };

  // Discord rebuilds this chrome as the client settles, so it is reapplied --
  // debounced, or the observer feeds itself the style changes it just made.
  const observer = new MutationObserver(() => {
    if (pending) return;
    pending = setTimeout(() => { pending = null; run(); }, 250);
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["aria-label", "class", "role"] });

  // Last resort. With the rail and the sidebar gone there is nothing to click to
  // leave this page, so a strip that outlives its window would trap the client.
  const ttl = setTimeout(() => window.__qomChrome && window.__qomChrome.stop("20-minute deadline"), 20 * 60 * 1000);

  window.__qomChrome = {
    // Why it let go, left on the page after the object is gone: a strip that
    // vanishes on its own is otherwise indistinguishable from one that never
    // applied, and the two have completely different fixes.
    stop(reason) {
      window.__qomChromeStopped = { reason: reason || "asked", at: Date.now(), url: location.href };
      observer.disconnect();
      if (pending) clearTimeout(pending);
      clearTimeout(ttl);
      restorePageContent();
      // Only put back what we took away: the marker says it was us, so anything
      // Discord itself had hidden stays hidden.
      for (const el of document.querySelectorAll("[data-qom-hidden]")) {
        el.style.removeProperty("display");
        delete el.dataset.qomHidden;
      }
      delete window.__qomChrome;
    }
  };
  return run();
})()`;

const JS_RESTORE_CHROME = `(() => {
  if (window.__qomChrome) { window.__qomChrome.stop("restored by the app"); return { restored: true }; }
  return { restored: false, stopped: window.__qomChromeStopped || null };
})()`;

function JS_PIN_TITLE(title) {
  return `(() => {
  const wanted = ${JSON.stringify(title)};
  if (window.__qomTitle) window.__qomTitle.stop();

  let el = document.querySelector("title");
  if (!el) { el = document.createElement("title"); (document.head || document.documentElement).appendChild(el); }
  if (el.textContent !== wanted) el.textContent = wanted;

  // Swallowing the writes matters more than correcting them afterwards. Every
  // real change to the page title makes Discord's shell rewrite the native
  // window title as "<page title> - Discord", undoing the exact title we set
  // from outside -- and an unread DM alone is enough to trigger it. With the
  // setter shadowed, Discord's assignments never reach the element, no title
  // event fires, and the window keeps the name we gave it.
  try {
    Object.defineProperty(document, "title", {
      configurable: true,
      get() { return wanted; },
      set() { /* dropped */ }
    });
  } catch (e) { /* fall back to the observer below */ }

  // Anything that edits the <title> element directly still gets caught here.
  const observer = new MutationObserver(() => {
    if (el.textContent !== wanted) el.textContent = wanted;
  });
  observer.observe(document.head || document.documentElement, { childList: true, subtree: true, characterData: true });

  window.__qomTitle = {
    stop() {
      observer.disconnect();
      delete document.title;
      delete window.__qomTitle;
    }
  };
  return { ok: true, title: document.title, element: el.textContent };
})()`;
}

const JS_NAVIGATE_LOGIN = `(async () => {
  try {
    const target = window.location.origin + "/login";
    if ((window.location.href || "").indexOf("/login") === -1) {
      window.location.href = target;
    }
    return { ok: true, target };
  } catch (e) { return { ok: false, error: String(e) }; }
})()`;

const JS_LOGIN_FORM_READY = `(() => {
  const email = document.querySelector('input[name="email"]') ||
    document.querySelector('input[autocomplete~="username"]') ||
    document.querySelector('input[type="email"]');
  const pw = document.querySelector('input[name="password"]') || document.querySelector('input[type="password"]');
  return { ready: !!(email && pw), url: window.location.href };
})()`;

function JS_INJECT_TOKEN(token) {
  return `(() => {
  try {
    const rawVal = JSON.stringify(${JSON.stringify(token)});
    try {
      const iframe = document.createElement("iframe");
      document.body.appendChild(iframe);
      iframe.contentWindow.localStorage.setItem("token", rawVal);
      iframe.remove();
    } catch (e) {}
    window.localStorage.setItem("token", rawVal);
    setTimeout(() => { location.reload(); }, 150);
    return { ok: true };
  } catch (e) { return { ok: false, error: String(e) }; }
})()`;
}

function JS_LOGIN_TOKEN(token) {
  return `(async () => {
  const tokenStr = ${JSON.stringify(token)};
  const rawVal = JSON.stringify(tokenStr);

  // 1. Set localStorage immediately (both window and iframe)
  try {
    const iframe = document.createElement("iframe");
    document.body.appendChild(iframe);
    iframe.contentWindow.localStorage.setItem("token", rawVal);
    iframe.remove();
    window.localStorage.setItem("token", rawVal);
  } catch (e) {}

  const V = window.Vencord || window.Equicord;
  const SW = (${JS_SAFE_WEBPACK});
  if (!V && !SW) {
    setTimeout(() => { location.reload(); }, 200);
    return { ok: true, used: "localStorage-only" };
  }

  try {
    // 2. Dispatch LOGIN / LOGIN_SUCCESS to FluxDispatcher if available
    try {
      const Dispatcher = (V?.Webpack?.Common || V?.Webpack?.common)?.FluxDispatcher || (SW && SW.find(m => m && typeof m.dispatch === "function" && typeof m.register === "function"));
      if (Dispatcher) {
        Dispatcher.dispatch({ type: "LOGIN", token: tokenStr });
        Dispatcher.dispatch({ type: "LOGIN_SUCCESS", token: tokenStr });
      }
    } catch (e) {}

    // 3. Find login module with short bounded wait (max 4 seconds, not 60 seconds)
    let m = null;
    const finders = [
      () => SW && SW.findByProps("loginToken"),
      () => SW && SW.find(x => x && (typeof x.loginToken === "function" || typeof x.switchAccountToken === "function")),
      () => SW && SW.findByProps("switchAccountToken"),
      () => SW && SW.findByProps("login", "logout")
    ];
    for (let i = 0; i < 8 && !m; i++) {
      for (const f of finders) {
        try { const candidate = f(); if (candidate) { m = candidate; break; } } catch (e) {}
      }
      if (!m) await new Promise(r => setTimeout(r, 500));
    }

    let used = null;
    if (m) {
      if (typeof m.loginToken === "function") {
        try {
          // Race with 2.5s timeout so gateway stalls don't freeze the evaluator
          await Promise.race([
            Promise.resolve(m.loginToken(tokenStr, false)),
            new Promise(r => setTimeout(r, 2500))
          ]);
          used = "loginToken";
        } catch (e) {
          if (typeof m.switchAccountToken === "function") {
            await Promise.race([
              Promise.resolve(m.switchAccountToken(tokenStr, false)),
              new Promise(r => setTimeout(r, 2500))
            ]);
            used = "switchAccountToken";
          }
        }
      } else if (typeof m.switchAccountToken === "function") {
        await Promise.race([
          Promise.resolve(m.switchAccountToken(tokenStr, false)),
          new Promise(r => setTimeout(r, 2500))
        ]);
        used = "switchAccountToken";
      } else if (typeof m.login === "function") {
        try {
          m.login({ token: tokenStr });
          used = "login";
        } catch (e) {}
      }
    }

    if (!used) {
      setTimeout(() => { location.reload(); }, 200);
      used = "localStorage-reload";
    }

    return { ok: true, used };
  } catch (e) {
    try { setTimeout(() => { location.reload(); }, 200); } catch (_) {}
    return { ok: false, error: String(e) };
  }
})()`;
}

function JS_FILL_LOGIN(username, password) {
  return `(() => {
  try {
    // Assign through the native setter so React's value tracker sees a change
    // and does not swallow the input event -- setting el.value directly on a
    // controlled input is reverted on the next render.
    //
    // getOwnPropertyDescriptor returns the descriptor, not the setter: calling
    // .call on it threw "setter.call is not a function" on every attempt, so
    // both fields stayed empty and no login was ever submitted. Measured on the
    // live form: email "" and password length 0 after a fill.
    const setVal = (el, v) => {
      const proto = window.HTMLInputElement && window.HTMLInputElement.prototype;
      const desc = proto && Object.getOwnPropertyDescriptor(proto, "value");
      if (desc && typeof desc.set === "function") desc.set.call(el, v);
      else el.value = v;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    };
    // The live field carries autocomplete="username webauthn", so an exact
    // match never fired and this fallback was dead. ~= is the operator for a
    // space-separated token list.
    const email = document.querySelector('input[name="email"]') ||
      document.querySelector('input[autocomplete~="username"]') ||
      document.querySelector('input[type="email"]');
    const pw = document.querySelector('input[name="password"]') || document.querySelector('input[type="password"]');
    if (!email || !pw) return { ok: false, reason: "login form not found" };
    setVal(email, ${JSON.stringify(username)});
    setVal(pw, ${JSON.stringify(password)});
    const submit = document.querySelector('button[type="submit"]');
    if (!submit) return { ok: true, submitted: false, reason: "no submit button" };
    if (submit.disabled) return { ok: true, submitted: false, reason: "submit button disabled" };
    // React needs a tick to take the two values in before the button means
    // anything, but reporting "submitted" before the click has happened made a
    // failed click look like a successful one.
    return new Promise(resolve => {
      setTimeout(() => {
        try {
          submit.click();
          resolve({ ok: true, submitted: true });
        } catch (e) {
          resolve({ ok: false, error: String(e) });
        }
      }, 300);
    });
  } catch (e) { return { ok: false, error: String(e) }; }
})()`;
}

function supportConversationSnippet(userId, recipientId) {
  return `(async () => {
    const userId = ${JSON.stringify(userId)}, recipientId = ${JSON.stringify(recipientId)};
    try {
      const W = (${JS_SAFE_WEBPACK});
      const channels = W.findStore('ChannelStore'), relationships = W.findStore('RelationshipStore');
      const opener = W.find(x => x && typeof x.openPrivateChannel === 'function');
      const valid = () => {
        const session = ${JS_GET_SESSION};
        return session?.userId === userId && relationships?.getRelationshipType(recipientId) === 1;
      };
      if (!valid() || !opener || typeof channels?.getChannel !== 'function') return { ok: false, error: 'support-conversation-unavailable' };
      // Release an earlier shop/quest strip before navigating to this DM.
      if (window.__qomChrome) window.__qomChrome.stop('opening support conversation');
      // Same signature used by the native Friends menu. Never join a call,
      // add a friend or submit a message. It also fills native ChannelStore.
      const previousPath = window.location.pathname;
      let openFailed = false;
      Promise.resolve(opener.openPrivateChannel({ recipientIds: recipientId, joinCall: false })).catch(() => { openFailed = true; });
      for (let i = 0; i < 20; i++) {
        await new Promise(resolve => setTimeout(resolve, 250));
        if (!valid()) return { ok: false, error: 'support-conversation-changed' };
        if (openFailed) return { ok: false, error: 'support-conversation-unavailable' };
        const match = /^\\/channels\\/@me\\/(\\d+)$/.exec(window.location.pathname);
        if (!match) continue;
        const channel = channels.getChannel(match[1]);
        if (!channel) continue;
        if (channel.type !== 1 || channel.id !== match[1] || !Array.isArray(channel.recipients) || channel.recipients.length !== 1 || String(channel.recipients[0]) !== recipientId) {
          if (window.location.pathname === previousPath) continue;
          return { ok: false, error: 'support-conversation-recipient-changed' };
        }
        if (document.querySelector('[class*="chatContent_"], [data-list-id="chat-messages"]')) return { ok: true, route: window.location.pathname };
      }
      return { ok: false, error: 'support-conversation-not-ready' };
    } catch { return { ok: false, error: 'support-conversation-unavailable' }; }
  })()`;
}

function supportFriendRequestSnippet(username, note, userId, requestId, replacePending = false, recipientId = null) {
  const { useSupportFriendForm } = require("./supportForm");
  return `(${useSupportFriendForm.toString()})(${JSON.stringify({ username, note, userId, requestId, replacePending, recipientId })}, () => ${JS_GET_SESSION}, {}, () => {
    try { const store = (${JS_SAFE_WEBPACK}).findStore('RelationshipStore'); return store?.getRelationshipType(${JSON.stringify(recipientId)}) ?? null; } catch { return null; }
  })`;
}
function autoClaimSnippet(questId) {
  return `(async () => {
    const id = ${JSON.stringify(questId)};
    const out = { ok: false, claimed: false, error: null };
    const V = window.Vencord || window.Equicord;
    try {
      // 1. Webpack QuestsActionCreators
      let actionModule = null;
      try {
        actionModule = (${JS_SAFE_WEBPACK}).findByProps("claimReward");
      } catch {}
      if (actionModule && typeof actionModule.claimReward === "function") {
        try {
          await actionModule.claimReward(id, { location: 1, platform: 1 });
          out.claimed = true;
          out.method = "action-creator";
        } catch (e) {
          try {
            await actionModule.claimReward(id);
            out.claimed = true;
            out.method = "action-creator-simple";
          } catch (e2) {
            out.actionError = String(e2);
          }
        }
      }

      // 2. Direct RestAPI fallback (/claim and /claim-reward)
      if (!out.claimed) {
        try {
          const facade = (V?.Webpack?.Common || V?.Webpack?.common)?.RestAPI;
          const resolve = facade?.[Symbol.for('vencord.lazy.get')];
          const http = typeof resolve === 'function' ? resolve.call(facade) : facade;
          if (http && typeof http.post === "function") {
            let res = null;
            try {
              res = await http.post({
                url: '/quests/' + id + '/claim',
                body: { location: 1, platform: 1 }
              });
            } catch {
              res = await http.post({
                url: '/quests/' + id + '/claim-reward',
                body: { location: 1, platform: 1 }
              });
            }
            if (res && (res.ok || res.status === 200 || res.body?.claimed_at)) {
              out.claimed = true;
              out.method = "rest-api";
            }
          }
        } catch (e) {
          out.httpError = String(e);
        }
      }

      // 3. Fallback: DOM click if visible
      try {
        const buttons = Array.from(document.querySelectorAll('button, [role="button"]'));
        const claimBtn = buttons.find(b => {
          const text = (b.textContent || b.getAttribute('aria-label') || '').toLowerCase();
          return text.includes('claim') || text.includes('ödül') || text.includes('claim reward');
        });
        if (claimBtn) {
          claimBtn.click();
          out.claimed = true;
          out.method = "dom-click";
        }
      } catch {}

      // Check QuestStore
      try {
        const QuestStore = ${JS_GET_QUEST_STORE};
        const q = (${JS_GET_SINGLE_QUEST})(QuestStore, id);
        if (q?.userStatus?.claimedAt) out.claimed = true;
      } catch {}

      out.ok = true;
      return out;
    } catch (err) {
      out.error = String(err);
      return out;
    }
  })()`;
}

function pingVideoProgressSnippet(questId, timestamp) {
  return `(async () => {
    const id = ${JSON.stringify(questId)};
    const ts = Number(${JSON.stringify(timestamp)});
    const out = { ok: false, completed: false, error: null };
    const V = window.Vencord || window.Equicord;
    try {
      // 1. DOM'daki video elementini sessize al ve arka planda oynat
      try {
        const video = document.querySelector('video');
        if (video) {
          video.muted = true;
          if (video.paused) video.play().catch(() => {});
        }
      } catch {}

      // 2. Discord'un resmi iç RestAPI facade'i ile video-progress gönder
      const facade = (V?.Webpack?.Common || V?.Webpack?.common)?.RestAPI;
      const resolve = facade?.[Symbol.for('vencord.lazy.get')];
      const http = typeof resolve === 'function' ? resolve.call(facade) : facade;
      if (!http || typeof http.post !== "function") {
        out.error = "http-unavailable";
        return out;
      }

      const res = await http.post({
        url: '/quests/' + id + '/video-progress',
        body: { timestamp: ts }
      });

      if (res?.body?.user_status?.completed_at || res?.body?.completed_at) {
        out.completed = true;
      }

      // 3. QuestStore kontrolü
      try {
        const QuestStore = ${JS_GET_QUEST_STORE};
        const q = (${JS_GET_SINGLE_QUEST})(QuestStore, id);
        if (q?.userStatus?.completedAt) out.completed = true;
      } catch {}

      out.ok = true;
      return out;
    } catch (err) {
      out.error = String(err);
      return out;
    }
  })()`;
}

function streamQuestHelperSnippet(questId, applicationId) {
  return `(async () => {
    const qid = ${JSON.stringify(questId)};
    const appId = ${JSON.stringify(applicationId)};
    const out = { ok: false, inVoice: false, streamTriggered: false };
    const V = window.Vencord || window.Equicord;
    try {
      const VoiceStateStore = (${JS_SAFE_WEBPACK}).findStore("VoiceStateStore");
      const UserStore = (${JS_SAFE_WEBPACK}).findStore("UserStore");
      const currentUser = UserStore?.getCurrentUser();
      const voiceState = currentUser ? VoiceStateStore?.getVoiceStateForUser(currentUser.id) : null;
      if (voiceState && voiceState.channelId) {
        out.inVoice = true;
        out.channelId = voiceState.channelId;
        out.guildId = voiceState.guildId;

        const StreamActions = (${JS_SAFE_WEBPACK}).findByProps("startStream");
        if (StreamActions && typeof StreamActions.startStream === "function") {
          try {
            await StreamActions.startStream(voiceState.guildId, voiceState.channelId, {
              pid: null,
              sourceId: "prepicked:" + appId,
              sourceName: "Game"
            });
            out.streamTriggered = true;
          } catch (e) {
            out.streamError = String(e);
          }
        }
      }

      const streamKey = voiceState ? (voiceState.guildId ? \`guild:\${voiceState.guildId}:\${voiceState.channelId}:\${currentUser.id}\` : \`call:\${voiceState.channelId}:\${currentUser.id}\`) : null;
      if (streamKey) {
        try {
          const facade = (V?.Webpack?.Common || V?.Webpack?.common)?.RestAPI;
          const resolve = facade?.[Symbol.for('vencord.lazy.get')];
          const http = typeof resolve === 'function' ? resolve.call(facade) : facade;
          if (http && typeof http.post === "function") {
            await http.post({
              url: '/quests/' + qid + '/heartbeat',
              body: { stream_key: streamKey, terminal: false }
            });
            out.heartbeatSent = true;
          }
        } catch (e) {}
      }

      out.ok = true;
      return out;
    } catch (err) {
      out.error = String(err);
      return out;
    }
  })()`;
}

function pingGameHeartbeatSnippet(questId, appId, terminal = false) {
  return `(async () => {
    const id = ${JSON.stringify(questId)};
    const applicationId = ${JSON.stringify(appId)};
    const isTerminal = Boolean(${JSON.stringify(terminal)});
    const out = { ok: false, sent: false, completed: false, progress: 0, error: null };
    const V = window.Vencord || window.Equicord;
    try {
      // 1. Kullanıcının bilgisayarındaki gerçek oyunlara overlay enjekte edilmesini engelle
      try {
        const RunningGameStore = (${JS_SAFE_WEBPACK}).findStore("RunningGameStore");
        if (RunningGameStore && !window.__orbOverlayHookDisabled) {
          window.__orbOverlayHookDisabled = true;
          if (typeof RunningGameStore.getOverlayEnabledForGame === "function") {
            RunningGameStore.getOverlayEnabledForGame = () => false;
          }
        }
      } catch {}

      // 2. QuestsActionCreators ile masaüstü kalp atışı gönder (stream_key & application_id ile)
      let actionModule = null;
      try {
        actionModule = (${JS_SAFE_WEBPACK}).findByProps("sendHeartbeat") || (${JS_SAFE_WEBPACK}).findByProps("claimReward");
      } catch {}
      if (actionModule && typeof actionModule.sendHeartbeat === "function") {
        try {
          await actionModule.sendHeartbeat(id, {
            stream_key: "game:" + applicationId,
            application_id: applicationId,
            platform: 1,
            terminal: isTerminal
          });
          out.sent = true;
          out.method = "action-creator-streamkey";
        } catch (e) {
          try {
            await actionModule.sendHeartbeat(id, { platform: 1, terminal: isTerminal });
            out.sent = true;
            out.method = "action-creator-platform";
          } catch (e2) {
            out.actionError = String(e2);
          }
        }
      }

      // 3. RestAPI doğrudan POST fallback
      if (!out.sent) {
        try {
          const facade = (V?.Webpack?.Common || V?.Webpack?.common)?.RestAPI;
          const resolve = facade?.[Symbol.for('vencord.lazy.get')];
          const http = typeof resolve === 'function' ? resolve.call(facade) : facade;
          if (http && typeof http.post === "function") {
            let res = null;
            try {
              res = await http.post({
                url: '/quests/' + id + '/heartbeat',
                body: {
                  stream_key: "game:" + applicationId,
                  application_id: applicationId,
                  platform: 1,
                  terminal: isTerminal
                }
              });
            } catch (errPost) {
              res = await http.post({
                url: '/quests/' + id + '/heartbeat',
                body: { platform: 1, terminal: isTerminal }
              });
            }
            if (res && (res.ok || res.status === 200 || res.body?.user_status || res.body?.progress != null)) {
              out.sent = true;
              out.method = "rest-api";
              const userStatus = res.body?.user_status || res.body;
              if (userStatus?.completed_at) out.completed = true;
              if (userStatus?.progress != null) out.progress = userStatus.progress;
            }
          }
        } catch (e) {
          out.httpError = String(e);
        }
      }

      // 4. QuestStore kontrolü
      try {
        const QuestStore = ${JS_GET_QUEST_STORE};
        const q = (${JS_GET_SINGLE_QUEST})(QuestStore, id);
        if (q?.userStatus) {
          if (q.userStatus.completedAt) out.completed = true;
          if (q.userStatus.progress != null) out.progress = q.userStatus.progress;
        }
      } catch {}

      out.ok = true;
      return out;
    } catch (err) {
      out.error = String(err);
      return out;
    }
  })()`;
}

function pingConsoleHeartbeatSnippet(questId, platform = 2, terminal = false) {
  return `(async () => {
    const id = ${JSON.stringify(questId)};
    const platformId = Number(${JSON.stringify(platform)}) || 2; // 2 = Xbox, 3 = PlayStation
    const isTerminal = Boolean(${JSON.stringify(terminal)});
    const out = { ok: false, sent: false, completed: false, progress: 0, error: null };
    const V = window.Vencord || window.Equicord;
    try {
      // 1. QuestsActionCreators via Webpack
      let actionModule = null;
      try {
        actionModule = (${JS_SAFE_WEBPACK}).findByProps("sendHeartbeat") || (${JS_SAFE_WEBPACK}).findByProps("claimReward");
      } catch {}
      if (actionModule && typeof actionModule.sendHeartbeat === "function") {
        try {
          await actionModule.sendHeartbeat(id, { platform: platformId, terminal: isTerminal });
          out.sent = true;
          out.method = "action-creator";
        } catch (e) {
          out.actionError = String(e);
        }
      }

      // 2. Direct RestAPI Fallback: POST /quests/{id}/heartbeat
      if (!out.sent) {
        try {
          const facade = (V?.Webpack?.Common || V?.Webpack?.common)?.RestAPI;
          const resolve = facade?.[Symbol.for('vencord.lazy.get')];
          const http = typeof resolve === 'function' ? resolve.call(facade) : facade;
          if (http && typeof http.post === "function") {
            const res = await http.post({
              url: '/quests/' + id + '/heartbeat',
              body: { platform: platformId, terminal: isTerminal }
            });
            if (res && (res.ok || res.status === 200 || res.body?.user_status || res.body?.progress != null)) {
              out.sent = true;
              out.method = "rest-api";
              const userStatus = res.body?.user_status || res.body;
              if (userStatus?.completed_at) out.completed = true;
              if (userStatus?.progress != null) out.progress = userStatus.progress;
            }
          }
        } catch (e) {
          out.httpError = String(e);
        }
      }

      // 3. QuestStore kontrolü
      try {
        const QuestStore = ${JS_GET_QUEST_STORE};
        const q = (${JS_GET_SINGLE_QUEST})(QuestStore, id);
        if (q?.userStatus) {
          if (q.userStatus.completedAt) out.completed = true;
          if (q.userStatus.progress != null) out.progress = q.userStatus.progress;
        }
      } catch {}

      out.ok = true;
      return out;
    } catch (err) {
      out.error = String(err);
      return out;
    }
  })()`;
}

function isolateCaptchaModalSnippet() {
  return `(() => {
    try {
      const styleId = '__orb_captcha_modal_style';
      const hasCaptcha = Boolean(document.querySelector(
        'iframe[src*="captcha"], iframe[src*="hcaptcha"], iframe[title*="CAPTCHA"], [data-hcaptcha-widget-id]'
      ));
      if (!hasCaptcha) {
        const existing = document.getElementById(styleId);
        if (existing) existing.remove();
        return { ok: true, skipped: true };
      }
      let style = document.getElementById(styleId);
      if (!style) {
        style = document.createElement('style');
        style.id = styleId;
        (document.head || document.documentElement).appendChild(style);
      }
      style.textContent = \`
        /* Sol sunucu listesi, kanallar, sohbet, üst bar ve gezinti öğelerini gizle */
        nav:not(:has([class*="questTile"])),
        [class*="guilds_"]:not(:has([class*="questTile"])),
        [class*="sidebar_"]:not(:has([class*="questTile"])),
        [class*="chat_"]:not(:has([class*="questTile"])),
        [class*="title_"]:not(:has([class*="questTile"])),
        [class*="subtitleContainer_"]:not(:has([class*="questTile"])),
        [class*="membersWrap_"]:not(:has([class*="questTile"])),
        [class*="wordmark_"]:not(:has([class*="questTile"])),
        [class*="header_"]:not(:has([class*="questTile"])),
        [class*="userPanel_"]:not(:has([class*="questTile"])) {
          display: none !important;
        }

        /* Captcha modalını ekranın ortasına tam yerleştir */
        [role="dialog"], [class*="modal_"], iframe[title*="CAPTCHA"], iframe[src*="captcha"], [class*="focusLock_"] {
          position: fixed !important;
          top: 50% !important;
          left: 50% !important;
          transform: translate(-50%, -50%) !important;
          z-index: 9999999 !important;
          margin: 0 !important;
          box-shadow: 0 10px 40px rgba(0,0,0,0.8) !important;
          border-radius: 12px !important;
        }
      \`;

      try { document.title = "Xác minh bảo mật Discord (Captcha)"; } catch {}
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  })()`;
}

function removeCaptchaModalSnippet() {
  return `(() => {
    try {
      const style = document.getElementById('__orb_captcha_modal_style');
      if (style) style.remove();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  })()`;
}

function communityInviteSnippet(userId, guildId, invitePath, open = false, accept = false) {
  return `(() => {
    if (location.origin !== 'https://discord.com') return null;
    const user = ${JS_GET_USER};
    if (user?.id !== ${JSON.stringify(userId)}) return null;
    const common = (window.Vencord || window.Equicord)?.Webpack?.Common;
    const guilds = common?.GuildStore || (${JS_SAFE_WEBPACK}).findStore('GuildStore');
    if (typeof guilds?.getGuild !== 'function') return null;
    const inviteCode = String(${JSON.stringify(invitePath)} || '').replace(/^\\/?invite\\//, '').split(/[?#]/)[0];
    const inviteStore = common?.InviteStore || (${JS_SAFE_WEBPACK}).findStore('InviteStore');
    const inviteGuildId = inviteCode && typeof inviteStore?.getInvite === 'function'
      ? (inviteStore.getInvite(inviteCode)?.guild?.id || null)
      : null;
    const targetGuildId = inviteGuildId || ${JSON.stringify(guildId)};
    const member = Boolean(targetGuildId && guilds.getGuild(targetGuildId));
    const opened = location.pathname === ${JSON.stringify(invitePath)} && !location.search && !location.hash;
    if (${JSON.stringify(accept)}) {
      if (member || !opened) return { member, opened, clicked: false };
      if (document.visibilityState === 'hidden') return { member, opened, clicked: false, reason: 'cancelled' };
      if (document.querySelector?.('iframe[src*="hcaptcha.com"], iframe[src*="recaptcha"], [data-hcaptcha-widget-id]')) {
        return { member, opened, clicked: false, reason: 'verification-required' };
      }
      // Use Discord's own loaded translations, including the modern intl
      // dictionaries. A fixed shortlist missed ordinary non-English accounts.
      const uiLabels = (${require('./discordUiLabels').createDiscordUiLabels.toString()})(window);
      const normalize = value => String(value || '').replace(/\\s+/g, ' ').trim().toLocaleLowerCase();
      const labels = new Set([
        ...uiLabels('Accept Invite', ['ACCEPT_INVITE', 'GUILD_INVITE_ACCEPT_BUTTON']),
        ...uiLabels('Join Server', ['JOIN_SERVER', 'JOIN_GUILD']),
        'Join', "Accepter l'invitation", 'Rejoindre', 'Beitreten', 'Unirse', 'Entrar',
      ].map(normalize));
      const buttons = [...document.querySelectorAll('button')].filter(button =>
        !button.disabled && button.getAttribute('aria-disabled') !== 'true' &&
        button.getClientRects().length && getComputedStyle(button).visibility === 'visible' &&
        getComputedStyle(button).display !== 'none' && getComputedStyle(button).opacity !== '0' &&
        labels.has(normalize(button.textContent)));
      if (buttons.length !== 1) return { member, opened, clicked: false };
      buttons[0].click();
      return { member, opened, clicked: true };
    }
    const router = common?.NavigationRouter || (${JS_SAFE_WEBPACK}).findByProps('transitionTo');
    const navigationReady = typeof router?.transitionTo === 'function';
    if (!${JSON.stringify(open)} || member) return { member, opened, navigationReady };
    if (window.__qomChrome) window.__qomChrome.stop('opening Nexus Utility invite');
    if (!navigationReady) return { member, opened: false, navigationReady: false };
    router.transitionTo(${JSON.stringify(invitePath)});
    return { member, opened: location.pathname === ${JSON.stringify(invitePath)} };
  })()`;
}

function verifiedQuestSnippet(id, type, operation, payload = {}, expectedUserId, runToken) {
  const { nativeQuestRequest } = require('./nativeQuestRequest');
  return `(async () => {
    const webpack = (${JS_SAFE_WEBPACK});
    let cache = {};
    try {
      if (window.webpackChunkdiscord_app) {
        window.webpackChunkdiscord_app.push([[Symbol()], {}, r => { cache = r.c || {}; }]);
        window.webpackChunkdiscord_app.pop();
      }
    } catch {}
    const getUserId = () => (${JS_GET_USER})?.id;
    return (${nativeQuestRequest.toString()})(${JSON.stringify({ id, type, operation, payload, expectedUserId, runToken, deadline:Date.now()+14000 })}, {
      win: window, webpack, cache, store: ${JS_GET_QUEST_STORE}, userId: getUserId(), getUserId,
    });
  })()`;
}

function nativeRunStateSnippet(token, active) {
  return `(() => { const runs=window.__orbNativeRuns||(window.__orbNativeRuns=Object.create(null));const token=${JSON.stringify(token)},active=${JSON.stringify(active===true)};if(!active)for(const cleanup of runs[token]?.cleanups||[]){try{cleanup();}catch{}}runs[token]={active,at:Date.now(),cleanups:[]};for(const key of Object.keys(runs))if(!runs[key].active&&Date.now()-runs[key].at>3600000)delete runs[key];return true;})()`;
}

function resolveGuildEmojisSnippet(guildId, wantedNames = [
  'badge_farming',
  'orbfarmer',
  'orbfarmer_premium',
  'game_time',
  'quests~1',
  'streaming',
  'start',
  'join',
]) {
  const names = Array.isArray(wantedNames)
    ? wantedNames.map(n => String(n || '').trim()).filter(Boolean)
    : (typeof wantedNames === 'string' && wantedNames.trim() ? [wantedNames.trim()] : []);
  return `(() => {
    try {
      const common = (window.Vencord || window.Equicord)?.Webpack?.Common;
      const emojiStore = common?.EmojiStore || (${JS_SAFE_WEBPACK}).findStore('EmojiStore');
      if (!emojiStore) return {};
      const wanted = ${JSON.stringify(names)};
      const out = {};

      const normalizeKey = name => String(name || '').toLowerCase().replace(/~\\d+$/, '');
      const wantedByExact = new Map();
      const wantedByBase = new Map();
      for (const w of wanted) {
        wantedByExact.set(w.toLowerCase(), w);
        const base = normalizeKey(w);
        if (!wantedByBase.has(base)) wantedByBase.set(base, w);
      }

      const recordList = list => {
        if (!list) return;
        const arr = Array.isArray(list)
          ? list
          : (typeof list.values === 'function' ? Array.from(list.values()) : Object.values(list));
        for (const e of arr) {
          if (!e || !e.id || !e.name) continue;
          const rawLower = String(e.name).toLowerCase();
          const key = wantedByExact.get(rawLower) || wantedByBase.get(normalizeKey(rawLower));
          if (!key || Object.prototype.hasOwnProperty.call(out, key)) continue;
          out[key] = {
            id: String(e.id),
            name: String(e.name),
            animated: Boolean(e.animated),
          };
        }
      };

      const gid = ${JSON.stringify(guildId || '')};
      if (gid) {
        try { recordList(emojiStore.getGuildEmoji?.(gid)); } catch {}
        try { recordList(emojiStore.getGuilds?.()?.[gid]?.emojis); } catch {}
      }

      if (Object.keys(out).length < wanted.length) {
        try {
          const allGuilds = emojiStore.getGuilds?.();
          if (allGuilds && typeof allGuilds === 'object') {
            for (const g of Object.values(allGuilds)) {
              if (g?.emojis) recordList(g.emojis);
              if (Object.keys(out).length >= wanted.length) break;
            }
          }
        } catch {}
      }

      if (Object.keys(out).length < wanted.length) {
        try {
          const custom = emojiStore.getDisambiguatedEmojiContext?.()?.getCustomEmojis?.();
          if (custom) recordList(custom);
        } catch {}
      }

      return out;
    } catch {
      return {};
    }
  })()`;
}

module.exports = {
  resolveGuildEmojisSnippet,
  nativeRunStateSnippet,
  verifiedQuestSnippet,
  communityInviteSnippet,
  isolateCaptchaModalSnippet,
  removeCaptchaModalSnippet,
  requestGuardReadySnippet,
  ensureQuestifySnippet,
  supportConversationSnippet,
  JS_INSTALL_TRAFFIC,
  JS_SUSPEND_QUESTIFY_FOR_GUARD,
  supportFriendRequestSnippet,
  JS_GET_SESSION,
  PROBE,
  JS_GET_STATE,
  getStateSnippet,
  reloadQuestsSnippet,
  JS_ENSURE_QUESTIFY,
  listCandidatesSnippet,
  enrollOneSnippet,
  autoClaimSnippet,
  pingVideoProgressSnippet,
  pingGameHeartbeatSnippet,
  pingConsoleHeartbeatSnippet,
  streamQuestHelperSnippet,
  JS_OPEN_CLAIMS,
  JS_FILTER_CLAIMS,
  JS_GET_NITRO_OFFERS,
  redeemSkuSnippet,
  JS_STOP_ALL_QUESTS,
  stopOneSnippet,
  JS_CLEAR_CLAIM_FILTER,
  JS_OPEN_SHOP,
  JS_OPEN_ORBS_SHOP,
  JS_OPEN_QUESTS,
  JS_RESET_FETCH_THROTTLES,
  stripToPageSnippet,
  JS_RESTORE_CHROME,
  JS_SHOW_WINDOW,
  JS_SILENCE_DEVICE_POPUP,
  JS_QUIET_NOTIFICATIONS,
  JS_PIN_TITLE,
  JS_NAVIGATE_LOGIN,
  JS_LOGIN_FORM_READY,
  JS_INJECT_TOKEN,
  JS_LOGIN_TOKEN,
  JS_FILL_LOGIN,
  extractQuestMedia,
};
