

function installDiscordTraffic(window, http) {
  const existing = window.__orbDiscordTraffic;
  if (existing && existing.version === 2 && (existing.guarded || !http)) return existing;

  const lazyGet = Symbol.for("vencord.lazy.get");
  const seen = new Set();
  for (let depth = 0; http && depth < 4; depth++) {
    if (seen.has(http)) throw Object.assign(new Error("Discord request lazy target is cyclic"), { orbGuardReason: "native-http-cycle" });
    seen.add(http);
    const resolve = http[lazyGet];
    if (typeof resolve !== "function") break;
    const target = resolve.call(http);
    if (!target || target === http) throw Object.assign(new Error("Discord request lazy target unavailable"), { orbGuardReason: target === http ? "native-http-cycle" : "native-http-unresolved" });
    http = target;
    if (depth === 3 && typeof http[lazyGet] === "function") throw Object.assign(new Error("Discord request lazy target too deep"), { orbGuardReason: "native-http-too-deep" });
  }
  const state = {
    version: 2,
    until: 0,
    blocked: null,
    failure: null,
    revision: 0,
    consecutive403Quests: [],
    consecutiveQuest403: 0,
    consecutiveEnroll403: 0,
    lastQuest403Id: null,
    lastEnroll: null,
  };
  const reads = new Map();
  const cooling = new Map();
  const now = () => Date.now();
  const route = value => {
    if (typeof value !== "string") return null;
    let url;
    try { url = new URL(value, "https://discord.com"); } catch { return null; }
    if (!/^https:\/\/(?:[a-z]+\.)?discord\.com\//.test(url.href)) return null;
    const path = url.pathname.replace(/^\/api(?:\/v\d+)?/, "").replace(/\/$/, "");
    const key = path + url.search;
    if (/^\/quests(?:\/[^/]+)?$/.test(path)) return { path, key, read: true };
    const actionMatch = /^\/quests\/([^/]+)\/(enroll|video-progress|heartbeat|claim-reward)$/.exec(path);
    if (actionMatch) {
      const [, questId, action] = actionMatch;
      return {
        path,
        key,
        read: false,
        questId,
        action,
        ...(action === "enroll" ? { enrollQuestId: questId } : {}),
        ...(action === "enroll" || action === "video-progress" || action === "heartbeat" ? { quest403Id: questId } : {}),
      };
    }
    return null;
  };
  const retryMs = response => {
    const body = response && response.body;
    const headers = response && response.headers;
    let header;
    try { header = headers && typeof headers.get === "function" ? headers.get("retry-after") : Object.entries(headers || {}).find(([key]) => key.toLowerCase() === "retry-after")?.[1]; } catch {}
    const seconds = Number(body && body.retry_after);
    const headerSeconds = Number(header);
    const headerDate = typeof header === "string" ? Date.parse(header) : NaN;
    return Math.max(60000, Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0,
      header && Number.isFinite(headerSeconds) && headerSeconds > 0 ? headerSeconds * 1000 : 0,
      header && !Number.isFinite(headerSeconds) && Number.isFinite(headerDate) ? headerDate - now() : 0);
  };
  state.observe = (status, path, response) => {
    const matched = route(path);
    if (!matched) return;
    if (matched.enrollQuestId && Number.isInteger(status)) {
      state.lastEnroll = { questId: matched.enrollQuestId, status, at: now() };
    }
    if ((status === 200 || status === 201 || status === 204) && response?.ok !== false) {
      state.consecutive403Quests = [];
      state.consecutiveQuest403 = 0;
      state.consecutiveEnroll403 = 0;
      state.lastQuest403Id = null;
      return;
    }
    if (status === 401) {
      state.blocked = 401;
      state.failure = "Discord đã từ chối phiên đăng nhập này (HTTP 401).";
      state.revision++;
    } else if (status === 403) {
      if (matched.quest403Id) {
        if (!state.consecutive403Quests.includes(matched.quest403Id)) {
          state.consecutive403Quests.push(matched.quest403Id);
        }
        state.lastQuest403Id = matched.quest403Id;
        state.consecutiveQuest403 = state.consecutive403Quests.length;
        state.consecutiveEnroll403 = state.consecutive403Quests.length;
        if (state.consecutive403Quests.length < 2) return;
      }
      state.blocked = 403;
      state.failure = "Discord đã từ chối yêu cầu nhiệm vụ (HTTP 403).";
      state.revision++;
    } else if (status === 429) {
      state.until = Math.max(state.until, now() + retryMs(response));
      state.failure = "Discord yêu cầu chờ giới hạn tốc độ. Hàng đợi vẫn được giữ; hãy tiếp tục sau khi hết thời gian chờ.";
      state.revision++;
    } else if (!status || status >= 500) {
      cooling.set(matched.key, now() + 60000);
    }
  };
  const blockedError = (status, wait = 0) => Object.assign(new Error("Discord request paused"), {

    status, body: { message: "Discord request paused", retry_after: Math.max(0, wait) / 1000 }, orbTrafficBlocked: true,
  });
  state.snapshot = () => ({
    until: state.until,
    blocked: state.blocked,
    failure: state.failure,
    revision: state.revision,
    guarded: !!state.guarded,
    consecutive403Quests: state.consecutive403Quests.slice(),
    consecutiveQuest403: state.consecutiveQuest403,
    consecutiveEnroll403: state.consecutiveEnroll403,
    lastQuest403Id: state.lastQuest403Id,
  });
  state.restore = snapshot => {
    const merged = new Set(state.consecutive403Quests);
    if (Array.isArray(snapshot?.consecutive403Quests)) {
      for (const id of snapshot.consecutive403Quests) {
        if (typeof id === "string" && id) merged.add(id);
      }
    } else {
      const nextCount = Number.isFinite(Number(snapshot?.consecutiveQuest403 ?? snapshot?.consecutiveEnroll403))
        ? Math.max(0, Math.floor(Number(snapshot?.consecutiveQuest403 ?? snapshot?.consecutiveEnroll403)))
        : 0;
      let i = 0;
      while (merged.size < nextCount) merged.add("__restored_" + i++);
    }
    const nextQuests = Array.from(merged);
    const changed = Number(snapshot?.until) > state.until
      || (snapshot?.blocked && snapshot.blocked !== state.blocked)
      || (snapshot?.failure && snapshot.failure !== state.failure)
      || nextQuests.length > state.consecutive403Quests.length;
    state.until = Math.max(state.until, Number(snapshot?.until) || 0);
    if (snapshot?.blocked === 401 || snapshot?.blocked === 403) state.blocked = snapshot.blocked;
    if (snapshot?.failure) state.failure = snapshot.failure;
    if (nextQuests.length > state.consecutive403Quests.length) {
      state.consecutive403Quests = nextQuests;
      state.consecutiveQuest403 = nextQuests.length;
      state.consecutiveEnroll403 = nextQuests.length;
      if (snapshot?.lastQuest403Id) state.lastQuest403Id = snapshot.lastQuest403Id;
    }
    if (changed) state.revision++;
  };

  state.resume = expectedRevision => {
    if (now() < state.until || (expectedRevision !== undefined && expectedRevision !== state.revision)) return false;
    state.blocked = null;
    state.failure = null;
    state.consecutive403Quests = [];
    state.consecutiveQuest403 = 0;
    state.consecutiveEnroll403 = 0;
    state.lastQuest403Id = null;
    state.revision++;
    return true;
  };
  if (http && typeof http.get === "function" && typeof http.post === "function") {
    const originals = { get: http.get, post: http.post };
    const installed = {};
    try { for (const method of ["get", "post"]) {
      const original = http[method];
      const wrapped = function (options, ...rest) {
        const matched = route(options?.url);
        if (!matched || (matched.read ? method !== "get" : method !== "post")) return original.call(this, options, ...rest);
        const key = matched.key;
        if (state.blocked) return Promise.reject(blockedError(state.blocked));
        const until = Math.max(state.until, cooling.get(key) || 0);
        if (now() < until) return Promise.reject(blockedError(429, until - now()));

        const share = matched.read && !rest.length && Object.keys(options).every(name => ["url", "retries", "timeout", "failImmediatelyWhenRateLimited", "rejectWithError", "oldFormErrors"].includes(name));
        const shareKey = key + ":" + JSON.stringify([options.timeout, options.rejectWithError, options.oldFormErrors]);
        const read = reads.get(shareKey);
        if (share && read?.pending) return read.promise;

        const opts = { ...options, retries: 0, failImmediatelyWhenRateLimited: true };
        const entry = { pending: true, promise: null };
        entry.promise = Promise.resolve().then(() => original.call(this, opts, ...rest)).then(response => {
          if (matched.path === "/quests/@me") state.questRead = { ok: !(response?.status >= 400 || response?.ok === false) };
          if (response?.status >= 400 || response?.ok === false) {
            state.observe(response.status, key, response);
            if (reads.get(shareKey) === entry) reads.delete(shareKey);
          } else {
            state.observe(Number.isInteger(response?.status) ? response.status : 200, key, response);
          }
          return response;
        }, error => {
          if (matched.path === "/quests/@me") state.questRead = { ok: false };
          state.observe(error?.status, key, error);
          if (reads.get(shareKey) === entry) reads.delete(shareKey);
          throw error;
        }).finally(() => {
          entry.pending = false;
          if (reads.get(shareKey) === entry) reads.delete(shareKey);
        });
        if (share) reads.set(shareKey, entry);
        return entry.promise;
      };
      http[method] = wrapped;
      if (http[method] !== wrapped) throw Object.assign(new Error("Discord request guard could not be installed"), { orbGuardReason: "native-http-unwritable" });
      installed[method] = wrapped;
    } } catch (error) {
      for (const method of ["get", "post"]) { try { http[method] = originals[method]; } catch {} }
      throw error;
    }
    state.protects = candidate => candidate === http && candidate.get === installed.get && candidate.post === installed.post;
    state.guarded = true;
  }
  window.__orbDiscordTraffic = state;
  if (existing) state.restore(existing.snapshot());
  return state;
}

function prepareDiscordTraffic(window, installGuard, getUser, expectedUserId, suspend, hold = null) {
  const V = window.Vencord || window.Equicord;
  let reason, cause, retryable = false, guarded = false;
  if (!V) { reason = "equicord-not-ready"; retryable = true; }
  else if (!V.Settings) { reason = "settings-not-ready"; retryable = true; }
  else {
    let user;
    try { user = getUser(); } catch {}
    if (!expectedUserId) reason = "identity-changed";

    else if (!user?.id) { reason = "identity-not-ready"; retryable = true; }
    else if (String(user.id) !== String(expectedUserId)) reason = "identity-changed";
    else {
      try {
        const traffic = installGuard();
        guarded = traffic?.guarded === true;
        if (guarded && hold) traffic.restore(hold);
        if (guarded && !window.__orbQuestGuardStopPending) {
          delete window.__orbQuestGuardWaiting;
          return { ok: true, guarded: true };
        }
        reason = "native-http-not-ready"; retryable = true;
      } catch (error) {
        const known = ["native-http-unresolved", "native-http-cycle", "native-http-too-deep", "native-http-unwritable"];
        reason = known.includes(error?.orbGuardReason) ? error.orbGuardReason : "native-http-install-failed";
        retryable = reason === "native-http-unresolved";
      }
    }
  }

  try {
    suspend();
    if (guarded) {
      delete window.__orbQuestGuardWaiting;
      return { ok: true, guarded: true };
    }
  } catch (error) {
    const mayRecoverStop = guarded || retryable;
    if (error?.orbGuardReason === "questify-stop-not-ready") {

      if (mayRecoverStop) { cause = reason; reason = "questify-stop-not-ready"; retryable = true; }
    } else { cause = reason; reason = "questify-stop-failed"; retryable = false; }
  }

  return { ok: false, guarded: false, reason, retryable, ...(cause ? { cause } : {}) };
}

function suspendQuestifyForGuard(window) {
  const V = window.Vencord || window.Equicord, p = V?.Settings?.plugins?.Questify;
  if (window.__orbQuestGuardWaiting) {
    if (p) { p.enabled = false; if (p.enabled !== false) throw new Error("Quest plugin could not be disabled"); }
    return;
  }
  const q = V?.Plugins?.plugins?.Questify;
  let saved = [], stopNotReady = false, failure = null;
  try {

    const stores = [p].filter(store => store && typeof store === "object");
    if (q?.settings?.pluginName === "") {
      if (q.started === true || !p || typeof q.getActiveAutoCompletes !== "function") throw new Error("Quest settings unavailable");
      const workers = q.getActiveAutoCompletes();
      if (!Array.isArray(workers) || workers.length) throw new Error("Quest settings unavailable");
      stopNotReady = true;
      throw Object.assign(new Error("Quest settings are not initialized"), { orbGuardReason: "questify-stop-not-ready" });
    }
    for (const store of [q?.settings?.store, q?.settings?.plain]) {
      if (store && typeof store === "object" && !stores.includes(store)) stores.push(store);
    }
    saved = stores.map(store => ({ store,
      hasMode: Object.prototype.hasOwnProperty.call(store, "autoCompleteQuestsSimultaneously"), mode: store.autoCompleteQuestsSimultaneously,
      hasResume: Object.prototype.hasOwnProperty.call(store, "resumeQuestIDs"),
      resume: store.resumeQuestIDs === undefined ? undefined : JSON.parse(JSON.stringify(store.resumeQuestIDs)),
    }));
    if (q && typeof q.stop === "function") {
      if (typeof q.getActiveAutoCompletes !== "function") throw new Error("Quest worker state unavailable");
      const workers = q.getActiveAutoCompletes();
      if (!Array.isArray(workers)) throw new Error("Quest worker state unavailable");

      const active = workers.slice().sort((a, b) => Number(a?.status !== 'queued') - Number(b?.status !== 'queued'));
      if (active.length) {
        if (!stores.length || typeof q.stopQuestAutoComplete !== "function") throw new Error("Quest workers cannot be suspended locally");

        for (const { store } of saved) {
          store.autoCompleteQuestsSimultaneously = true;
          if (store.autoCompleteQuestsSimultaneously !== true) throw new Error("Quest workers cannot be suspended locally");
        }
        for (const entry of active) {
          if (!entry || typeof entry.questId !== "string") throw new Error("Quest worker state unavailable");
          q.stopQuestAutoComplete(entry.questId, { manual: true, preserveResume: true, terminalHeartbeat: false });
        }
        const remaining = q.getActiveAutoCompletes();
        if (!Array.isArray(remaining) || remaining.length) throw new Error("Quest workers did not stop");
      }
      try {
        q.stop();
      } catch {

        const remaining = q.getActiveAutoCompletes();
        if (!p || typeof p !== "object" || !Array.isArray(remaining) || remaining.length) throw new Error("Quest workers did not stop");
        stopNotReady = true;
      }
    }
  } catch (error) {
    if (!(stopNotReady && error?.orbGuardReason === "questify-stop-not-ready")) failure = error;
  } finally {
    try {
      for (const state of saved) {
        if (state.hasMode) state.store.autoCompleteQuestsSimultaneously = state.mode;
        else delete state.store.autoCompleteQuestsSimultaneously;
        if (state.hasResume) state.store.resumeQuestIDs = state.resume;
        else delete state.store.resumeQuestIDs;
        if (state.hasMode ? state.store.autoCompleteQuestsSimultaneously !== state.mode
          : Object.prototype.hasOwnProperty.call(state.store, "autoCompleteQuestsSimultaneously")) throw new Error("Quest mode could not be restored");
        if (state.hasResume ? JSON.stringify(state.store.resumeQuestIDs) !== JSON.stringify(state.resume)
          : Object.prototype.hasOwnProperty.call(state.store, "resumeQuestIDs")) throw new Error("Quest selections could not be restored");
      }
    } finally {
      if (p) {
        p.enabled = false;
        if (p.enabled !== false) throw new Error("Quest plugin could not be disabled");
      }
    }
  }
  if (failure) throw failure;
  if (stopNotReady) {
    window.__orbQuestGuardStopPending = true;
    throw Object.assign(new Error("Quest shutdown dependencies are not ready"), { orbGuardReason: "questify-stop-not-ready" });
  }
  if (V) {
    window.__orbQuestGuardWaiting = true;
    delete window.__orbQuestGuardStopPending;
  }
}

function refreshDiscordQuests(window, store, fetchQuests, { manual = false } = {}) {
  const state = window.__qomQuestFetch ||= { nextAt: 0, failures: 0 };
  const traffic = window.__orbDiscordTraffic;
  if (manual && !traffic?.guarded) return Promise.resolve(false);
  if (traffic?.blocked || Date.now() < (traffic?.until || 0)) return Promise.resolve(false);

  if (state.pending) {
    if (manual) state.manualNextAt = Math.max(state.manualNextAt || 0, Date.now() + 60000);
    return state.pending;
  }

  let fn = typeof fetchQuests === "function" ? fetchQuests : (fetchQuests?.fetchCurrentQuests || fetchQuests?.default);
  if (typeof fn !== "function" && fetchQuests && typeof fetchQuests === "object") {
    fn = Object.values(fetchQuests).find(v => typeof v === "function");
  }
  if (typeof fn !== "function") {
    try {
      const W = (window.Vencord || window.Equicord)?.Webpack;
      const API = W?.Common?.RestAPI || W?.find?.(m => m && typeof m.get === "function" && typeof m.post === "function");
      const Dispatcher = W?.Common?.FluxDispatcher || W?.find?.(m => m && typeof m.dispatch === "function");
      if (API && typeof API.get === "function") {
        fn = async () => {
          if (Dispatcher) {
            try { Dispatcher.dispatch({ type: "QUESTS_FETCH_CURRENT_QUESTS_BEGIN" }); } catch (_) {}
          }
          const res = await API.get({ url: "/quests/@me" });
          const quests = res?.body?.quests || (Array.isArray(res?.body) ? res.body : null);
          if (Array.isArray(quests)) {
            const direct = (window.__qomDirectFetch = window.__qomDirectFetch || { nextAt: 0, pending: null, quests: null, doneAt: 0, error: null });
            direct.quests = quests;
            direct.doneAt = Date.now();
            direct.nextAt = Date.now() + (quests.length ? 600000 : 30000);
            direct.error = null;
            if (Dispatcher) {
              try { Dispatcher.dispatch({ type: "QUESTS_FETCH_CURRENT_QUESTS_SUCCESS", quests }); } catch (_) {}
            }
          }
          return res;
        };
      }
    } catch (_) {}
  }
  if (typeof fn !== "function") return Promise.resolve(false);
  if (manual ? Date.now() < (state.manualNextAt || 0) ||
    (state.failures > 0 && Date.now() < state.nextAt) : Date.now() < state.nextAt) return Promise.resolve(false);
  if (manual) state.manualNextAt = Date.now() + 60000;
  state.nextAt = Date.now() + 30000;
  state.pending = Promise.resolve().then(fn).then(result => {

    if (result?.ok === false || result?.status >= 400 || /fail|error/i.test(result?.type || "") || traffic?.questRead?.ok === false || traffic?.blocked || Date.now() < (traffic?.until || 0)) throw result || new Error("Quest fetch failed");
    state.doneAt = Date.now(); state.failures = 0; state.error = null;
    const count = store?.quests ? (typeof store.quests.size === "number" ? store.quests.size : (Array.isArray(store.quests) ? store.quests.length : Object.keys(store.quests).length)) : (store?.getQuests ? (store.getQuests()?.size || store.getQuests()?.length || 0) : 0);
    state.nextAt = Date.now() + (count ? 600000 : 30000);
    return true;
  }).catch(error => {
    state.failures = Math.min(6, (state.failures || 0) + 1);
    state.error = "Quest refresh failed";
    state.nextAt = Date.now() + Math.min(600000, 30000 * 2 ** (state.failures - 1));
    return false;
  }).finally(() => { state.pending = null; });
  return state.pending;
}

module.exports = { installDiscordTraffic, prepareDiscordTraffic, suspendQuestifyForGuard, refreshDiscordQuests };
