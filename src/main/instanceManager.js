const { spawn, execFile, execFileSync } = require("child_process");
const { powerMonitor, app } = require("electron");
const fs = require("fs");
const path = require("path");
const net = require("net");
const crypto = require("crypto");
const { connectToPort } = require("./cdp");
const { resolveDiscord, PREFERENCE } = require("./paths");
const {
  hideWindow,
  hideWindowWhenReady,
  startHideHold,
  showAndFocusWindow,
  showCaptchaMiniModal,
  findPidByPort,
  setWindowTag,
  windowExists,
  isWindowVisible,
} = require("./platform");
const S = require("./quests");
const { resolveAccount: resolveQuestSettings } = require('../shared/questSettings');
const { installNativeQuestController, resolveDailyEnrollLimit } = require("./nativeQuestController");
const { evaluateQuestRegion, annotateQuestsWithRegion, serializeRegionMap, sharedRegionService } = require("./questRegionFilter");
const { resolveUser, checkToken, parseTokenId, listDiscordSessions } = require("./discordSessions");
const { QuestRetryBudget } = require("./questRetryBudget");
const { QuestDiagnostics } = require("./questDiagnostics");
const serviceClient = require('./serviceClient');
const { prepareEquicordProfile } = require("./profile");
const { readPrivateProcess, vacantPrivateSlot } = require('./privateClientProcess');
const { SupportMessenger, SupportError, SUPPORT_USERNAME, SUPPORT_USER_ID } = require("./support");
const { SupportHistory } = require("./supportHistory");
const { SupportReports } = require('./supportReports');
const { createWebhookLogger } = require('./webhookLogger');
const { AutomaticErrorReports } = require('./automaticReports');
const { BadgeVariety } = require('./badgeVariety');
const { BadgeTime } = require('./badgeTime');
const BadgeSettings = require('./badgeSettings');
const { recordBadgeState } = require('./badgeDiagnostics');
const { badgeVarietySnippet } = require('./badgeVarietyNative');
const { isDiscordErrorPage, readDiscordLoadFailure, watchDiscordStartFailure, loadFailureMessage, manualLoginSurface } = require("./discordStartup");

const os = require("os");
const QUEST_ICON_SRC = path.join(__dirname, "..", "renderer", "assets", "quest.ico");
let cachedQuestIcon = null;
function getQuestIconPath(platform = process.platform) {
  const src = platform === "linux" ? QUEST_ICON_SRC.replace(/\.ico$/, ".png") : QUEST_ICON_SRC;
  const unpacked = src.replace(/app\.asar([\\/])/i, "app.asar.unpacked$1");
  if (unpacked !== src && fs.existsSync(unpacked)) return unpacked;
  if (platform === "win32") {
    if (cachedQuestIcon && fs.existsSync(cachedQuestIcon)) return cachedQuestIcon;
    try {
      const buf = fs.readFileSync(src);
      const hash = crypto.createHash("sha1").update(buf).digest("hex").slice(0, 8);
      const tmpIco = path.join(os.tmpdir(), `nexus-utility-quest-${hash}.ico`);
      if (!fs.existsSync(tmpIco)) fs.writeFileSync(tmpIco, buf);
      cachedQuestIcon = tmpIco;
      return cachedQuestIcon;
    } catch { /* Fall back to source path. */ }
  }
  return src;
}

const POLL_INTERVAL = 4000;
const POLL_TIMEOUT_MS = 10000;
const MANUAL_LOGIN_REPAIR_DELAY_MS = 8000;
const MANUAL_LOGIN_LOADING_DELAY_MS = 20000;
const MANUAL_LOGIN_SURFACE_TIMEOUT_MS = 30000;
const SETUP_RENDERER_UNAVAILABLE = Symbol("setup-renderer-unavailable");
const REQUEST_GUARD_READY_MS = 120000;
const REQUEST_GUARD_CHECK_MS = 500;
const STALL_FAILURES = 3;
const RESTART_COOLDOWN_MS = 10 * 60 * 1000;
const MAX_LOG = 300;

const DRIP_MIN_INTERVAL = 2 * 60 * 1000;
const DRIP_POLL_INTERVAL = 30 * 1000;
const QUEST_PROGRESS_TIMEOUT = 3 * 60 * 1000;
const LAUNCH_CONCURRENCY = 8;

const LICENSE_BEAT_MS = 60 * 1000;

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

function ownedSignInWindow(inst) {
  return inst.privateClient && inst.owned && inst.proc && !inst.proc.adopted && !inst.supportOnly &&
    !inst.shownPage && !inst.waitingForClaim && !inst.supportVerification && !inst.reconnecting;
}

function canRestartSignIn(inst, status = inst.status) {
  return status === 'needsLogin' && !!inst.statusDetail && !!ownedSignInWindow(inst) && !inst.launching;
}

function recoveryReadFailure(error) {
  switch (error?.code) {
    case 'CDP_TIMEOUT': return 'read-timeout';
    case 'CDP_CONTEXT_UNAVAILABLE': return 'context-changed';
    case 'CDP_CONNECTION_CLOSED':
    case 'CDP_NOT_CONNECTED': return 'connection-lost';
    case 'CDP_TARGET_TIMEOUT':
      return ['connection-refused', 'endpoint-timeout', 'no-page-target', 'invalid-target-list'].includes(error.reason)
        ? error.reason : 'target-unavailable';
    default: return 'state-read-error';
  }
}

function paymentAccountStamp(account) {
  return crypto.createHash("sha256").update(JSON.stringify([account.auth, account.profileDir, account.port, account.discordId])).digest("hex");
}

function getFreePort(start, reserved = new Set()) {
  const MAX_TRIES = 200;
  return new Promise((resolve, reject) => {
    const tryPort = (port, tries) => {
      if (port > 65535 || tries > MAX_TRIES) {
        reject(new Error("no free debug port available near " + start));
        return;
      }
      if (reserved.has(port)) {
        tryPort(port + 1, tries + 1);
        return;
      }
      const srv = net.createServer();
      srv.once("error", () => tryPort(port + 1, tries + 1));
      srv.once("listening", () => srv.close(() => resolve(port)));
      srv.listen(port, "127.0.0.1");
    };
    tryPort(start, 0);
  });
}

function isValidPort(port) {
  const n = Number(port);
  return Number.isInteger(n) && n > 0 && n < 65536;
}

function removeQuestPicks(drip, ids) {
  if (!ids?.length) return false;
  const removed = new Set(ids);
  if (!removed.has(drip.currentQuestId) && !drip.queue.some(id => removed.has(id))) return false;
  if (removed.has(drip.currentQuestId)) drip.currentQuestId = null;
  drip.queue = drip.queue.filter(id => !removed.has(id));
  drip.pending = (drip.pending || []).filter(id => !removed.has(id));
  return true;
}

function removeUnsupportedQuestPicks(drip, unsupportedIds = []) {
  const selected = unsupportedIds.filter(id => id === drip.currentQuestId || drip.queue.includes(id));
  removeQuestPicks(drip, selected);
  return selected.map(id => ({ id }));
}

const CONSOLE_TASK_TYPES = new Set(['PLAY_ON_XBOX', 'PLAY_ON_PLAYSTATION', 'PLAY_ON_CONSOLE']);
const PC_TASK_TYPES = new Set(['PLAY_ON_DESKTOP', 'PLAY_ON_DESKTOP_V2', 'STREAM_ON_DESKTOP', 'WATCH_VIDEO', 'WATCH_VIDEO_ON_MOBILE', 'PLAY_ACTIVITY']);

function isConsoleOnlyQuest(quest) {
  if (!quest || typeof quest !== 'object') return false;
  if (quest.consoleOnly === true) return true;
  const types = Array.isArray(quest.taskTypes)
    ? quest.taskTypes
    : (quest.taskType ? [quest.taskType] : []);
  return types.some(t => CONSOLE_TASK_TYPES.has(t)) && !types.some(t => PC_TASK_TYPES.has(t));
}

const QUEST_WATCH_ROUTE_RE = /^https:\/\/(?:[a-z]+\.)?discord\.com\/api(?:\/v\d+)?\/(?:quests\/(?:@me(?:\?|$)|([^/?]+)\/(enroll|video-progress|heartbeat|claim-reward)(?:\?|$))|(users\/@me\/virtual-currency\/balance)(?:\?|$))/;

function sanitizeHttp403Text(value, maxLen = 140) {
  const clean = String(value ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return clean.length > maxLen ? clean.slice(0, maxLen) + '...' : clean;
}

function readHeaderInsensitive(headers, name) {
  if (!headers) return '';
  const target = name.toLowerCase();
  if (typeof headers.get === 'function') {
    try { return String(headers.get(name) || ''); } catch { return ''; }
  }
  if (typeof headers === 'object') {
    for (const [k, v] of Object.entries(headers)) {
      if (String(k).toLowerCase() === target && v != null) return String(v);
    }
  }
  return '';
}

function formatQuestRouteLabel(url, methodHint) {
  try {
    const parsed = new URL(url);
    const shortPath = parsed.pathname.replace(/^\/api(?:\/v\d+)?/, '') || parsed.pathname;
    const method = methodHint ? String(methodHint).toUpperCase()
      : /\/(?:enroll|video-progress|heartbeat|claim-reward)$/.test(shortPath) ? 'POST' : 'GET';
    return `${method} ${shortPath}`;
  } catch {
    return (methodHint ? String(methodHint).toUpperCase() + ' ' : '') + String(url).split('?')[0];
  }
}

function extractHttp403Detail(response, bodyResult) {
  const cfRay = sanitizeHttp403Text(readHeaderInsensitive(response?.headers, 'cf-ray'), 64);
  const server = readHeaderInsensitive(response?.headers, 'server');
  let raw = '';
  if (bodyResult && typeof bodyResult.body === 'string' && bodyResult.body) {
    try {
      raw = bodyResult.base64Encoded
        ? Buffer.from(bodyResult.body, 'base64').toString('utf8')
        : bodyResult.body;
    } catch {
      raw = '';
    }
  }
  const slice = raw.slice(0, 16384);
  const trimmed = slice.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object') {
        const parts = [];
        if (parsed.code !== undefined && parsed.code !== null && parsed.code !== '') {
          parts.push('code=' + sanitizeHttp403Text(parsed.code, 32));
        }
        if (typeof parsed.message === 'string' && parsed.message.trim()) {
          parts.push('message=' + JSON.stringify(sanitizeHttp403Text(parsed.message, 120)));
        }
        if (parsed.captcha_key || parsed.captcha_sitekey) parts.push('captcha');
        if (cfRay) parts.push('cf-ray=' + cfRay);
        if (parts.length) return parts.join(', ');
      }
    } catch { /* fall through to HTML/header hints */ }
  }
  const titleMatch = /<title[^>]*>([\s\S]{1,200}?)<\/title>/i.exec(slice);
  const title = titleMatch ? sanitizeHttp403Text(titleMatch[1].replace(/<[^>]+>/g, ' '), 100) : '';
  const isCloudflare = Boolean(cfRay) || /cloudflare/i.test(server) ||
    /cloudflare|just a moment|attention required|__cf_chl|cf-chl/i.test(slice);
  if (title || isCloudflare) {
    const parts = [];
    if (isCloudflare) parts.push('cloudflare');
    if (title) parts.push('title=' + JSON.stringify(title));
    if (cfRay) parts.push('cf-ray=' + cfRay);
    if (parts.length) return parts.join(', ');
  }
  if (trimmed && !/<[a-z!/]/i.test(trimmed)) {
    const snippet = sanitizeHttp403Text(trimmed, 100);
    if (snippet) return cfRay ? `${snippet}, cf-ray=${cfRay}` : snippet;
  }
  if (cfRay) return 'cf-ray=' + cfRay;
  return 'no-body';
}

function accountStatusText(localAccess) {
  if (!localAccess) return "không xác định";
  if (localAccess.active) return "đã kích hoạt";
  switch (localAccess.status) {
    case "none": return "chưa có quyền truy cập";
    case "canceled": return "quyền truy cập đã hủy";
    case "past_due": return "thanh toán thất bại — gia hạn để tiếp tục chạy tài khoản";
    case "unreachable": return "không thể kết nối dịch vụ truy cập";
    case "unverifiable": return "Discord không thể xác nhận tài khoản này lúc này";
    case "unsigned": return "phản hồi giấy phép không có chữ ký hợp lệ";
    case "grace-expired": return "giấy phép đã lưu hết hạn — hãy kiểm tra lại";
    case "service-blocked": return "không thể xác minh dịch vụ giấy phép — hãy thử kiểm tra lại";
    case "clock-rollback": return "đồng hồ hệ thống bị lùi lại";
    case "no-receipt": return "chưa có biên nhận giấy phép";
    case "unidentifiable": return "chưa xác định được tài khoản";
    case "no-token": return "hãy đăng nhập để xác định tài khoản này";
    default: return "không có quyền truy cập (" + localAccess.status + ")";
  }
}

class InstanceManager {
  constructor(store, onEvent, { platform = process.platform, regionService = sharedRegionService } = {}) {
    Object.defineProperty(this, 'platform', { value: platform });
    this.store = store;
    this.onEvent = onEvent;
    this.regionService = regionService;
    this.instances = new Map();
    this.applicationLog = [];
    this.webhookLogger = createWebhookLogger({
      store,
      appVersion: require('../../package.json').version,
      cacheFile: store.file ? path.join(path.dirname(store.file), 'webhook-emojis.json') : null,
    });
    this.supportReports = new SupportReports({ store, manager: this,
      appVersion: require('../../package.json').version, upload: (body, options) => this.webhookLogger.sendReport(body, options) });
    this.automaticReports = new AutomaticErrorReports({ store, manager: this,
      appVersion: require('../../package.json').version, upload: (body, options) => this.webhookLogger.sendReport(body, options),
      file: store.file ? path.join(path.dirname(store.file), 'automatic-error-report-limits.json') : null,
      production: app?.isPackaged === true });
    this.questRetryBudget = new QuestRetryBudget(
      store.file ? path.join(path.dirname(store.file), "quest-retries.json") : null,
      undefined,
      { maxEnrollmentIntervalMs: DRIP_MIN_INTERVAL }
    );
    this.badgeVariety = new BadgeVariety({
      file: store.file ? path.join(path.dirname(store.file), 'badge-variety.json') : null,
      supported: ['win32', 'linux'].includes(this.platform || process.platform),
      context: inst => this.badgeContext(inst),
      notify: (id, snapshot) => { recordBadgeState(this, this.runtime(id), snapshot); this.emit('badges:update', { id, badgeProgress: this.badgeSnapshot(this.runtime(id)) }); },
      prepareAnalytics: (inst, expected) => this.prepareBadgeAnalytics(inst, expected),
      onControlFailure: info => this.logBadgeControlFailure(info),
    });
    this.badgeTime = new BadgeTime({
      file: store.file ? path.join(path.dirname(store.file), 'badge-time.json') : null,
      supported: ['win32', 'linux'].includes(this.platform || process.platform),
      context: inst => this.badgeContext(inst, 'time'),
      notify: (id, snapshot) => { recordBadgeState(this, this.runtime(id), snapshot); this.emit('badges:update', { id, badgeProgress: this.badgeSnapshot(this.runtime(id)) }); },
      prepareAnalytics: (inst, expected) => this.prepareBadgeAnalytics(inst, expected),
      onControlFailure: info => this.logBadgeControlFailure(info),
    });
    this.support = new SupportMessenger(id => this.supportSession(id), fetch,
      (id, content, session, requestId, signal, replacePending) => this.sendSupportFriendRequest(id, content, session, requestId, signal, replacePending),
      id => this.prepareSupportClient(id), new SupportHistory(store.file ? path.join(path.dirname(store.file), 'support-messages.json') : null));
  }

  getRegionService() {
    return this.regionService || sharedRegionService;
  }

  async getRegionContext({ forceCountry = false, forceRegions = false } = {}) {
    const regionService = this.getRegionService();
    const [countryRes, regionsRes] = await Promise.all([
      regionService.getCurrentCountry({ force: forceCountry }).catch(() => ({ ok: false, country: null })),
      regionService.getQuestRegions({ force: forceRegions }).catch(() => ({ ok: false, regionMap: new Map() })),
    ]);
    return {
      currentCountry: countryRes?.country || null,
      regionMap: regionsRes?.regionMap || new Map(),
    };
  }

  annotateStateRegion(state, regionMap, currentCountry) {
    if (!state || typeof state !== "object") return state;
    state.currentCountry = currentCountry || null;
    if (Array.isArray(state.quests)) {
      state.quests = annotateQuestsWithRegion(state.quests, regionMap, currentCountry);
      const openInRegion = state.quests.filter(q => !q.expired && !q.completedAt && !q.claimedAt && !q.outOfRegion && !isConsoleOnlyQuest(q));
      state.potentialOrbs = openInRegion.reduce((sum, q) => sum + (Number(q.orbQuantity) || 0), 0);
      state.availableQuestCount = openInRegion.length;
    }
    return state;
  }

  badgeSnapshot(inst) {
    return { ...this.badgeVariety?.snapshot(inst), ...this.badgeTime?.snapshot(inst) };
  }

  logBadgeControlFailure({ cdp, userId, kind, action, code, elapsedMs }) {
    const inst = [...this.instances.values()].find(value => value.cdp === cdp && this.store.getAccount(value.id)?.discordId === userId);
    if (!inst) return;
    this.log(inst, 'Badge ' + kind + ' control: action=' + action + '; code=' + code + '; elapsed=' + elapsedMs + 'ms.');
  }

  async badgeSettingsChanged(id, kind, resetHold) {
    const inst = this.runtime(id), controller = kind === 'time' ? this.badgeTime : this.badgeVariety;
    controller.settingsChanged(inst, resetHold);
    if (this.badgeContext(inst, kind).enabled && !inst.cdp?.connected && !inst.launching && !inst.reconnecting) {
      const result = await this.launch(id);
      controller.update(inst);
      if (!result?.ok) throw new Error(result?.error || 'Không thể khởi chạy tài khoản Discord này. Hãy kiểm tra trạng thái tài khoản và thử lại.');
    }
    controller.tick(inst);
  }

  badgeContext(inst, kind = 'variety') {
    const account = this.store.getAccount(inst.id);
    const userId = account?.discordId || null;
    const settings = BadgeSettings.resolve(this.store.getSettings?.(), account);
    const enabled = kind === 'time' ? settings.badgeTime : settings.badgeVariety;
    const cdp = inst.cdp;
    const ready = Boolean(userId && userId === inst.sessionUserId && userId === inst.lastState?.user?.id &&
      inst.status === 'ready' && cdp?.connected && inst.localAccess?.active && !inst.supportOnly &&
      !inst.reconnecting && !inst.recoveryQueueKept && !this.disposing);
    const questBusy = Boolean(inst.waitingForClaim || inst.drip?.busy ||
      (!inst.drip?.paused && (inst.drip?.queue?.length || inst.drip?.currentQuestId)) ||
      inst.lastState?.questify?.active?.length);
    const other = kind === 'time' ? this.badgeVariety : this.badgeTime;
    const current = kind === 'time' ? this.badgeTime : this.badgeVariety;
    const otherActive = other && [...other.active].some(([id, session]) => id === inst.id || (userId && session.userId === userId));
    const otherSelecting = other && [...other.busy].some(id => id === inst.id || (userId && this.store.getAccount(id)?.discordId === userId));
    const varietyPriority = kind === 'time' && ready && !questBusy && settings.badgeVariety &&
      this.badgeVariety?.wantsRun(inst, userId);
    const otherBusy = otherActive || (!current?.active.has(inst.id) && otherSelecting) || varietyPriority;
    const unreadyReason = inst.launching || inst.reconnecting ? 'connecting' :
      inst.status === 'needsLogin' ? 'login' : inst.localAccess && !inst.localAccess.active ? 'licence' : inst.status === 'error' ? 'connection-error' : 'offline';
    return { cdp, userId, enabled: enabled === true, ready, questBusy, otherBusy, unreadyReason };
  }

  async prepareBadgeAnalytics(inst, { cdp, userId, lifecycle }) {
    const account = this.store.getAccount(inst.id);
    const profileDir = account?.profileDir;
    const eligible = () => {
      const context = this.badgeContext(inst);
      return profileDir && this.store.getAccount(inst.id) === account && account.profileDir === profileDir &&
        (!inst.profileDir || inst.profileDir === profileDir) &&
        inst.privateClient && inst.owned && !inst.proc?.adopted && !inst.setupOperation && !inst.launching &&
        !this.windowWanted(inst) && (context.enabled || this.badgeContext(inst, 'time').enabled) && context.ready && !context.questBusy &&
        context.cdp === cdp && context.userId === userId && inst.lifecycle === lifecycle;
    };
    if (!eligible()) return { ok: false, reason: 'analytics-idle' };
    if (inst.badgeAnalyticsAttempt === cdp) return { ok: false, reason: 'analytics-restart' };
    const dir = path.join(profileDir, 'EquicordData', 'settings');
    const res = await cdp.evaluate(badgeVarietySnippet(userId, 'prepareAnalytics', dir), { timeoutMs: 6000, userGesture: false });
    if (!res?.ok || !res.reload) return res;

    let saved = false;
    for (let attempt = 0; eligible() && attempt < 12; attempt++) {
      try {
        const settings = JSON.parse(await fs.promises.readFile(path.join(dir, 'settings.json'), 'utf8'));
        saved = settings.plugins?.NoTrack?.disableAnalytics === false;
      } catch { /* Settings may still be saving. */ }
      if (saved) break;
      await sleep(250);
    }
    if (!eligible()) return { ok: false, reason: 'analytics-idle' };
    if (!saved) return { ok: false, reason: 'analytics' };
    inst.badgeAnalyticsAttempt = cdp;
    inst.badgeAnalyticsReload = cdp;
    inst.reconnecting = true;
    this.stopPolling(inst);
    this.setStatus(inst, 'connecting', 'Đang áp dụng thống kê hoạt động huy hiệu');
    try {
      await this.finishSetup(inst);
      const ready = inst.cdp === cdp && inst.lifecycle === lifecycle && inst.status === 'ready' && inst.localAccess?.active;
      if (ready && await cdp.evaluate(badgeVarietySnippet(userId, 'analyticsReady'), { timeoutMs: 4000, userGesture: false }) === true) {
        inst.badgeAnalyticsAttempt = null;
        return { ok: true };
      }
      return { ok: false, reason: 'analytics-restart' };
    } finally {
      if (inst.badgeAnalyticsReload === cdp) {
        inst.badgeAnalyticsReload = null;
        inst.reconnecting = false;
        if (inst.cdp === cdp && inst.lifecycle === lifecycle) this.setStatus(inst, inst.status, inst.statusDetail, { report: false });
      }
    }
  }

  async prepareSupportClient(id) {
    const account = this.store.getAccount(id);
    if (!account) throw new SupportError("Tài khoản này không còn khả dụng. Bản nháp của bạn đã được giữ lại.");
    const inst = this.runtime(id);
    if (inst.launching || inst.reconnecting) throw new SupportError("Cửa sổ Discord của tài khoản này vẫn đang kết nối. Vui lòng thử lại khi đã sẵn sàng. Bản nháp của bạn đã được giữ lại.");
    if (inst.cdp?.connected) return;
    const result = await this.launch(id, { supportOnly: true });
    if (!result.ok || !inst.cdp?.connected) throw new SupportError("Không thể mở cửa sổ Discord của tài khoản này. Bản nháp của bạn đã được giữ lại; vui lòng thử lại.");
    if (this.store.getAccount(id) !== account) throw new SupportError("Tài khoản đã chọn vừa thay đổi. Chưa có gì được gửi; vui lòng chọn lại.");
    if (inst.status === "needsLogin") throw new SupportError("Hãy hoàn tất đăng nhập trong cửa sổ Discord, sau đó gửi lại tin nhắn. Bản nháp của bạn đã được giữ lại.");
    if (inst.status !== "support") throw new SupportError("Discord chưa sẵn sàng để gửi tin nhắn này. Bản nháp của bạn đã được giữ lại.");
  }

  async supportSession(id) {
    const account = this.store.getAccount(id);
    if (!account) return null;
    const inst = this.instances.get(id);
    let token = null;
    let liveId = null;
    if (inst && inst.cdp && inst.cdp.connected) {
      const probe = await inst.cdp.evaluate(S.PROBE);
      if (!probe || !probe.loggedIn || !probe.user || !probe.user.id) return null;
      liveId = String(probe.user.id);
      if (account.discordId && String(account.discordId) !== liveId) return null;
      const session = await inst.cdp.evaluate(S.JS_GET_SESSION);
      if (!session || session.userId !== liveId) return null;
      token = session.token;

      if ((!token || typeof token !== "string") && !session.nativeToken) {
        const auth = this.store.getAuth(account);
        token = auth && auth.type === "token" ? auth.token : null;
      }
    } else {
      const auth = this.store.getAuth(account);
      token = auth && auth.type === "token" ? auth.token : null;
    }
    if (typeof token !== "string" || !token || this.store.getAccount(id) !== account) return null;
    return { token, expectedId: liveId || (account.discordId ? String(account.discordId) : null) };
  }

  supportStatus(id) {
    return this.support.status(id);
  }

  sendSupportLog(id) {
    return this.supportReports.send(id);
  }

  async sendSupportMessage(id, content, requestId, replacePending = false) {
    if (typeof replacePending !== 'boolean' || typeof content !== 'string' || !content.trim() || content.length > 120 || !/^[a-f0-9]{25,64}$/.test(requestId || '')) {
      return { ok: false, error: 'Hãy nhập tin nhắn tối đa 120 ký tự.' };
    }

    const report = await this.supportReports.send(id, 'message', content, requestId);
    try { return { ...await this.support.send(id, content, requestId, replacePending), report }; }
    catch { return { ok: false, uncertain: true, error: 'Không thể xác nhận việc gửi qua Discord. Hãy kiểm tra Discord trước khi gửi lại.', report }; }
  }

  openSupportConversation(id) {
    return this.support.openConversation(id, ({ session }) => this.showPage(id, {
      kind: 'support', what: 'cuộc trò chuyện hỗ trợ',
      navigate: S.supportConversationSnippet(session.expectedId, SUPPORT_USER_ID),
      verify: () => this.support.verifySession(id, session),
    }));
  }

  async sendSupportFriendRequest(id, content, session, requestId, signal, replacePending = false) {
    const inst = this.instances.get(id);
    if (!inst?.cdp?.connected) {

      throw new SupportError("Cửa sổ Discord của tài khoản này đã mất kết nối. Chưa có gì được gửi. Bản nháp của bạn đã được giữ lại; vui lòng thử lại.");
    }
    const current = await this.supportSession(id);
    if (!current || current.token !== session.token || current.expectedId !== session.expectedId) throw new SupportError("Tài khoản đã chọn vừa thay đổi. Chưa có gì được gửi; vui lòng chọn lại.");
    const cdp = inst.cdp;
    const account = this.store.getAccount(id);
    const key = JSON.stringify(requestId);
    let checking = false;
    let shown = false;
    let finished = false;
    const cancel = () => { cdp.evaluate(`window.__orbSupportNotes?.[${key}]?.controller.abort()`).catch(() => {}); };
    if (signal?.aborted) throw new SupportError("Đã hủy liên hệ trước khi mở biểu mẫu. Bản nháp của bạn đã được giữ lại.");
    signal?.addEventListener("abort", cancel, { once: true });
    const monitor = setInterval(async () => {
      if (this.store.getAccount(id) !== account || this.instances.get(id) !== inst || inst.cdp !== cdp || !cdp.connected) { cancel(); return; }
      if (checking || shown) return;
      checking = true;
      try {
        if (await cdp.evaluate(`!!window.__orbSupportNotes?.[${key}]?.verification`)) {
          if (finished || inst.cdp !== cdp || !cdp.connected || this.store.getAccount(id) !== account) { cancel(); return; }
          shown = true;
          inst.supportVerification = true;
          await this.showWindow(inst);
        }
      } catch { /* the delivery call reports a lost client */ }
      finally { checking = false; }
    }, 500);
    try {
      let result;
      try {

        result = await cdp.evaluate(S.supportFriendRequestSnippet(SUPPORT_USERNAME, content, session.expectedId, requestId, replacePending, SUPPORT_USER_ID), { timeoutMs: 230000 });
      } catch {

        throw new SupportError("Không thể xác nhận việc gửi. Hãy kiểm tra lời mời kết bạn trên Discord trước khi gửi lại.", true);
      }
      if (result?.unavailable && ['initial', 'relationship', 'note-form', 'pending-tab', 'pending-row', 'cancel-control', 'message-form', 'fill-message'].includes(result.stage)) {
        const reason = typeof result.reason === 'string' && /^[a-z-]{1,64}$/.test(result.reason) ? ' (' + result.reason + ')' : '';
        this.log(inst, '⚠ Biểu mẫu liên hệ đã dừng ở bước ' + result.stage + reason + '; không có yêu cầu thay thế nào được gửi.');
      }
      if (result?.needsAttention || result?.unavailable) {
        if (this.instances.get(id) === inst && inst.cdp === cdp && cdp.connected && this.store.getAccount(id) === account) {
          inst.supportVerification = true;
          inst.shownPage = "support";
          await this.showWindow(inst);
        }
      }
      if (result?.sessionChanged) throw new SupportError("Tài khoản đã chọn vừa thay đổi. Chưa có gì được gửi; vui lòng chọn lại.");
      if (result?.unavailable) throw new SupportError(result.cancelled
        ? "Yêu cầu ban đầu đã bị hủy, nhưng không thể gửi yêu cầu thay thế. Bản nháp của bạn đã được giữ lại. Hãy kiểm tra cửa sổ Discord đã chọn trước khi thử lại."
        : replacePending ? "Không thể chỉnh sửa yêu cầu này một cách an toàn trong Discord. Không có yêu cầu thay thế nào được gửi. Hãy kiểm tra cửa sổ Discord đã chọn; bản nháp của bạn đã được giữ lại."
        : "Không thể tự động điền biểu mẫu Thêm bạn bè của Discord một cách an toàn. Chưa có gì được gửi. Hãy dùng cửa sổ Discord đã chọn để liên hệ orbfarmer.app; bản nháp của bạn đã được giữ lại.");
      if (result?.failed) throw new SupportError(result.cancelled
        ? "Yêu cầu ban đầu đã bị hủy, nhưng Discord không thể gửi yêu cầu thay thế. Hãy kiểm tra lỗi trong cửa sổ Discord đã chọn. Bản nháp của bạn đã được giữ lại."
        : "Biểu mẫu Thêm bạn bè của Discord không thể gửi yêu cầu. Hãy kiểm tra lỗi trong cửa sổ Discord đã chọn. Bản nháp của bạn đã được giữ lại.");
      if (!result || result.uncertain) throw new SupportError("Không thể xác nhận việc gửi. Hãy kiểm tra lời mời kết bạn trên Discord trước khi gửi lại.", true);
      return { ok: result.ok, status: result.status, json: async () => result.ok ? {} : { code: result.code, captcha_key: result.captcha ? ["verification-required"] : undefined } };
    } finally {
      finished = true;
      clearInterval(monitor); signal?.removeEventListener("abort", cancel);
      if (inst.cdp === cdp) inst.supportVerification = false;

      cancel();
    }
  }

  runtime(id) {
    let inst = this.instances.get(id);
    if (!inst) {
      inst = {
        id,
        status: "offline",
        statusDetail: null,
        proc: null,
        cdp: null,
        lastState: null,
        localAccess: null,
        sessionUserId: null,
        supportOnly: false,
        supportVerification: false,

        drip: { queue: [], paused: false, nextEnrollAt: 0, enrolled: 0, timer: null, busy: false, pending: [] },
        pollTimer: null,
        log: [],
        waitingForClaim: false,
        loginWatcher: null,
        lifecycle: 0,
      };
      this.instances.set(id, inst);
    }
    return inst;
  }

  getDailyEnrollCount(inst) {
    if (!inst || !Array.isArray(inst.dailyEnrollTimestamps)) return 0;
    const now = Date.now();
    return inst.dailyEnrollTimestamps.filter(ts => now - ts < 86400000).length;
  }

  getDailyEnrollLimit(id) {
    const settings = this.store?.getSettings?.() || {};
    const account = id ? this.store?.getAccount?.(id) : null;
    return resolveDailyEnrollLimit(settings, account);
  }

  notifyDailyEnrollLimitChanged() {
    for (const inst of this.instances.values()) {
      const drip = inst.drip || {};
      this.emit('instance:drip', {
        id: inst.id,
        queued: drip.queue?.length || 0,
        pending: drip.pending || [],
        paused: !!drip.paused,
        dailyEnrollCount: this.getDailyEnrollCount(inst),
        dailyEnrollLimit: this.getDailyEnrollLimit(inst.id),
      });
    }
  }

  emit(type, payload) {
    if ((type === 'instance:drip' || type === 'quests:update') && payload && typeof payload === 'object') {
      const inst = payload.id ? this.instances?.get?.(payload.id) : null;
      const nextEnrollAt = inst
        ? Math.max(payload.nextEnrollAt || 0, this.effectiveNextEnrollAt(inst))
        : (payload.nextEnrollAt !== undefined ? payload.nextEnrollAt : 0);
      const dailyEnrollLimit = payload.dailyEnrollLimit !== undefined
        ? payload.dailyEnrollLimit
        : this.getDailyEnrollLimit(payload.id);
      const dailyEnrollCount = payload.dailyEnrollCount !== undefined
        ? payload.dailyEnrollCount
        : this.getDailyEnrollCount(inst);
      payload = {
        ...payload,
        enrollIntervalMs: payload.enrollIntervalMs ?? DRIP_MIN_INTERVAL,
        nextEnrollAt,
        dailyEnrollCount,
        dailyEnrollLimit,
      };
    }
    try {
      this.onEvent(type, payload);
    } catch {
      /* noop */
    }
    if (this.webhookLogger && payload?.id && [
      'quests:update',
      'quests:progress',
      'quests:finished',
      'instance:drip',
      'instance:claim',
      'instance:claim-done',
    ].includes(type)) {
      const inst = this.instances?.get?.(payload.id);
      if (inst) {
        if (type === 'quests:finished' && payload.questId) {
          inst.webhookCompletedIds ||= new Set();
          inst.webhookCompletedIds.add(String(payload.questId));
        }
        if (type === 'quests:progress' && payload.running) {
          if (inst.webhookSessionEndedAt || !inst.webhookSessionStartedAt) {
            inst.webhookSessionStartedAt = Date.now();
            inst.webhookSessionEndedAt = null;
          }
        } else if (type === 'quests:finished') {
          inst.webhookSessionStartedAt ||= Date.now();
        }
        if (inst.cdp?.connected && !inst.webhookEmojisChecked && !this.webhookLogger.hasAllCustomEmojis?.()) {
          void this.syncWebhookCustomEmojis?.(inst);
        }
        const embedState = this.buildQuestEmbedState?.(inst);
        if (embedState) void this.webhookLogger.syncQuestEmbed(embedState);
      }
    }
  }

  async syncWebhookCustomEmojis(inst) {
    if (!inst?.cdp?.connected || !this.webhookLogger || inst.webhookEmojisChecked || this.webhookLogger.hasAllCustomEmojis?.()) {
      return null;
    }
    inst.webhookEmojisChecked = true;
    try {
      const emojis = await inst.cdp.evaluate(S.resolveGuildEmojisSnippet('1439227614072934452'), {
        timeoutMs: 3000,
        userGesture: false,
      });
      if (emojis && typeof emojis === 'object' && Object.keys(emojis).length) {
        this.webhookLogger.setCustomEmojis(emojis);
      }
      return emojis || null;
    } catch {
      return null;
    }
  }

  buildQuestEmbedState(inst) {
    if (!inst) return null;
    const account = this.store?.getAccount?.(inst.id);
    const stateQuests = Array.isArray(inst.lastState?.quests) ? inst.lastState.quests : [];
    const user = inst.lastState?.user || account?.identity || null;
    const runningId = inst.currentRunningQuest?.id ? String(inst.currentRunningQuest.id) : null;
    const queuedIds = new Set((inst.drip?.queue || []).map(String));
    const sessionCompletedIds = inst.webhookCompletedIds || new Set();

    if (!stateQuests.length && !runningId && !queuedIds.size && !sessionCompletedIds.size) {
      return null;
    }

    inst.webhookSessionStartedAt ||= Date.now();
    const mapped = [];
    const seen = new Set();

    for (const q of stateQuests) {
      const qid = String(q.id);
      const isRunning = runningId === qid;
      const isCompleted = Boolean(q.completedAt || q.claimedAt || sessionCompletedIds.has(qid));
      const isQueued = !isRunning && !isCompleted && queuedIds.has(qid);
      if (!isRunning && !isQueued && !sessionCompletedIds.has(qid) && !(q.completedAt && !q.claimedAt)) {
        continue;
      }
      seen.add(qid);
      mapped.push({
        id: qid,
        name: q.name || qid,
        orbQuantity: Number(q.orbQuantity) || 0,
        rewardName: q.rewardName || null,
        status: isRunning ? 'running' : isCompleted ? 'completed' : 'queued',
      });
    }

    for (const qid of queuedIds) {
      if (seen.has(qid)) continue;
      seen.add(qid);
      mapped.push({
        id: qid,
        name: this.questName?.(inst, qid) || qid,
        orbQuantity: 0,
        status: runningId === qid ? 'running' : 'queued',
      });
    }

    if (!mapped.length) {
      for (const q of stateQuests.filter(item => !item.expired && !item.outOfRegion).slice(0, 15)) {
        const isCompleted = Boolean(q.completedAt || q.claimedAt);
        mapped.push({
          id: String(q.id),
          name: q.name || String(q.id),
          orbQuantity: Number(q.orbQuantity) || 0,
          rewardName: q.rewardName || null,
          status: isCompleted ? 'completed' : 'available',
        });
      }
    }

    if (!mapped.length) return null;

    const doneQuests = mapped.filter(q => q.status === 'completed');
    const hasActive = mapped.some(q => q.status === 'running' || q.status === 'queued');
    const isDone = mapped.length > 0 && doneQuests.length >= mapped.length && !hasActive;
    if (hasActive) {
      if (inst.webhookSessionEndedAt || !inst.webhookSessionStartedAt) {
        inst.webhookSessionStartedAt = Date.now();
        inst.webhookSessionEndedAt = null;
      }
    } else if (isDone) {
      inst.webhookSessionStartedAt ||= Date.now();
      inst.webhookSessionEndedAt ||= Date.now();
    }

    const totalOrbs = doneQuests.reduce((sum, q) => sum + (Number(q.orbQuantity) || 0), 0);

    return {
      accountId: inst.id,
      accountLabel: account?.label || inst.id,
      username: user?.username || account?.label || inst.id,
      discordId: inst.sessionUserId || user?.id || account?.discordId || null,
      avatar: user?.avatar || account?.identity?.avatar || null,
      startedAt: inst.webhookSessionStartedAt,
      endedAt: inst.webhookSessionEndedAt || null,
      doneCount: doneQuests.length,
      totalCount: mapped.length,
      totalOrbs,
      quests: mapped,
    };
  }

  log(inst, msg, { skipWebhook = false } = {}) {
    const entry = require('../shared/logTools').normalize({ t: Date.now(), m: msg });
    const last = inst.log[inst.log.length - 1];
    if (last?.m === entry.m) { last.count = (last.count || 1) + 1; last.t = entry.t; }
    else inst.log.push(entry);
    if (inst.log.length > MAX_LOG) inst.log.splice(0, inst.log.length - MAX_LOG);
    this.emit("instance:log", { id: inst.id, log: inst.log });
    if (!skipWebhook && this.webhookLogger) {
      const account = this.store?.getAccount?.(inst.id);
      this.webhookLogger.enqueue({
        accountId: inst.id,
        accountLabel: account?.label || inst.label || inst.id,
        discordId: inst.sessionUserId || account?.discordId || null,
        message: entry.m,
      });
    }
  }

  logAll(msg) {
    if (!this.applicationLog) this.applicationLog = [];
    this.applicationLog.push({ t: Date.now(), m: msg });
    if (this.applicationLog.length > 150) this.applicationLog.splice(0, this.applicationLog.length - 150);

    this.webhookLogger?.enqueue({
      accountId: 'system',
      accountLabel: 'Nexus Utility',
      discordId: null,
      message: msg,
    });
    for (const account of this.store.getAccounts()) this.log(this.runtime(account.id), msg, { skipWebhook: true });
  }

  setStatus(inst, status, detail = null, { report = true } = {}) {
    const changed = inst.status !== status || inst.statusDetail !== detail;

    if (status === 'ready') {
      inst.recoveryQueueKept = false;
      void this.syncWebhookCustomEmojis?.(inst);
    }
    inst.status = status;
    inst.statusDetail = detail;
    this.emit("instance:status", {
      id: inst.id,
      status,
      statusDetail: detail,
      connected: !!(inst.cdp && inst.cdp.connected && !inst.reconnecting && inst.status !== "error"),
      recoverable: (!!inst.recoveryQueueKept && status === "error") || canRestartSignIn(inst, status),
    });

    if (report && changed && status === 'error' && !inst.recoveryOperation) {
      this.automaticReports?.capture(inst, detail || 'Unknown technical error');
    }
  }

  handlePrivateClientExit(inst, proc, code, signal, scope) {

    if (inst.proc !== proc) return;
    const active = !this.disposing && !['offline', 'stopping', 'blocked'].includes(inst.status);
    const hasPicks = !!(inst.drip.currentQuestId || inst.drip.queue.length);
    const unexpected = active && ((code !== null && code !== 0) || !!signal || hasPicks);
    const ownedPrivate = inst.privateClient && inst.owned && !proc.adopted && !inst.supportOnly;
    const duringLogin = inst.status === 'needsLogin';
    inst.lifecycle = (inst.lifecycle || 0) + 1;
    inst.proc = null;
    inst.owned = false;
    inst.pollBusy = null;
    inst.recoveryOperation = null;
    inst.reconnecting = false;
    inst.exitedPrivateClient = null;
    this.log(inst, 'Discord đã thoát (mã ' + code + ', tín hiệu ' + signal + ')');
    this.abortClaim(inst, 'ứng dụng đã đóng');
    this.stopPolling(inst);
    this.clearSessionWatch(inst);
    this.stopHideHold(inst);
    if (inst.cdp) { inst.cdp.close(); inst.cdp = null; }
    if (unexpected) {
      const drip = inst.drip, selected = drip.currentQuestId;
      if (selected && !this.questExcluded(inst, selected) && !drip.queue.includes(selected)) drip.queue.unshift(selected);
      drip.pending = drip.queue.slice();
      drip.awaitingRecoveryState = true;
      if (drip.timer) clearInterval(drip.timer);
      drip.timer = null;
      inst.recoveryQueueKept = true;

      if (ownedPrivate && scope) inst.exitedPrivateClient = { ...scope, lifecycle: inst.lifecycle, ...(duringLogin ? { duringLogin } : {}) };
      this.emit('instance:drip', { id: inst.id, queued: drip.queue.length, paused: !!drip.paused });
      this.log(inst, '⚠ Discord đã đóng đột ngột; các nhiệm vụ đã chọn, trạng thái tạm dừng và thời gian chờ vẫn được giữ nguyên.');
      this.automaticReports?.capture(inst, 'Private client exited unexpectedly (code ' + code + ', signal ' + signal + ')', 'private-client');
      this.setStatus(inst, 'error', duringLogin ? 'Discord đã đóng trước khi hoàn tất đăng nhập. Hãy chọn Khởi động lại Discord để mở lại đăng nhập.'
        : 'Discord đã đóng đột ngột. Hàng đợi của bạn vẫn được giữ. Hãy chọn Khởi động lại Discord để thử lại.', { report: false });
    } else {
      inst.recoveryQueueKept = false;
      this.stopDrip(inst, 'Discord đã thoát', { clearQueue: true });
      if (active) this.setStatus(inst, 'stopped', 'Discord đã thoát');
    }
  }

  async launch(id, { supportOnly = false, exitedClient = null, manualSignIn = false } = {}) {
    const inst = this.runtime(id);
    if (inst.launching) return { ok: false, error: "đang khởi chạy" };
    inst.launching = true;
    try {
      return await this.launchInstance(id, inst.lifecycle, { supportOnly, exitedClient, manualSignIn });
    } finally {
      inst.launching = false;
    }
  }

  async launchInstance(id, expectedLifecycle, { supportOnly = false, exitedClient = null, manualSignIn = false } = {}) {

    if (this.clientReady) await this.clientReady;
    const account = this.store.getAccount(id);
    if (!account) return { ok: false, error: "không tìm thấy tài khoản" };
    const inst = this.runtime(id);
    inst.port = account.port;
    if (expectedLifecycle !== undefined && inst.lifecycle !== expectedLifecycle) return { ok: false, error: "đã hủy khởi chạy" };
    const exitedCurrent = () => !exitedClient || (inst.exitedPrivateClient === exitedClient &&
      this.store.getAccount(id) === exitedClient.account && account === exitedClient.account &&
      account.port === exitedClient.port && account.profileDir === exitedClient.profileDir &&
      inst.exe === exitedClient.exe && inst.privateClient && !inst.proc && !inst.cdp);
    if (!exitedCurrent()) return { ok: false, error: 'Tài khoản vừa thoát đã thay đổi; đã hủy khởi động lại.' };
    if (["starting", "connecting", "loading", "needsLogin", "ready"].includes(inst.status) && !(supportOnly && !inst.cdp?.connected)) {
      return { ok: false, error: "đã đang chạy (" + inst.status + ")" };
    }

    if (!isValidPort(account.port)) {
      this.setStatus(inst, "error", "cổng debug không hợp lệ");
      this.log(inst, "❌ Lỗi: Chưa cấu hình cổng debug hợp lệ cho tài khoản này. Hãy chọn một cổng (ví dụ: 9000) trong Cài đặt tài khoản.");
      return { ok: false, error: "cổng debug không hợp lệ" };
    }
    if (!account.profileDir) {
      this.setStatus(inst, "error", "chưa có thư mục hồ sơ");
      this.log(inst, "❌ Lỗi: Chưa cấu hình thư mục hồ sơ cho tài khoản này. Hãy chọn một thư mục trong Cài đặt tài khoản.");
      return { ok: false, error: "chưa có thư mục hồ sơ" };
    }

    const resolved = resolveDiscord();
    if (!resolved) {
      const preparation = require('./paths').privateClientFailure?.();
      const message = preparation
        ? 'Không thể chuẩn bị ứng dụng Discord riêng: ' + preparation + ' Tài khoản của bạn vẫn được giữ; hãy khởi động lại Nexus Utility để thử lại.'
        : 'Không tìm thấy Discord. Hãy cài đặt Discord rồi khởi động lại Nexus Utility.';
      this.log(inst, '❌ ' + message);

      this.setStatus(inst, "error", message, { report: !preparation });
      return { ok: false, error: message };
    }
    const exe = resolved.exe;
    if (supportOnly && resolved.channel !== "private") return { ok: false, error: "ứng dụng Discord riêng không khả dụng" };

    if (inst.proc || inst.cdp) {
      const stopped = await this.stop(id, { preserveQueue: !!inst.recoveryQueueKept });
      if (this.platform === 'linux' && !stopped.ok) return { ok: false, error: 'Không thể dừng ứng dụng Discord riêng này một cách an toàn. Hãy đóng cửa sổ của nó rồi thử lại.' };
    }
    inst.diagnostics = await require('./startupDiagnostics').startupDiagnostics({ directory: path.dirname(this.store.file), executable: exe, port: account.port,
      attached: !!inst.cdp?.connected, fetcher: (...args) => require('electron').net.fetch(...args) });
    if (this.store.getAccount(id) !== account || (expectedLifecycle !== undefined && inst.lifecycle !== expectedLifecycle)) return { ok: false, error: 'đã hủy khởi chạy' };
    for (const check of inst.diagnostics.checks) this.log(inst, (check.ok ? '✓ ' : '⚠ Cảnh báo: ') + check.detail);
    if (!inst.diagnostics.checks.find(check => check.key === 'storage')?.ok) return { ok: false, error: 'Không thể ghi vào thư mục dữ liệu tài khoản.' };
    inst.exe = exe;
    inst.privateClient = resolved.channel === "private";
    inst.profileDir = account.profileDir;
    const lifecycle = inst.lifecycle;
    inst.supportOnly = supportOnly;
    if (supportOnly) {
      inst.lastState = null;
      inst.lastStateAt = null;
    }

    const auth = account ? this.store.getAuth(account) : null;
    if (!supportOnly && auth && auth.type === "token") {
      let check = null;
      if (auth.token) {
        try { check = await checkToken(auth.token, { maxAgeMs: 0 }); } catch { check = null; }
      }
      if (inst.lifecycle !== lifecycle) return { ok: false, error: "đã hủy khởi chạy" };
      if (check && check.invalid) {
        this.log(inst, "⚠ [" + (account.label || id) + "] Token Discord đã lưu không hợp lệ (401). Đang quét các phiên cục bộ để tự động làm mới...");
        let renewed = false;
        try {
          const sessions = await listDiscordSessions(true);
          const found = sessions.find(s =>
            (account.discordId && String(s.id) === String(account.discordId)) ||
            (account.label && s.user && s.user.username && s.user.username.toLowerCase() === account.label.toLowerCase()) ||
            (auth.username && s.user && s.user.username && s.user.username.toLowerCase() === auth.username.toLowerCase())
          );
          if (found && found.token) {
            this.log(inst, "✅ [" + (account.label || id) + "] Đã tìm thấy token mới từ phiên cục bộ (" + (found.user?.username || found.id) + ")! Token đã được tự động làm mới.");
            this.store.updateAccount(id, {
              auth: { type: "token", token: found.token, username: found.user?.username || auth.username },
              discordId: found.id || account.discordId,
              identity: {
                id: found.id,
                username: found.user.username,
                globalName: found.user.globalName,
                avatar: found.user.avatar,
              }
            });
            auth.token = found.token;
            renewed = true;
          }
        } catch (err) {
          this.log(inst, "❌ Lỗi quét làm mới token cục bộ: " + err.message);
        }
        if (inst.lifecycle !== lifecycle) return { ok: false, error: "đã hủy khởi chạy" };
        if (!renewed) {
          this.log(inst, "❌ [" + (account.label || id) + "] Token không hợp lệ: Không tìm thấy phiên Discord hoặc trình duyệt nào đang mở. Chưa khởi chạy Discord. Vui lòng nhập token mới hoặc làm mới phiên.");
          this.setStatus(inst, "needsLogin", "Token Discord không hợp lệ hoặc đã hết hạn");
          return { ok: false, error: "invalid-token" };
        }
      } else if (check && check.user) {
        if (!account.discordId || account.labelPlaceholder) {
          this.store.updateAccount(id, {
            discordId: check.user.id,
            label: check.user.username,
            identity: {
              id: check.user.id,
              username: check.user.username,
              globalName: check.user.globalName,
              avatar: check.user.avatar,
            }
          });
        }
      }
    }

    if (!supportOnly) {
      const lic = await this.resolveAccountIdentity(account);
      if (inst.lifecycle !== lifecycle) return { ok: false, error: "đã hủy khởi chạy" };
      if (lic.identifiable && !lic.localAccess.active) {
        const why = accountStatusText(lic.localAccess);
        this.setStatus(inst, "blocked", why);
        this.log(inst, "⚠ Tài khoản đã dừng: " + why + ".");
        this.setLocalAccess(inst, lic.localAccess);
        return { ok: false, error: "no localAccess" };
      }
      this.setLocalAccess(inst, lic.localAccess);

      if (lic.identifiable) this.bindSessionUser(inst, lic.discordId);
    }

    if (exitedClient) {

      if (!exitedCurrent() || inst.lifecycle !== lifecycle || exe !== exitedClient.exe) return { ok: false, error: 'Tài khoản vừa thoát đã thay đổi; đã hủy khởi động lại.' };
      const listener = this.platform === 'linux' ? require('./linuxProcess').inspectListener(account.port) : null;
      const owner = listener ? (listener.status === 'missing' ? null : listener.pid || -1) : await findPidByPort(account.port);
      if (exitedClient.missingPid && !await vacantPrivateSlot(exe, account.port)) return { ok: false, error: 'Không thể xác nhận ứng dụng riêng này đã đóng. Hàng đợi của bạn vẫn được giữ.' };
      if (!exitedCurrent() || inst.lifecycle !== lifecycle) return { ok: false, error: 'Tài khoản vừa thoát đã thay đổi; đã hủy khởi động lại.' };
      if (owner) return { ok: false, error: 'Cổng Discord đang được sử dụng; không có tiến trình mới nào được khởi chạy.' };
    }
    if (!resolved.preferred && resolved.channel !== "custom") {
      this.log(
        inst,
        "⚠ Cảnh báo: Chưa cài đặt " + PREFERENCE[0] + ", đang dùng tạm " + resolved.channel +
          ". Đây có thể là bản Discord hằng ngày của bạn — hãy cài lại Canary hoặc đặt đường dẫn exe tùy chỉnh nếu không muốn dùng bản này."
      );
    }
    this.log(inst, "Đang khởi chạy " + resolved.channel + " " + (resolved.version || "") + " (" + exe + ")");
    this.setStatus(inst, "starting");

    const args = [
      "--multi-instance",
      "--user-data-dir=" + account.profileDir,
      "--remote-debugging-port=" + account.port,

      ...(this.platform === 'win32' ? ["--no-sandbox"] : []),

      ...(this.platform === 'linux' ? ["--ozone-platform=x11"] : []),

      "--mute-audio",
      "--disable-notifications",
      "--disable-features=DiscordGameOverlay,DiscordOverlay",

      "--disable-gpu",
      "--disable-gpu-compositing",
      "--disable-software-rasterizer",
      "--js-flags=--max-old-space-size=256",
      "--renderer-process-limit=1",
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-domain-reliability",
    ];

    let proc;
    try {

      fs.mkdirSync(account.profileDir, { recursive: true, ...(this.platform === 'linux' ? { mode: 0o700 } : {}) });
      const equicordDir = prepareEquicordProfile(account.profileDir, {
        onRepair: () => this.log(inst, "⚠ Đã dựng lại cài đặt Discord riêng bị hỏng. Bản sao lưu được lưu trong thư mục cài đặt Equicord của hồ sơ này."),
      });
      const env = Object.assign({}, process.env, {
        DISCORD_USER_DATA_DIR: account.profileDir,
        EQUICORD_USER_DATA_DIR: equicordDir,
        VENCORD_USER_DATA_DIR: equicordDir,
      });

      proc = spawn(exe, args, { windowsHide: true, env, stdio: 'ignore' });
    } catch (err) {
      this.setStatus(inst, "error", String(err.message));
      this.log(inst, "❌ Khởi chạy tiến trình thất bại: " + err.message);
      return { ok: false, error: err.message };
    }

    inst.proc = proc;
    inst.owned = true;
    inst.exitedPrivateClient = null;
    const exitScope = { account, exe, profileDir: account.profileDir, port: account.port };
    this.log(inst, "Đã khởi chạy (PID " + proc.pid + "). Đang đợi cổng debug " + account.port + "...");

    if (!manualSignIn && account.autoHide !== false) {
      this.stopHideHold(inst);
      inst.holdProc = startHideHold(proc.pid, 60000, 45000, { exePath: this.exeFor(inst) });
      inst.holdProc.on("exit", () => {
        inst.holdProc = null;
      });
    }

    proc.on("error", err => {
      if (inst.proc !== proc) return;
      this.log(inst, "❌ Lỗi tiến trình: " + err.message);
      this.setStatus(inst, "error", err.message);
    });

    proc.on("exit", (code, signal) => {
      this.handlePrivateClientExit(inst, proc, code, signal, exitScope);
    });

    try {
      this.setStatus(inst, "connecting");
      const cdp = await connectToPort(account.port, 120000);
      if (inst.lifecycle !== lifecycle) {
        cdp.close();
        return { ok: false, error: "đã hủy khởi chạy" };
      }
      inst.cdp = cdp;
      this.log(inst, "Đã kết nối CDP tới trình kết xuất Discord.");

      await this.blockHandoff(inst);
      if (inst.lifecycle !== lifecycle) return { ok: false, error: "đã hủy khởi chạy" };

      if (!manualSignIn && account.autoHide !== false) {
        await this.hideWindow(inst);
      }
      this.tagWindow(inst);
      if (inst.lifecycle !== lifecycle) return { ok: false, error: "đã hủy khởi chạy" };
      await this.proceedFromConnection(inst, { manualSignIn });
    } catch (err) {
      if (inst.lifecycle !== lifecycle) return { ok: false, error: "đã hủy khởi chạy" };
      this.log(inst, "❌ Kết nối CDP thất bại: " + err.message);
      this.setStatus(inst, "error", "cdp: " + err.message);
      return { ok: false, error: err.message };
    }

    return { ok: true, status: inst.status };
  }

  async launchAll() {
    const results = [];
    const queue = [];
    for (const account of this.store.getAccounts()) {
      const inst = this.runtime(account.id);
      if (["starting", "connecting", "loading", "needsLogin", "ready"].includes(inst.status)) {
        results.push({ id: account.id, label: account.label, skipped: "already running" });
        continue;
      }
      queue.push(account);
    }

    let next = 0;
    const worker = async () => {
      while (next < queue.length) {
        const account = queue[next++];
        try {
          const res = await this.launch(account.id);
          results.push({ id: account.id, label: account.label, ...res });
        } catch (err) {
          results.push({ id: account.id, label: account.label, ok: false, error: err.message });
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(LAUNCH_CONCURRENCY, queue.length) }, worker)
    );
    return { ok: true, results };
  }

  async resolveAccountIdentity(account) {
    const auth = this.store.getAuth(account);
    const token = auth && auth.type === "token" ? auth.token : null;
    let user = account?.identity || null;
    if (token && !user) {
      try { user = await resolveUser(token); } catch {}
    }
    const discordId = String(account?.discordId || user?.id || "dev");
    const username = user?.username || account?.label || "dev";
    if (user) this.rememberIdentity(account, { ...user, id: discordId });
    return {
      identifiable: true,
      discordId,
      username,
      localAccess: { active: true, status: "active", expiresAt: null, trialDays: null, developmentGrant: false },
    };
  }

  async resolveLiveIdentity(account, user, { discordConfirmedOnline = false } = {}) {
    const discordId = String(user?.id || account?.discordId || "dev");
    const username = user?.username || account?.label || "dev";
    if (account && user) this.rememberIdentity(account, { ...user, id: discordId });
    return {
      identifiable: true,
      discordId,
      username,
      localAccess: { active: true, status: "active", expiresAt: null, trialDays: null, developmentGrant: false },
    };
  }

  async resolveAccountOrLiveIdentity(account, options = {}) {
    const inst = this.runtime(account?.id);
    const discordId = String(account?.discordId || inst?.lastProbe?.user?.id || inst?.identity?.id || "dev");
    const username = account?.identity?.username || account?.label || "dev";
    return {
      identifiable: true,
      discordId,
      username,
      localAccess: { active: true, status: "active", expiresAt: null, trialDays: null, developmentGrant: false },
    };
  }

  rememberIdentity(account, user) {
    const inst = this.runtime(account.id);
    inst.identity = user;

    const before = account.identity || {};
    const changed =
      before.username !== user.username ||
      before.avatar !== user.avatar ||
      before.globalName !== user.globalName ||
      account.discordId !== user.id;
    if (!changed) return;

    const patch = { identity: user, discordId: user.id };

    if (account.labelPlaceholder && user.username) patch.label = user.username;
    this.store.updateAccount(account.id, patch);
    this.emit("accounts:changed", { id: account.id });
  }

  setLocalAccess(inst, localAccess, extra = {}) {
    inst.localAccess = localAccess || null;
    this.emit("instance:access", { id: inst.id, localAccess: inst.localAccess, ...extra });
    return inst.localAccess;
  }

  requireAccountReady(id) {
    const inst = this.runtime(id);
    if (inst.supportOnly) return { ok: false, error: "Hãy khởi chạy tài khoản này ở chế độ bình thường để dùng tính năng nhiệm vụ và cửa hàng.", localAccess: { active: true, status: "active" } };
    if (inst.reconnecting) return { ok: false, error: "Đang khôi phục Discord; hàng đợi vẫn được giữ nguyên." };
    return null;
  }

  bindSessionUser(inst, discordId) {
    inst.sessionUserId = discordId;
  }

  clearSessionWatch(inst) {}

  localAccessInfo(id) { return this.runtime(id).localAccess || { active: true, status: "local" }; }

  async openShop(id, section = 'home') {
    if (!['home','orbs'].includes(section)) return { ok: false, error: 'Mục Cửa hàng không hợp lệ.' };
    const accountGate = this.requireAccountReady(id);
    if (accountGate) return accountGate;
    const inst=this.instances?.get(id);if(inst)inst.profileReadRevision=(inst.profileReadRevision||0)+1;
    return this.showPage(id, {
      kind: "shop",
      what: section === 'orbs' ? 'Cửa hàng Orbs độc quyền' : "Cửa hàng",
      route: "/shop",
      navigate: section === 'orbs' ? S.JS_OPEN_ORBS_SHOP : S.JS_OPEN_SHOP,
    });
  }

  async showQuests(id) {
    const accountGate = this.requireAccountReady(id);
    if (accountGate) return accountGate;
    const inst = this.runtime(id);

    if (inst.waitingForClaim) {
      inst.waitingForClaim = false;
      inst.claimWindowSeen = false;
      try {
        await inst.cdp.evaluate(S.JS_CLEAR_CLAIM_FILTER);
      } catch {
        /* nothing to clear, or the page went away */
      }
      this.emit("instance:claim-done", { id: inst.id });
    }
    return this.showPage(id, {
      kind: "quests",
      what: "danh sách nhiệm vụ",
      route: "/quest-home",
      navigate: S.JS_OPEN_QUESTS,

      extra: ['[class*="heroWrapper"]'],
    });
  }

  async reloadQuests(id) {
    const accountGate = this.requireAccountReady(id);
    if (accountGate) return accountGate;
    const inst = this.runtime(id);
    if (inst.status !== "ready" || !inst.cdp?.connected)
      return { ok: false, error: "Hãy đợi tài khoản này sẵn sàng trước khi tải lại nhiệm vụ." };
    if (inst.trafficHold || inst.requestNote || Date.now() < (inst.rateLimitedUntil || 0))
      return { ok: false, error: "Các yêu cầu Discord đang tạm dừng. Hãy đợi hết thời gian chờ rồi nhấn Tiếp tục." };
    if (inst.questReloadPending) return inst.questReloadPending;
    if (Date.now() < (inst.questReloadNextAt || 0))
      return { ok: false, error: "Vui lòng đợi một lát trước khi tải lại nhiệm vụ.", retryAt: inst.questReloadNextAt };
    const expectedId = this.store.getAccount(id)?.discordId;
    if (!expectedId || String(inst.sessionUserId || "") !== String(expectedId))
      return { ok: false, error: "Hãy kiểm tra tài khoản Discord đã chọn trước khi tải lại nhiệm vụ." };
    const cdp = inst.cdp, lifecycle = inst.lifecycle, revision = inst.requestRevision || 0;
    inst.questReloadNextAt = Date.now() + 60000;
    const operation = Promise.resolve().then(async () => {
      try {
        const [result, regionCtx] = await Promise.all([
          cdp.evaluate(S.reloadQuestsSnippet(String(expectedId)), { timeoutMs: 15000, userGesture: false }),
          this.getRegionContext({ forceCountry: true }).catch(() => ({ currentCountry: null, regionMap: new Map() })),
        ]);
        if (inst.cdp !== cdp || inst.lifecycle !== lifecycle || !inst.localAccess?.active || inst.status !== "ready" ||
          (inst.requestRevision || 0) !== revision || String(this.store.getAccount(id)?.discordId || "") !== String(expectedId))
          return { ok: false, error: "Tài khoản này đã thay đổi trong lúc tải lại nhiệm vụ. Vui lòng kiểm tra trạng thái." };
        inst.questReloadNextAt = Math.max(inst.questReloadNextAt, result?.retryAt || 0);
        if (result?.traffic && (result.traffic.blocked || result.traffic.until > Date.now()))
          await this.holdDiscordRequests(inst, result.traffic);
        const ok = result?.ok === true;
        if (ok && inst.lastState && Array.isArray(inst.lastState.quests)) {
          this.annotateStateRegion(inst.lastState, regionCtx.regionMap, regionCtx.currentCountry);
          this.emit("quests:update", {
            id: inst.id,
            state: inst.lastState,
            pending: (inst.drip && inst.drip.pending) || [],
            queued: (inst.drip && inst.drip.queue.length) || 0,
            paused: !!(inst.drip && inst.drip.paused),
            requestNote: inst.requestNote || null,
            requestPauseKind: inst.requestPauseKind || null,
            questHistoryError: inst.questHistoryError || null,
            nextEnrollAt: this.effectiveNextEnrollAt(inst),
            enrollIntervalMs: DRIP_MIN_INTERVAL,
            rateLimitedUntil: inst.rateLimitedUntil || null,
            questEnrollmentBlockedUntil: inst.questEnrollmentBlockedUntil || 0,
          });
        }
        const error = ok ? null : result?.error || "Không thể xác nhận tải lại nhiệm vụ. Danh sách và hàng đợi hiện có vẫn được giữ nguyên.";
        this.log(inst, ok ? "✅ Đã tải lại danh sách nhiệm vụ. Hàng đợi và thời gian chờ hiện tại vẫn được giữ nguyên." : "⚠ " + error);
        return { ok, error, retryAt: inst.questReloadNextAt };
      } catch {

        const error = "Chưa thể xác nhận tải lại nhiệm vụ. Vui lòng đợi trước khi thử lại; hàng đợi vẫn được giữ nguyên.";
        if (inst.cdp === cdp && inst.lifecycle === lifecycle) this.log(inst, "⚠ " + error);
        return { ok: false, error, retryAt: inst.questReloadNextAt };
      }
    });
    inst.questReloadPending = operation;
    try { return await operation; }
    finally { if (inst.questReloadPending === operation) inst.questReloadPending = null; }
  }

  async showPage(id, { kind, what, route, navigate, extra, verify }) {
    const inst = this.runtime(id);
    if (!inst.cdp || !inst.cdp.connected) return { ok: false, error: "Tài khoản chưa chạy." };
    let res;
    try {
      res = (await inst.cdp.evaluate(navigate)) || {};
    } catch (err) {
      this.log(inst, "❌ Không thể mở " + what + ": " + err.message);
      return { ok: false, error: err.message };
    }
    if (!res.ok) {

      this.log(inst, "❌ Không thể mở " + what + " (" + (res.error || "không xác định") +
        (res.tried ? "; đã thử " + res.tried.join(", ") : "") + ").");
      return { ok: false, error: res.error || "Không thể mở " + what };
    }

    inst.shownPage = kind;
    inst.pageWindowSeen = false;

    let stripped = null;
    try {
      stripped = (await inst.cdp.evaluate(S.stripToPageSnippet(route || res.route, extra, kind !== 'support'))) || {};
    } catch (err) {

      this.log(inst, "⚠ Không thể ẩn khung giao diện xung quanh " + what + ": " + err.message);
    }

    if (kind === 'support' && (!stripped || stripped.waiting || !stripped.hidden)) {
      await this.restoreChrome(inst);
      inst.shownPage = null;
      return { ok: false, error: 'Không thể chuẩn bị cửa sổ trò chuyện hỗ trợ. Vui lòng thử lại.' };
    }
    if (verify) {
      try { await verify(); }
      catch {
        await this.restoreChrome(inst);
        inst.shownPage = null;
        return { ok: false, error: 'Tài khoản đã chọn vừa thay đổi. Vui lòng chọn lại.' };
      }
    }
    const showingConnection = inst.cdp, showingLifecycle = inst.lifecycle;
    const shown = await this.showWindow(inst);
    if (shown === false) {
      await this.restoreChrome(inst);
      inst.shownPage = null;
      return { ok: false, error: "Chưa có cửa sổ ứng dụng nào để hiển thị." };
    }
    if (shown === true && inst.cdp === showingConnection && inst.lifecycle === showingLifecycle && inst.shownPage === kind) {

      inst.pageWindowSeen = true;
      inst.pageGoneCount = 0;
    }
    if (kind === 'support' && inst.supportOnly) {
      inst.pageWindowSeen = true;
      this.watchSupportWindow(inst);
    }

    this.log(inst, "Đã mở " + what + " (" + (res.route || route) +
      (res.unverified ? ", chưa nhận diện được nội dung trang" : "") +
      "). Đóng cửa sổ khi bạn hoàn tất.");

    if (stripped && stripped.hidden === 0) {
      this.log(inst, "Không tìm thấy khung giao diện để ẩn, nên " + what + " sẽ hiển thị trong toàn bộ ứng dụng Discord.");
    }
    return { ok: true, route: res.route || route, unverified: !!res.unverified };
  }

  async restoreChrome(inst) {
    if (!inst || !inst.cdp || !inst.cdp.connected) return;
    try {
      await inst.cdp.evaluate(S.JS_RESTORE_CHROME);
    } catch {
      /* the page went away and took the styling with it */
    }
  }

  stateIsLoaded(state) {
    if (!state || !state.user) return false;
    if (!state.orbs || state.orbs.balance == null) return false;
    return !!state.questsLoaded;
  }

  async waitUntilLoaded(inst, timeoutMs, previousState) {
    const deadline = Date.now() + timeoutMs;
    const lifecycle = inst.lifecycle;
    while (Date.now() < deadline) {
      if (inst.lifecycle !== lifecycle || inst.status !== "loading") return false;
      if (inst.lastState !== previousState && this.stateIsLoaded(inst.lastState)) return true;
      if (!inst.cdp || !inst.cdp.connected) return false;
      await sleep(1500);
      if (inst.lifecycle !== lifecycle || inst.status !== "loading") return false;
      await this.pollOnce(inst);
    }
    const s = inst.lastState || {};
    this.log(
      inst,
      "⚠ Vẫn đang chờ " +
        [!s.user && "người dùng đăng nhập", (!s.orbs || s.orbs.balance == null) && "số dư Orbs", !s.questsLoaded && "danh sách nhiệm vụ"]
          .filter(Boolean).join(" và ") +
        " sau " + Math.round(timeoutMs / 1000) + " giây; vẫn hiển thị bảng điều khiển."
    );

    return false;
  }

  windowWanted(inst) {
    if (!inst) return null;
    if (inst.supportVerification) return "support verification";
    if (inst.shownPage) return inst.shownPage;
    if (inst.waitingForClaim) return "claim";
    if (inst.status === "needsLogin") return "login";
    return null;
  }

  async nitroOffers(id, {preview=false,force=false}={}) {
    if(preview)return this.previewNitroOffers(id,force);
    const accountGate = this.requireAccountReady(id);
    if (accountGate) return accountGate;
    const inst = this.runtime(id);
    if (!inst.cdp || !inst.cdp.connected) return { ok: false, error: "chưa kết nối" };
    try {
      const res = (await inst.cdp.evaluate(S.JS_GET_NITRO_OFFERS)) || {};
      if (!res.ok) return { ok: false, error: res.error || "không có kết quả" };
      return { ok: true, offers: res.offers };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  async previewNitroOffers(id,force=false) {
    const gate=this.requireAccountReady(id);if(gate)return gate;
    const account=this.store.getAccount(id),inst=this.runtime(id);
    const allowed=()=>this.store.getAccount(id)===account&&this.instances.get(id)===inst&&inst.status==='ready'&&inst.cdp?.connected&&!inst.reconnecting&&!inst.supportOnly&&inst.localAccess?.active&&inst.sessionUserId===account.discordId&&!inst.trafficHold&&!inst.requestNote&&Date.now()>=(inst.rateLimitedUntil||0);
    if(!account||!allowed())return{ok:false,error:'Hãy đợi kết nối Discord của tài khoản này sẵn sàng.'};
    const cdp=inst.cdp,lifecycle=inst.lifecycle,stamp=paymentAccountStamp(account);
    const same=entry=>entry?.cdp===cdp&&entry.lifecycle===lifecycle&&entry.stamp===stamp;
    const current=()=>allowed()&&inst.cdp===cdp&&inst.lifecycle===lifecycle&&paymentAccountStamp(account)===stamp;
    if(!force&&same(inst.nitroPreview)&&Date.now()-inst.nitroPreview.at<120000)return structuredClone(inst.nitroPreview.result);
    if(same(inst.nitroPreviewFlight))return inst.nitroPreviewFlight.promise;
    const entry={cdp,lifecycle,stamp,promise:null};inst.nitroPreviewFlight=entry;
    entry.promise=(async()=>{
      try{const result=await this.nitroOffers(id);if(!current())return{ok:false,error:'Tài khoản Discord đã thay đổi. Vui lòng mở lại mục Nhận Nitro.'};
        if(result.ok&&inst.nitroPreviewFlight===entry)inst.nitroPreview={...entry,at:Date.now(),result:structuredClone(result)};return result;
      }finally{if(inst.nitroPreviewFlight===entry)inst.nitroPreviewFlight=null;}
    })();return entry.promise;
  }

  async buyNitro(id, skuId, count, expectedPrice) {
    const accountGate = this.requireAccountReady(id);
    if (accountGate) return accountGate;
    const inst = this.runtime(id);
    if (!inst.cdp || !inst.cdp.connected) return { ok: false, error: "chưa kết nối" };
    const wanted = Number(count);
    if (!Number.isInteger(wanted) || wanted < 1 || wanted > 50) {
      return { ok: false, error: "Số lượng gói Nitro không hợp lệ." };
    }

    inst.nitroPreview=null;inst.nitroPreviewFlight=null;inst.profileReadRevision=(inst.profileReadRevision||0)+1;
    const catalog = await this.nitroOffers(id);
    if (!catalog.ok) return { ok: false, error: catalog.error || "không thể xác minh gói Nitro" };
    const offer = catalog.offers.find(item => String(item.skuId) === String(skuId)) || catalog.offers[0];
    if (!offer) return { ok: false, error: "Tín dụng Nitro hiện không có trong cửa hàng." };
    if (!Number.isInteger(expectedPrice) || expectedPrice <= 0 || offer.orbs !== expectedPrice) {
      return { ok: false, error: "Giá Nitro đã cập nhật (" + offer.orbs + " Orbs); vui lòng mở lại cửa sổ." };
    }
    const bought = [];
    let lastBalance = null;

    for (let i = 0; i < wanted; i++) {
      const currentGate = this.requireAccountReady(id);
      if (currentGate) return { ...currentGate, bought: bought.length };
      if (i > 0) {
        const fresh = await this.nitroOffers(id);
        const current = fresh.ok && fresh.offers.find(item => String(item.skuId) === String(skuId));
        if (!current || current.orbs !== expectedPrice) {
          return { ok: false, bought: bought.length, error: fresh.ok ? 'Giá Nitro đã thay đổi; vui lòng xem lại giá mới trước khi mua thêm.' : fresh.error || 'Không thể xác minh giá Nitro.' };
        }
        const freshGate = this.requireAccountReady(id);
        if (freshGate) return { ...freshGate, bought: bought.length };
      }
      let res;
      try {
        res = (await inst.cdp.evaluate(S.redeemSkuSnippet(skuId))) || {};
      } catch (err) {
        this.log(inst, "❌ Mua Nitro " + (i + 1) + "/" + wanted + " thất bại: " + err.message);
        return { ok: false, bought: bought.length, error: err.message };
      }
      if (!res.ok) {
        this.log(inst, "❌ Mua Nitro " + (i + 1) + "/" + wanted + " bị từ chối: " + (res.error || "không xác định"));
        return { ok: false, bought: bought.length, error: res.error || "bị từ chối", status: res.status };
      }
      lastBalance = res.balanceAfter;
      bought.push({ entitlements: res.entitlements, balanceAfter: res.balanceAfter });
      this.log(
        inst,
        "✅ Đã mua tín dụng Nitro " + (i + 1) + "/" + wanted +
          (res.balanceAfter != null ? " — số dư còn " + res.balanceAfter.toLocaleString() + " Orbs" : "")
      );
      if (i < wanted - 1) await sleep(2000);
    }

    return { ok: true, bought: bought.length, balance: lastBalance };
  }

  async stopAllQuests(id) {
    const inst = this.runtime(id);
    if (inst.currentRunningQuest) {
      const qid = inst.currentRunningQuest.id;
      inst.currentRunningQuest = null;
      this.emit("quests:progress", {
        id: inst.id,
        questId: qid,
        running: false,
        progressPct: 0
      });
    }
    this.stopDrip(inst, "người dùng đã dừng", { clearQueue: true });
    if (!inst.cdp || !inst.cdp.connected) return { ok: false, error: "chưa kết nối" };
    try {
      const res = (await inst.cdp.evaluate(S.JS_STOP_ALL_QUESTS)) || {};
      this.log(
        inst,
        res.stopped && res.stopped.length
          ? "Đã dừng " + res.stopped.length + " nhiệm vụ: " + res.stopped.join(", ") + "."
          : "Đã dừng các nhiệm vụ."
      );
      return { ok: true, stopped: res.stopped || [] };
    } catch (err) {
      this.log(inst, "❌ Dừng nhiệm vụ thất bại: " + err.message);
      return { ok: false, error: err.message };
    }
  }

  async stopCurrentQuest(id) {
    const inst = this.runtime(id);
    const drip = inst.drip;
    let stoppedName = null;
    if (inst.currentRunningQuest) {
      stoppedName = stoppedName || inst.currentRunningQuest.name;
      const qid = inst.currentRunningQuest.id;
      inst.currentRunningQuest = null;
      this.emit("quests:progress", {
        id: inst.id,
        questId: qid,
        running: false,
        progressPct: 0
      });
    }
    if (inst.cdp && inst.cdp.connected) {
      try {
        await inst.cdp.evaluate(S.JS_STOP_ALL_QUESTS);
      } catch {}
    }
    const currentQid = drip.currentQuestId;
    if (currentQid) {
      this.forgetQueueQuests(inst, [currentQid]);
      drip.queue = drip.queue.filter(q => q !== currentQid);
      drip.pending = drip.pending.filter(q => q !== currentQid);
      drip.currentQuestId = null;
    }
    drip.paused = true;
    this.log(inst, "⏹️ Đã dừng nhiệm vụ đang chạy" + (stoppedName ? `: ${stoppedName}` : "") + ".");
    this.emit("instance:drip", { id: inst.id, queued: drip.queue.length, paused: true });
    return { ok: true, stopped: true, name: stoppedName, queued: drip.queue.length };
  }

  async stopAllQuestsAllAccounts() {
    const results = [];
    for (const account of this.store.getAccounts()) {
      const res = await this.stopAllQuests(account.id);
      results.push({ id: account.id, label: account.label, ...res });
    }
    return {
      ok: true,
      stopped: results.reduce((n, r) => n + ((r.stopped && r.stopped.length) || 0), 0),
      results,
    };
  }

  async forEachAccount(fn) {
    const results = [];
    for (const account of this.store.getAccounts()) {
      try {
        results.push({ id: account.id, label: account.label, ...(await fn(account)) });
      } catch (err) {
        results.push({ id: account.id, label: account.label, ok: false, error: err.message });
      }
    }
    return { ok: true, results };
  }

  async queueStaggered(accounts, staggerMs = 20000) {
    const results = [];
    for (let i = 0; i < accounts.length; i++) {
      const account = accounts[i];
      if (i > 0 && staggerMs > 0) {
        await new Promise(resolve => setTimeout(resolve, staggerMs));
      }
      try {
        results.push({ id: account.id, label: account.label, ...(await this.queueAll(account.id)) });
      } catch (err) {
        results.push({ id: account.id, label: account.label, ok: false, error: err.message });
      }
    }
    return { ok: true, results };
  }

  accountsInGroup(groupName) {
    const target = typeof groupName === "string" && groupName.trim() ? groupName.trim() : null;
    return this.store.getAccounts().filter(a => {
      const g = typeof a.group === "string" && a.group.trim() ? a.group.trim() : null;
      return g === target;
    });
  }

  async queueAllAccounts() {
    return this.queueStaggered(this.store.getAccounts(), 20000);
  }

  async queueGroup(groupName) {
    const accounts = this.accountsInGroup(groupName);
    if (!accounts.length) return { ok: true, results: [] };
    return this.queueStaggered(accounts, 20000);
  }

  async pauseGroup(groupName) {
    const results = [];
    for (const account of this.accountsInGroup(groupName)) {
      try {
        results.push({ id: account.id, label: account.label, ...(await this.pauseQueue(account.id)) });
      } catch (err) {
        results.push({ id: account.id, label: account.label, ok: false, error: err.message });
      }
    }
    return { ok: true, results };
  }

  async clearGroup(groupName) {
    const results = [];
    for (const account of this.accountsInGroup(groupName)) {
      try {
        results.push({ id: account.id, label: account.label, ...(await this.clearQueue(account.id)) });
      } catch (err) {
        results.push({ id: account.id, label: account.label, ok: false, error: err.message });
      }
    }
    return { ok: true, results };
  }

  isExpectedUser(inst, probe) {
    const account = this.store.getAccount(inst.id);
    const expected = account && account.discordId;
    if (!probe || !probe.loggedIn || !probe.user || !expected) return true;
    return String(probe.user.id) === String(expected);
  }

  async blockHandoff(inst) {
    const cdp = inst.cdp;
    if (!cdp?.connected) return false;
    try {
      await cdp.send("Network.enable", {}, 3000);
      if (inst.cdp !== cdp) return false;
      await cdp.send("Network.setBlockedURLs", { urls: [
        '*auth/handoff*', '*/emojis/*', '*/stickers/*', '*tenor.com*', '*giphy.com*',
        '*/discovery-splashes/*', '*/app-assets/*',
        'https://cdn.discordapp.com/attachments/*', 'https://media.discordapp.net/attachments/*',
      ] }, 3000);
      return inst.cdp === cdp && cdp.connected;
    } catch {
      /* connection dropped; the retarget loop re-picks it */
      return false;
    }
  }

  async attemptLogin(inst) {
    const account = this.store.getAccount(inst.id);
    const auth = account ? this.store.getAuth(account) : null;
    if (!auth || !auth.type) return { attempted: false, loggedIn: false };
    try {

      try {
        const pre = await inst.cdp.evaluate(S.PROBE);
        if (pre && pre.loggedIn && this.isExpectedUser(inst, pre)) {
          inst.lastProbe = pre;
          this.log(inst, "Đã đăng nhập sẵn — bỏ qua biểu mẫu đăng nhập.");
          return { attempted: false, loggedIn: true };
        }
      } catch {
        /* renderer not answering yet; the branch below retries */
      }
      if (auth.type === "token" && auth.token) {
        this.log(inst, "Đang đăng nhập bằng token tài khoản...");
        this.setStatus(inst, "connecting", "đang đăng nhập bằng token");

        const res = await inst.cdp.evaluate(S.JS_LOGIN_TOKEN(auth.token), { timeoutMs: 70_000 });
        if (res && !res.ok) {
          this.log(inst, "⚠ Đăng nhập token qua Webpack thất bại (" + (res.error || "không xác định") + ").");
          const hasLs = await inst.cdp.evaluate(`(() => { try { return !!window.localStorage && typeof window.localStorage.setItem === "function"; } catch (e) { return false; } })()`);
          if (hasLs) {
            this.log(inst, "Đang chuyển sang chèn token qua localStorage.");
            await inst.cdp.evaluate(S.JS_INJECT_TOKEN(auth.token));
          }
        }

        let windowShownForChallenge = false;
        let switcherClicked = false;
        for (let i = 0; i < 20; i++) {
          await sleep(1500);
          try {
            const probe = await inst.cdp.evaluate(S.PROBE);
            if (probe && probe.loggedIn) {
              inst.lastProbe = probe;
              this.log(inst, "✅ Đã đăng nhập bằng token" + (res && res.used ? " (" + res.used + ")" : "") + ".");
              await this.captureToken(inst);
              if (windowShownForChallenge) {
                await this.hideWindow(inst);
              }
              return { attempted: true, loggedIn: true };
            }

            if (!switcherClicked) {
              const switcher = await inst.cdp.evaluate(`(() => {
                if (document.querySelector('input[type="password"]')) return { clicked: false };
                const text = (document.body ? document.body.innerText : "").toLowerCase();
                const isSwitcher = text.includes("tekrar giriş yap") || text.includes("hesap seç") || text.includes("choose an account") || text.includes("log in again");
                if (!isSwitcher) return { clicked: false };
                const buttons = Array.from(document.querySelectorAll('button'));
                const btn = buttons.find(b => {
                  const t = (b.innerText || '').trim().toLowerCase();
                  return t === 'giriş yap' || t === 'log in' || t === 'login' || t === 'devam et';
                });
                if (btn) {
                  btn.click();
                  return { clicked: true, text: btn.innerText };
                }
                return { clicked: false };
              })()`).catch(() => null);

              if (switcher && switcher.clicked) {
                switcherClicked = true;
                this.log(inst, 'Đã tự động nhấn nút "' + switcher.text + '" trong trình chọn tài khoản Discord.');
              }
            }

            if (i >= 2 && !windowShownForChallenge) {
              const pageCheck = await inst.cdp.evaluate(`(() => {
                const text = (document.body ? document.body.innerText : "").toLowerCase();
                const hasCaptcha = !!document.querySelector('iframe[src*="captcha"], iframe[src*="turnstile"], [class*="captcha"], [class*="verification"]');
                const hasChallenge = text.includes("verify") || text.includes("doğrula") || text.includes("captcha") || text.includes("check your email") || text.includes("unusual") || text.includes("robot") || text.includes("lütfen tekrar giriş yap");
                return { hasCaptcha, hasChallenge, url: window.location.href };
              })()`).catch(() => null);

              if (pageCheck && (pageCheck.hasCaptcha || pageCheck.hasChallenge || i >= 4)) {
                if (auth.type !== "token") {
                  windowShownForChallenge = true;
                  this.log(inst, "⚠ Có thể cần VPN hoặc bước bảo mật bổ sung (Captcha / Xác minh email) — đang mở cửa sổ Discord...");
                  this.setStatus(inst, "needsLogin", "Đang chờ xác minh");
                  await this.showWindow(inst);
                }
              }
            }
          } catch {
            /* mid-reload */
          }
        }

        const liveCheck = await inst.cdp.evaluate(`(async () => {
          try {
            const r = await window.fetch("https://discord.com/api/v9/users/@me", {
              headers: { authorization: ${JSON.stringify(auth.token)} }
            });
            return { status: r.status };
          } catch (e) {
            return { status: 0 };
          }
        })()`).catch(() => null);

        if (liveCheck && liveCheck.status === 401) {
          this.log(inst, "⚠ [" + (account.label || inst.id) + "] Token Discord đã lưu không hợp lệ hoặc đã hết hạn (Discord 401). Đang quét các phiên cục bộ để tự động làm mới...");
          let renewed = false;
          try {
            const sessions = await listDiscordSessions(true);
            const found = sessions.find(s =>
              (account.discordId && String(s.id) === String(account.discordId)) ||
              (account.label && s.user && s.user.username && s.user.username.toLowerCase() === account.label.toLowerCase()) ||
              (auth.username && s.user && s.user.username && s.user.username.toLowerCase() === auth.username.toLowerCase())
            );
            if (found && found.token) {
              this.log(inst, "✅ [" + (account.label || inst.id) + "] Đã tìm thấy token mới từ phiên cục bộ (" + (found.user?.username || found.id) + ")! Token đã được tự động làm mới.");
              this.store.updateAccount(inst.id, {
                auth: { type: "token", token: found.token, username: found.user?.username || auth.username },
                discordId: found.id || account.discordId,
                identity: {
                  id: found.id,
                  username: found.user.username,
                  globalName: found.user.globalName,
                  avatar: found.user.avatar,
                }
              });
              auth.token = found.token;
              renewed = true;
              await inst.cdp.evaluate(S.JS_LOGIN_TOKEN(auth.token), { timeoutMs: 10000 }).catch(() => {});
            }
          } catch (scanErr) {
            this.log(inst, "⚠ Cảnh báo quét token cục bộ: " + scanErr.message);
          }
          if (!renewed) {
            this.log(inst, "❌ [" + (account.label || inst.id) + "] Token không hợp lệ (401): Không tìm thấy phiên nào đang mở. Vui lòng nhập token mới.");
            this.setStatus(inst, "needsLogin", "Token Discord không hợp lệ hoặc đã hết hạn");
          }
        } else {
          this.log(inst, "⚠ Không thể hoàn tất đăng nhập bằng token (có thể cần Captcha hoặc bước bảo mật bổ sung). Đang mở cửa sổ Discord...");
          this.setStatus(inst, "needsLogin", "Đang chờ đăng nhập");
          await this.showWindow(inst);
        }
        return { attempted: true, loggedIn: false };
      }

      if (auth.type === "credentials") {

        if (!auth.username || !auth.password) {
          this.log(inst, auth.username
            ? "⚠ Không thể đọc mật khẩu đã lưu của " + auth.username + " (được mã hóa bởi người dùng Windows hoặc máy khác). Hãy đăng nhập một lần trong cửa sổ."
            : "⚠ Tài khoản này chưa lưu email. Hãy đăng nhập một lần trong cửa sổ.");
          return { attempted: false, loggedIn: false };
        }

        this.log(inst, "Đang điền biểu mẫu đăng nhập Discord cho " + auth.username + "...");
        this.setStatus(inst, "connecting", "đang đăng nhập");
        const nav = await inst.cdp.evaluate(S.JS_NAVIGATE_LOGIN);

        let ready = null;
        for (let i = 0; i < 15; i++) {
          await sleep(1000);
          try {
            ready = await inst.cdp.evaluate(S.JS_LOGIN_FORM_READY);
            if (ready && ready.ready) break;
          } catch {
            /* mid-navigation */
          }
        }
        if (!ready || !ready.ready) {
          this.log(inst, "⚠ Biểu mẫu đăng nhập không xuất hiện (tại " + ((ready && ready.url) || (nav && nav.target) || "không xác định") + ").");
          return { attempted: true, loggedIn: false };
        }

        const res = await inst.cdp.evaluate(S.JS_FILL_LOGIN(auth.username, auth.password));
        if (!res || !res.ok || !res.submitted) {
          this.log(inst, "❌ Điền biểu mẫu đăng nhập thất bại: " + ((res && (res.reason || res.error)) || "không xác định"));
          return { attempted: true, loggedIn: false };
        }

        this.log(inst, "Đã gửi thông tin đăng nhập; đang chờ Discord chấp nhận...");
        for (let i = 0; i < 15; i++) {
          await sleep(2000);
          try {
            const probe = await inst.cdp.evaluate(S.PROBE);
            if (probe && probe.loggedIn) {
              inst.lastProbe = probe;
              this.log(inst, "✅ Đã đăng nhập bằng email và mật khẩu.");
              await this.captureToken(inst);
              return { attempted: true, loggedIn: true };
            }
          } catch {
            /* mid-reload */
          }
        }

        this.log(inst, "⚠ Đăng nhập chưa được chấp nhận — thường do captcha hoặc xác thực 2 bước (2FA).");
        return { attempted: true, loggedIn: false };
      }
    } catch (err) {
      this.log(inst, "❌ Lỗi tự động đăng nhập: " + err.message);
    }
    return { attempted: false, loggedIn: false };
  }

  async captureToken(inst) {
    const account = this.store.getAccount(inst.id);
    if (!account) return null;
    if (account.auth && account.auth.type === "token" && account.auth.encToken) return null;
    const cdp = inst.cdp, lifecycle = inst.lifecycle;
    const current = () => inst.cdp === cdp && inst.lifecycle === lifecycle && this.store.getAccount(inst.id) === account;
    let token = null;
    try {
      const session = await cdp.evaluate(S.JS_GET_SESSION);
      token = session && session.token;
    } catch {
      token = null;
    }
    if (!token || !current()) return null;
    let user = null;
    try {
      user = await resolveUser(token, { maxAgeMs: 0 });
    } catch {
      user = null;
    }
    if (!current()) return null;
    if (!user) {
      return null;
    }
    if (account.discordId && String(account.discordId) !== String(user.id)) {
      this.log(inst, "⚠ Một tài khoản Discord khác đang mở (" + user.username + "); không lưu token.");
      return null;
    }
    try {
      this.store.updateAccount(inst.id, {
        auth: {
          type: "token",
          token,
          username: (account.auth && account.auth.username) || user.username || null,
        },
      });
    } catch (error) {

      if (inst.tokenSaveWarning?.lifecycle !== lifecycle || inst.tokenSaveWarning?.cdp !== cdp) {
        inst.tokenSaveWarning = { lifecycle, cdp };
        const cause = error?.code === 'CREDENTIAL_STORAGE_UNAVAILABLE' ? 'secure-storage-unavailable' : 'save-failed';
        this.log(inst, '⚠ Không thể lưu đăng nhập tự động (' + cause + '). Tiếp tục với phiên Discord hiện tại. Bạn có thể cần đăng nhập lại sau khi đóng Discord.');
      }
      return null;
    }
    this.log(inst, "✅ Đã lưu token đăng nhập cho " + (user.username || "tài khoản này") + " — lần sau sẽ tự đăng nhập mà không cần email.");
    return user;
  }

  async waitForEquicord(inst, { now = Date.now, wait = sleep, connect = connectToPort } = {}) {
    const started = now(), deadline = started + 90000;
    const lifecycle = inst.lifecycle;
    let probe = null;
    let lastRetarget = -Infinity;
    let lastLog = -Infinity;
    let lastTransport = null;
    let retriedPageLoad = false;
    let loadDiagnostics = null;
    let retryOrigin = null;
    const pageRetryAllowed = () => inst.privateClient && inst.owned && !inst.reconnecting &&
      !inst.trafficHold && !inst.proc?.adopted && !this.windowWanted(inst) &&
      now() < deadline && now() >= (inst.rateLimitedUntil || 0);
    try {
      while (inst.lifecycle === lifecycle && now() < deadline) {
        let connectionDead = false;
        const observed = inst.cdp;
        try {
          probe = await observed.evaluate(S.PROBE, { timeoutMs: Math.max(1, Math.min(5000, deadline - now())), awaitPromise: false, userGesture: false });
          lastTransport = null;
        } catch (error) {
          if (['CDP_EVALUATION_EXCEPTION', 'CDP_PROTOCOL_ERROR'].includes(error?.code)) throw error;
          probe = null;
          connectionDead = true;
          lastTransport = error?.code || 'CDP_CONNECTION_CLOSED';
        }
        if (inst.lifecycle !== lifecycle || inst.cdp !== observed) return null;
        if (probe && (probe.vencord || probe.webpack || probe.loggedIn)) return probe;
        if (now() >= deadline) break;

        if (isDiscordErrorPage(probe)) {
          const cdp = inst.cdp;
          const failure = await readDiscordLoadFailure(cdp, probe);
          if (inst.lifecycle !== lifecycle || inst.cdp !== cdp) return null;
          if (!failure.code && failure.origin === retryOrigin) failure.code = loadDiagnostics?.code || null;
          this.log(inst, "❌ Không thể tải trang khởi đầu Discord" +
            (failure.origin ? " (" + failure.origin + ")" : "") +
            ": " + (failure.code || "không có mã lỗi") + ".");

          if (!retriedPageLoad && failure.retryable && failure.frameId && pageRetryAllowed()) {
            retriedPageLoad = true;
            try { loadDiagnostics = await watchDiscordStartFailure(cdp, failure); }
            catch {
              if (inst.lifecycle !== lifecycle || inst.cdp !== cdp) return null;
              return { ...probe, startupLoadFailure: failure };
            }
            if (inst.lifecycle !== lifecycle || inst.cdp !== cdp) return null;
            if (!pageRetryAllowed()) return { ...probe, startupLoadFailure: failure };

            const latest = await cdp.evaluate(S.PROBE, {
              timeoutMs: Math.max(1, Math.min(POLL_TIMEOUT_MS, deadline - now())), awaitPromise: false, userGesture: false,
            });
            if (inst.lifecycle !== lifecycle || inst.cdp !== cdp) return null;
            if (latest?.vencord) return latest;
            if (!isDiscordErrorPage(latest)) { loadDiagnostics.close(); loadDiagnostics = null; continue; }
            const confirmed = await readDiscordLoadFailure(cdp, latest);
            if (inst.lifecycle !== lifecycle || inst.cdp !== cdp) return null;
            if (!confirmed.retryable || confirmed.frameId !== failure.frameId || confirmed.origin !== failure.origin || !pageRetryAllowed()) {
              this.log(inst, "⚠ Đã bỏ qua thử tải lại trang khởi đầu Discord vì lỗi, khung hoặc trạng thái ứng dụng đã thay đổi.");
              return { ...latest, startupLoadFailure: confirmed };
            }
            this.log(inst, "Đang thử tải lại trang khởi đầu Discord một lần trước khi thiết lập nhiệm vụ.");
            retryOrigin = confirmed.origin;
            try {
              await cdp.send("Page.reload", { ignoreCache: true }, Math.max(1, Math.min(5000, deadline - now())));
            } catch {
              if (inst.lifecycle !== lifecycle || inst.cdp !== cdp) return null;
              return { ...latest, startupLoadFailure: confirmed };
            }
            if (inst.lifecycle !== lifecycle || inst.cdp !== cdp) return null;
            await wait(Math.min(2500, Math.max(0, deadline - now())));
            continue;
          }
          await wait(3000);
          continue;
        }

        if (now() - lastLog > 15000) {
          lastLog = now();
          this.log(
            inst,
            "Đang chờ Discord… url=" + (probe && probe.url) +
              " title=" + (probe && probe.title) +
              " webpack=" + (probe && probe.webpack) +
              " vencord=" + (probe && probe.vencord)
          );
        }

        const retargetNow = connectionDead ? now() - lastRetarget > 10000 : now() - lastRetarget > 25000;
        if (retargetNow) {
          lastRetarget = now();
          if (connectionDead) {
            this.log(inst, "⚠ Trình kết xuất Discord ngừng phản hồi; đang chọn lại mục tiêu cục bộ...");
          } else {
            this.log(inst, "Discord chưa tải trong mục tiêu hiện tại; đang chọn lại trình kết xuất Discord...");
          }
          try {
            const fresh = await connect(inst.port, Math.max(1, Math.min(12000, deadline - now())));
            if (inst.lifecycle !== lifecycle || inst.cdp !== observed) { fresh.close(); return null; }
            let p2;
            try { p2 = await fresh.evaluate(S.PROBE, { timeoutMs: Math.max(1, Math.min(5000, deadline - now())), awaitPromise: false, userGesture: false }); }
            catch (err) { fresh.close(); throw err; }
            if (inst.lifecycle !== lifecycle || inst.cdp !== observed) { fresh.close(); return null; }
            if (p2 && typeof p2 === 'object') {
              observed.close();
              inst.cdp = fresh;
              loadDiagnostics?.close(); loadDiagnostics = null; retryOrigin = null;
              await this.blockHandoff?.(inst);
              if (inst.lifecycle !== lifecycle || inst.cdp !== fresh) return null;
              probe = p2; lastTransport = null;
              if (p2.vencord || p2.webpack || p2.loggedIn) return p2;
            } else {
              fresh.close();
            }
          } catch (error) {
            if (['CDP_EVALUATION_EXCEPTION', 'CDP_PROTOCOL_ERROR'].includes(error?.code)) throw error;
            lastTransport = error?.code || 'CDP_CONNECTION_CLOSED';
            /* Keep the current connection when a replacement cannot answer. */
          }
        }
        await wait(Math.min(2500, Math.max(0, deadline - now())));
      }
      return probe || (lastTransport ? { startupReadFailure: lastTransport } : null);
    } finally {
      loadDiagnostics?.close();
    }
  }

  async proceedFromConnection(inst, { manualSignIn = false } = {}) {
    const lifecycle = inst.lifecycle;
    const current = () => inst.lifecycle === lifecycle;
    try {
      this.log(inst, "Đang chờ ứng dụng Discord tải xong...");
      const probe = await this.waitForEquicord(inst);
      if (!current()) return;
      if (probe?.startupReadFailure) {
        this.log(inst, "❌ Trình kết xuất Discord không phản hồi trong thời gian khởi động (" + probe.startupReadFailure + "); không rõ trạng thái Equicord.");
        this.setStatus(inst, 'error', 'Discord không phản hồi trong lúc khởi động. Tài khoản của bạn vẫn được giữ; hãy khởi động lại Nexus Utility để thử lại.');
        return SETUP_RENDERER_UNAVAILABLE;
      }
      if (probe?.startupLoadFailure) {
        this.log(inst, "❌ Discord gặp lỗi trước khi Equicord kịp tải; bảo vệ yêu cầu và nhiệm vụ chưa được bật.");
        this.setStatus(inst, "error", loadFailureMessage(probe.startupLoadFailure));
        return;
      }
      if (!probe || (!probe.vencord && !probe.webpack && !probe.loggedIn)) {
        this.log(
          inst,
          "❌ Trình kết xuất Discord chưa sẵn sàng. url=" + (probe && probe.url) +
            " | title=" + (probe && probe.title) +
            " | webpack=" + (probe && probe.webpack) +
            " | vencord=" + (probe && probe.vencord)
        );
        this.setStatus(inst, "error", "Không thể khởi chạy Discord");
        return;
      }
      this.log(inst, "✅ Discord đã sẵn sàng (" + (probe.vencordName || "Discord gốc") + ", url " + probe.url + ").");
      inst.lastProbe = probe;

      const wrongUser = probe.loggedIn && !this.isExpectedUser(inst, probe);
      if (wrongUser) {
        this.log(
          inst,
          "⚠ Phiên đã khôi phục nhầm tài khoản (" + probe.user.username + " / " + probe.user.id +
            " thay vì " + this.store.getAccount(inst.id).discordId + "). Hãy đăng nhập đúng tài khoản trong hồ sơ này."
        );
      }
      if (!probe.loggedIn || wrongUser) {

        let loggedIn = false;
        if (wrongUser) {
          this.log(inst, "Bỏ qua thời gian chờ khôi phục phiên vì đang đăng nhập nhầm tài khoản.");
        }
        for (let i = 0; current() && i < 10 && !loggedIn && !wrongUser && !manualSignIn; i++) {
          await sleep(2000);
          try {
            const p = await inst.cdp.evaluate(S.PROBE);
            if (!current()) return;
            if (p && p.loggedIn && this.isExpectedUser(inst, p)) {
              inst.lastProbe = p;
              loggedIn = true;
            } else if (p && p.loggedIn) {
              this.log(inst, "⚠ Vẫn đang ở nhầm tài khoản (" + p.user.username + "); đang chờ khôi phục đúng phiên...");
            }
          } catch {
            /* mid-reload */
          }
        }
        if (!current()) return;
        if (!loggedIn) {

          await this.blockHandoff(inst);
          if (!current()) return;
          const login = manualSignIn ? { attempted: false, loggedIn: false } : await this.attemptLogin(inst);
          if (!current()) return;
          if (login.loggedIn) {
            return await this.finishSetup(inst);
          }
          const account = this.store.getAccount(inst.id);
          this.log(inst, login.attempted
            ? "⚠ Đăng nhập cần bạn thao tác thủ công — đang hiển thị cửa sổ."
            : "Chưa đăng nhập. Đang mở cửa sổ để đăng nhập một lần...");
          this.setStatus(inst, "needsLogin");
          await this.showWindow(inst);
          if (!current()) return;

          const repairBlank = !wrongUser && (manualSignIn || this.store.getAccount(inst.id)?.auth?.type !== 'credentials');
          this.watchForLogin(inst, { repairBlank });
          return;
        }
      }
      await this.captureToken(inst);
      if (!current()) return;
      return await this.finishSetup(inst);
    } catch (err) {
      if (!current()) return;
      this.log(inst, "❌ Kiểm tra thiết lập thất bại: " + err.message);
      this.setStatus(inst, "error", "probe: " + err.message);
    }
  }

  async showForLogin(id) {
    const inst = this.runtime(id);
    const cdp = inst.cdp, lifecycle = inst.lifecycle;
    if (inst.status !== 'needsLogin' || !cdp?.connected) return { ok: false, error: "Cửa sổ đăng nhập của tài khoản này không khả dụng." };
    const shown = await this.showWindow(inst);
    if (inst.lifecycle !== lifecycle || inst.cdp !== cdp || inst.status !== 'needsLogin') return { ok: true };
    this.watchForLogin(inst);
    return shown ? { ok: true } : { ok: false, error: "Không thể hiển thị cửa sổ đăng nhập Discord." };
  }

  async reconnectLoginRenderer(inst, current, connect = connectToPort) {

    const { port, proc, exe, profileDir } = inst;
    const account = this.store.getAccount(inst.id);
    const sameClient = () => current() && this.store.getAccount(inst.id) === account &&
      inst.port === port && inst.proc === proc && inst.exe === exe && inst.profileDir === profileDir;
    if (!account || !sameClient()) return null;
    const pid = await this.privateRecoveryPid(inst);
    if (!pid || !sameClient()) return null;
    const replacement = await connect(port, 8000);
    let accepted = false;
    try {
      accepted = sameClient() && replacement.connected && await this.privateRecoveryPid(inst) === pid && sameClient();
      return accepted ? replacement : null;
    } finally {
      if (!accepted) replacement.close();
    }
  }

  async watchForLogin(inst, { repairBlank = false, now = Date.now, wait = sleep } = {}) {

    let cdp = inst.cdp;
    const lifecycle = inst.lifecycle;
    if (!cdp || inst.loginWatcher?.lifecycle === lifecycle && inst.loginWatcher.cdp === cdp) return;
    const watch = { lifecycle, cdp };
    inst.loginWatcher = watch;
    const current = () => inst.status === 'needsLogin' && inst.lifecycle === lifecycle && inst.cdp === cdp;
    const read = expression => cdp.evaluate(expression, { timeoutMs: 3000, awaitPromise: false, userGesture: false });
    const started = now();
    let lastView = null, viewSince = started, reopened = false, reloaded = false;
    let reattached = false, reattachAttempted = false, formSeen = false;
    let sessionScanIteration = 0;
    let deadline = started + MANUAL_LOGIN_SURFACE_TIMEOUT_MS;
    const mayRepair = () => ownedSignInWindow(inst) && !inst.trafficHold && !inst.requestNote &&
      now() >= (inst.rateLimitedUntil || 0) && now() < deadline;
    try {
      while (current() && now() - started < 20 * 60 * 1000) {
        let view = 'unresponsive', connectionCode = null;
        let loginConfirmed = false;
        try {
          if (cdp.connected === false && !reattachAttempted && ownedSignInWindow(inst)) {
            reattachAttempted = true;

            repairBlank = false;
            const replacement = await this.reconnectLoginRenderer(inst, () => current() && ownedSignInWindow(inst));
            if (!current()) { replacement?.close(); return; }
            if (replacement) {
              const previous = cdp;
              previous.close();
              inst.cdp = watch.cdp = cdp = replacement;
              const protectedHandoff = await this.blockHandoff(inst);
              if (!current()) return;
              if (protectedHandoff) {
                reattached = true;
                deadline = now() + MANUAL_LOGIN_SURFACE_TIMEOUT_MS;
                this.log(inst, 'Đã kết nối lại tới cửa sổ đăng nhập Discord riêng.');
                this.setStatus(inst, 'needsLogin', inst.statusDetail);
              } else {
                replacement.close();
                inst.cdp = watch.cdp = cdp = previous;
                this.log(inst, '⚠ Kết nối lại trình kết xuất đăng nhập không thể khôi phục chặn chuyển hướng trình duyệt.');
              }
            }
          }
          const probe = await read(S.PROBE);
          if (!current()) return;
          if (typeof probe?.loadErrorCode === 'string' && /^ERR_[A-Z0-9_]{1,80}$/.test(probe.loadErrorCode)) {
            connectionCode = probe.loadErrorCode;
          }
          if (probe && probe.loggedIn && this.isExpectedUser(inst, probe)) {
            loginConfirmed = true;
            inst.lastProbe = probe;
            this.log(inst, "✅ Đã phát hiện đăng nhập. Đang tiếp tục thiết lập...");
            await this.captureToken(inst);
            if (current()) await this.finishSetup(inst);
            return;
          }
          view = probe?.loggedIn ? 'other-account' : await read(manualLoginSurface());
          if (!current()) return;
          if (view !== lastView) viewSince = now();
          if (['interactive-partial', 'protected-route', 'other-route'].includes(view)) repairBlank = false;
          const navigate = !reopened && !reloaded && ['blank-start', 'loading-start'].includes(view);
          const reload = !reloaded && ['blank-login', 'loading-login'].includes(view);
          const delay = view.startsWith('loading-') ? MANUAL_LOGIN_LOADING_DELAY_MS : MANUAL_LOGIN_REPAIR_DELAY_MS;
          if (view === 'form' || view === 'verification' || view === 'other-account') {
            repairBlank = false;
            deadline = now() + MANUAL_LOGIN_SURFACE_TIMEOUT_MS;
            if (view === 'form' && !formSeen) {
              formSeen = true;
              this.log(inst, 'Biểu mẫu đăng nhập Discord đã hiển thị.');
            }
            if (inst.statusDetail) this.setStatus(inst, 'needsLogin');
          } else if ((navigate || reload) && repairBlank && now() - viewSince >= delay && mayRepair()) {
            repairBlank = false;
            const protectedHandoff = await this.blockHandoff(inst);
            if (!current()) return;
            if (protectedHandoff && mayRepair()) {
              const outcome = await read(`(${S.PROBE}).loggedIn ? 'session' : ${manualLoginSurface(view)}`);
              if (!current()) return;
              if (outcome === 'reopened') {
                if (navigate) reopened = true;
                if (reload) reloaded = true;
                deadline = now() + MANUAL_LOGIN_SURFACE_TIMEOUT_MS;

                repairBlank = navigate;
                viewSince = now();
                this.log(inst, navigate ? 'Đã mở lại trang đăng nhập Discord từ màn hình khởi động bị treo.'
                  : 'Đã tải lại trang đăng nhập Discord một lần sau khi bị treo.');
              }
            }
          }
        } catch (error) {
          if (loginConfirmed) {
            if (!current()) return;

            const cause = error?.code === 'ACCOUNT_SAVE_FAILED' ? 'account-save-failed'
              : ['CDP_TIMEOUT','CDP_CONTEXT_UNAVAILABLE','CDP_CONNECTION_CLOSED'].includes(error?.code) ? error.code : 'setup-failed';
            const detail = error?.code === 'ACCOUNT_SAVE_FAILED'
              ? 'Discord đã đăng nhập, nhưng máy tính này không thể lưu thông tin tài khoản. Hãy kiểm tra dung lượng đĩa trống và quyền thư mục, rồi khởi động lại tài khoản.'
              : 'Discord đã đăng nhập, nhưng Nexus Utility không thể hoàn tất kết nối. Tài khoản đã lưu vẫn được giữ. Hãy dùng Gửi nhật ký trong Nhật ký hoạt động để chia sẻ chi tiết.';
            this.log(inst, '❌ Đã xác nhận đăng nhập Discord, nhưng không thể tiếp tục thiết lập (' + cause + ').');
            this.setStatus(inst, 'error', detail, { report: false });
            this.automaticReports?.capture(inst, detail, 'setup');
            return;
          }

        }
        if (!current()) return;
        if (now() >= deadline && !inst.statusDetail) {
          repairBlank = false;
          const cause = ['blank-start', 'blank-login', 'loading', 'loading-start', 'loading-login',
            'partial', 'interactive-partial', 'protected-route', 'other-route',
            'empty-document', 'connection-error', 'unresponsive'].includes(view) ? view : 'unknown';
          const detail = cause === 'unresponsive' ? 'Cửa sổ đăng nhập Discord không phản hồi.' :
            cause === 'connection-error' ? 'Trang đăng nhập Discord không thể kết nối.' :
              cause.startsWith('blank-') || cause === 'empty-document' ? 'Trang đăng nhập Discord bị trắng.' :
                'Trang đăng nhập Discord chưa tải xong.';
          this.log(inst, '⚠ Cửa sổ đăng nhập Discord không khả dụng (' + cause +
            (cause === 'connection-error' && connectionCode ? ', ' + connectionCode : '') +
            '; reopened=' + (reopened ? 'yes' : 'no') + '; reloaded=' + (reloaded ? 'yes' : 'no') +
            '; reattached=' + (reattached ? 'yes' : 'no') + ').');
          this.setStatus(inst, 'needsLogin', detail);
          this.automaticReports?.capture(inst, detail);
        }

        if (++sessionScanIteration % 3 === 0 && current()) {
          const account = this.store.getAccount(inst.id);
          try {
            const sessions = await listDiscordSessions(true);
            if (!current() || this.store.getAccount(inst.id) !== account) return;
            const found = sessions.find(session => account?.discordId
              ? String(session.id) === String(account.discordId)
              : session.user?.username && account?.label && session.user.username.toLowerCase() === account.label.toLowerCase());
            if (found?.token) {
              this.log(inst, 'Đã tìm thấy phiên Discord cục bộ khớp tài khoản; đang làm mới đăng nhập.');
              await cdp.evaluate(S.JS_LOGIN_TOKEN(found.token), { timeoutMs: 70000 });
            }
          } catch { /* Manual sign-in remains available. */ }
        }
        lastView = view;
        await wait(4000);
      }

      if (current()) {
        this.log(inst, "⚠ Đã dừng theo dõi đăng nhập sau 20 phút. Hãy nhấn Đăng nhập khi bạn sẵn sàng để theo dõi lại.");
      }
    } finally {
      if (inst.loginWatcher === watch) inst.loginWatcher = null;
    }
  }

  async waitForRequestGuard(inst, discordId, current, { now = Date.now, wait = sleep } = {}) {
    const cdp = inst.cdp, deadline = now() + REQUEST_GUARD_READY_MS;
    const valid = () => {
      const account = this.store.getAccount(inst.id);
      return current() && inst.cdp === cdp && cdp?.connected &&
        inst.localAccess?.active && !inst.supportOnly && !!account &&
        (!account.discordId || String(account.discordId) === String(discordId)) &&
        (!inst.sessionUserId || String(inst.sessionUserId) === String(discordId));
    };
    let waiting = false, checks = 0, lastReason = "native-http-not-ready", lastCause = null;
    const timing = () => ({ guardWaitMs: Math.max(0, now() - (deadline - REQUEST_GUARD_READY_MS)), guardChecks: checks });
    const unavailable = (reason, cause = null, retryable = false) => Object.assign(new Error(retryable
      ? "Bảo vệ yêu cầu Discord chưa sẵn sàng. Hãy khởi động lại tài khoản này để thử lại; nhiệm vụ vẫn đang dừng."
      : "Không thể cài đặt bảo vệ yêu cầu Discord một cách an toàn. Nhiệm vụ vẫn đang dừng."),
      { requestProtectionUnavailable: true, guardReason: reason, guardCause: cause, ...timing() });

    for (let attempt = 0; attempt < REQUEST_GUARD_READY_MS / REQUEST_GUARD_CHECK_MS; attempt++) {
      if (!valid()) return null;
      const remaining = deadline - now();

      if (remaining <= 0) break;
      let ready;
      try {
        const hold = inst.trafficHold || inst.rateLimitedUntil
          ? { ...inst.trafficHold, until: Math.max(inst.trafficHold?.until || 0, inst.rateLimitedUntil || 0) } : null;
        checks++;
        ready = await cdp.evaluate(S.requestGuardReadySnippet(discordId, hold), {
          timeoutMs: Math.min(5000, remaining), userGesture: false,
        });
      } catch (error) {
        if (!valid()) return null;

        const reason = error?.code === "CDP_CONTEXT_UNAVAILABLE" ? "renderer-context-loading"
          : error?.code === "CDP_TIMEOUT" ? "renderer-timeout" : null;
        if (!reason) throw Object.assign(new Error("Không thể kiểm tra bảo vệ yêu cầu Discord. Hãy khởi động lại tài khoản này để thử lại; nhiệm vụ vẫn đang dừng."),
          { requestProtectionUnavailable: true, guardReason: error?.code === "CDP_EVALUATION_EXCEPTION" ? "renderer-evaluation-failed" : "renderer-unavailable", ...timing() });
        ready = { ok: false, guarded: false, reason, retryable: true };
      }
      if (!valid()) return null;
      if (ready?.ok && ready.guarded === true) {
        if (waiting) this.log(inst, "✅ Bảo vệ yêu cầu Discord đã sẵn sàng. Đang tiếp tục thiết lập.");
        return ready;
      }
      const reasons = ["equicord-not-ready", "settings-not-ready", "identity-not-ready", "native-http-not-ready", "native-http-unresolved",
        "identity-changed", "native-http-cycle", "native-http-too-deep", "native-http-unwritable", "native-http-install-failed", "questify-stop-failed", "questify-stop-not-ready",
        "renderer-context-loading", "renderer-timeout"];
      const reason = reasons.includes(ready?.reason) ? ready.reason : "native-http-install-failed";
      const mayWait = ["equicord-not-ready", "settings-not-ready", "identity-not-ready", "native-http-not-ready", "native-http-unresolved", "questify-stop-not-ready",
        "renderer-context-loading", "renderer-timeout"].includes(reason);
      lastReason = reason;
      lastCause = reasons.includes(ready?.cause) && ready.cause !== reason ? ready.cause : null;
      if (!mayWait || ready?.retryable !== true) throw unavailable(reason, lastCause, mayWait);
      if (now() >= deadline) break;
      if (!waiting) {
        waiting = true;
        this.stopPolling(inst);
        if (inst.drip.timer) clearInterval(inst.drip.timer);
        inst.drip.timer = null;
        this.log(inst, reason === "renderer-context-loading" || reason === "renderer-timeout"
          ? "Đang chờ trình kết xuất Discord tải xong. Nhiệm vụ vẫn đang dừng; không có yêu cầu Discord nào được gửi lại."
          : reason === "identity-not-ready" || ready?.cause === "identity-not-ready"
          ? "Đang chờ Discord khôi phục phiên đăng nhập. Nhiệm vụ vẫn đang dừng; không có yêu cầu nào được gửi lại."
          : reason === "questify-stop-not-ready"
          ? "Đang chờ thành phần dừng cục bộ của Questify. Nhiệm vụ vẫn đang dừng; không có yêu cầu nào được gửi lại."
          : "Đang chờ thành phần yêu cầu cục bộ của Discord. Nhiệm vụ vẫn đang dừng; không có yêu cầu nào được gửi lại.");
      }
      await wait(Math.min(REQUEST_GUARD_CHECK_MS, Math.max(0, deadline - now())));
    }
    if (!valid()) return null;
    throw unavailable(lastReason, lastCause, true);
  }

  async finishSetup(inst) {
    const existing = inst.setupOperation;
    if (existing && existing.cdp === inst.cdp && existing.lifecycle === inst.lifecycle) return existing.promise;
    const operation = { cdp: inst.cdp, lifecycle: inst.lifecycle };
    inst.setupOperation = operation;
    operation.promise = InstanceManager.prototype.finishSetupCurrent.call(this, inst);
    try { return await operation.promise; }
    finally { if (inst.setupOperation === operation) inst.setupOperation = null; }
  }

  async readStartupProbe(inst, stage, current, { now = Date.now, wait = sleep } = {}) {
    const cdp = inst.cdp, deadline = now() + 30000;
    const valid = () => current() && inst.cdp === cdp;
    let transportCode = null;

    for (let attempt = 0; attempt < 6 && now() < deadline; attempt++) {
      if (!valid()) return null;
      const remaining = deadline - now();
      if (remaining <= 0) break;
      try {
        const probe = await cdp.evaluate(S.PROBE, {
          timeoutMs: Math.min(5000, remaining), userGesture: false, awaitPromise: false,
        });
        return valid() ? probe : null;
      } catch (error) {
        if (!valid()) return null;
        if (!["CDP_TIMEOUT", "CDP_CONTEXT_UNAVAILABLE"].includes(error?.code)) throw error;
        transportCode = error.code;
        if (attempt === 5 || now() >= deadline) break;
        if (attempt === 0) this.log(inst, "⚠ Trạng thái khởi động Discord tạm thời không khả dụng. Chỉ thử lại kiểm tra trạng thái cục bộ; không gửi lại yêu cầu Discord.");
        await wait(Math.min(500, Math.max(0, deadline - now())));
      }
    }
    if (!valid()) return null;
    throw Object.assign(new Error("Discord không phản hồi trong lúc khởi động. Tài khoản và hàng đợi đã lưu vẫn được giữ. Hãy khởi động lại Nexus Utility để thử lại."),
      { code: "DISCORD_STARTUP_READ_TIMEOUT", startupStage: stage, transportCode });
  }

  async logProtectionStartupDiagnostic(inst, phase, current) {
    const cdp = inst.cdp;
    if (!current() || typeof cdp?.startupDiagnostic !== 'function') return;
    try {
      const result = await cdp.startupDiagnostic();
      if (!current() || inst.cdp !== cdp || !result) return;
      const allowed = {
        selected: ['main','login-or-other','popout','local','blank','error','other','missing','unknown'],
        preferred: ['main','login-or-other','popout','local','blank','error','other','missing','unknown'],
        targetChanged: ['yes','no','unknown'], document: ['loading','interactive','complete','unknown'],
        equicord: ['yes','no','unknown'], settings: ['yes','no','unknown'], questify: ['yes','no','unknown'],
      };
      const fields = Object.keys(allowed).map(key => key + '=' + (allowed[key].includes(result[key]) ? result[key] : 'unknown'));
      this.log(inst, 'Protection startup diagnostic: phase=' + (phase === 'questify-reload' ? phase : 'initial') + '; ' + fields.join('; ') + '.');
    } catch { /* Optional bounded local diagnosis cannot replace the real failure. */ }
  }

  async finishSetupCurrent(inst) {

    const account = this.store.getAccount(inst.id);
    if (!account) return;
    const cdp = inst.cdp;
    const lifecycle = inst.lifecycle;
    const current = () => inst.cdp === cdp && inst.lifecycle === lifecycle;

    let identityProbe = null;
    try {
      identityProbe = await this.readStartupProbe(inst, "identity", current);
    } catch (error) {
      if (!current()) return;

      this.clearSessionWatch(inst);
      this.setLocalAccess(inst, { active: false, status: "unidentifiable", expiresAt: null });
      this.log(inst, "❌ Kiểm tra danh tính khi thiết lập thất bại: " + error.message +
        (error.startupStage ? " (" + error.startupStage + "; " + error.transportCode + ")" : ""));
      this.setStatus(inst, "error", "setup: " + (error.code === "DISCORD_STARTUP_READ_TIMEOUT" ? error.message
        : "Không thể kiểm tra phiên đăng nhập Discord. Hãy khởi động lại Nexus Utility để thử lại."));
      return;
    }
    if (!current()) return;
    if (!identityProbe || !identityProbe.loggedIn || !identityProbe.user || !identityProbe.user.id) {
      this.clearSessionWatch(inst);
      this.setLocalAccess(inst, { active: false, status: "unidentifiable", expiresAt: null });
      this.log(inst, "Discord chưa đăng nhập. Đang hiển thị cửa sổ đăng nhập.");
      this.setStatus(inst, "needsLogin");
      await this.showWindow(inst);
      this.watchForLogin(inst);
      return;
    }
    if (!this.isExpectedUser(inst, identityProbe)) {
      this.clearSessionWatch(inst);
      this.setLocalAccess(inst, { active: false, status: "unidentifiable", expiresAt: null });
      this.log(inst, "⚠ Hồ sơ này đang đăng nhập một tài khoản Discord khác. Hãy đăng nhập đúng tài khoản của hồ sơ này.");
      this.setStatus(inst, "needsLogin");
      await this.showWindow(inst);
      this.watchForLogin(inst);
      return;
    }

    inst.lastProbe = identityProbe;
    if (inst.supportOnly) {

      this.clearSessionWatch(inst);
      this.stopPolling(inst);
      this.stopDrip(inst, null, { clearQueue: true });
      this.setStatus(inst, "support", "Discord đang mở cho hỗ trợ; nhiệm vụ đã dừng");
      return;
    }
    const lic = await this.resolveLiveIdentity(account, identityProbe.user);
    if (!current()) return;
    this.setLocalAccess(inst, lic.localAccess);
    if (!lic.localAccess.active) {
      this.clearSessionWatch(inst);
      this.stopPolling(inst);
      await this.stopAllQuests(inst.id);
      const why = accountStatusText(lic.localAccess);
      this.setStatus(inst, "blocked", why);
      this.log(inst, "⚠ Tài khoản đã dừng: " + why + ".");
      if (account.autoHide !== false) await this.hideWindow(inst);
      return;
    }
    this.bindSessionUser(inst, lic.discordId);

    this.log(inst, "Đang đảm bảo Questify đã được bật...");
    let protectionPhase = 'initial';
    try {
      const ready = await this.waitForRequestGuard(inst, lic.discordId, current);
      if (!ready || !current() || !inst.localAccess?.active) return;
      const hold = () => ({ ...inst.trafficHold, until: Math.max(inst.trafficHold?.until || 0, inst.rateLimitedUntil || 0) });
      const res = await cdp.evaluate(S.ensureQuestifySnippet(lic.discordId, hold()));
      if (!current() || !inst.localAccess?.active) return;
      if (!res || !res.ok) throw Object.assign(new Error((res && res.error) || "Bảo vệ yêu cầu Discord không khả dụng"), { requestProtectionUnavailable: true });

      if (!inst.drip.queue.length && !inst.drip.currentQuestId && !inst.drip.paused && !inst.trafficHold) {
        inst.drip.queue = [...new Set(res.resumeQuestIds || [])].filter(id => !this.questExcluded(inst, id));
        inst.drip.pending = inst.drip.queue.slice();
      }
      const badgeReload = inst.badgeAnalyticsReload === cdp;
      if (res.reloadNeeded || badgeReload) {
        protectionPhase = 'questify-reload';
        this.log(inst, badgeReload ? 'Đang tải lại ứng dụng Discord riêng để áp dụng thống kê hoạt động huy hiệu.' : "Questify đang tắt; đang tải lại ứng dụng để kích hoạt...");
        await inst.cdp.reload();
        const probeDeadline = Date.now() + 30000;
        while (current() && Date.now() < probeDeadline) {
          await sleep(2000);
          if (!current()) return;
          const remaining = probeDeadline - Date.now();
          if (remaining <= 0) break;
          try {
            const probe = await cdp.evaluate(badgeReload ? `window.__orbBadgeVariety?.needsAnalyticsReload?.() ? null : (${S.PROBE})` : S.PROBE, {
              timeoutMs: Math.min(3000, remaining), awaitPromise: false, userGesture: false,
            });
            if (probe && probe.questify) break;
          } catch (error) {
            if (!current()) return;
            if (['CDP_EVALUATION_EXCEPTION','CDP_PROTOCOL_ERROR'].includes(error?.code)) throw error;
          }
        }
        if (!current()) return;
        const readyAfterReload = await this.waitForRequestGuard(inst, lic.discordId, current);
        if (!readyAfterReload || !current() || !inst.localAccess?.active) return;
        const re = await cdp.evaluate(S.ensureQuestifySnippet(lic.discordId, hold()));
        if (!current() || !inst.localAccess?.active) return;
        if (!re || !re.ok) throw Object.assign(new Error((re && re.error) || "Bảo vệ yêu cầu Discord không khả dụng sau khi tải lại"), { requestProtectionUnavailable: true });
        if (re && re.ok) this.log(inst, "Đã xác nhận lại cài đặt Questify sau khi tải lại.");
      }

      const probe = await this.readStartupProbe(inst, "plugin-ready", current);
      if (!current()) return;
      if (probe && !probe.questify) {
        this.log(inst, "❌ Questify vẫn chưa tải sau khi bật. Hãy bật nó trong cài đặt Equicord và khởi chạy lại.");
        this.setStatus(inst, "error", "questify not loaded");
        return;
      }

      this.tagWindow(inst);

      try {
        const stale = await inst.cdp.evaluate(S.JS_CLEAR_CLAIM_FILTER);
        if (stale && stale.cleared) this.log(inst, "Đã xóa bộ lọc nhận thưởng còn sót lại từ phiên trước.");
      } catch {
        /* nothing to clear */
      }
      if (!current()) return;

      try {
        const res = await inst.cdp.evaluate(S.JS_SILENCE_DEVICE_POPUP);
        if (res && res.ok && !res.already) {
          this.log(inst, "Đã tắt thông báo thiết bị âm thanh mới của Discord cho hồ sơ này.");
        }
      } catch {
        /* the prompt is a nuisance, not a blocker */
      }
      if (!current()) return;
      try {
        const res = await inst.cdp.evaluate(S.JS_QUIET_NOTIFICATIONS);
        if (res && res.ok && !res.already) {
          this.log(inst, "Đã tắt biểu ngữ và thông báo bật lên của Equicord cho hồ sơ riêng này.");
        }
      } catch {
        /* nothing breaks if this fails */
      }
      if (!current()) return;
      this.log(inst, "✅ Questify đã sẵn sàng. Bắt đầu cập nhật trạng thái nhiệm vụ.");

      if (inst.trafficHold) await cdp.evaluate(`window.__orbDiscordTraffic.restore(${JSON.stringify(inst.trafficHold)})`);
      await this.watchRateLimits(inst);
      if (!current()) return;
      this.startPolling(inst);

      this.setStatus(inst, "loading");
      const previousState = inst.lastState;
      inst.pollFailures = 0;
      await this.pollOnce(inst);

      await this.waitUntilLoaded(inst, 45000, previousState);
      if (!current() || !inst.localAccess?.active) return;
      if (inst.status === "error" && inst.pollFailures >= STALL_FAILURES) return SETUP_RENDERER_UNAVAILABLE;
      if (inst.status !== "loading") return;
      if (!cdp.connected || inst.lastState === previousState || String(inst.lastState?.user?.id || '') !== String(lic.discordId)) {
        this.stopPolling(inst);
        this.setStatus(inst, "error", "Discord không trả về trạng thái tài khoản mới. Hàng đợi vẫn được giữ. Hãy khởi động lại Discord để thử lại.");
        return SETUP_RENDERER_UNAVAILABLE;
      }
      this.setStatus(inst, "ready");
      if (!inst.reconnecting && inst.drip.queue.length && !inst.drip.paused && !inst.trafficHold) this.startDripTimer(inst);

      const account = this.store.getAccount(inst.id);

      const wanted = this.windowWanted(inst);
      if (account && account.autoHide !== false && !wanted) {
        await sleep(1500);
        if (!current()) return;
        if (!this.windowWanted(inst)) {
          await this.hideWindow(inst, { onlyIfUnwanted: true });
          if (!this.windowWanted(inst)) {
            this.log(inst, "Đã ẩn cửa sổ Discord (tự động ẩn): khỏi thanh tác vụ và Alt+Tab. Cửa sổ sẽ hiện lại khi cần giải captcha.");
          }
        }
      } else if (wanted) {
        this.log(inst, "Bỏ qua tự động ẩn: cửa sổ đang được sử dụng (" + wanted + ").");
      }

      if (!inst.reconnecting && resolveQuestSettings(this.store.getSettings(), this.store.getAccount(inst.id)).queueAllOnLaunch) {
        const res = (await this.queueAll(inst.id)) || {};
        if (!res.ok) this.log(inst, "⚠ Tự xếp hàng khi khởi chạy không bắt đầu được: " + (res.error || "không xác định"));
        else if (res.alreadyRunning) this.log(inst, "Tự xếp hàng khi khởi chạy: đã đang chạy.");
      }
    } catch (err) {
      if (!current()) return;
      if (err.requestProtectionUnavailable) {

        const drip = inst.drip;
        drip.paused = true;
        if (drip.timer) clearInterval(drip.timer);
        drip.timer = null;
        if (drip.currentQuestId && !drip.queue.includes(drip.currentQuestId)) drip.queue.unshift(drip.currentQuestId);
        drip.pending = drip.queue.slice();
        this.emit("instance:drip", { id: inst.id, queued: drip.queue.length, paused: true });

        try { await cdp.evaluate(S.JS_SUSPEND_QUESTIFY_FOR_GUARD); } catch {}
        if (!current()) return;
        await this.logProtectionStartupDiagnostic(inst, protectionPhase, current);
        if (!current()) return;
      }
      this.log(inst, "❌ Thiết lập thất bại: " + err.message + (err.guardReason
        ? " (" + err.guardReason + (err.guardCause ? "; điều kiện trước: " + err.guardCause : "") +
          (Number.isFinite(err.guardWaitMs) ? "; đã chờ " + Math.round(err.guardWaitMs / 1000) + "s, " + err.guardChecks + " lần kiểm tra cục bộ" : "") + ")"
        : err.startupStage ? " (" + err.startupStage + "; " + err.transportCode + ")" : ""));
      this.setStatus(inst, "error", "setup: " + err.message);
    }
  }

  async holdDiscordRequests(inst, hold) {
    const cdp = inst.cdp, lifecycle = inst.lifecycle;
    const signature = JSON.stringify([hold.blocked || null, hold.until || 0, hold.failure]);
    if (inst.holdSignature !== signature) { inst.holdSignature = signature; inst.requestRevision = (inst.requestRevision || 0) + 1; }
    if (hold.blocked || hold.until > Date.now()) {
      inst.trafficHold = { ...hold, until: Math.max(inst.trafficHold?.until || 0, hold.until || 0), blocked: hold.blocked || inst.trafficHold?.blocked || null };
      inst.rateLimitedUntil = Math.max(inst.rateLimitedUntil || 0, hold.until || 0);
      if (cdp?.connected) {
        try { await cdp.evaluate(`window.__orbDiscordTraffic?.restore(${JSON.stringify(inst.trafficHold)})`); } catch {}
      }
    }
    if (inst.cdp !== cdp || inst.lifecycle !== lifecycle) return;

    const blocked = inst.trafficHold?.blocked;
    const note = blocked === 401 ? "Discord đã từ chối phiên đăng nhập này (HTTP 401). Hàng đợi nhiệm vụ của bạn đã được lưu."
      : blocked === 403 ? "Discord đã từ chối yêu cầu nhiệm vụ (HTTP 403). Hàng đợi nhiệm vụ của bạn đã được lưu."
      : hold.failure || "Nexus Utility không thể tiếp tục hàng đợi nhiệm vụ. Hàng đợi của bạn đã được lưu.";
    const kind = !blocked && hold.until ? "rate-limit" : "queue-error";
    if (inst.requestNote === note && inst.requestPauseKind === kind && inst.drip.paused) return;
    inst.requestPauseKind = kind;
    inst.requestNote = note;
    await this.pauseQueue(inst.id);
    if (inst.cdp !== cdp || inst.lifecycle !== lifecycle || inst.requestNote !== note) return;
    this.log(inst, "⚠ " + note);
    if (kind === "queue-error") this.automaticReports?.capture(inst, "Quest queue paused. " + note, "quest-queue");
    this.emit("instance:drip", { id: inst.id, queued: inst.drip.queue.length, paused: true, requestNote: note, requestPauseKind: kind, rateLimitedUntil: inst.rateLimitedUntil || null });
  }

  async pageWindowVisible(inst) {
    const pid = await this.resolvePid(inst);
    return pid ? isWindowVisible(pid, { exePath: this.exeFor(inst) }) : false;
  }

  async watchPageWindow(inst) {
    const page = inst.shownPage;
    if (!page) return;
    const onScreen = await this.pageWindowVisible(inst);
    if (inst.shownPage !== page) return;
    if (onScreen) {
      inst.pageWindowSeen = true;
      inst.pageGoneCount = 0;
    } else if (inst.pageWindowSeen) {

      inst.pageGoneCount = (inst.pageGoneCount || 0) + 1;
      if (inst.pageGoneCount >= 2) {
        inst.shownPage = null;
        inst.pageWindowSeen = false;
        inst.pageGoneCount = 0;
        await this.restoreChrome(inst);
        this.log(inst, 'Đã đóng cửa sổ; ứng dụng đã trở lại bình thường.');
      }
    }
  }

  watchSupportWindow(inst) {
    if (!inst.supportOnly || inst.supportWindowTimer) return;
    let busy = false;
    inst.supportWindowTimer = setInterval(async () => {
      if (!inst.supportOnly || !inst.shownPage || !inst.cdp?.connected) {
        clearInterval(inst.supportWindowTimer);
        inst.supportWindowTimer = null;
        return;
      }
      if (busy) return;
      busy = true;
      try { await this.watchPageWindow(inst); } catch { /* Try the next visibility reading. */ }
      finally { busy = false; }
    }, POLL_INTERVAL);
  }

  async watchRateLimits(inst) {
    const cdp = inst.cdp;
    if (inst.netWatch === cdp) return;
    inst.quest403Streak = new Set();
    inst.enroll403Streak = inst.quest403Streak;
    inst.balance403Warned = false;
    let enrollmentRefusal = null;
    const requestMethods = new Map();
    try {
      cdp.on("Network.requestWillBeSent", p => {
        if (inst.cdp !== cdp || typeof p?.requestId !== 'string' || !p?.request?.method) return;
        if (requestMethods.size >= 200) {
          const oldest = requestMethods.keys().next().value;
          if (oldest !== undefined) requestMethods.delete(oldest);
        }
        requestMethods.set(p.requestId, p.request.method);
      });
      cdp.on("Network.responseReceived", p => {
        if (inst.cdp !== cdp) return;
        const { url, status } = p?.response || {};
        if (!Number.isInteger(status) || typeof url !== 'string') return;
        const questRoute = QUEST_WATCH_ROUTE_RE.exec(url);
        if (!questRoute) return;
        const questId = questRoute[1];
        const questAction = questRoute[2];
        const isBalance = !!questRoute[3];

        if (status >= 200 && status < 300) {
          if (questAction === 'enroll' || questAction === 'heartbeat' || questAction === 'video-progress') {
            inst.quest403Streak?.clear?.();
            if (inst.enroll403Streak && inst.enroll403Streak !== inst.quest403Streak) inst.enroll403Streak.clear?.();
          }
          return;
        }
        if (status < 400 || status > 599) return;

        if (questAction === 'enroll' && inst.drip?.busy) {
          if (status !== 403) this.log(inst, '⚠ Đăng ký nhiệm vụ Discord trả về HTTP ' + status + '.');
          if (inst.drip.enrollment?.id === questId) {
            inst.drip.enrollment.status = status;
            if (status === 404 && typeof p.requestId === 'string') {
              enrollmentRefusal = { requestId: p.requestId, lifecycle: inst.lifecycle };
            }
          }
        }
        if (![401, 403, 429].includes(status)) return;
        if (status === 401) {
          this.holdDiscordRequests(inst, { blocked: 401 }).catch(() => {});
          return;
        }
        if (status === 403) {
          const methodHint = typeof p.requestId === 'string' ? requestMethods.get(p.requestId) : null;
          const methodPath = formatQuestRouteLabel(url, methodHint);
          const log403 = detail => {
            if (inst.cdp !== cdp) return;
            this.log(inst, `⚠ HTTP 403 tại ${methodPath} (${detail}).`);
          };
          const readAndLog403 = (suffix = '', prefix = '') => {
            const emitLog = detail => {
              const body = prefix ? `${prefix} — ${detail}` : detail;
              log403(suffix ? `${body}; ${suffix}` : body);
            };
            if (typeof p.requestId === 'string' && typeof cdp.send === 'function') {
              Promise.resolve()
                .then(() => cdp.send("Network.getResponseBody", { requestId: p.requestId }))
                .then(bodyRes => emitLog(extractHttp403Detail(p.response, bodyRes)))
                .catch(() => emitLog(extractHttp403Detail(p.response, null)));
            } else {
              emitLog(extractHttp403Detail(p.response, null));
            }
          };

          if (isBalance) {
            if (!inst.balance403Warned) {
              inst.balance403Warned = true;
              readAndLog403('bỏ qua lỗi số dư Orbs, hàng đợi nhiệm vụ vẫn tiếp tục');
            }
            return;
          }

          if (questId && (questAction === 'enroll' || questAction === 'heartbeat' || questAction === 'video-progress')) {
            const streak = inst.quest403Streak || inst.enroll403Streak || new Set();
            inst.quest403Streak = streak;
            inst.enroll403Streak = streak;
            streak.add(questId);
            const streakSize = streak.size;
            const questLabel = this.questName?.(inst, questId) || questId;
            if (streakSize >= 2) {
              readAndLog403(`${streakSize} nhiệm vụ liên tiếp bị từ chối`, questLabel);
              this.holdDiscordRequests(inst, { blocked: 403 }).catch(() => {});
              return;
            }
            readAndLog403('bỏ qua nhiệm vụ này, tiếp tục hàng đợi', questLabel);
            if (inst.drip && !this.questExcluded?.(inst, questId) &&
                (inst.drip.queue?.includes(questId) || inst.drip.currentQuestId === questId)) {
              const explanation = questAction === 'enroll'
                ? 'do không đủ điều kiện hoặc bị từ chối đăng ký (HTTP 403)'
                : 'do Discord từ chối tiến độ (HTTP 403)';
              const reason = questAction === 'enroll' ? 'enroll-403' : 'quest-403';
              if (typeof this.skipQueuedQuest === 'function') {
                this.skipQueuedQuest(inst, { id: questId, name: questLabel }, explanation, reason);
              } else {
                removeQuestPicks(inst.drip, [questId]);
                this.forgetQueueQuests?.(inst, [questId]);
              }
            }
            return;
          }

          readAndLog403();
          this.holdDiscordRequests(inst, { blocked: 403 }).catch(() => {});
          return;
        }
        const header = Object.entries(p.response.headers || {}).find(([key]) => key.toLowerCase() === "retry-after")?.[1];
        const headerMs = Number(header) > 0 ? Number(header) * 1000 : Math.max(0, Date.parse(header) - Date.now()) || 0;
        const previousUntil = inst.rateLimitedUntil || 0;

        inst.rateLimitedUntil = Math.max(inst.rateLimitedUntil || 0, Date.now() + Math.max(60000, headerMs));
        if (this.holdDiscordRequests) this.holdDiscordRequests(inst, { until: inst.rateLimitedUntil, failure: "Discord yêu cầu chờ giới hạn tốc độ. Hàng đợi vẫn được giữ; hãy tiếp tục sau khi hết thời gian chờ." }).catch(() => {});
        cdp
          .send("Network.getResponseBody", { requestId: p.requestId })
          .then(b => {
            if (inst.cdp !== cdp) return;
            let retryAfter = null;
            try {
              retryAfter = JSON.parse(b.body).retry_after;
            } catch {
              /* body unavailable */
            }
            const seconds = Number(retryAfter);
            const ms = Math.max(60000, headerMs, Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds * 1000) : 0);
            const until = Math.max(inst.rateLimitedUntil || 0, Date.now() + ms);
            const mins = Math.ceil(ms / 60000);

            const isNews = !previousUntil || until > previousUntil + 5000;
            inst.rateLimitedUntil = until;
            if (this.holdDiscordRequests) this.holdDiscordRequests(inst, { until, failure: "Discord yêu cầu chờ giới hạn tốc độ. Hàng đợi vẫn được giữ; hãy tiếp tục sau khi hết thời gian chờ." }).catch(() => {});
            if (isNews) {

              const spent = inst.enrollTimes ? inst.enrollTimes.length : 0;
              const span = spent > 1
                ? Math.round((inst.enrollTimes[spent - 1] - inst.enrollTimes[0]) / 60000)
                : 0;
              this.log(
                inst,
                "⚠ Discord giới hạn tốc độ yêu cầu nhiệm vụ (HTTP 429). Tiếp tục sau khoảng " + mins + " phút." +
                  (spent ? " Đã đăng ký " + spent + " lần trong " + span + " phút trước đó." : "")
              );
              inst.enrollTimes = [];
            }
            this.emit("instance:rate-limit", { id: inst.id, until, minutes: mins });
          })
          .catch(() => {});
      });
      cdp.on('Network.loadingFinished', event => {
        const requestId = event?.requestId;
        const refusal = enrollmentRefusal;
        if (!refusal || refusal.requestId !== requestId) return;
        enrollmentRefusal = null;
        if (inst.cdp !== cdp || inst.lifecycle !== refusal.lifecycle) return;
        cdp.send('Network.getResponseBody', { requestId }).then(response => {
          if (inst.cdp !== cdp || inst.lifecycle !== refusal.lifecycle || response?.base64Encoded ||
              typeof response?.body !== 'string' || response.body.length > 4096) return;
          const code = JSON.parse(response.body)?.code;
          if (Number.isSafeInteger(code) && code > 0 && code < 1000000) {
            this.log(inst, '⚠ Mã lỗi đăng ký nhiệm vụ Discord: ' + code + '.');
          }
        }).catch(() => {});
      });
      await cdp.send("Network.enable");
      inst.netWatch = cdp;
    } catch (err) {
      this.log(inst, "⚠ Không thể theo dõi giới hạn tốc độ: " + err.message);
    }
  }

  startPolling(inst) {
    if (inst.supportOnly) return;
    if (inst.pollTimer) return;
    inst.badgeTimer = setInterval(() => {
      void Promise.resolve(this.badgeVariety?.tick(inst)).then(() => this.badgeTime?.tick(inst));
    }, 2000);
    inst.pollTimer = setInterval(() => {
      this.pollOnce(inst).catch(() => {});
    }, POLL_INTERVAL);
  }

  stopPolling(inst) {
    this.badgeVariety?.cancel(inst);
    this.badgeTime?.cancel(inst);
    if (inst.badgeTimer) clearInterval(inst.badgeTimer);
    inst.badgeTimer = null;
    if (inst.supportWindowTimer) {
      clearInterval(inst.supportWindowTimer);
      inst.supportWindowTimer = null;
    }
    if (inst.pollTimer) {
      clearInterval(inst.pollTimer);
      inst.pollTimer = null;
    }
  }

  abortClaim(inst, why) {
    if (!inst.waitingForClaim) return;
    inst.waitingForClaim = false;
    this.log(inst, "⚠ Đã hủy nhận thưởng: " + why + ".");
    this.emit("instance:claim-done", { id: inst.id, aborted: true, reason: why });
  }

  async handleLostConnection(inst, { restart = false, trigger = 'connection-lost' } = {}) {
    if (inst.reconnecting) return;
    const signIn = restart && canRestartSignIn(inst);
    const signInAccount = signIn ? this.store.getAccount(inst.id) : null;
    const startedAt = Date.now();
    const operation = {};
    inst.recoveryOperation = operation;
    inst.reconnecting = true;
    inst.recoveryQueueKept = true;
    const wantedWindow = this.windowWanted(inst);
    let lifecycle = inst.lifecycle;
    const current = () => inst.lifecycle === lifecycle && inst.recoveryOperation === operation &&
      (signIn ? !!signInAccount && this.store.getAccount(inst.id) === signInAccount : !!inst.localAccess?.active);

    const interrupted = [inst.drip.currentQuestId, ...((inst.lastState && inst.lastState.questify && inst.lastState.questify.active) || []).map(q => q.id)].filter(Boolean);
    for (const id of interrupted.reverse()) if (!this.questExcluded(inst, id) && !inst.drip.queue.includes(id)) inst.drip.queue.unshift(id);
    inst.drip.pending = inst.drip.queue.slice();
    inst.drip.awaitingRecoveryState = true;
    if (inst.drip.timer) clearInterval(inst.drip.timer);
    inst.drip.timer = null;
    this.setStatus(inst, "connecting", restart ? 'đang khởi động lại Discord; giữ nguyên hàng đợi' : "đang khôi phục kết nối; giữ nguyên hàng đợi");
    this.log(inst, restart ? 'Đang khởi động lại Discord của tài khoản này; hàng đợi vẫn được giữ nguyên.' : "⚠ Discord ngừng phản hồi. Đang kết nối lại; hàng đợi của tài khoản này vẫn được giữ nguyên.");
    const age = inst.lastPollAt ? Math.max(0, Math.round((Date.now() - inst.lastPollAt) / 1000)) : 'unknown';
    let freeMiB = 'unavailable', uptime = 'unknown';
    try { const available = require('node:os').freemem?.(); if (Number.isFinite(available)) freeMiB = Math.round(available / 1048576); } catch { /* Diagnostic only. */ }
    try { if (typeof process.uptime === 'function') uptime = Math.round(process.uptime()); } catch { /* Diagnostic only. */ }
    this.log(inst, 'Recovery diagnostic: last-state-age=' + age + 's; free-memory=' + freeMiB + 'MiB; manager-uptime=' + uptime + 's; failures=' + (inst.pollFailures || 0) + '.');
    recordBadgeState(this, inst, this.badgeSnapshot(inst));
    let phase = 'target-discovery';
    let failure = 'none';
    let quickProbe = 'not-tested';
    try {
      const oldConnection = inst.cdp;
      if (!restart && trigger === 'read-timeout' && oldConnection?.connected && typeof oldConnection.evaluate === 'function') {

        try {
          const answer = await oldConnection.evaluate('true', { timeoutMs: 1000, awaitPromise: false, userGesture: false });
          quickProbe = answer === true ? 'responded' : 'invalid';
        } catch (err) { quickProbe = recoveryReadFailure(err); }
      }
      if (!current() || inst.cdp !== oldConnection) return;
      oldConnection?.close();

      if (restart) throw new Error('Restart requested for this account');
      const account = this.store.getAccount(inst.id);
      if (!account || !isValidPort(account.port)) throw new Error("no port to reconnect to");
      const cdp = await connectToPort(account.port, 15000);
      if (!current()) { cdp.close(); return; }
      phase = 'renderer-probe';

      try { await cdp.evaluate(S.PROBE, { timeoutMs: POLL_TIMEOUT_MS, awaitPromise: false, userGesture: false }); }
      catch (err) { cdp.close(); throw err; }
      if (!current()) { cdp.close(); return; }
      inst.cdp = cdp;
      this.log(inst, "✅ Đã kết nối lại. Đang kiểm tra lại ứng dụng...");
      inst.lastState = null;
      inst.pollBusy = null;
      phase = 'protected-setup';
      const setup = await this.proceedFromConnection(inst);
      if (setup === SETUP_RENDERER_UNAVAILABLE && current()) {
        inst.cdp?.close();
        throw Object.assign(new Error("Discord không trả về trạng thái trực tiếp khi kết nối lại"), { code: "CDP_TIMEOUT" });
      }
    } catch (err) {
      if (!current()) return;
      failure = restart ? 'none' : recoveryReadFailure(err);

      const mayRestart = inst.privateClient && (restart || (inst.owned && inst.proc && !inst.proc.adopted)) &&
        (restart || (!wantedWindow && !this.windowWanted(inst))) && !inst.launching &&
        (restart || !inst.lastRecoveryRestartAt || Date.now() - inst.lastRecoveryRestartAt >= RESTART_COOLDOWN_MS);
      let restartPid = null;
      if(mayRestart)try { restartPid = await this.privateRecoveryPid(inst); }
      catch { this.log(inst,'⚠ Không thể kiểm tra danh tính tiến trình riêng. Không có tiến trình nào bị đóng.'); }
      if (!current()) return;

      if (!restart && this.windowWanted(inst)) restartPid = null;
      if (restartPid) {
        phase = 'process-stop';
        inst.lastRecoveryRestartAt = Date.now();
        this.log(inst, (restart ? 'Đã yêu cầu khởi động lại.' : "⚠ Kết nối lại thất bại: " + err.message + ".") + " Đang chỉ khởi động lại ứng dụng riêng của tài khoản này; hàng đợi và thời gian chờ vẫn được giữ.");
        lifecycle = (inst.lifecycle || 0) + 1;
        const stopped = await this.stop(inst.id, { preserveQueue: true, expectedPid: restartPid, onlyIfUnattended: !restart });
        if (!current()) return;
        if (!stopped.ok) {
          this.setStatus(inst, "error", "Không thể dừng Discord một cách an toàn; hàng đợi vẫn được giữ. Hãy đóng ứng dụng của tài khoản này để thử lại.");
          return;
        }
        inst.shownPage = null;
        inst.pageWindowSeen = false;
        inst.lastState = null;
        inst.pollBusy = null;
        phase = 'process-restart';
        let result;
        try { result = await this.launch(inst.id, signIn ? { manualSignIn: true } : undefined); }
        catch(restartError) {
          if(!current())return;
          this.log(inst,'❌ Khởi động lại Discord thất bại: '+restartError.message);
          result={ok:false};
        }
        if (!current()) return;
        if (!result.ok || inst.status !== "ready") {
          if (!["blocked", "needsLogin"].includes(inst.status)) {
            this.stopPolling(inst);
            const cause = inst.status === 'error' ? inst.statusDetail : null;
            const detail = (cause ? cause + ' ' : '') + "Discord không thể khôi phục sau khi khởi động lại. Hàng đợi vẫn được giữ. Hãy chọn Khởi động lại Discord để thử lại.";
            this.setStatus(inst, "error", detail, { report: !cause });
          }
        }
      } else {
        const reason = !restart && (wantedWindow || this.windowWanted(inst)) ? 'cửa sổ Discord đang được sử dụng'
          : !inst.privateClient || (!restart && (!inst.owned || inst.proc?.adopted)) ? 'ứng dụng không phải bản riêng do Nexus Utility quản lý'
          : inst.launching ? 'đang trong quá trình khởi chạy'
          : !restart && inst.lastRecoveryRestartAt && Date.now() - inst.lastRecoveryRestartAt < RESTART_COOLDOWN_MS ? 'đang trong thời gian chờ tự khởi động lại'
          : 'không thể xác minh danh tính tiến trình riêng';
        this.log(inst, '⚠ Hoãn ' + (restart ? 'khởi động lại' : 'tự động khởi động lại') + ': ' + reason + '. Không có tiến trình nào bị đóng.');
        this.log(inst, "⚠ Đã dừng khôi phục: " + err.message + ". Hàng đợi vẫn được giữ; tự động khởi động lại không khả dụng hoặc đã thử trước đó.");
        this.stopPolling(inst);
        this.setStatus(inst, "error", restart
          ? "Không thể khởi động lại ứng dụng Discord riêng của tài khoản này một cách an toàn. Hàng đợi vẫn được giữ. Hãy khởi động lại Nexus Utility nếu lỗi tiếp diễn."
          : "Discord không phản hồi; hàng đợi vẫn được giữ. Hãy chọn Khởi động lại Discord để thử lại.");
      }
    } finally {
      if (inst.recoveryOperation === operation) {
        inst.recoveryOperation = null;
        inst.reconnecting = false;
        if (inst.lifecycle === lifecycle) {
          inst.pollFailures = 0;
          this.setStatus(inst, inst.status, inst.statusDetail);
          const outcome = inst.status === 'ready' && inst.cdp?.connected && inst.lastState?.user?.id && inst.localAccess?.active
            ? 'ready' : inst.status === 'blocked' ? 'licence-blocked'
              : inst.status === 'needsLogin' ? 'needs-login' : 'not-ready';
          this.log(inst, 'Recovery outcome: trigger=' + (restart ? 'manual' : trigger) +
            '; quick-probe=' + quickProbe + '; phase=' + phase + '; failure=' + failure +
            '; outcome=' + outcome + '; elapsed=' + Math.max(0, Date.now() - startedAt) + 'ms.');
          if (!restart || outcome === 'not-ready') {
            const detail = trigger === 'read-timeout' ? 'Discord renderer timeout recovery finished.' : 'Discord connection recovery finished.';
            this.automaticReports?.capture(inst, detail, 'setup');
          }
          this.resumeRecoveredQueue(inst);
        }
      }
    }
  }

  async retryConnection(id) {
    const inst = this.runtime(id);

    if (inst.status === 'error' && inst.exitedPrivateClient?.duringLogin) return this.retryExitedPrivateClient(inst);
    if (canRestartSignIn(inst)) {
      const { cdp, lifecycle } = inst;
      let usable = false;
      if (cdp?.connected) {
        try {
          const view = await cdp.evaluate(`(${S.PROBE}).loggedIn ? 'session' : ${manualLoginSurface()}`,
            { timeoutMs: 2500, awaitPromise: false, userGesture: false });
          usable = ['session', 'form', 'verification'].includes(view);
        } catch { /* Process ownership still has to be verified below. */ }
      }
      if (inst.lifecycle !== lifecycle || inst.cdp !== cdp || !canRestartSignIn(inst)) {
        return { ok: inst.status === 'ready' || (inst.status === 'needsLogin' && !inst.statusDetail),
          error: 'Cửa sổ đăng nhập đã thay đổi trong lúc kiểm tra.' };
      }
      if (usable) {
        this.setStatus(inst, 'needsLogin');
        return this.showForLogin(id);
      }
      await this.handleLostConnection(inst, { restart: true });
      const ok = inst.status === 'ready' || inst.status === 'needsLogin';
      return { ok, error: ok ? null : inst.statusDetail };
    }
    const accountGate = this.requireAccountReady(id);
    if (accountGate) return accountGate;
    if (inst.status !== "error" || !inst.recoveryQueueKept) return { ok: false, error: "Tài khoản này không ở trạng thái chờ khôi phục." };
    if (inst.exitedPrivateClient) return this.retryExitedPrivateClient(inst);
    const missing = inst.missingPrivateProcess;
    const missingStillCurrent = () => missing && inst.missingPrivateProcess === missing &&
        missing.recorded === inst.proc && missing.lifecycle === inst.lifecycle &&
        missing.account === this.store.getAccount(id) && missing.exe === inst.exe &&
        missing.profileDir === missing.account.profileDir &&
        missing.port === missing.account.port && missing.port === inst.port && inst.owned &&
        !inst.proc.adopted && inst.privateClient && !inst.supportOnly && !inst.reconnecting && !inst.launching &&
        inst.status === 'error' && inst.localAccess?.active && !inst.cdp?.connected;
    if (missingStillCurrent()) {

      if (await vacantPrivateSlot(missing.exe, missing.port) && missingStillCurrent()) {
        inst.proc = null; inst.cdp = null; inst.owned = false;
        inst.missingPrivateProcess = null;
        inst.exitedPrivateClient = { ...missing, missingPid: true, lifecycle: ++inst.lifecycle };
        this.log(inst, 'Windows đã xác nhận ứng dụng riêng trước đó và cổng lắng nghe đã đóng. Không có tiến trình nào bị chấm dứt.');
        return this.retryExitedPrivateClient(inst);
      }
      return { ok: false, error: 'Không thể xác nhận ứng dụng riêng trước đó đã đóng. Hàng đợi của bạn vẫn được giữ.' };
    }

    await this.handleLostConnection(inst, { restart: true });
    return { ok: inst.status === "ready", error: inst.status === "ready" ? null : inst.statusDetail };
  }

  async retryExitedPrivateClient(inst) {
    if (inst.reconnecting || inst.launching) return { ok: false, error: 'đang khởi động lại' };
    const proof = inst.exitedPrivateClient;
    const current = () => !!proof && inst.exitedPrivateClient === proof && inst.lifecycle === proof.lifecycle &&
      this.store.getAccount(inst.id) === proof.account && proof.account.port === proof.port &&
      proof.account.profileDir === proof.profileDir &&
      inst.exe === proof.exe && inst.port === proof.port && inst.privateClient && !inst.supportOnly &&
      !inst.proc && !inst.cdp && (proof.duringLogin || inst.localAccess?.active);
    if (!current()) return { ok: false, error: 'Tài khoản đã thay đổi sau khi Discord thoát. Hàng đợi của bạn vẫn được giữ.' };
    inst.reconnecting = true;
    try {

      const listener = this.platform === 'linux' ? require('./linuxProcess').inspectListener(proof.port) : null;
      const owner = listener ? (listener.status === 'missing' ? null : listener.pid || -1) : await findPidByPort(proof.port);
      if (!current()) return { ok: false, error: 'Đã hủy khởi động lại; tài khoản đã thay đổi.' };
      if (owner) return { ok: false, error: 'Cổng Discord của tài khoản này vẫn đang được sử dụng. Hãy đóng ứng dụng đó trước khi thử lại; hàng đợi vẫn được giữ.' };
      this.log(inst, proof.missingPid ? 'Đang khởi chạy ứng dụng riêng mới sau khi xác minh bản cũ đã đóng; không có tiến trình nào bị chấm dứt.' :
        'Đang khởi chạy ứng dụng riêng mới sau khi bản cũ thoát; không có tiến trình nào bị chấm dứt.');
      const result = await this.launch(inst.id, { exitedClient: proof, manualSignIn: !!proof.duringLogin });
      const ready = inst.status === 'ready' || (proof.duringLogin && inst.status === 'needsLogin');
      return { ok: !!result?.ok && ready, error: result?.ok && ready ? null : inst.statusDetail || result?.error };
    } catch {
      return { ok: false, error: 'Không thể khởi chạy ứng dụng riêng mới một cách an toàn. Hàng đợi vẫn được giữ; hãy thử lại.' };
    } finally {
      if (inst.lifecycle === proof.lifecycle) {
        inst.reconnecting = false;
        this.setStatus(inst, inst.status, inst.statusDetail);
        this.resumeRecoveredQueue(inst);
      }
    }
  }

  async privateRecoveryPid(inst) {
    inst.recoveryProcess = null;
    inst.missingPrivateProcess = null;
    const account = this.store.getAccount(inst.id);
    if (!account || !this.store.file || account.port !== inst.port) return null;
    const processPaths = this.platform === 'linux' ? path.posix : path.win32;
    const root = processPaths.resolve(processPaths.dirname(this.store.file), "client") + processPaths.sep;
    const candidatePath = processPaths.resolve(inst.exe || '');
    if (this.platform === 'linux' ? !candidatePath.startsWith(root) : !candidatePath.toLowerCase().startsWith(root.toLowerCase())) return null;
    const port = inst.port, exe = inst.exe, profileDir = account.profileDir, lifecycle = inst.lifecycle, recorded = inst.proc;
    let pid;
    try {
      if (this.platform === 'linux') {
        const listener = require('./linuxProcess').inspectListener(port);
        if (!['owned', 'missing'].includes(listener.status)) {
          this.log(inst, 'Recovery process check: listener-' + listener.status + '; identity not verified.');
          return null;
        }
        pid = listener.pid;
      } else pid = await findPidByPort(port);
    }
    catch { this.log(inst, 'Recovery process check: listener-query-failed; identity not verified.'); return null; }
    const source = pid ? 'listener' : 'recorded';
    if (!pid && ['win32', 'linux'].includes(this.platform || process.platform) && inst.privateClient && inst.owned && recorded && !recorded.adopted &&
        recorded.exitCode == null && recorded.signalCode == null && Number.isSafeInteger(recorded.pid) && recorded.pid > 0) pid = recorded.pid;
    if (!pid) { this.log(inst, 'Recovery process check: no-listener; no eligible owned process recorded.'); return null; }
    const check = this.platform === 'linux'
      ? require('./linuxProcess').readPrivateProcess({pid,exe,profileDir,port})
      : await readPrivateProcess({pid,exe,profileDir,port});
    const unchanged = this.store.getAccount(inst.id) === account && account.port === port && account.profileDir === profileDir && inst.exe === exe && inst.lifecycle === lifecycle &&
      (source !== 'recorded' || (inst.proc === recorded && inst.owned && !recorded.adopted));
    if (!unchanged) return null;
    const verified = unchanged && check.matched && (source !== 'recorded' || !!check.creationTime);
    const reason = !unchanged ? 'generation-changed' : check.matched && source === 'recorded' && !check.creationTime ? 'creation-time-unavailable' : check.reason;
    this.log(inst, 'Recovery process check: source=' + source + '; result=' + reason + '.');
    if ((this.platform || process.platform) === 'win32' && source === 'recorded' && reason === 'process-missing') {
      inst.missingPrivateProcess = { exe, profileDir, port, account, recorded, lifecycle };
    }
    if (verified && source === 'recorded') inst.recoveryProcess = {pid,exe,profileDir,port,account,recorded,lifecycle,creationTime:check.creationTime,at:Date.now()};
    return verified ? pid : null;
  }

  async pollOnce(inst) {
    if (inst.supportOnly || (inst.recoveryOperation && inst.status === "connecting")) return;

    if (inst.pollBusy) return;
    const operation = {};
    const cdp = inst.cdp, lifecycle = inst.lifecycle;
    inst.pollBusy = operation;
    try {
      await this.pollState(inst);
    } catch (err) {

      if (inst.cdp !== cdp || inst.lifecycle !== lifecycle) return;
      if (!["ready", "loading"].includes(inst.status)) return;
      inst.pollFailures = (inst.pollFailures || 0) + 1;
      if (inst.pollFailures === 1) this.log(inst, "⚠ Đọc trạng thái Discord thất bại: " + err.message);
      if (inst.pollFailures >= STALL_FAILURES) {

        if (inst.status === "ready") await this.handleLostConnection(inst, { trigger: recoveryReadFailure(err) });
        else {
          this.stopPolling(inst);
          this.setStatus(inst, "error", "Discord không phản hồi trong lúc khởi động");
        }
      }
    } finally {
      if (inst.pollBusy === operation) inst.pollBusy = null;
    }
  }

  async pollState(inst) {

    if (!inst.cdp || !inst.cdp.connected) {
      if (inst.status === "ready") await this.handleLostConnection(inst);
      return;
    }
    const cdp = inst.cdp;
    const lifecycle = inst.lifecycle;
    const queueRevision = inst.drip.revision || 0;
    const { currentCountry, regionMap } = await this.getRegionContext();
    if (inst.cdp !== cdp || inst.lifecycle !== lifecycle) return;
    const state = await cdp.evaluate(
      S.getStateSnippet({ currentCountry, regionMap: serializeRegionMap(regionMap) }),
      { timeoutMs: POLL_TIMEOUT_MS, userGesture: false }
    );
    if (inst.cdp !== cdp || inst.lifecycle !== lifecycle) return;
    if (!state || typeof state !== "object") throw new Error("Discord returned no state");
    this.annotateStateRegion(state, regionMap, currentCountry);
    inst.pollFailures = 0;
    if (inst.currentRunningQuest) {
      const crq = inst.currentRunningQuest;
      const elapsed = Math.round((Date.now() - crq.startedAt) / 1000);
      const target = crq.targetSeconds || 900;
      const remaining = Math.max(0, target - elapsed);
      state.questify = {
        present: true,
        active: [{
          id: crq.id,
          name: crq.name,
          gameName: crq.gameName || crq.name,
          status: "running",
          progress: Math.min(100, Math.round((elapsed / target) * 100)),
          elapsedSeconds: elapsed,
          remainingSeconds: remaining,
          targetSeconds: target
        }]
      };
    }
    inst.lastState = state;
    inst.lastPollAt = Date.now();
    if (state.traffic && (state.traffic.blocked || state.traffic.until > Date.now())) await this.holdDiscordRequests(inst, state.traffic);
    if (inst.cdp !== cdp || inst.lifecycle !== lifecycle) return;
    const running = state.questify && (state.questify.active || []).find(q => q.status === "running");
    if (running && !this.questExcluded(inst, running.id) && (inst.drip.revision || 0) === queueRevision) inst.drip.currentQuestId = running.id;
    const currentQuest = (state.quests || []).find(q => q.id === inst.drip.currentQuestId);
    if (currentQuest && (currentQuest.completedAt || currentQuest.claimedAt || currentQuest.expired ||
        (currentQuest.queueable === false && !state.settings?.autoCompleteRulesEmpty))) inst.drip.currentQuestId = null;

    const account = this.store.getAccount(inst.id);

    if (state.user && inst.sessionUserId && String(state.user.id) !== String(inst.sessionUserId)) {
      this.stopDrip(inst, "danh tính Discord đã thay đổi", { clearQueue: true });
      this.stopPolling(inst);
      this.clearSessionWatch(inst);
      this.setLocalAccess(inst, { active: false, status: "unidentifiable", expiresAt: null });
      await this.finishSetup(inst);
      return;
    }

    if (state.user && String(state.user.id) === String(inst.sessionUserId)) {
      this.updateQuestEnrollmentLimit(inst, state.questEnrollmentBlockedUntil);
    }

    const user = state.user;
    if (user && (user.username || user.globalName)) {
      const adopted = this.store.adoptLabel(inst.id, user.username || user.globalName);
      if (adopted) {
        this.log(inst, "Đã đặt tên tài khoản này là " + adopted + " theo đăng nhập Discord.");
        this.emit("accounts:changed", { id: inst.id, label: adopted });
      }
    }

    if (inst.status === "ready" && !user) {
      inst.notLoggedInCount = (inst.notLoggedInCount || 0) + 1;
      if (inst.notLoggedInCount >= 3) {
        inst.notLoggedInCount = 0;
        this.log(inst, "⚠ Tài khoản này không còn đăng nhập (phiên đã hết hạn hoặc bị thu hồi).");
        this.stopDrip(inst, "Discord đã đăng xuất", { clearQueue: true });
        this.stopPolling(inst);
        this.clearSessionWatch(inst);
        this.setLocalAccess(inst, { active: false, status: "unidentifiable", expiresAt: null });
        this.setStatus(inst, "needsLogin");
        await this.showWindow(inst);
        this.watchForLogin(inst);
        return;
      }
    } else {
      inst.notLoggedInCount = 0;
    }

    if (state.user) inst.questDiagnostics?.observe(state, { paused: inst.drip.paused });

    if (inst.status === "ready" && state.user && inst.sessionUserId && inst.localAccess?.active &&
        state.traffic?.guarded && !inst.trafficHold && !inst.requestNote &&
        state.questsLoaded && Array.isArray(state.quests) && state.settings?.autoCompleteRulesEmpty &&
        inst.questCatalogueReportLifecycle !== lifecycle) {
      const available = state.quests.filter(q => !q.expired && !q.completedAt && !q.claimedAt && !q.outOfRegion);
      if (available.length && available.every(q => q.queueable === false)) {
        inst.questCatalogueReportLifecycle = lifecycle;
        this.log(inst, `⚠ Discord trả về ${available.length} nhiệm vụ chưa hoàn thành. Phiên bản Questify đã cài không có quy tắc nhiệm vụ nào hoạt động.`);
        this.automaticReports?.capture(inst, "Quest list compatibility problem. The installed Questify version has no active quest rules.", "setup");
      }
    }

    await this.autoQueueNew(inst, state);

    const unclaimedCompleted = state.quests && state.quests.some(q => q.completedAt && !q.claimedAt);

    if (inst.waitingForClaim) {
      const pid = await this.resolvePid(inst);
      const onScreen = pid ? await isWindowVisible(pid, { exePath: this.exeFor(inst) }) : false;
      if (onScreen) {
        inst.claimWindowSeen = true;
      } else if (inst.claimWindowSeen) {

        inst.claimWindowSeen = false;
        try {
          await inst.cdp.evaluate(S.JS_CLEAR_CLAIM_FILTER);
        } catch {
          /* the page may have gone with it */
        }
        this.abortClaim(inst, "cửa sổ đã bị đóng");
      }
    }

    await this.watchPageWindow(inst);

    if (inst.waitingForClaim && !unclaimedCompleted) {
      inst.waitingForClaim = false;
      inst.claimWindowSeen = false;

      try {
        await inst.cdp.evaluate(S.JS_CLEAR_CLAIM_FILTER);
        await inst.cdp.evaluate(S.removeCaptchaModalSnippet());
      } catch {
        /* renderer went away; the filter dies with it */
      }
      this.emit("instance:claim-done", { id: inst.id });

      if (account && account.autoHide !== false) {
        await this.hideWindow(inst, { onlyIfUnwanted: true });
        if (!this.windowWanted(inst)) this.log(inst, "✅ Đã nhận hết phần thưởng; đã ẩn cửa sổ trở lại.");
      }
    }

    this.emit("quests:update", {
      id: inst.id,
      state,
      pending: (inst.drip && inst.drip.pending) || [],
      queued: (inst.drip && inst.drip.queue.length) || 0,
      paused: !!(inst.drip && inst.drip.paused),
      requestNote: inst.requestNote || null,
      requestPauseKind: inst.requestPauseKind || null,
      questHistoryError: inst.questHistoryError || null,
      nextEnrollAt: this.effectiveNextEnrollAt(inst),
      enrollIntervalMs: DRIP_MIN_INTERVAL,
      rateLimitedUntil: inst.rateLimitedUntil || null,
      questEnrollmentBlockedUntil: inst.questEnrollmentBlockedUntil || 0,
    });
    if (inst.cdp !== cdp || inst.lifecycle !== lifecycle) return;

    const recoveredQuestState = inst.drip.awaitingRecoveryState &&
      (inst.status === "loading" || inst.status === "ready") && inst.localAccess?.active &&
      inst.sessionUserId && String(state.user?.id) === String(inst.sessionUserId) &&
      state.questsLoaded && Array.isArray(state.quests) &&
      state.questify?.present && Array.isArray(state.questify.active);
    if (recoveredQuestState) {
      inst.drip.awaitingRecoveryState = false;
      this.resumeRecoveredQueue(inst);
    }
    else if (inst.drip.currentQuestId && !inst.drip.paused && !inst.reconnecting && !inst.drip.awaitingRecoveryState) this.startDripTimer(inst);
    this.badgeVariety?.tick(inst);
  }

  async queueAll(id) {
    const accountGate = this.requireAccountReady(id);
    if (accountGate) return accountGate;
    const inst = this.runtime(id);
    if (!inst.cdp || !inst.cdp.connected) return { ok: false, error: "chưa kết nối" };
    const account = this.store.getAccount(id);
    if (!account) return { ok: false, error: "không tìm thấy tài khoản" };

    const cdp = inst.cdp, lifecycle = inst.lifecycle, revision = inst.drip.revision || 0;
    const { currentCountry, regionMap } = await this.getRegionContext();
    if (inst.cdp !== cdp || inst.lifecycle !== lifecycle || (inst.drip.revision || 0) !== revision) return { ok: false, error: "Hàng đợi đã thay đổi trong lúc tải. Vui lòng thử lại." };

    let list;
    try {
      const qSettings = resolveQuestSettings(this.store.getSettings(), account);
      list = await inst.cdp.evaluate(
        S.listCandidatesSnippet(qSettings.orbOnly, qSettings.queueOrder, {
          currentCountry,
          regionMap: serializeRegionMap(regionMap),
        })
      );
    } catch (err) {
      return { ok: false, error: err.message };
    }
    if (inst.cdp !== cdp || inst.lifecycle !== lifecycle || (inst.drip.revision || 0) !== revision) return { ok: false, error: "Hàng đợi đã thay đổi trong lúc tải. Vui lòng thử lại." };
    if (!list || !list.ok) return { ok: false, error: (list && list.error) || "không thể đọc danh sách nhiệm vụ" };

    const unsupportedIds = [...new Set([
      ...(Array.isArray(list.unsupportedIds) ? list.unsupportedIds : []),
      ...list.candidates.filter(c => c.supported === false).map(c => c.id),
    ])];
    removeUnsupportedQuestPicks(inst.drip, unsupportedIds);
    const ignoredSet = new Set(Array.isArray(account.ignoredQuests) ? account.ignoredQuests.map(String) : []);
    const before = inst.drip.queue.length;
    let skippedManual = 0;
    let skippedConsole = Number(list.skippedConsole) || 0;
    for (const c of list.candidates) {
      if (c.supported === false) {
        skippedManual++;
        continue;
      }
      if (isConsoleOnlyQuest(c)) {
        skippedConsole++;
        continue;
      }
      if (c.outOfRegion || evaluateQuestRegion(c, regionMap, currentCountry).outOfRegion) continue;
      if (ignoredSet.has(String(c.id))) continue;
      inst.drip.excluded?.delete(c.id);
      if (!inst.drip.queue.includes(c.id)) inst.drip.queue.push(c.id);
    }
    const added = inst.drip.queue.length - before;

    inst.drip.pending = inst.drip.queue.slice();
    const skipParts = [];
    if (skippedManual > 0) {
      skipParts.push("Đã bỏ qua " + skippedManual + " nhiệm vụ thủ công (cần tự làm trong Discord).");
    }
    if (skippedConsole > 0) {
      skipParts.push("Đã bỏ qua " + skippedConsole + " nhiệm vụ Console (cần máy Xbox/PlayStation).");
    }
    const skipNote = skipParts.length ? " " + skipParts.join(" ") : "";
    this.log(
      inst,
      (added
        ? "Đã xếp " + added + " nhiệm vụ vào hàng đợi. Chạy từng nhiệm vụ một, cách nhau tối thiểu " +
          Math.round(DRIP_MIN_INTERVAL / 60000) + " phút."
        : "Không còn nhiệm vụ nào để xếp hàng.") + skipNote
    );
    if (inst.drip.queue.length) this.startDripTimer(inst);
    if (added > 0) {
      if (inst.webhookSessionEndedAt || !inst.webhookSessionStartedAt) {
        inst.webhookSessionStartedAt = Date.now();
        inst.webhookSessionEndedAt = null;
      }
      const embedState = this.buildQuestEmbedState?.(inst);
      if (embedState) void this.webhookLogger?.syncQuestEmbed(embedState);
    }

    return { ok: true, added, skippedManual, skippedConsole, queued: inst.drip.queue.length, pending: inst.drip.pending || inst.drip.queue };
  }

  async autoQueueNew(inst, state) {
    const ids = ((state && state.quests) || []).map(q => q.id).filter(Boolean);
    if (!ids.length) return;

    if (!inst.knownQuests) {
      inst.knownQuests = new Set(ids);
      return;
    }
    const fresh = ids.filter(id => !inst.knownQuests.has(id));

    for (const id of ids) inst.knownQuests.add(id);
    if (!fresh.length) return;
    const account = this.store.getAccount(inst.id);
    if (!account || !inst.cdp || !inst.cdp.connected) return;
    if (!resolveQuestSettings(this.store.getSettings(),account).autoQueueNew) return;
    const cdp = inst.cdp, lifecycle = inst.lifecycle, revision = inst.drip.revision || 0;
    const { currentCountry, regionMap } = await this.getRegionContext();
    if (inst.cdp !== cdp || inst.lifecycle !== lifecycle || (inst.drip.revision || 0) !== revision) return;

    let list;
    try {
      const qSettings = resolveQuestSettings(this.store.getSettings(), account);
      list = await inst.cdp.evaluate(
        S.listCandidatesSnippet(qSettings.orbOnly, qSettings.queueOrder, {
          currentCountry,
          regionMap: serializeRegionMap(regionMap),
        })
      );
    } catch {
      return; /* next poll will try again; the ids stay known either way */
    }
    if (!list || !list.ok || inst.cdp !== cdp || inst.lifecycle !== lifecycle || (inst.drip.revision || 0) !== revision) return;

    const wanted = list.candidates.filter(c =>
      c.supported !== false &&
      !isConsoleOnlyQuest(c) &&
      !c.outOfRegion &&
      !evaluateQuestRegion(c, regionMap, currentCountry).outOfRegion &&
      fresh.includes(c.id) &&
      !this.questExcluded(inst, c.id)
    );
    if (!wanted.length) return;

    const before = inst.drip.queue.length;
    for (const c of wanted) {
      if (!inst.drip.queue.includes(c.id)) inst.drip.queue.push(c.id);
    }
    const added = inst.drip.queue.length - before;
    if (!added) return;
    inst.drip.pending = inst.drip.queue.slice();

    this.log(
      inst,
      "Đã phát hiện nhiệm vụ mới và tự động xếp vào hàng đợi: " +
        wanted.slice(0, added).map(c => this.questName(inst, c.id)).join(", ") +
        (inst.drip.paused ? " (hàng đợi đang tạm dừng)" : "")
    );
    this.emit("instance:drip", {
      id: inst.id,
      queued: inst.drip.queue.length,
      paused: !!inst.drip.paused,
    });
    if (!inst.drip.paused) this.startDripTimer(inst);
  }

  async pauseQueue(id) {
    const inst = this.runtime(id);
    const drip = inst.drip;
    drip.paused = true;
    drip.revision = (drip.revision || 0) + 1;
    const revision = drip.revision;
    const cdp = inst.cdp, lifecycle = inst.lifecycle;
    let stopped = [];
    let stoppedIds = [];
    if (inst.cdp && inst.cdp.connected) {
      try {
        const res = (await inst.cdp.evaluate(S.JS_STOP_ALL_QUESTS)) || {};
        stopped = res.stopped || [];
        stoppedIds = res.stoppedIds || [];
      } catch {
        /* renderer gone; nothing to stop */
      }
    }
    if (inst.cdp !== cdp || inst.lifecycle !== lifecycle || drip.revision !== revision) return { ok: false, error: "Discord hoặc hàng đợi đã thay đổi trong lúc tạm dừng." };

    for (const qid of stoppedIds.slice().reverse()) {
      if (!this.questExcluded(inst, qid) && !drip.queue.includes(qid)) drip.queue.unshift(qid);
    }
    if (drip.currentQuestId && !drip.queue.includes(drip.currentQuestId)) drip.queue.unshift(drip.currentQuestId);
    drip.pending = drip.queue.slice();
    this.log(inst, "⚠ Đã tạm dừng hàng đợi" + (stopped.length ? " (đã dừng " + stopped.join(", ") + ")" : "") + ". Hàng đợi vẫn được giữ nguyên.");
    this.emit("instance:drip", { id: inst.id, queued: drip.queue.length, paused: true });
    return { ok: true, paused: true, stopped: stopped.length, queued: drip.queue.length };
  }

  async resumeQueue(id) {
    const accountGate = this.requireAccountReady(id);
    if (accountGate) return accountGate;
    const inst = this.runtime(id);
    if (!this.checkQuestHistory(inst, true)) return { ok: false, error: inst.questHistoryError };
    if (inst.trafficHold || inst.requestNote) {
      if ((inst.trafficHold?.until || 0) > Date.now()) return { ok: false, error: "Thời gian chờ của Discord chưa kết thúc. Hàng đợi vẫn được giữ nguyên." };
      const cdp = inst.cdp, lifecycle = inst.lifecycle, revision = inst.requestRevision || 0;
      if (!cdp?.connected) return { ok: false, error: "Nexus Utility đã mất kết nối với tài khoản này. Hàng đợi nhiệm vụ của bạn đã được lưu." };

      const probe = await cdp.evaluate(S.PROBE);
      if (inst.cdp !== cdp || inst.lifecycle !== lifecycle || (inst.requestRevision || 0) !== revision || !probe?.loggedIn || !probe.user || !this.isExpectedUser(inst, probe) || (inst.sessionUserId && String(probe.user.id) !== String(inst.sessionUserId))) return { ok: false, error: "Nexus Utility không thể xác minh phiên đăng nhập Discord của tài khoản này. Hàng đợi nhiệm vụ của bạn đã được lưu." };
      const traffic = await cdp.evaluate("window.__orbDiscordTraffic?.snapshot()");
      if (!traffic?.guarded || (inst.requestRevision || 0) !== revision) return { ok: false, error: "Bảo vệ yêu cầu Discord chưa sẵn sàng. Hàng đợi vẫn được giữ nguyên." };
      const released = await cdp.evaluate(`window.__orbDiscordTraffic ? window.__orbDiscordTraffic.resume(${JSON.stringify(traffic.revision)}) : false`);
      if (!released || inst.cdp !== cdp || inst.lifecycle !== lifecycle || (inst.requestRevision || 0) !== revision) {
        if (inst.cdp === cdp && inst.trafficHold) await cdp.evaluate(`window.__orbDiscordTraffic?.restore(${JSON.stringify(inst.trafficHold)})`);
        return { ok: false, error: "Chưa thể tiếp tục yêu cầu Discord lúc này. Hàng đợi vẫn được giữ nguyên." };
      }
      if (!this.questRetryBudget.reset(id, [...inst.drip.queue, inst.drip.currentQuestId].filter(Boolean))) {
        if (inst.trafficHold) await cdp.evaluate(`window.__orbDiscordTraffic?.restore(${JSON.stringify(inst.trafficHold)})`);
        return { ok: false, error: "Không thể lưu lịch sử thử lại nhiệm vụ. Hàng đợi vẫn được giữ nguyên." };
      }
      inst.trafficHold = null; inst.requestNote = null; inst.requestPauseKind = null; inst.holdSignature = null;
    }
    inst.quest403Streak?.clear?.();
    if (inst.enroll403Streak && inst.enroll403Streak !== inst.quest403Streak) inst.enroll403Streak.clear?.();
    inst.drip.paused = false;
    this.log(inst, "Đã tiếp tục hàng đợi.");
    this.emit("instance:drip", { id: inst.id, queued: inst.drip.queue.length, paused: false, requestNote: null, requestPauseKind: null });
    if (inst.drip.queue.length) this.startDripTimer(inst);
    return { ok: true, queued: inst.drip.queue.length };
  }

  async clearQueue(id) {
    const inst = this.runtime(id);
    const had = inst.drip.queue.length;
    this.forgetQueueQuests(inst, [...inst.drip.queue, inst.drip.currentQuestId,
      ...((inst.lastState?.questify?.active || []).map(q => q.id))]);
    inst.drip.queue = [];
    inst.drip.pending = [];
    if (inst.drip.timer) {
      clearInterval(inst.drip.timer);
      inst.drip.timer = null;
    }
    this.log(inst, "Đã xóa hàng đợi (đã gỡ " + had + " mục). Các nhiệm vụ đang chạy dở vẫn tiếp tục.");
    this.emit("instance:drip", { id: inst.id, queued: 0, paused: !!inst.drip.paused });
    return { ok: true, cleared: had, stopped: 0 };
  }

  isQueueActive(inst) {
    const active = (inst.lastState && inst.lastState.questify && inst.lastState.questify.active) || [];
    if (active.some(e => e.status === "running")) return true;
    return inst.drip.queue.length > 0 && (!!inst.questHistoryError || this.enrollCooldown(inst) > 0);
  }

  async pauseActiveQueues() {
    return this.forEachAccount(async account => {
      const inst = this.runtime(account.id);
      if (inst.drip.paused || !this.isQueueActive(inst)) return { ok: true, skipped: true };
      return this.pauseQueue(account.id);
    });
  }

  async resumeAllQueues() {
    return this.forEachAccount(async account => {
      const inst = this.runtime(account.id);
      if (!inst.drip.paused) return { ok: true, skipped: true };
      return this.resumeQueue(account.id);
    });
  }

  async enqueueQuest(id, questId) {
    const accountGate = this.requireAccountReady(id);
    if (accountGate) return accountGate;
    const inst = this.runtime(id);
    if (!inst.cdp || !inst.cdp.connected) return { ok: false, error: "chưa kết nối" };

    const quest = inst.lastState?.quests?.find(q => q.id === questId);
    if (quest?.queueable === false || quest?.supported === false) {
      return { ok: false, reason: 'not-queueable', error: 'Nhiệm vụ này yêu cầu hoàn thành thủ công trực tiếp trên Discord.' };
    }
    if (quest?.outOfRegion) {
      return { ok: false, reason: 'out-of-region', error: quest.vpnNote || 'Nhiệm vụ này không khả dụng ở khu vực IP hiện tại.' };
    }

    const drip = inst.drip;
    drip.excluded?.delete(questId);
    drip.revision = (drip.revision || 0) + 1;

    if (!inst.trafficHold && !inst.requestNote) drip.paused = false;

    if (!drip.queue.includes(questId)) {
      this.questRetryBudget?.reset(id, [questId]);
      drip.queue.push(questId);
      if (inst.webhookSessionEndedAt || !inst.webhookSessionStartedAt) {
        inst.webhookSessionStartedAt = Date.now();
        inst.webhookSessionEndedAt = null;
      }
    }

    if (!drip.pending.includes(questId)) drip.pending.push(questId);

    const name = this.questName(inst, questId);
    const position = drip.queue.indexOf(questId) + 1;
    this.startDripTimer(inst);
    this.log(inst, "Đã xếp hàng " + name + " (vị trí thứ " + position + " trong hàng đợi).");
    this.emit("instance:drip", { id: inst.id, queued: drip.queue.length, paused: drip.paused, pending: drip.pending });

    const wait = this.enrollCooldown(inst);
    return { ok: true, name, queued: true, position, waitMs: wait };
  }

  async dequeueQuest(id, questId) {
    const inst = this.runtime(id);
    const drip = inst.drip;
    const name = this.questName(inst, questId);

    const wasQueued = drip.queue.includes(questId);
    const wasCurrent = drip.currentQuestId === questId;
    this.forgetQueueQuests(inst, [questId]);
    drip.queue = drip.queue.filter(q => q !== questId);
    drip.pending = drip.pending.filter(q => q !== questId);

    let stopped = false;
    let stopFailed = false;
    const cdp = inst.cdp, lifecycle = inst.lifecycle;
    if (inst.cdp && inst.cdp.connected) {
      try {
        const res = (await inst.cdp.evaluate(S.stopOneSnippet(questId, inst.sessionUserId || inst.lastState?.user?.id))) || {};
        stopped = !!res.stopped;
        stopFailed = !res.ok;
      } catch {
        stopFailed = true;
      }
    }

    if (inst.cdp !== cdp || inst.lifecycle !== lifecycle) return { ok: false, error: "Discord đã thay đổi trong lúc gỡ nhiệm vụ. Hãy kiểm tra trạng thái trước khi thử lại." };
    if (stopFailed) this.log(inst, "⚠ Đã gỡ nhiệm vụ khỏi hàng đợi cục bộ; không thể xác nhận việc dừng tiến trình. Hãy kiểm tra Discord.");
    if (!wasQueued && !wasCurrent && !stopped) return { ok: false, error: "Nhiệm vụ đó chưa nằm trong hàng đợi." };
    this.log(inst, "Đã gỡ " + name + " khỏi hàng đợi" + (stopped ? " và dừng chạy" : "") + ".");
    this.emit("instance:drip", { id: inst.id, queued: drip.queue.length, paused: drip.paused, pending: drip.pending });

    if (!drip.queue.length) this.stopDrip(inst, null);
    return stopFailed ? { ok: false, error: "Đã gỡ cục bộ, nhưng không thể xác nhận việc dừng tiến trình. Hãy kiểm tra Discord." } : { ok: true, name, stopped };
  }

  questExcluded(inst, id) {
    return !!inst.drip.excluded?.has(id);
  }

  emitQuestQueue(inst, failedQuests, reason) {
    const { drip } = inst;
    const payload = { id: inst.id, queued: drip.queue.length, paused: drip.paused };
    if (failedQuests.length) {
      const failed = new Set(failedQuests.map(quest => quest.id));
      const queueContinues = !drip.paused && !inst.trafficHold && !inst.requestNote && drip.queue.some(id => !failed.has(id));
      const after = this.questFailureSequence || 0;
      this.questFailureSequence = after + failedQuests.length;
      payload.questFailures = failedQuests.map((quest, index) => ({
        id: after + index + 1,
        questId: quest.id,
        name: quest.name || this.questName(inst, quest.id),
        reason,
        queueContinues,
      }));
    }
    this.emit('instance:drip', payload);
  }

  skipQueuedQuest(inst, quest, explanation, reason) {
    const drip = inst.drip;
    const removed = removeQuestPicks(drip, [quest.id]);
    this.forgetQueueQuests(inst, [quest.id]);
    this.log(inst, '⚠ Đã bỏ qua ' + (quest.name || this.questName(inst, quest.id)) + ' ' + explanation + '.' +
      (drip.queue.length ? ' Phần còn lại của hàng đợi sẽ tiếp tục.' : ''));
    this.emitQuestQueue(inst, removed ? [quest] : [], reason);
  }

  async handleQuestRetryFailure(inst, quest, budget) {
    if (budget.exhausted) {
      this.skipQueuedQuest(inst, quest, 'sau 3 lần thử không có tiến độ xác nhận', 'no-progress');
      return;
    }
    await this.holdDiscordRequests(inst, { failure: budget.error });
  }

  async handleQuestWorkerUnavailable(inst, quest, result) {
    if (!result.canSkipWorker) {
      await this.holdDiscordRequests(inst, { failure: result.error });
      return;
    }
    this.skipQueuedQuest(inst, quest, 'vì không thể khởi chạy tiến trình Activity', 'worker-unavailable');
    this.automaticReports?.capture(inst, 'Quest skipped. The Activity worker could not start.', 'quest-queue');
  }

  async checkRunningQuestForStall(inst, active, now, current) {
    const drip = inst.drip;
    const tracked = inst.questDiagnostics?.current;
    const quest = active.find(entry => entry.id === drip.currentQuestId && entry.status === 'running');
    if (!quest || quest.id !== tracked?.id || tracked.done || typeof quest.confirmedProgress !== 'string' ||
        !inst.sessionUserId || drip.paused || inst.trafficHold || inst.requestNote || inst.rateLimitedUntil > now) {
      drip.stallObservation = null;
      return;
    }

    const previous = drip.stallObservation;
    const revision = drip.revision || 0;
    if (!previous || previous.quest !== tracked || previous.cdp !== inst.cdp || previous.revision !== revision ||
        previous.progress !== quest.confirmedProgress || now < previous.lastSeenAt || now - previous.lastSeenAt > 2 * DRIP_POLL_INTERVAL) {
      drip.stallObservation = { quest: tracked, cdp: inst.cdp, revision, progress: quest.confirmedProgress, since: now, lastSeenAt: now };
      return;
    }
    previous.lastSeenAt = now;
    if (previous.stopRequested || now - previous.since < QUEST_PROGRESS_TIMEOUT) return;
    previous.stopRequested = true;

    let result;
    try { result = await inst.cdp.evaluate(S.stopOneSnippet(quest.id, inst.sessionUserId, previous.progress)); }
    catch { /* A later worker read will reconcile whether it stopped. */ }
    if (!current() || drip.paused || inst.trafficHold || inst.requestNote) return;
    if (result?.changed) {
      drip.stallObservation = null;
      return;
    }
    if (!result?.ok) {
      this.log(inst, '⚠ Không thể xác nhận dừng nhiệm vụ bị kẹt. Đang chờ tiến trình hiện tại trước khi chạy nhiệm vụ khác.');
      return;
    }

    this.skipQueuedQuest(inst, quest, 'sau 3 phút không có tiến độ xác nhận', 'no-progress');
    drip.stallObservation = null;
  }

  forgetQueueQuests(inst, ids) {
    const drip = inst.drip;
    if (!drip.excluded) drip.excluded = new Set();
    for (const id of ids.filter(Boolean)) drip.excluded.add(id);
    if (inst.questDiagnostics?.current && drip.excluded.has(inst.questDiagnostics.current.id)) {
      inst.questDiagnostics.event('selection-cleared');
      inst.questDiagnostics.current.done = true;
    }
    if (this.questExcluded(inst, drip.currentQuestId)) drip.currentQuestId = null;

    drip.revision = (drip.revision || 0) + 1;
  }

  questDiagnostics(inst) {
    if (!inst.questDiagnostics) inst.questDiagnostics = new QuestDiagnostics(text => this.log(inst, text));
    return inst.questDiagnostics;
  }

  questName(inst, questId) {
    const quests = (inst.lastState && inst.lastState.quests) || [];
    const found = quests.find(q => q.id === questId);
    return (found && found.name) || "nhiệm vụ";
  }

  checkQuestHistory(inst, immediate = false) {
    const ready = this.questRetryBudget?.retryRead(immediate) !== false;
    const previous = inst.questHistoryError || null;
    const cause = this.questRetryBudget?.readError || 'lỗi đọc tệp';
    const note = ready ? null : `Nexus Utility không thể đọc lịch sử nhiệm vụ đã lưu (${cause}). Hàng đợi của bạn vẫn được giữ. Nexus Utility sẽ kiểm tra lại.`;
    if (previous === note) return ready;

    inst.questHistoryError = note;
    if (note) {
      this.log(inst, '⚠ ' + note);
      if (!previous) this.automaticReports?.capture(inst, 'Quest queue is waiting. ' + note, 'quest-queue');
    } else {
      this.log(inst, '✅ Đã có thể đọc lại lịch sử nhiệm vụ đã lưu.');
    }
    this.emit('instance:drip', { id: inst.id, queued: inst.drip.queue.length, paused: inst.drip.paused, questHistoryError: note });
    return ready;
  }

  resumeRecoveredQueue(inst) {
    const { drip } = inst;
    if (inst.status === "ready" && !inst.reconnecting && inst.cdp?.connected && inst.localAccess?.active &&
        !drip.paused && !drip.awaitingRecoveryState && !inst.trafficHold && !inst.requestNote &&
        (drip.queue.length || drip.currentQuestId)) {
      this.startDripTimer(inst);
    }
  }

  startDripTimer(inst) {
    if (inst.supportOnly || inst.reconnecting || inst.drip.awaitingRecoveryState) return;
    if (inst.drip.timer) return;
    this.dripTick(inst).catch(() => {});
    inst.drip.timer = setInterval(() => {
      this.dripTick(inst).catch(() => {});
    }, DRIP_POLL_INTERVAL);
  }

  effectiveNextEnrollAt(inst) {
    if (!inst) return 0;
    return Math.max(
      inst.drip?.nextEnrollAt || 0,
      this.questRetryBudget?.enrollmentUntil(inst.id, DRIP_MIN_INTERVAL) || 0,
      inst.questEnrollmentBlockedUntil || 0
    );
  }

  enrollCooldown(inst) {
    const now = Date.now();
    const limited = inst.rateLimitedUntil ? inst.rateLimitedUntil - now : 0;
    const spacing = Math.max(inst.drip?.nextEnrollAt || 0, this.questRetryBudget?.enrollmentUntil(inst.id, DRIP_MIN_INTERVAL) || 0) - now;
    return Math.max(0, limited, spacing, (inst.questEnrollmentBlockedUntil || 0) - now);
  }

  updateQuestEnrollmentLimit(inst, value) {

    if (!Number.isSafeInteger(value) || value < 0 || value > 8640000000000000) return;
    const until = value > Date.now() ? value : 0;
    if ((inst.questEnrollmentBlockedUntil || 0) === until) return;
    inst.questEnrollmentBlockedUntil = until;
    this.log(inst, until ? '⚠ Giới hạn nhiệm vụ hằng ngày của Discord: tạm dừng đăng ký mới cho đến ' +
      new Date(until).toISOString() + '. Hàng đợi vẫn được giữ; phần thưởng đã hoàn thành vẫn có thể nhận.'
      : '✅ Đã hết giới hạn nhiệm vụ hằng ngày của Discord. Lịch trình hàng đợi trở lại bình thường.');
  }

  stopDrip(inst, reason, { clearQueue = false } = {}) {
    if (!inst.drip) return;
    if (clearQueue) {
      this.forgetQueueQuests(inst, [...inst.drip.queue, inst.drip.currentQuestId,
        ...((inst.lastState?.questify?.active || []).map(q => q.id))]);
      inst.drip.queue = [];
      inst.drip.currentQuestId = null;
      if (inst.currentRunningQuest) {
        const qid = inst.currentRunningQuest.id;
        inst.currentRunningQuest = null;
        this.emit("quests:progress", {
          id: inst.id,
          questId: qid,
          running: false,
          progressPct: 0
        });
      }
    }
    const wasRunning = inst.drip.queue.length > 0;

    if (!inst.drip.queue.length && inst.drip.timer) {
      clearInterval(inst.drip.timer);
      inst.drip.timer = null;
    }
    if (!wasRunning && !clearQueue) return;
    inst.drip.pending = inst.drip.queue.slice();
    if (reason) this.log(inst, "Đã dừng tự động xếp hàng: " + reason);
    this.emit("instance:drip", { id: inst.id, queued: inst.drip.queue.length, paused: !!inst.drip.paused });
  }

  async claim(id) {
    const accountGate = this.requireAccountReady(id);
    if (accountGate) return accountGate;
    const inst = this.runtime(id);
    if (!inst.cdp || !inst.cdp.connected) return { ok: false, error: "chưa kết nối" };
    try {

      const res = (await inst.cdp.evaluate(S.JS_OPEN_CLAIMS)) || {};
      const toClaim = res.toClaim || [];
      inst.waitingForClaim = toClaim.length > 0;

      inst.claimWindowSeen = false;
      let filtered = null;
      if (toClaim.length) {
        await inst.cdp.evaluate(S.removeCaptchaModalSnippet()).catch(() => {});
        try {
          filtered = await inst.cdp.evaluate(S.JS_FILTER_CLAIMS(toClaim));
        } catch (err) {
          this.log(inst, "⚠ Không thể ẩn các nhiệm vụ khác: " + err.message);
        }

        if ((await this.showWindow(inst)) === false) {
          inst.waitingForClaim = false;
          try {
            await inst.cdp.evaluate(S.JS_CLEAR_CLAIM_FILTER);
            await inst.cdp.evaluate(S.removeCaptchaModalSnippet());
          } catch {
            /* the page may be gone with the window */
          }
          this.emit("instance:claim-done", { id, aborted: true, reason: "ứng dụng chưa có cửa sổ" });
          return { ok: false, error: "Ứng dụng chưa có cửa sổ — vui lòng đợi một lát rồi thử lại." };
        }
      }
      this.log(
        inst,
        toClaim.length
          ? "Đang hiển thị " + toClaim.length + " nhiệm vụ đã hoàn thành để nhận thưởng: " + (res.names || []).join(", ") +
            (filtered ? " (đã ẩn " + filtered.hidden + " mục khác)" : "") +
            ". Hãy nhận thưởng trong cửa sổ (Discord yêu cầu captcha); cửa sổ sẽ tự thu nhỏ khi nhận xong."
          : "Không có phần thưởng nào cần nhận."
      );
      this.emit("instance:claim", { id, ok: true, toClaim, names: res.names || [] });

      if (!toClaim.length) this.emit("instance:claim-done", { id, silent: true });
      return { ok: true, toClaim, names: res.names || [] };
    } catch (err) {
      this.log(inst, "❌ Luồng nhận thưởng thất bại: " + err.message);
      return { ok: false, error: err.message };
    }
  }

  async stop(id, { preserveQueue = false, expectedPid = null, onlyIfUnattended = false } = {}) {
    const inst = this.runtime(id);
    const stoppingProc = inst.proc, stoppingOwned = inst.owned;
    const stoppingAccount = this.store.getAccount(id), stoppingExe = inst.exe;
    const stoppingPort = inst.port, stoppingProfile = stoppingAccount?.profileDir;
    const processEvidence = inst.recoveryProcess;
    inst.recoveryProcess = null;
    inst.lifecycle = (inst.lifecycle || 0) + 1;
    const stopGeneration = inst.lifecycle;
    if (!expectedPid) {
      inst.recoveryOperation = null;
      inst.reconnecting = false;
    }
    inst.supportVerification = false;
    inst.pollBusy = null;
    inst.recoveryQueueKept = preserveQueue;
    inst.exitedPrivateClient = null;
    this.abortClaim(inst, "tài khoản đã dừng");
    if (preserveQueue) {
      if (inst.drip.timer) clearInterval(inst.drip.timer);
      inst.drip.timer = null;
    } else {
      if (inst.drip) inst.drip.awaitingRecoveryState = false;
      inst.quest403Streak?.clear?.();
      if (inst.enroll403Streak && inst.enroll403Streak !== inst.quest403Streak) inst.enroll403Streak.clear?.();
      inst.balance403Warned = false;
      this.stopDrip(inst, "đã dừng phiên", { clearQueue: true });
      if (inst.drip) inst.drip.currentQuestId = null;
    }
    this.stopPolling(inst);

    this.clearSessionWatch(inst);
    this.stopHideHold(inst);
    if (inst.cdp) {
      inst.cdp.close();
      inst.cdp = null;
    }

    const pids = new Set();
    let killFailed = false;
    try {

      if (isValidPort(inst.port)) {
        const listener = this.platform === 'linux' ? require('./linuxProcess').inspectListener(inst.port) : null;
        if (listener && !['owned', 'missing'].includes(listener.status)) throw Error('Listener ownership is ambiguous');
        const owner = listener ? listener.pid : await findPidByPort(inst.port);
        if (expectedPid && !owner && ['win32', 'linux'].includes(this.platform || process.platform) && processEvidence?.pid === expectedPid) {

          const proof = processEvidence, generation = inst.lifecycle;
          const current = () => this.store.getAccount(id) === proof.account && proof.account.port === proof.port &&
            proof.account.profileDir === proof.profileDir && inst.exe === proof.exe && inst.proc === proof.recorded &&
            inst.owned && !proof.recorded.adopted && inst.lifecycle === generation && proof.lifecycle + 1 === generation &&
            Date.now() >= proof.at && Date.now() - proof.at <= 20000;
          const checked = current() ? (this.platform === 'linux' ? require('./linuxProcess').readPrivateProcess(proof) : await readPrivateProcess(proof)) : null;
          if (inst.lifecycle !== generation || inst.proc !== proof.recorded || this.store.getAccount(id) !== proof.account) return { ok: false, error: 'Tài khoản đã thay đổi trong lúc xác minh tiến trình.' };
          if (current() && checked?.matched && checked.creationTime === proof.creationTime) pids.add(expectedPid);
          else { killFailed = true; this.log(inst, '⚠ Từ chối dừng khôi phục: danh tính hoặc thời gian tạo tiến trình đã thay đổi.'); }
        }
        else if (expectedPid && owner !== expectedPid) killFailed = true;
        else if (owner) pids.add(owner);
      }
    } catch {
      if (expectedPid) killFailed = true;
      /* the port may already be free */
    }

    if (!expectedPid && !pids.size && inst.proc && inst.proc.pid) pids.add(inst.proc.pid);

    if (inst.lifecycle !== stopGeneration) return { ok: false, error: 'Tài khoản đã thay đổi trong lúc dừng.' };
    if (onlyIfUnattended && this.windowWanted(inst)) {
      this.log(inst, '⚠ Hoãn dừng khôi phục: cửa sổ Discord đã được mở trong lúc xác minh.');
      return { ok: false, error: 'Cửa sổ Discord của tài khoản này đang được sử dụng.' };
    }

    inst.proc = null;
    if (pids.size) {
      this.setStatus(inst, "stopping");
      this.log(inst, "Đang dừng phiên (PID " + [...pids].join(", ") + ")...");
      for (const pid of pids) {
        if (this.platform === 'linux') {
          const account = this.store.getAccount(inst.id);
          if (!account || !await require('./linuxProcess').stopOwned(pid, { exe: this.exeFor(inst), profileDir: inst.profileDir || account.profileDir, port: inst.port,
            ...(processEvidence?.pid === pid ? { startTime: processEvidence.creationTime } : {}) })) killFailed = true;
          continue;
        }
        await new Promise(resolve => {
          execFile("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, timeout: 10000 }, err => {
            if (err) killFailed = true;
            resolve();
          });
        });
      }
    }
    if (inst.lifecycle !== stopGeneration) return { ok: false, error: 'Tài khoản đã thay đổi trong lúc dừng.' };
    if (this.platform === 'win32' && killFailed && inst.privateClient && stoppingOwned && stoppingProc &&
        !stoppingProc.adopted && stoppingAccount && typeof stoppingExe === 'string') {
      const current = () => inst.lifecycle === stopGeneration && inst.proc === null &&
        this.store.getAccount(id) === stoppingAccount && stoppingAccount.port === stoppingPort &&
        stoppingAccount.profileDir === stoppingProfile && inst.exe === stoppingExe && inst.port === stoppingPort;
      if (!current()) return { ok: false, error: 'Tài khoản đã thay đổi trong lúc kiểm tra tắt.' };

      const vacant = await vacantPrivateSlot(stoppingExe, stoppingPort);
      if (!current()) return { ok: false, error: 'Tài khoản đã thay đổi trong lúc kiểm tra tắt.' };
      if (vacant) {
        killFailed = false;
        this.log(inst, 'Discord riêng đã đóng; đã xác minh cổng và tiến trình đều trống.');
      }
    }
    inst.proc = null;
    inst.owned = false;
    inst.waitingForClaim = false;
    if (killFailed) {

      inst.proc = stoppingProc;
      inst.owned = stoppingOwned;
      this.setStatus(inst, 'error', 'Không thể dừng ứng dụng Discord riêng này một cách an toàn. Hãy đóng cửa sổ của nó rồi thử lại.');
      this.log(inst, '❌ Không thể xác minh việc tắt Discord riêng.');
    } else {
      this.setStatus(inst, "offline");
      this.log(inst, "Đã dừng.");
    }
    return { ok: !killFailed };
  }

  exeFor(inst) {
    if (inst.exe) return inst.exe;
    const account = this.store.getAccount(inst.id);
      const resolved = account ? resolveDiscord() : null;
    inst.exe = resolved ? resolved.exe : null;
    return inst.exe;
  }

  async resolvePid(inst) {
    const account = this.store.getAccount(inst.id);
    if (account && isValidPort(account.port)) {
      try {
        const pid = await findPidByPort(account.port);
        if (pid) {
          if (!inst.proc || inst.proc.pid !== pid) {
            inst.proc = { pid, adopted: !inst.owned };
            this.log(inst, "Tiến trình cửa sổ Discord là PID " + pid + " (cổng " + account.port + ").");
          }
          return pid;
        }
      } catch (err) {
        this.log(inst, "⚠ Không thể xác định tiến trình Discord: " + err.message);
      }
    }

    return inst.proc && inst.proc.pid ? inst.proc.pid : null;
  }

  async tagWindow(inst) {
    try {
      const pid = await this.resolvePid(inst);
      if (!pid) return;

      const account = this.store.getAccount(inst.id);
      const user = inst.lastState && inst.lastState.user;
      const name = (user && (user.username || user.globalName)) || (account && account.label) || inst.id;
      const label = String(name).replace(/[^\w .-]/g, "");
      const title = "Quests - " + label;

      try {
        await inst.cdp.evaluate(S.JS_PIN_TITLE(title));
        await sleep(300);
      } catch {
        /* renderer not up yet; the native title below still applies */
      }
      await setWindowTag(pid, `Nexus Utility - ${label}`, getQuestIconPath(this.platform), title, { exePath: this.exeFor(inst) });
    } catch {
      /* cosmetic only */
    }
  }

  stopHideHold(inst) {
    if (!inst.holdProc) return;
    try {
      inst.holdProc.kill();
    } catch {
      /* already gone */
    }
    inst.holdProc = null;
  }

  async showWindow(idOrInst, { isCaptcha = false } = {}) {
    const inst = typeof idOrInst === "string" ? this.runtime(idOrInst) : idOrInst;
    this.stopHideHold(inst);
    const pid = await this.resolvePid(inst);
    if (!pid) {
      inst.hidden = true;
      this.log(inst, "⚠ Chưa có tiến trình Discord nào để hiển thị.");
      this.emit("instance:win", { id: inst.id, visible: false });
      return false;
    }

    await this.tagWindow(inst);

    if (inst.cdp && inst.cdp.connected) {
      try { await inst.cdp.evaluate(S.JS_QUIET_NOTIFICATIONS); }
      catch { /* Cosmetic only; never hide a required verification window. */ }
      try {
        await inst.cdp.evaluate(S.JS_SHOW_WINDOW);
      } catch {
        /* the Win32 restore below still covers the ordinary case */
      }
      if (isCaptcha) {
        try { await inst.cdp.evaluate(S.isolateCaptchaModalSnippet()); } catch {}
      }
    }

    const options = { exePath: this.exeFor(inst) };
    const restored = await showAndFocusWindow(pid, options);
    if (isCaptcha && process.platform === 'win32') {
      await showCaptchaMiniModal(pid, { ...options, width: 450, height: 580 });
    }

    if (!(restored?.exists ?? await windowExists(pid, options))) {
      inst.hidden = true;
      this.log(inst, "⚠ Chưa có cửa sổ ứng dụng nào để hiển thị (PID " + pid + ") — ứng dụng vẫn đang khởi chạy hoặc đã đóng.");
      this.emit("instance:win", { id: inst.id, visible: false });
      return false;
    }
    if (!(restored?.visible ?? await isWindowVisible(pid, options))) {
      inst.hidden = true;
      this.log(inst, "⚠ Cửa sổ Discord tồn tại nhưng Windows không hiển thị (PID " + pid + "). Hãy kiểm tra thanh tác vụ hoặc màn hình trước khi thử lại.");
      this.emit("instance:win", { id: inst.id, visible: false });
      return false;
    }
    inst.hidden = false;
    this.log(inst, "Đã hiển thị cửa sổ (PID " + pid + ").");
    this.emit("instance:win", { id: inst.id, visible: true });
    return true;
  }

  async hideWindow(idOrInst, { waitForWindow = false, onlyIfUnwanted = false } = {}) {
    const inst = typeof idOrInst === "string" ? this.runtime(idOrInst) : idOrInst;
    const pid = await this.resolvePid(inst);
    if (!pid) return;
    const wanted = onlyIfUnwanted && this.windowWanted(inst);
    if (wanted) {
      this.log(inst, "Hoãn tự động ẩn: cửa sổ đang được sử dụng (" + wanted + ").");
      return;
    }

    if (inst.waitingForClaim) {
      inst.waitingForClaim = false;
      try {
        await inst.cdp.evaluate(S.JS_CLEAR_CLAIM_FILTER);
      } catch {
        /* renderer went away; the filter dies with it */
      }
    }

    if (inst.shownPage) {
      inst.shownPage = null;
      inst.pageWindowSeen = false;
      await this.restoreChrome(inst);
    }

    if (waitForWindow) await hideWindowWhenReady(pid, 15000, 10000, { exePath: this.exeFor(inst) });
    else await hideWindow(pid, { exePath: this.exeFor(inst) });
    inst.hidden = true;

    this.log(inst, "Đã ẩn cửa sổ (PID " + pid + ").");
    this.emit("instance:win", { id: inst.id, visible: false });
  }

  getSnapshot(id) {
    const inst = this.instances.get(id);
    if (!inst) return null;
    return {
      id: inst.id,
      status: inst.status,
      statusDetail: inst.statusDetail,
      connected: !!(inst.cdp && inst.cdp.connected && !inst.reconnecting && inst.status !== "error"),
      recoverable: (!!inst.recoveryQueueKept && inst.status === "error") || canRestartSignIn(inst),

      user: (inst.lastState && inst.lastState.user) || inst.identity || null,
      lastState: inst.lastState,
      lastStateAt: inst.lastPollAt || null,
      queued: (inst.drip && inst.drip.queue.length) || 0,
      paused: !!(inst.drip && inst.drip.paused),
      dailyEnrollCount: this.getDailyEnrollCount(inst),
      dailyEnrollLimit: this.getDailyEnrollLimit(id),
      requestNote: inst.requestNote || null,
      requestPauseKind: inst.requestPauseKind || null,
      questHistoryError: inst.questHistoryError || null,
      pending: (inst.drip && inst.drip.pending) || [],
      rateLimitedUntil: inst.rateLimitedUntil || null,

      nextEnrollAt: this.effectiveNextEnrollAt(inst),
      enrollIntervalMs: DRIP_MIN_INTERVAL,
      questEnrollmentBlockedUntil: inst.questEnrollmentBlockedUntil || 0,
      log: inst.log.slice(-150),
      hasProc: !!inst.proc,
      badgeProgress: this.badgeSnapshot(inst),
      localAccess: this.localAccessInfo(id),
      nitroPrice: (inst.nitroPreview?.result?.offers?.[0]?.orbs) || null,
    };
  }

  getSnapshots() {
    return this.store
      .getAccounts()
      .map(a => this.getSnapshot(a.id))
      .filter(Boolean);
  }

  dispose({ clientsAlreadyStopped = false } = {}) {
    this.disposing = true;
    this.automaticReports?.close();
    void this.webhookLogger?.close();
    for (const inst of this.instances.values()) {
      this.stopDrip(inst);
      this.stopPolling(inst);
      this.clearSessionWatch(inst);

      if (!clientsAlreadyStopped && inst.proc && inst.proc.pid && !inst.proc.adopted) {
        if (this.platform === 'linux') {
          const account = this.store.getAccount(inst.id);
          const linux = require('./linuxProcess');
          const pid = linux.findPidByPortSync(inst.port) || inst.proc.pid;
          if (account) linux.stopOwnedSync(pid, { exe: this.exeFor(inst), profileDir: inst.profileDir || account.profileDir, port: inst.port });
          if (inst.cdp) inst.cdp.close();
          continue;
        }

        try {
          execFileSync("taskkill", ["/pid", String(inst.proc.pid), "/T", "/F"], {
            windowsHide: true,
            stdio: "ignore",
            timeout: 5000,
          });
        } catch {
          /* already gone */
        }
      }
      if (inst.cdp) inst.cdp.close();
    }
  }
}

installNativeQuestController(InstanceManager, { snippets: S, sleep, enrollmentIntervalMs: DRIP_MIN_INTERVAL });

module.exports = { InstanceManager, getFreePort, DRIP_MIN_INTERVAL };
