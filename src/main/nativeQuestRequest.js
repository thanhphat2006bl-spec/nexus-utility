'use strict';

async function nativeQuestRequest(input, environment) {
  const { win, webpack, store, userId, cache } = environment;
  const { id, type, operation, payload = {}, expectedUserId, runToken, deadline } = input;
  const failureReason = () => String(environment.getUserId()) !== String(expectedUserId) ? 'identity-changed'
    : deadline && Date.now() > deadline ? 'request-expired' : runToken && win.__orbNativeRuns?.[runToken]?.active !== true ? 'cancelled' : null;
  const same = () => !failureReason();
  if (!expectedUserId || String(userId) !== String(expectedUserId) || !same()) return { ok: false, reason: failureReason() || 'identity-changed' };
  const find = () => store?.getQuest?.(id) || store?.quests?.get?.(id);
  const key = String(userId) + ':' + id;
  const receipts = win.__orbQuestObservations || (win.__orbQuestObservations = new Map());
  const snapshot = () => {
    const quest = find(), status = quest?.userStatus || quest?.user_status;
    if (!quest) return { ok: false, reason: 'quest-gone' };
    const observed = receipts.get(key);
    const fresh = observed && Date.now() - observed.at < 300000 ? observed : {};
    const raw = status?.progress?.[type]?.value ?? status?.progress?.[type] ?? (type === 'STREAM_ON_DESKTOP' ? status?.streamProgressSeconds : null);
    const progress = typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
    return { ok: true, progress: Math.max(progress ?? 0, fresh.progress ?? 0),
      completed: !!(status?.completedAt || status?.completed_at || fresh.completed), claimed: !!(status?.claimedAt || status?.claimed_at || fresh.claimed),
      enrolled: !!(status?.enrolledAt || status?.enrolled_at) };
  };
  if (operation === 'read') return snapshot();
  const state = snapshot();
  if (!state.ok) return state;
  if (state.completed && operation !== 'claim') return state;
  if (operation === 'claim' && !state.completed) return { ok: false, reason: 'not-completed' };
  if (state.claimed && operation === 'claim') return state;
  if (!state.enrolled) return { ok: false, reason: 'not-enrolled' };
  const traffic = win.__orbDiscordTraffic?.snapshot?.() || win.__orbDiscordTraffic;
  if (!traffic?.guarded || traffic.blocked || traffic.until > Date.now()) return { ok: false, reason: 'cooldown', retryAt: traffic?.until };
  if (operation === 'setup-stream') {
    const streaming = webpack.findStore('ApplicationStreamingStore'), run = win.__orbNativeRuns?.[runToken];
    if (!run?.active || typeof streaming?.getStreamerActiveStreamMetadata !== 'function' || !payload.application_id) return { ok: false, reason: 'stream-unavailable' };
    const previous = streaming.getStreamerActiveStreamMetadata;
    const replacement = () => ({ id: payload.application_id, pid: payload.pid, sourceName: null });
    streaming.getStreamerActiveStreamMetadata = replacement;
    (run.cleanups || (run.cleanups = [])).push(() => { if (streaming.getStreamerActiveStreamMetadata === replacement) streaming.getStreamerActiveStreamMetadata = previous; });
    return { ok: true };
  }
  if (operation === 'setup-game') {
    const runningStore = webpack.findStore('RunningGameStore'), run = win.__orbNativeRuns?.[runToken];
    if (!run?.active || typeof runningStore?.getRunningGames !== 'function' || !payload.application_id) return { ok: false, reason: 'game-store-unavailable' };
    const pid = Number.isInteger(payload.pid) && payload.pid > 0 ? payload.pid : (Math.floor(Math.random() * 30000) + 1000);
    const exeName = String(payload.exeName || 'game.exe').replace(/[\\/]+/g, '');
    const exePath = String(payload.exePath || ('C:\\\\Games\\\\' + exeName));
    const fakeGame = {
      cmdLine: exePath,
      exeName,
      exePath,
      hidden: false,
      isLauncher: false,
      id: String(payload.application_id),
      name: String(payload.name || 'Game'),
      pid,
      pidPath: [pid],
      processName: String(payload.name || 'Game'),
      start: Date.now(),
    };
    const realGetRunningGames = runningStore.getRunningGames;
    const realGetGameForPID = runningStore.getGameForPID;
    const nextGetRunningGames = () => [fakeGame];
    const nextGetGameForPID = candidate => Number(candidate) === pid ? fakeGame : (typeof realGetGameForPID === 'function' ? realGetGameForPID.call(runningStore, candidate) : undefined);
    runningStore.getRunningGames = nextGetRunningGames;
    if (typeof realGetGameForPID === 'function') runningStore.getGameForPID = nextGetGameForPID;
    const dispatcher = webpack.find(m => m && typeof m.dispatch === 'function' && typeof m.register === 'function');
    try { dispatcher?.dispatch?.({ type: 'RUNNING_GAMES_CHANGE', removed: [], added: [fakeGame], games: [fakeGame] }); } catch {}
    (run.cleanups || (run.cleanups = [])).push(() => {
      if (runningStore.getRunningGames === nextGetRunningGames) runningStore.getRunningGames = realGetRunningGames;
      if (typeof realGetGameForPID === 'function' && runningStore.getGameForPID === nextGetGameForPID) runningStore.getGameForPID = realGetGameForPID;
      try { dispatcher?.dispatch?.({ type: 'RUNNING_GAMES_CHANGE', removed: [fakeGame], added: [], games: typeof realGetRunningGames === 'function' ? realGetRunningGames.call(runningStore) : [] }); } catch {}
    });
    return { ok: true, pid };
  }
  const candidates = [];
  const consider = (obj, requireDel = false) => {
    const keys = requireDel ? ['get', 'post', 'put', 'patch', 'del'] : ['get', 'post', 'put', 'patch'];
    try { if (obj && typeof obj === 'object' && keys.every(key => typeof obj[key] === 'function') && !candidates.includes(obj)) candidates.push(obj); } catch {}
  };
  const facade = (win.Vencord || win.Equicord)?.Webpack?.Common?.RestAPI;
  try { const resolve = facade?.[Symbol.for('vencord.lazy.get')]; consider(typeof resolve === 'function' ? resolve.call(facade) : facade, false); } catch {}
  for (const module of Object.values(cache || {})) {
    try { consider(module?.exports, true); for (const key of Object.keys(module?.exports || {})) { try { consider(module.exports[key], true); } catch {} } } catch {}
  }
  for (const module of Object.values(cache || {})) {
    try { consider(module?.exports, false); for (const key of Object.keys(module?.exports || {})) { try { consider(module.exports[key], false); } catch {} } } catch {}
  }
  let client = win.__orbVerifiedHttp;
  if (client?.userId !== expectedUserId || !candidates.includes(client.http)) client = null;
  if (!client) {
    for (const http of candidates.slice(0, 12)) {
      for (const style of ['object', 'positional']) {
        if (!same()) return { ok: false, reason: failureReason() };
        let timer;
        try {
          const res = await Promise.race([http.get(...(style === 'object' ? [{ url: '/users/@me' }] : ['/users/@me'])),
            new Promise((_, reject) => { timer = setTimeout(() => reject(Error('probe-timeout')), 2500); })]);
          if (res?.status === 200 && res.body && typeof res.body === 'object' && String(res.body.id) === String(expectedUserId)) {
            client = { http, style, userId: expectedUserId }; break;
          }
        } catch {} finally { clearTimeout(timer); }
      }
      if (client) break;
    }
    if (!client) return { ok: false, reason: 'http-unavailable' };
    win.__orbVerifiedHttp = client;
  }
  const body = { ...payload };
  if (operation === 'activity') {
    const voice = webpack.findStore('VoiceStateStore')?.getVoiceStateForUser?.(userId);
    if (!voice?.channelId) return { ok: false, reason: 'voice-required' };
    body.stream_key = `call:${voice.channelId}:1`;
  } else if (operation === 'heartbeat' && type === 'STREAM_ON_DESKTOP') {
    const voice = webpack.findStore('VoiceStateStore')?.getVoiceStateForUser?.(userId);
    if (!voice?.channelId) return { ok: false, reason: 'voice-required' };
    body.stream_key = voice.guildId ? `guild:${voice.guildId}:${voice.channelId}:${userId}` : `call:${voice.channelId}:${userId}`;
  } else if (operation === 'heartbeat' && (type === 'PLAY_ON_DESKTOP' || type === 'PLAY_ON_DESKTOP_V2')) {
    if (!body.stream_key) body.stream_key = `game:${payload.application_id || id}`;
    if (body.application_id == null || body.application_id === '') delete body.application_id;
  } else if (operation === 'heartbeat' && (type === 'PLAY_ON_PLAYSTATION' || type === 'PLAY_ON_XBOX' || type === 'PLAY_ON_CONSOLE')) {
    if (body.application_id == null || body.application_id === '') delete body.application_id;
  }
  const latestTraffic = win.__orbDiscordTraffic?.snapshot?.() || win.__orbDiscordTraffic;
  if (!same()) return { ok: false, reason: failureReason() };
  if (latestTraffic?.blocked || latestTraffic?.until > Date.now()) return { ok: false, reason: 'cooldown', retryAt: latestTraffic.until };
  const suffix = operation === 'video' ? 'video-progress' : operation === 'claim' ? 'claim-reward' : 'heartbeat';
  const url = '/quests/' + encodeURIComponent(id) + '/' + suffix;
  const parseRetryAt = (res, err) => {
    const body = res?.body || err?.body;
    const headers = res?.headers || err?.headers;
    let header;
    try { header = headers && typeof headers.get === 'function' ? headers.get('retry-after') : Object.entries(headers || {}).find(([k]) => k.toLowerCase() === 'retry-after')?.[1]; } catch {}
    const seconds = Number(body?.retry_after);
    const headerSeconds = Number(header);
    const headerDate = typeof header === 'string' ? Date.parse(header) : NaN;
    const waitMs = Math.max(60000, Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0,
      Number.isFinite(headerSeconds) && headerSeconds > 0 ? headerSeconds * 1000 : 0,
      !Number.isFinite(headerSeconds) && Number.isFinite(headerDate) ? headerDate - Date.now() : 0);
    return Date.now() + waitMs;
  };
  try {
    const res = await client.http.post(...(client.style === 'object' ? [{ url, body }] : [url, { body }]));
    if (!same()) return { ok: false, reason: failureReason() };
    if (res?.status === 429) return { ok: false, reason: 'cooldown', retryAt: parseRetryAt(res) };
    if (res?.status === 401) return { ok: false, reason: 'cooldown', status: 401 };
    if (res?.status === 403) return { ok: false, reason: 'quest-forbidden', status: 403 };
    if (/captcha/i.test(JSON.stringify(res?.body || {}))) return { ok: false, reason: 'verification-required' };
    if (res?.status !== 200 || !res.body || typeof res.body !== 'object' || res.body.errors?.length) return { ok: false, reason: 'request-unconfirmed' };
    const status = res.body.user_status || res.body.userStatus || res.body;
    const raw = status.progress?.[type]?.value ?? status.progress?.[type] ?? (typeof status.progress === 'number' ? status.progress : null);
    const before = receipts.get(key) || {};
    receipts.set(key, { at: Date.now(), progress: typeof raw === 'number' && Number.isFinite(raw) ? Math.max(before.progress || 0, raw) : before.progress,
      completed: !!(before.completed || status.completed_at || status.completedAt), claimed: !!(before.claimed || status.claimed_at || status.claimedAt) });
    if (receipts.size > 1000) receipts.delete(receipts.keys().next().value);
    return { ...snapshot(), ok: true };
  } catch (error) {
    if (error?.status === 403 && !error?.orbTrafficBlocked) return { ok: false, reason: 'quest-forbidden', status: 403 };
    if (error?.status === 401 || error?.orbTrafficBlocked) return { ok: false, reason: 'cooldown', ...(error?.status ? { status: error.status } : {}) };
    return { ok: false, reason: error?.status === 429 ? 'cooldown' : /captcha/i.test(String(error?.message || '')) ? 'verification-required' : 'request-unconfirmed',
      ...(error?.status === 429 ? { retryAt: parseRetryAt(null, error) } : {}) };
  }
}
module.exports = { nativeQuestRequest };
