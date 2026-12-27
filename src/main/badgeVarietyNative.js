'use strict';

const { safeHttpFromCache } = require('./equicordCompat');

function badgeVarietyNative(win, userId, findHttp, platform = 'win32') {
  if (!['win32', 'linux'].includes(platform)) return null;

  const existing = win.__orbBadgeVariety;
  if (typeof existing?.isProtected === 'function') {
    return existing.userId === userId && existing.isProtected() ? existing : null;
  }
  const V = win.Vencord || win.Equicord;
  const common = V?.Webpack?.Common;
  const resolve = value => {
    for (let i = 0; i < 4; i++) {
      const get = value?.[Symbol.for('vencord.lazy.get')];
      if (typeof get !== 'function') return value;
      value = get.call(value);
    }
    return null;
  };
  const users = resolve(common?.UserStore);
  const games = resolve(common?.RunningGameStore);
  const flux = resolve(common?.FluxDispatcher);
  const questify = V?.Plugins?.plugins?.Questify;
  const http = findHttp(V?.Webpack?.cache);
  const matches = () => win.DiscordNative && users?.getCurrentUser?.()?.id === userId;
  const guardReady = () => {
    const guard = win.__orbDiscordTraffic;
    const state = guard?.snapshot?.();
    return matches() && http && guard?.protects?.(http) === true && state?.guarded &&
      !state.blocked && !state.failure && !(state.until > Date.now());
  };
  if (!guardReady()) return null;
  const installed = win.__orbBadgeVariety;
  if (installed) return installed.userId === userId ? installed : null;
  if (!games || !['getRunningGames', 'getGameForPID', 'getCurrentGameForAnalytics'].every(key => typeof games[key] === 'function') ||
      !['dispatch', 'subscribe', 'unsubscribe', 'wait', 'isDispatching'].every(key => typeof flux?.[key] === 'function')) return null;

  let run = null, catalog = null, last = null, analyticsReloadRequired = false, consents = null;

  let nextPid = 1900000000;
  const now = () => win.performance.now();
  const defer = fn => flux.isDispatching() ? flux.wait(fn) : fn();
  const elapsed = session => session.playedMs + (session.phase === 'playing' ? Math.max(0, Math.min(session.durationMs, now() - session.changed)) : 0);
  const status = key => run?.key === key ? { active: true, accepted: run.accepted, ...(run.kind === 'time' ? { playedMs: elapsed(run) } : {}) } :
    last?.key === key ? last.status : { active: false, accepted: 0, reason: 'session-lost' };

  function activityIssue(rawGames = () => games.getRunningGames(), owned = new Set()) {
    if (!guardReady()) return 'protection';
    consents ||= resolve(V.Webpack.findByProps?.('hasConsented', 'getAuthenticationConsentRequired'));
    if (!(consents?.fetchedConsents === true || consents?.receivedConsentsInConnectionOpen === true) ||
        consents.hasConsented('personalization') !== true) return 'personalization';
    const quests = questify?.getActiveAutoCompletes ? questify.getActiveAutoCompletes() : [];
    if (!Array.isArray(quests) || quests.length || win.__orbQuestStarts?.size) return 'quests';
    const list = rawGames();
    if (!Array.isArray(list) || list.some(game => !owned.has(game.pid))) return 'games';
    if (win.__orbBadgeLab?.status?.().active || win.__orbSoloTrialH?.status?.().active) return 'busy';
    return null;
  }

  function issue(rawGames, owned) {
    const blocked = activityIssue(rawGames, owned);
    if (blocked) return blocked;
    if (analyticsReloadRequired) return 'analytics-reload';
    return analyticsAllowed() ? null : 'analytics';
  }

  function analyticsAllowed() {
    const noTrack = V.Settings?.plugins?.NoTrack;
    return noTrack?.enabled === false || (noTrack?.enabled === true && noTrack.disableAnalytics === false);
  }

  async function prepareAnalytics(expectedSettingsDir) {
    const native = (win.EquicordNative || win.VencordNative)?.settings;
    const normalize = dir => {
      if (typeof dir !== 'string') return null;
      const normalized = dir.replace(/\\/g, '/').replace(/\/$/, '');
      return platform === 'win32' ? normalized.toLowerCase() : normalized;
    };
    if (!expectedSettingsDir || !guardReady() || typeof native?.getSettingsDir !== 'function') return { ok: false, reason: 'analytics' };
    const directory = await native.getSettingsDir();
    if (normalize(directory) !== normalize(expectedSettingsDir)) return { ok: false, reason: 'analytics' };
    const blocked = activityIssue();
    if (blocked || run) return { ok: false, reason: blocked || 'busy' };
    const voice = resolve(V.Webpack.findByProps?.('getVoiceChannelId', 'getChannelId'));
    if (typeof voice?.getVoiceChannelId !== 'function' || voice.getVoiceChannelId() != null) return { ok: false, reason: 'call' };
    if (V.Settings.cloud?.settingsSync === true) return { ok: false, reason: 'analytics-sync' };
    if (analyticsReloadRequired) return { ok: true, reload: true };
    const noTrack = V.Settings.plugins?.NoTrack;
    if (noTrack?.enabled === false || noTrack?.disableAnalytics === false) return { ok: true, reload: false };
    if (noTrack?.enabled !== true || noTrack.disableAnalytics !== true) return { ok: false, reason: 'analytics' };
    noTrack.disableAnalytics = false;
    analyticsReloadRequired = noTrack.disableAnalytics === false;
    return { ok: analyticsReloadRequired, reload: analyticsReloadRequired, reason: 'analytics' };
  }

  async function read(url) {
    if (!guardReady()) throw new Error('protection');
    const response = await http.get({ url, retries: 0, timeout: 15000, failImmediatelyWhenRateLimited: true });
    if (!guardReady()) throw new Error('protection');
    if (response?.ok === false || response?.status >= 400) throw response;
    return response?.body;
  }

  function readCode(error, status) {
    if (error?.message === 'protection') return 'PROTECTION';
    if (status === 429) return 'RATE_LIMITED';
    if (status === 401 || status === 403) return 'HTTP_' + status;
    if (status >= 400 && status < 500) return 'HTTP_4XX';
    if (status >= 500 && status < 600) return 'HTTP_5XX';
    return 'READ_FAILED';
  }

  function readFailure(error) {
    const response = error?.response || error;
    const headers = response?.headers;
    const value = headers?.get?.('retry-after') ?? Object.entries(headers || {}).find(([key]) => key.toLowerCase() === 'retry-after')?.[1];
    const at = Date.now(), seconds = Number(value), status = Number(response?.status);
    const delays = [Number(response?.body?.retry_after) * 1000,
      Number.isNaN(seconds) ? Date.parse(value) - at : seconds * 1000];
    const backoff = Math.max(0, ...delays.filter(delay => Number.isFinite(delay) && delay <= Number.MAX_SAFE_INTEGER - at));
    return { ok: false, reason: 'read', retryAt: at + Math.ceil(backoff), readCode: readCode(error, status) };
  }

  async function counter(kind = 'variety') {
    try {
      const badge = kind === 'time' ? 20 : 21;
      const body = await read('/users/@me/badges/' + badge);
      const count = body?.progress?.[0]?.current;
      return Number(body?.badge_id) === badge && Array.isArray(body.tiers) && Number.isFinite(count) && count >= 0 && (kind === 'time' || Number.isSafeInteger(count))
        ? { ok: true, count } : { ok: false, reason: 'read', readCode: 'INVALID_COUNTER' };
    } catch (error) { return readFailure(error); }
  }

  async function available(excluded, limit) {
    try {
      const blocked = issue();
      if (blocked) return { ok: false, reason: blocked };
      if (!catalog) {
        let entries;
        try { entries = await read('/games/detectable'); }
        catch (error) {
          if (Number(error?.status ?? error?.response?.status) !== 404) throw error;
          entries = await read('/applications/detectable');
        }
        if (!Array.isArray(entries)) return { ok: false, reason: 'catalog' };
        catalog = new Map();
        for (const entry of entries) {
          const executable = Array.isArray(entry?.executables) && entry.executables.find(e =>
            e?.os === platform && typeof e.name === 'string' && !e.is_launcher && !e.isLauncher);
          const exe = executable && executable.name.split(/[\\/]/).at(-1);
          if (/^\d{5,22}$/.test(entry?.id) && typeof entry.name === 'string' && entry.name.length &&
              exe && (platform === 'win32' ? /^[a-z\d ._()+-]{1,150}\.exe$/i.test(exe) : /^[a-z\d_+()-][a-z\d ._()+-]{0,149}$/i.test(exe))) {
            catalog.set(entry.id, { id: entry.id, name: entry.name.slice(0, 160), exe });
          }
        }
      }
      const used = new Set(excluded);
      return { ok: true, ids: [...catalog.keys()].filter(id => !used.has(id)).slice(0, limit) };
    } catch (error) { return readFailure(error); }
  }

  function publish(session, game) {
    session.current = game;
    if (!matches()) return;
    const real = session.rawGames().filter(value => !session.pids.has(value.pid));

    const dispatched = flux.dispatch({ type: 'RUNNING_GAMES_CHANGE', removed: [],
      added: [], games: game ? [...real, game] : real });

    dispatched?.catch?.(() => { if (run === session) stop('unavailable'); });
  }

  function stop(reason, refusal) {
    const session = run;
    if (!session) return;
    run = null;
    win.clearInterval(session.timer);
    for (const undo of session.undo.reverse()) {
      try { undo(); } catch { reason = 'cleanup'; }
    }
    const result = { active: false, accepted: session.accepted, reason,
      ...(refusal && reason === 'refused' ? { refusal } : {}),
      ...(session.kind === 'time' ? { playedMs: elapsed(session) } : {}) };
    last = { key: session.key, status: result };
    if (session.current) defer(() => {
      try { publish(session, null); } catch { result.reason = 'cleanup'; }
    });
  }

  function safe(session) {
    if (run !== session) return false;
    let reason;
    try { reason = issue(session.rawGames, session.pids); } catch { reason = 'unavailable'; }
    if (reason) stop(reason);
    return !reason;
  }

  function hook(session, target, name, wrapper) {
    const original = target[name];
    if (typeof original !== 'function') return;
    const descriptor = Object.getOwnPropertyDescriptor(target, name);
    const wrapped = function (...args) {
      const call = () => Reflect.apply(original, this, args);
      return run === session ? wrapper(call, args) : call();
    };
    Object.defineProperty(target, name, { configurable: true, writable: true, enumerable: descriptor?.enumerable ?? false, value: wrapped });
    session.undo.push(() => {
      if (target[name] !== wrapped) return;
      if (descriptor) Object.defineProperty(target, name, descriptor); else delete target[name];
    });
    if (target[name] !== wrapped) throw new Error('Native hook unavailable');
  }

  function next(session) {
    if (!safe(session)) return;
    const game = session.selected[session.accepted];
    if (!game) return stop('complete');
    const pid = nextPid--;
    const path = (platform === 'linux' ? '/opt/games/' : 'c:/games/') + game.name.replace(/[^a-z\d ._-]/gi, '_').toLowerCase() + '/' + (platform === 'linux' ? game.exe : game.exe.toLowerCase());
    const stamp = Date.now();
    session.phase = 'opening';
    session.changed = now();
    session.pids.add(pid);
    publish(session, { id: game.id, name: game.name, exeName: game.exe, exePath: path, cmdLine: '"' + path + '"',
      processName: game.name, distributor: null, pid, pidPath: [pid], nativeProcessObserverId: pid, start: stamp,
      lastFocused: Math.floor(stamp / 1000), lastLaunched: Math.floor(stamp / 1000), hidden: false,

      isLauncher: false, elevated: false, sandboxed: true });
  }

  function start(key, ids, kind = 'variety') {
    if (run || last?.key === key || !/^[a-f\d]{32}$/.test(key) || !Array.isArray(ids) ||
        !['variety', 'time'].includes(kind) || !ids.length || ids.length > (kind === 'time' ? 1 : 5) ||
        new Set(ids).size !== ids.length || !ids.every(id => catalog?.has(id))) {
      return { active: false, accepted: 0, reason: 'unavailable' };
    }
    const blocked = issue();
    if (blocked) return { active: false, accepted: 0, reason: blocked };
    const session = { key, kind, durationMs: kind === 'time' ? 600000 : 1000, playedMs: 0,
      selected: ids.map(id => catalog.get(id)), accepted: 0, pids: new Set(),
      rawGames: games.getRunningGames.bind(games), undo: [], current: null, began: now(), lease: now(), tick: now() };
    run = session;
    const subscribe = (name, handler) => {
      flux.subscribe(name, handler);
      session.undo.push(() => flux.unsubscribe(name, handler));
    };
    try {
      if (questify) hook(session, questify, 'processQuestForAutoComplete', call => { stop('quests'); return call(); });
      for (const name of ['getRunningGames', 'getVisibleRunningGames']) hook(session, games, name, call => {
        const real = call().filter(game => !session.pids.has(game.pid));
        return safe(session) && session.current ? [...real, session.current] : real;
      });

      hook(session, games, 'getOverlayEnabledForGame', (call, args) => session.pids.has(args[0]?.pid) ? false : call());

      hook(session, games, 'getVisibleGame', call => {
        const game = call();
        return session.pids.has(game?.pid) ? null : game;
      });
      for (const name of ['getGameForPID', 'getGameOrTransformedSubgameForPID']) {
        hook(session, games, name, (call, args) => safe(session) && args[0] === session.current?.pid ? session.current : call());
      }
      for (const name of ['getCurrentGameForAnalytics']) {
        hook(session, games, name, call => {
          if (safe(session) && session.current) return session.current;
          const game = call();
          return session.pids.has(game?.pid) ? null : game;
        });
      }
      for (const name of ['getRunningDiscordApplicationIds', 'getRunningVerifiedApplicationIds']) {
        hook(session, games, name, call => {
          const ids = call();
          return safe(session) && session.current && Array.isArray(ids) ? [...new Set([...ids, session.current.id])] : ids;
        });
      }
      subscribe('LOGOUT', () => stop('disconnected'));
      subscribe('CONNECTION_CLOSED', () => stop('disconnected'));
      subscribe('ACTIVITY_UPDATE_FAIL', event => {
        if (run !== session) return;
        const id = event?.applicationId;

        const scope = typeof id !== 'string' ? 'unknown'
          : id === session.selected[session.accepted]?.id ? 'current' : 'other';
        stop('refused', { phase: session.phase || 'starting', scope });
      });
      subscribe('ACTIVITY_UPDATE_SUCCESS', event => {
        if (run !== session || event?.applicationId !== ids[session.accepted]) return;
        if (session.phase === 'opening' && event.duration === 0) {
          session.phase = 'playing';
          session.changed = now();
        } else if (session.phase === 'closing' && event.duration >= 1) {
          session.accepted++;
          session.phase = 'next';
        }
      });
      session.timer = win.setInterval(() => {
        if (!safe(session)) return;
        const time = now(), gap = time - session.tick;
        session.tick = time;
        if (gap > 15000 || time - session.lease > 10000 || time - session.began > session.durationMs * session.selected.length + 60000) {

          if (session.phase === 'playing') session.changed += Math.max(0, gap - 250);
          return stop('lease');
        }
        try {
          if (session.phase === 'next') return next(session);
          if (session.phase === 'playing' && time - session.changed >= session.durationMs) {
            session.playedMs += Math.min(session.durationMs, time - session.changed);
            session.phase = 'closing';
            session.changed = time;
            return publish(session, null);
          }
          if (session.phase !== 'playing' && time - session.changed >= 15000) stop('ack');
        } catch { stop('unavailable'); }
      }, 250);
      defer(() => { try { next(session); } catch { stop('unavailable'); } });
    } catch { stop('unavailable'); }
    return status(key);
  }

  const api = { userId, isProtected: guardReady, counter, available, start, status, prepareAnalytics, needsAnalyticsReload: () => analyticsReloadRequired,
    analyticsReady: () => !analyticsReloadRequired && analyticsAllowed(),
    renew(key) { if (run?.key === key && safe(run)) run.lease = now(); return status(key); },
    stop(key) { if (run?.key === key) stop('stopped'); return status(key); },
  };
  win.__orbBadgeVariety = api;
  return api;
}

function badgeVarietySnippet(userId, action, ...args) {
  return `(async () => {
    try {
      const native = (${badgeVarietyNative.toString()})(window, ${JSON.stringify(userId)}, ${safeHttpFromCache.toString()}, ${JSON.stringify(process.platform)});
      return native ? await native[${JSON.stringify(action)}](...${JSON.stringify(args)}) : { ok: false, reason: 'protection' };
    } catch { return { ok: false, reason: 'unavailable' }; }
  })()`;
}

module.exports = { badgeVarietySnippet, badgeVarietyNative };
