"use strict";

const bridge = window.api;
const accountLogFilters = new Map();
window.getActiveOrbAccount = () => state.active;

const state = {
  accounts: [],
  settings: {},
  bootHardwareAcceleration: null,
  snapshots: new Map(),
  active: null,
  busy: new Set(),
  claiming: new Set(),

  openingPage: new Map(),
  reloadingQuests: new Set(),
  questReloadNextAt: new Map(),
  questFailureIds: new Map(),
  connectionRetries: new Set(),
  queueToggles: new Set(),
  updateRestarting: false,
  updateChecking: false,
  updateDownloading: false,
  updateErrorDismissedKey: null,
  lastUpdateStatus: null,
  upgradeWelcomeShown: false,
  mainView: 'quests',
  questSection: 'quests',
  badgesCollapsed: true,
  viewIdentities:new Map(),
  nitroBuying: new Set(),
  nitroConfirming: new Set(),
  questSearch: '',
  questFilter: 'all',
  nitroQuotes: new Map(),
};

const ui = new Map();
const accountQuestsCache = new Map();

function esc(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function toast(text, kind = "") {
  const box = document.getElementById("toasts");
  const el = document.createElement("div");
  el.className = "toast " + kind;
  el.textContent = text;
  box.appendChild(el);
  setTimeout(() => el.remove(), 4500);
}

const featureNotices = new window.OneTimeNotices({
  definitions: [{
    id: "profile-picker-introduction-v1",
    anchor: "#main .openshop",
    placement: "left",
    title: "Trình chọn hồ sơ",
    description: "Nhấn vào đây để tùy chỉnh hồ sơ và lưu các thiết lập sẵn.",
  }],
  read: () => bridge.invoke("notices:list"),
  dismiss: id => bridge.invoke("notices:dismiss", id),
  onError: message => toast(message, "error"),
});

function fmtTime(ts) {
  if (!ts) return null;
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function statusInfo(id) {
  const snap = state.snapshots.get(id);
  const status = snap ? snap.status : "offline";
  const labels = {
    offline: "Ngoại tuyến",
    starting: "Đang khởi động…",
    connecting: "Đang kết nối…",
    needsLogin: "Cần đăng nhập",

    loading: "Đang tải…",
    ready: "Sẵn sàng",
    stopped: "Đã dừng",
    stopping: "Đang dừng…",
    blocked: "Kiểm tra tài khoản",
    support: "Cửa sổ hỗ trợ",
    error: "Lỗi",
  };
  return {
    status,
    label: labels[status] || status,
    detail: snap ? snap.statusDetail : null,
    connected: snap ? snap.connected : false,
    recoverable: !!(snap && snap.recoverable),
    user:
      (snap && snap.lastState && snap.lastState.user) ||
      (snap && snap.user) ||
      storedIdentity(id) ||
      null,
  };
}

function localAccessState(id) {
  return { active: true, status: "active", expiresAt: null, trialDays: null, developmentGrant: false };
}

const waitingForPayment = new Set();

function fmtDate(ts) {
  if (!ts) return "";
  return new Date(ts).toLocaleDateString("vi-VN", { day: "numeric", month: "long", year: "numeric" });
}

async function openShop(id, section = 'home') {
  return showClientPage(id, {
    channel: "shop:open",
    args: section === 'orbs' ? ['orbs'] : [],
    label: "shop",
    done: section === 'orbs' ? "Cửa hàng dành riêng cho Orbs của Discord đang mở. Hãy đóng cửa sổ khi bạn hoàn tất." : "Cửa hàng Discord đang mở. Hãy đóng cửa sổ khi bạn hoàn tất.",
    failed: "Không thể mở cửa hàng",
  });
}

async function showQuests(id) {
  return showClientPage(id, {
    channel: "quests:show",
    label: "quests",
    done: "Danh sách nhiệm vụ Discord đang mở. Hãy đóng cửa sổ khi bạn hoàn tất.",
    failed: "Không thể mở danh sách nhiệm vụ",
  });
}

function updateQuestReload(id, refs = ui.get(id)) {
  if (!refs?.btnReloadQuests) return;
  const info = statusInfo(id), snap = state.snapshots.get(id);
  const busy = state.reloadingQuests.has(id);
  const wait = Math.max(0, Math.ceil(((state.questReloadNextAt.get(id) || 0) - Date.now()) / 1000));
  refs.btnReloadQuests.disabled = info.status !== "ready" || !info.connected || busy || wait > 0 || !!snap?.requestNote;
  refs.btnReloadQuests.querySelector('span').textContent = busy ? "Đang làm mới…" : wait ? "Làm mới (" + wait + "s)" : "Làm mới";
}

async function reloadQuests(id) {
  if (state.reloadingQuests.has(id)) return;
  state.reloadingQuests.add(id);
  updateQuestReload(id);
  try {
    const result = await bridge.invoke("quests:reload", id);
    if (result?.retryAt) state.questReloadNextAt.set(id, result.retryAt);
    toast(result?.ok ? "Đã làm mới danh sách nhiệm vụ" : result?.error || "Không thể làm mới nhiệm vụ", result?.ok ? "" : "err");
  } catch { toast("Không thể xác minh việc làm mới nhiệm vụ. Vui lòng đợi trước khi thử lại.", "err"); }
  finally { state.reloadingQuests.delete(id); updateQuestReload(id); }
}

async function showClientPage(id, { channel, label, done, failed, args = [] }) {
  if (state.openingPage.has(id)) return;
  state.openingPage.set(id, label);
  updateDynamic(id);
  let res;
  try {
    res = await bridge.invoke(channel, id, ...args);
  } finally {
    state.openingPage.delete(id);
    updateDynamic(id);
  }
  if (handleDiscordGateIpcResult(res, id, label === "shop" ? "Cửa hàng Discord" : "Nhiệm vụ Discord", () => showClientPage(id, { channel, label, done, failed, args }))) return;
  if (res && res.ok) {
    toast(done);
  } else {
    toast((res && res.error) || failed, "err");
  }
}

let inviteDialogRequest = 0;

const numberFormat = (() => {
  try {
    const fmt = new Intl.NumberFormat(undefined, { useGrouping: "always" });
    if (fmt.format(1000).length > 4) return fmt;
  } catch {
    /* older engine: no "always" */
  }
  return null;
})();

function fmtNum(n) {
  const value = Number(n) || 0;
  if (numberFormat) return numberFormat.format(value);

  const sep = Number(12345).toLocaleString().replace(/[\d]/g, "") || ",";
  return Number(value).toLocaleString().replace(/^(-?\d)(\d{3})$/, "$1" + sep + "$2");
}

const DAYS_PER_NITRO_BLOCK = 3;
const accountNitroPrices = new Map();

function threeDayNitroOffer(offers) {
  return Array.isArray(offers) ? offers.find(o => o && /^(?:3[-\s]*day\s+nitro\s+credit|3\s*günlük\s+nitro\s+kredisi)$/i.test(o.name) && Number.isSafeInteger(o.orbs) && o.orbs > 0) || null : null;
}

function nitroFromOrbs(orbs, offer) {
  if (!offer || !Number.isSafeInteger(offer.orbs) || offer.orbs <= 0 || !Number.isSafeInteger(orbs) || orbs < 0) return null;
  const blocks = Math.floor(orbs / offer.orbs);
  return {
    blocks,
    days: blocks * DAYS_PER_NITRO_BLOCK,
    toNext: offer.orbs - (orbs % offer.orbs),
  };
}

function rememberNitroQuote(id, result) {
  const offer = result?.ok ? threeDayNitroOffer(result.offers) : null;
  if (offer) state.nitroQuotes.set(id, { offer, identity: statusInfo(id).user?.id, at: Date.now() });
  else state.nitroQuotes.delete(id);
  const refs = ui.get(id);
  if (refs) updateStats(id, refs, state.snapshots.get(id));
  return offer;
}

function nitroQuoteForAccount(id) {
  const quote = state.nitroQuotes.get(id), info = statusInfo(id);
  return quote && info.connected && info.status === 'ready' && quote.identity && quote.identity === info.user?.id ? quote : null;
}

function currentNitroOffer(id) {
  const quote = nitroQuoteForAccount(id);
  return quote && Date.now() - quote.at < 120000 ? quote.offer : null;
}

function nitroEstimateForAccount(id, orbs) {

  const quote = nitroQuoteForAccount(id);
  const estimate = nitroFromOrbs(orbs, quote?.offer);
  return estimate ? { ...estimate, stale: Date.now() - quote.at >= 120000 } : null;
}

function orbInfo(id) {
  const snap = state.snapshots.get(id);
  const orbs = snap && snap.lastState ? snap.lastState.orbs : null;
  if (!orbs) return null;
  return {
    known: typeof orbs.balance === "number",
    value: typeof orbs.balance === "number" ? orbs.balance : null,
    pending: orbs.pending || 0,
    source: orbs.source,
  };
}

function avatarUrl(user, animated = true) {
  if (user && user.avatar && typeof user.avatar === "string") {
    const isAnim = animated && user.avatar.startsWith("a_");
    return "https://cdn.discordapp.com/avatars/" + user.id + "/" + user.avatar + (isAnim ? ".gif" : ".png") + "?size=128";
  }
  return null;
}

function bannerUrlForUser(user) {
  if (user && user.banner && typeof user.banner === "string") {
    const ext = user.banner.startsWith("a_") ? ".gif" : ".png";
    return "https://cdn.discordapp.com/banners/" + user.id + "/" + user.banner + ext + "?size=600";
  }
  return null;
}

function accentColorForUser(user) {
  if (!user) return null;
  if (typeof user.bannerColor === "string" && /^#[0-9a-f]{6}$/i.test(user.bannerColor)) return user.bannerColor;
  if (Number.isInteger(user.accentColor) && user.accentColor >= 0) {
    return "#" + user.accentColor.toString(16).padStart(6, "0");
  }
  if (Number.isInteger(user.accent_color) && user.accent_color >= 0) {
    return "#" + user.accent_color.toString(16).padStart(6, "0");
  }
  return null;
}

window.orbAccountSummary = function (accountId) {
  const id = accountId || state.active;
  if (!id) return null;
  const info = statusInfo(id);
  const acc = state.accounts.find(a => a.id === id);
  const user = info?.user || null;
  const discordId = user?.id || acc?.discordId || "";
  return {
    id,
    discordId,
    label: acc?.label || user?.globalName || user?.username || "Tài khoản Discord",
    name: user?.globalName || user?.username || acc?.label || "Chưa đăng nhập",
    username: user?.username ? "@" + user.username : "",
    avatarUrl: avatarUrl(user, true),
    staticAvatarUrl: avatarUrl(user, false),
    bannerUrl: bannerUrlForUser(user),
    accentColor: accentColorForUser(user),
    status: info?.status || "offline",
  };
};

function paintAvatar(box, user) {
  if (!box) return;
  const img = box.querySelector("img");
  const initial = box.querySelector("span");
  const url = avatarUrl(user, true);
  const letter = ((user && (user.globalName || user.username)) || "?").slice(0, 1).toUpperCase();
  const key = url ? "img:" + url : "txt:" + letter;
  if (box.dataset.avatarKey === key) return;
  box.dataset.avatarKey = key;
  if (url) {
    if (img.src !== url) img.src = url;
    img.dataset.animUrl = url;
    img.dataset.staticUrl = avatarUrl(user, false) || url;
    if (img.style.display !== "") img.style.display = "";
    if (initial.style.display !== "none") initial.style.display = "none";
  } else {
    if (img.style.display !== "none") img.style.display = "none";
    delete img.dataset.animUrl;
    delete img.dataset.staticUrl;
    if (initial.textContent !== letter) initial.textContent = letter;
    if (initial.style.display !== "") initial.style.display = "";
  }
}

const TASK_LABELS = {
  PLAY_ON_DESKTOP: "Chơi trên máy tính",
  PLAY_ON_DESKTOP_V2: "Chơi trên máy tính",
  PLAY_ON_XBOX: "Chơi trên Xbox",
  PLAY_ON_PLAYSTATION: "Chơi trên PlayStation",
  PLAY_ACTIVITY: "Chơi hoạt động",
  WATCH_VIDEO: "Xem video",
  WATCH_VIDEO_ON_MOBILE: "Xem video (Mobile)",
  ACHIEVEMENT_IN_ACTIVITY: "Đạt thành tựu trong hoạt động",
};

function taskLabel(type) {
  if (!type) return "—";
  return TASK_LABELS[type] || type.toLowerCase().replace(/_/g, " ").replace(/^./, c => c.toUpperCase());
}

function fmtDuration(seconds) {
  const n = Number(seconds);
  if (!Number.isFinite(n)) return "—";
  const s = Math.max(0, Math.round(n));
  const m = Math.floor(s / 60);
  return m + ":" + String(s % 60).padStart(2, "0");
}

const DEFAULT_ENROLL_INTERVAL_MS = 120000;

function enrollCooldownMinutes(snap) {
  const ms = Number(snap?.enrollIntervalMs);
  const effectiveMs = Number.isFinite(ms) && ms > 0 ? ms : DEFAULT_ENROLL_INTERVAL_MS;
  return Math.max(1, Math.round(effectiveMs / 60000));
}

function fmtCountdownMmSs(remainingMs) {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return String(mins).padStart(2, "0") + ":" + String(secs).padStart(2, "0");
}

function enrollQueueState(snap) {
  if (!snap) return { paused: false, queued: 0, running: 0, nextEnrollAt: 0 };
  const active = (snap.lastState && snap.lastState.questify && snap.lastState.questify.active) || [];
  const running = active.filter(e => e.status === "running").length;
  const queued = snap.queued !== undefined
    ? (Number(snap.queued) || 0)
    : active.filter(e => e.status === "queued").length;
  return {
    paused: !!snap.paused,
    queued,
    running,
    nextEnrollAt: Number(snap.nextEnrollAt) || 0,
  };
}

function isEnrollCooldownActive(snap, now = Date.now()) {
  const qs = enrollQueueState(snap);
  return !qs.paused && qs.queued > 0 && qs.running === 0 && qs.nextEnrollAt > now;
}

let enrollCooldownTimer = null;
let enrollCooldownAccountId = null;

function stopEnrollCooldownTicker() {
  if (enrollCooldownTimer !== null) {
    clearInterval(enrollCooldownTimer);
    enrollCooldownTimer = null;
  }
  enrollCooldownAccountId = null;
}

function resolveDailyEnrollLimit(snap) {
  const raw = snap?.dailyEnrollLimit != null
    ? Number(snap.dailyEnrollLimit)
    : (state.settings?.dailyEnrollLimit != null ? Number(state.settings.dailyEnrollLimit) : 0);
  return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 0;
}

function safetyPillDisplay(snap, activeCountdown = false, countdownText = "") {
  const used = Number(snap?.dailyEnrollCount) || 0;
  const limit = resolveDailyEnrollLimit(snap);
  const mins = enrollCooldownMinutes(snap);
  const text = limit === 0
    ? (activeCountdown ? `Đã nhận: ${used} · chờ ${countdownText}` : `An toàn: Không giới hạn · nghỉ ${mins}p`)
    : (activeCountdown ? `An toàn: ${used}/${limit} · chờ ${countdownText}` : `An toàn: ${used}/${limit} · nghỉ ${mins}p`);
  const title = limit === 0
    ? `Không giới hạn số nhiệm vụ/ngày · giãn cách ${mins} phút`
    : `Chế độ an toàn: giới hạn nhận nhiệm vụ hàng ngày và khoảng nghỉ bảo vệ ${mins} phút`;
  return {
    text,
    title,
    warn: limit > 0 && used >= limit - 1 && used < limit,
    cap: limit > 0 && used >= limit,
  };
}

function renderEnrollCooldown(id, refs = ui.get(id), snap = state.snapshots.get(id), now = Date.now()) {
  if (!refs || id !== state.active) return;
  const activeCountdown = isEnrollCooldownActive(snap, now);
  const remainingMs = activeCountdown ? Math.max(0, Number(snap.nextEnrollAt) - now) : 0;
  const countdownText = activeCountdown ? fmtCountdownMmSs(remainingMs) : "";

  if (refs.safetyPill) {
    const pill = safetyPillDisplay(snap, activeCountdown, countdownText);
    if (refs.safetyPill.textContent !== pill.text) {
      refs.safetyPill.textContent = pill.text;
    }
    if (refs.safetyPill.title !== pill.title) {
      refs.safetyPill.title = pill.title;
    }
    refs.safetyPill.classList.toggle("warn", pill.warn);
    refs.safetyPill.classList.toggle("cap", pill.cap);
  }

  if (refs._rowMap && refs._rowMap.size) {
    for (const [questId, rowRefs] of refs._rowMap) {
      if (!rowRefs.dequeueBtn) continue;
      const baseText = `Trong hàng đợi (#${rowRefs.queuePlace})`;
      const nextBtnText = activeCountdown && questId === refs._nextUnenrolledQueuedId
        ? `${baseText} · ${countdownText}`
        : baseText;
      if (rowRefs.dequeueBtn.textContent !== nextBtnText) {
        rowRefs.dequeueBtn.textContent = nextBtnText;
      }
    }
  }
}

function syncEnrollCooldownTicker(id = state.active) {
  if (!id || id !== state.active) {
    stopEnrollCooldownTicker();
    return;
  }
  const refs = ui.get(id);
  const snap = state.snapshots.get(id);
  if (!refs || !snap) {
    stopEnrollCooldownTicker();
    return;
  }
  const now = Date.now();
  renderEnrollCooldown(id, refs, snap, now);
  if (!isEnrollCooldownActive(snap, now)) {
    stopEnrollCooldownTicker();
    return;
  }
  if (enrollCooldownTimer !== null && enrollCooldownAccountId === id) return;
  stopEnrollCooldownTicker();
  enrollCooldownAccountId = id;
  enrollCooldownTimer = setInterval(() => {
    if (state.active !== enrollCooldownAccountId) {
      stopEnrollCooldownTicker();
      return;
    }
    const curRefs = ui.get(enrollCooldownAccountId);
    const curSnap = state.snapshots.get(enrollCooldownAccountId);
    if (!curRefs || !curRefs.safetyPill?.isConnected || !curSnap) {
      stopEnrollCooldownTicker();
      return;
    }
    const tickNow = Date.now();
    const stillActive = isEnrollCooldownActive(curSnap, tickNow);
    if (document.hidden && stillActive) return;
    renderEnrollCooldown(enrollCooldownAccountId, curRefs, curSnap, tickNow);
    refreshBadge(enrollCooldownAccountId);
    if (!stillActive) {
      stopEnrollCooldownTicker();
    }
  }, 1000);
}

function rewardLabel(quest) {
  switch (quest.rewardType) {
    case 3:
      return "Trang trí";
    case 1:
      return "Trong trò chơi";
    default:
      return quest.rewardName ? "Phần thưởng" : "—";
  }
}

function labelOf(id) {
  return (state.accounts.find(a => a.id === id) || {}).label || "tài khoản";
}

function questTimeText(quest, entry, snapshot) {
  if (entry && entry.remainingSeconds != null && Number.isFinite(Number(entry.remainingSeconds))) {
    return fmtDuration(entry.remainingSeconds);
  }
  if (quest.taskType === "ACHIEVEMENT_IN_ACTIVITY") {
    const { pct, target } = questProgress(quest, snapshot);
    if (!target) return "—";
    const recorded = quest.completedAt || quest.claimedAt ? target : pct;
    const count = recorded == null ? String(target) : Math.min(recorded, target) + "/" + target;
    return count + " mục tiêu";
  }
  const target = quest.taskTarget;
  if (!target) return "—";
  if (quest.completedAt || quest.claimedAt) return fmtDuration(target);
  const progress = questProgress(quest, snapshot);
  if (progress.stale) return "Đang đồng bộ";
  if (progress.confirming) return "Đang xác minh";
  if (!entry || entry.status !== "running") return fmtDuration(target);
  return fmtDuration(target - (progress.pct || 0));
}

function storedIdentity(id) {
  const account = state.accounts.find(a => a.id === id);
  return (account && account.identity) || null;
}

function badgeText(id, info) {
  const snap = state.snapshots.get(id);
  const lastState = snap && snap.lastState;
  if (!lastState || info.status !== "ready") {
    if (info.status === "connecting") return info.label;
    if (info.status === "blocked") return "Kiểm tra tài khoản";
    return info.label + (info.detail ? " — " + info.detail : "");
  }

  const active = (lastState.questify && lastState.questify.active) || [];
  const quests = lastState.quests || [];

  if (snap.requestNote) {
    if (snap.requestPauseKind === 'rate-limit') {
      const remaining = (snap.rateLimitedUntil || 0) - Date.now();
      return remaining > 0 ? "Giới hạn tốc độ " + fmtDuration(remaining / 1000) : "Hết thời gian chờ — Tiếp tục";
    }
    return "Lỗi hàng đợi nhiệm vụ";
  }
  if (snap.queued && snap.questHistoryError) return "Lỗi hàng đợi nhiệm vụ";
  if (snap.paused) return "Đã tạm dừng";

  const running = active.find(e => e.status === "running");
  if (running) {
    const quest = quests.find(q => q.id === running.id);
    const progress = quest && questProgress(quest, snap);
    if (progress?.stale) return "Đang chờ Discord";
    if (progress?.confirming) return "Đang xác minh hoàn thành";
    return "Đang hoàn thành " + (quest ? questTimeText(quest, running, snap) : "");
  }

  const now = Date.now();
  if (snap.rateLimitedUntil && snap.rateLimitedUntil > now) {
    return "Giới hạn tốc độ " + fmtDuration((snap.rateLimitedUntil - now) / 1000);
  }
  if (snap.questEnrollmentBlockedUntil > now) return 'Giới hạn nhiệm vụ hàng ngày của Discord';
  if (snap.nextEnrollAt && snap.nextEnrollAt > now) {
    return "Nhiệm vụ tiếp theo: " + fmtDuration((snap.nextEnrollAt - now) / 1000);
  }

  if (snap.queued) return "Đang khởi động…";

  const toClaim = quests.filter(q => q.completedAt && !q.claimedAt).length;
  if (toClaim) return toClaim + " cần nhận";

  const queued = active.filter(e => e.status === "queued").length;
  if (queued) return queued + " trong hàng đợi";

  return snap.queued ? "Đang chờ" : "Sẵn sàng";
}

function refreshBadge(id) {
  const refs = ui.get(id);
  if (!refs || !refs.badge) return;
  const info = statusInfo(id);
  const text = badgeText(id, info);
  if (refs.badge.textContent !== text) refs.badge.textContent = text;
  if (refs.cooldownNote) refs.cooldownNote.hidden = !text.startsWith('Nhiệm vụ tiếp theo: ');
}

function questStatus(quest, snapshot) {
  if (quest.claimedAt) return { label: "Đã nhận", cls: "claimed" };
  if (quest.completedAt) return { label: "Đã hoàn thành", cls: "complete" };
  const active = (snapshot && snapshot.lastState && snapshot.lastState.questify
    ? snapshot.lastState.questify.active
    : []) || [];
  const entry = usesDiscordQuestList(snapshot) ? null : active.find(e => e.id === quest.id);
  if (entry) {
    if (entry.status === "queued") return { label: "Trong hàng đợi", cls: "queued" };
    if (entry.status === "running") {
      const progress = questProgress(quest, snapshot);
      return { label: progress.stale ? "Đang đồng bộ" : progress.confirming ? "Đang xác minh" : "Đang hoàn thành", cls: "running" };
    }
  }
  if (quest.enrolledAt) return { label: "Đã nhận nhiệm vụ", cls: "enrolled" };
  return { label: "Có sẵn", cls: "available" };
}

function questRanking(accountId = state.active) {
  const expiryOf = q => (q.expiresAt ? new Date(q.expiresAt).getTime() : Infinity);
  const lengthOf = q => (q.taskTarget != null ? q.taskTarget : Infinity);
  const comparators = {
    date: (a, b) => expiryOf(a) - expiryOf(b),
    reward: (a, b) => (b.orbQuantity || 0) - (a.orbQuantity || 0),
    speed: (a, b) => lengthOf(a) - lengthOf(b),
  };
  const ranking = queueOrderFromSettings(questSettingsForAccount(accountId)).map(key => comparators[key]);

  return (a, b) => {
    const doneA = !!a.claimedAt;
    const doneB = !!b.claimedAt;
    if (doneA !== doneB) return doneA ? 1 : -1;
    if (!doneA) {
      const enrolledA = !!a.enrolledAt;
      const enrolledB = !!b.enrolledAt;
      if (enrolledA !== enrolledB) return enrolledA ? -1 : 1;
    }
    for (const cmp of ranking) {
      const d = cmp(a, b);
      if (d) return d;
    }
    return 0;
  };
}

function questProgress(quest, snapshot) {
  const active = (snapshot && snapshot.lastState && snapshot.lastState.questify
    ? snapshot.lastState.questify.active
    : []) || [];
  const entry = active.find(e => e.id === quest.id);
  const target = Number.isFinite(quest.taskTarget) && quest.taskTarget > 0 ? quest.taskTarget : (entry?.targetSeconds || 900);
  const complete = !!(quest.completedAt || quest.claimedAt || entry?.completed);

  let ratio = 0;
  let elapsedSec = 0;

  if (complete) {
    ratio = 1;
    elapsedSec = target;
  } else if (entry?.confirmed === true) {
    if (entry.elapsedSeconds != null && target > 0) {
      elapsedSec = Math.min(target, entry.elapsedSeconds);
      ratio = Math.max(0, Math.min(0.999, elapsedSec / target));
    } else if (entry.progress != null) {

      if (target > 100 && entry.progress <= 100) {
        ratio = Math.max(0, Math.min(0.999, entry.progress / 100));
        elapsedSec = ratio * target;
      } else if (target > 0) {
        elapsedSec = Math.min(target, entry.progress);
        ratio = Math.max(0, Math.min(0.999, elapsedSec / target));
      }
    }
  } else if (quest.progress) {
    const value = quest.progress[quest.taskType] ?? quest.progress[Object.keys(quest.progress)[0]];
    const rawVal = value && typeof value === "object" ? value.value : value;
    if (typeof rawVal === "number" && Number.isFinite(rawVal)) {
      if (target > 0) {
        elapsedSec = Math.min(target, rawVal);
        ratio = Math.max(0, Math.min(0.999, elapsedSec / target));
      }
    }
  }

  const running = !complete && !snapshot?.paused && !!(entry && entry.status === "running");
  const confirming = !complete && target > 0 && elapsedSec >= target;

  return { pct: elapsedSec, ratio, target, running, complete, stale: false, confirming };
}

function isQuestOutOfRegion(q) {
  return !!(q && q.outOfRegion === true && !q.enrolledAt && !q.completedAt && !q.claimedAt);
}

function getQueueableQuestsForAccount(id, snap) {
  const lastState = snap && snap.lastState;
  if (!lastState || !Array.isArray(lastState.quests)) return [];
  const account = state.accounts.find(a => a.id === id);
  const ignoredSet = new Set(Array.isArray(account?.ignoredQuests) ? account.ignoredQuests.map(String) : []);
  const orbOnly = questSettingsForAccount(id).orbOnly;
  if (usesDiscordQuestList(snap, orbOnly)) return [];
  return lastState.quests.filter(q =>
    !q.expired &&
    !q.completedAt &&
    !q.claimedAt &&
    !isQuestOutOfRegion(q) &&
    !q.consoleOnly &&
    q.queueable !== false &&
    q.supported !== false &&
    (!orbOnly || q.isOrb) &&
    !ignoredSet.has(String(q.id))
  );
}

function usesDiscordQuestList(snapshot, orbOnly) {
  const catalogue = snapshot?.lastState;
  if (!snapshot?.connected || snapshot.status !== "ready" || !catalogue?.questsLoaded) return false;
  if (catalogue.settings?.autoCompleteRulesEmpty === true) return true;

  const available = (catalogue.quests || []).filter(q => !q.expired && !q.completedAt && !q.claimedAt && !isQuestOutOfRegion(q));
  const matching = orbOnly ? available.filter(q => q.isOrb) : available;
  const candidates = matching.length ? matching : available;
  return candidates.length > 0 && candidates.every(q => q.queueable === false);
}

async function refreshAccounts() {
  state.accounts = await bridge.invoke("accounts:list");
  const snaps = await bridge.invoke("instance:snapshots");
  state.snapshots = new Map(snaps.map(s => [s.id, s]));
  if (!state.accounts.some(a => a.id === state.active)) {
    state.active = state.accounts.length ? state.accounts[0].id : null;
  }

  const live = new Set(state.accounts.map(a => a.id));
  for (const id of state.viewIdentities.keys()) if (!live.has(id)) state.viewIdentities.delete(id);
  for (const id of accountQuestsCache.keys()) if (!live.has(id)) accountQuestsCache.delete(id);
  for (const id of [...state.busy]) if (!live.has(id)) state.busy.delete(id);
  for (const id of [...state.claiming]) if (!live.has(id)) state.claiming.delete(id);
  for (const id of state.questFailureIds.keys()) if (!live.has(id)) state.questFailureIds.delete(id);
  void refreshCommunityOffer();
}

function attachTabDrag(tab, nav) {
  tab.addEventListener("dragstart", ev => {
    tab.classList.add("dragging");
    ev.dataTransfer.effectAllowed = "move";

    ev.dataTransfer.setData("text/plain", tab.dataset.id);
  });

  tab.addEventListener("dragend", async () => {
    tab.classList.remove("dragging");
    const ids = [...nav.querySelectorAll(".tab:not(.tab-add)")].map(el => el.dataset.id);
    const before = state.accounts.map(a => a.id).join();
    if (ids.join() === before) return;
    state.accounts = await bridge.invoke("accounts:reorder", ids);
    renderTabs();
  });

  tab.addEventListener("dragover", ev => {
    ev.preventDefault();
    const dragging = nav.querySelector(".tab.dragging");
    if (!dragging || dragging === tab) return;

    const box = tab.getBoundingClientRect();
    const after = ev.clientY > box.top + box.height / 2;
    nav.insertBefore(dragging, after ? tab.nextSibling : tab);
  });
}

const GRADIENT_SELECTOR = ".gradient-text";
let cachedGradientPeriodMs = null;

function gradientPeriodMs() {
  if (cachedGradientPeriodMs !== null) return cachedGradientPeriodMs;
  const raw = getComputedStyle(document.documentElement).getPropertyValue("--gradient-period").trim();
  const value = parseFloat(raw);
  cachedGradientPeriodMs = !value ? 7000 : (/ms$/.test(raw) ? value : value * 1000);
  return cachedGradientPeriodMs;
}

function randomiseSheen(root) {
  for (const el of (root || document).querySelectorAll(
    "button.nitro, .tile-btn.orb-fill, .tile-btn.quest-fill"
  )) {
    if (el.dataset.sheen) continue;
    el.dataset.sheen = "1";
    const period = 5 + Math.random() * 5;
    el.style.setProperty("--sheen-period", period.toFixed(2) + "s");
    el.style.setProperty("--sheen-angle", (58 + Math.random() * 20).toFixed(1) + "deg");

    el.style.setProperty("--sheen-delay", (-Math.random() * period).toFixed(2) + "s");
  }
}

function syncGradients(root) {
  randomiseSheen(root);
  const period = gradientPeriodMs();

  const now = Number(document.timeline.currentTime) || performance.now();
  const delay = -(now % period) + "ms";
  for (const el of (root || document).querySelectorAll(GRADIENT_SELECTOR)) {
    el.style.animationDelay = delay;
  }
}

function renderUpgradeWelcome(welcome) {
  if (!welcome || welcome.version !== '0.6.7' || state.upgradeWelcomeShown) return;
  state.upgradeWelcomeShown = true;
  document.getElementById('upgrade-welcome-text').textContent = welcome.text;
  document.getElementById('upgrade-welcome').hidden = false;
  if (welcome.playSound === true) {
    try { Promise.resolve(window.UpdateAudio?.playBeforeRestart('0.6.7')).catch(() => {}); } catch { /* Optional courtesy only. */ }
  }
}

function renderDeveloperNotice(notice) {
  const bar = document.getElementById('developer-notice-bar');
  const dialog = document.getElementById('developer-notice-dialog');
  const valid = notice && typeof notice.summary === 'string' && typeof notice.message === 'string';
  bar.hidden = !valid;
  document.getElementById('developer-notice-summary').textContent = valid ? notice.summary : '';
  const publication = document.getElementById('developer-notice-date');
  if (publication) {
    const date = valid && Number.isSafeInteger(notice.publishedAt) ? new Date(notice.publishedAt) : null;
    publication.hidden = !date;
    publication.textContent = date ? 'Đã đăng: ' + date.toLocaleString('vi-VN', {dateStyle:'medium',timeStyle:'short'}) : '';
  }
  const content = document.getElementById('developer-notice-message');
  content.replaceChildren();
  if (valid) {

    for (const [index, part] of notice.message.split(/(\r?\n(?:[ \t]*\r?\n)+)/).entries()) {
      if (!part) continue;
      if (index % 2) content.appendChild(document.createTextNode(part));
      else {
        const paragraph = document.createElement('p');
        paragraph.textContent = part;
        content.appendChild(paragraph);
      }
    }
  }
  if (!valid && dialog.open) dialog.close();
}

function cleanVersionLabel(version) {
  if (!version) return "";
  const raw = String(version).trim();
  if (!raw || raw.toLowerCase() === "development") return raw;
  return raw.replace(/^v+/i, "");
}

function formatVersionDisplay(version) {
  const clean = cleanVersionLabel(version);
  if (!clean) return "—";
  if (clean.toLowerCase() === "development") return "dev";
  return "v" + clean;
}

function formatUpdateBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  const val = n / Math.pow(1024, idx);
  return (idx === 0 ? Math.round(val) : val.toFixed(1)) + " " + units[idx];
}

function formatUpdateSpeed(bytesPerSecond) {
  const n = Number(bytesPerSecond);
  if (!Number.isFinite(n) || n <= 0) return "";
  return formatUpdateBytes(n) + "/s";
}

function updateErrorKey(update) {
  return update ? String(update.error || "error") : "";
}

async function triggerUpdateRestart(expectedVersion) {
  if (state.updateRestarting) return;
  state.updateRestarting = true;
  renderUpdateBar(state.lastUpdateStatus);
  try {
    try { await window.UpdateAudio?.playBeforeRestart(expectedVersion); } catch { /* Continue the ordinary update. */ }
    const res = await bridge.invoke("app:updateRestart", expectedVersion);
    if (!res || !res.ok) {
      toast((res && res.error) || "Không thể khởi động bản cập nhật", "err");
    }
  } catch {
    toast("Không thể khởi động bản cập nhật. Hãy thử lại hoặc tải lại phiên bản Nexus Utility.", "err");
  } finally {
    state.updateRestarting = false;
    renderUpdateBar(state.lastUpdateStatus);
  }
}

async function triggerUpdateCheck({ silent = false } = {}) {
  if (state.updateChecking) return;
  state.updateErrorDismissedKey = null;
  state.updateChecking = true;
  renderUpdateBar(state.lastUpdateStatus);
  try {
    const res = await bridge.invoke("app:updateCheck");
    state.updateChecking = false;
    if (res && res.state) {
      renderUpdateBar(res.state);
      if (!silent && !res.ok) {
        toast(res.error || res.state.error || "Không thể kiểm tra cập nhật.", "err");
      }
    } else if (res && !res.ok) {
      const errMsg = res.error || "Không thể kiểm tra cập nhật.";
      renderUpdateBar({ ...(state.lastUpdateStatus || {}), status: "error", error: errMsg });
      if (!silent) toast(errMsg, "err");
    } else {
      renderUpdateBar(state.lastUpdateStatus);
    }
  } catch (err) {
    state.updateChecking = false;
    const errMsg = (err && err.message) || "Không thể kiểm tra cập nhật.";
    renderUpdateBar({ ...(state.lastUpdateStatus || {}), status: "error", error: errMsg });
    if (!silent) toast(errMsg, "err");
  }
}

async function triggerUpdateDownload() {
  if (state.updateDownloading) return;
  state.updateDownloading = true;
  renderUpdateBar(state.lastUpdateStatus);
  try {
    const res = await bridge.invoke("app:updateDownload");
    state.updateDownloading = false;
    if (res && res.state) {
      renderUpdateBar(res.state);
    } else {
      renderUpdateBar(state.lastUpdateStatus);
    }
    if (res && !res.ok) {
      toast(res.error || "Không thể tải bản cập nhật.", "err");
    }
  } catch (err) {
    state.updateDownloading = false;
    renderUpdateBar(state.lastUpdateStatus);
    toast((err && err.message) || "Không thể tải bản cập nhật.", "err");
  }
}

function renderSettingsUpdateSection() {
  const box = document.getElementById("settings-updates");
  if (!box) return;
  const verEl = document.getElementById("settings-app-version");
  const statusEl = document.getElementById("settings-update-status");
  const detailEl = document.getElementById("settings-update-detail");
  const progressBox = document.getElementById("settings-update-progress");
  const progressFill = document.getElementById("settings-update-progress-fill");
  const progressText = document.getElementById("settings-update-progress-text");
  const checkBtn = document.getElementById("btn-check-update");
  const downloadBtn = document.getElementById("btn-download-update");
  const restartBtn = document.getElementById("btn-restart-update");

  const update = state.lastUpdateStatus;
  const status = state.updateChecking ? "checking" : (update && update.status) || "idle";
  const currentVer = state.capabilities?.version || (["idle", "up-to-date", "custom", "checking"].includes(status) ? update?.version : "");
  const formattedCurrent = formatVersionDisplay(currentVer);
  if (verEl) verEl.textContent = formattedCurrent === "—" ? "Phiên bản —" : "Phiên bản " + formattedCurrent;

  box.classList.toggle("is-error", status === "error");
  box.classList.toggle("is-ready", status === "ready");

  let statusText = "Chưa kiểm tra cập nhật";
  let detailText = "Nhấn \"Kiểm tra cập nhật\" để kiểm tra phiên bản mới từ GitHub.";
  let showProgress = false;
  let pct = 0;

  if (status === "checking") {
    statusText = "Đang kiểm tra...";
    detailText = "Đang kết nối tới máy chủ phát hành để kiểm tra phiên bản mới.";
  } else if (status === "available") {
    const targetVer = formatVersionDisplay(update?.version);
    statusText = targetVer !== "—" ? "Có bản cập nhật mới: " + targetVer : "Có bản cập nhật mới";
    detailText = (update?.notes && String(update.notes).trim()) || "Đang chuẩn bị tải xuống bản cập nhật…";
  } else if (status === "downloading") {
    const targetVer = formatVersionDisplay(update?.version);
    const prog = update?.progress || {};
    pct = Math.max(0, Math.min(100, Number(prog.percent) || 0));
    showProgress = true;
    statusText = targetVer !== "—" ? "Đang tải... (" + targetVer + ")" : "Đang tải...";
    const parts = [];
    if (Number(prog.total) > 0) parts.push(formatUpdateBytes(prog.transferred) + " / " + formatUpdateBytes(prog.total));
    const spd = formatUpdateSpeed(prog.bytesPerSecond);
    if (spd) parts.push(spd);
    detailText = parts.join(" · ");
  } else if (status === "ready") {
    const targetVer = formatVersionDisplay(update?.version);
    statusText = targetVer !== "—" ? "Phiên bản " + targetVer + " đã sẵn sàng cài đặt" : "Bản cập nhật đã sẵn sàng cài đặt";
    detailText = update?.error || "Nhấn \"Cài đặt & Khởi động lại\" để hoàn tất cập nhật.";
  } else if (status === "up-to-date") {
    statusText = "Đã là phiên bản mới nhất";
    detailText = formattedCurrent !== "—" ? "Bạn đang sử dụng phiên bản mới nhất (" + formattedCurrent + ")." : "";
  } else if (status === "error") {
    statusText = "Kiểm tra cập nhật thất bại";
    detailText = (update && update.error) || "Không thể kiểm tra hoặc tải bản cập nhật.";
  } else if (status === "custom") {
    statusText = "Tự động cập nhật đang tắt";
    detailText = (update && update.error) || "Bản dựng phát triển / chưa đóng gói không hỗ trợ tự động cập nhật.";
  }

  if (statusEl) statusEl.textContent = statusText;
  if (detailEl) {
    detailEl.textContent = detailText;
    detailEl.hidden = !detailText;
  }
  if (progressBox) progressBox.hidden = !showProgress;
  if (showProgress) {
    if (progressFill) progressFill.style.width = pct.toFixed(1) + "%";
    if (progressText) progressText.textContent = Math.round(pct) + "%";
  }

  if (checkBtn) {
    checkBtn.textContent = status === "checking" ? "Đang kiểm tra..." : "Kiểm tra cập nhật";
    checkBtn.disabled = status === "checking" || status === "downloading" || state.updateRestarting || state.updateDownloading;
  }
  if (downloadBtn) {
    downloadBtn.hidden = status !== "available";
    downloadBtn.disabled = state.updateDownloading || status !== "available";
    downloadBtn.textContent = state.updateDownloading ? "Đang bắt đầu…" : "Tải xuống";
  }
  if (restartBtn) {
    restartBtn.hidden = status !== "ready";
    restartBtn.disabled = !!update?.installing || state.updateRestarting;
    restartBtn.textContent = state.updateRestarting ? "Đang khởi động lại…" : update?.installing ? "Đang chuẩn bị cập nhật…" : "Cài đặt & Khởi động lại";
  }
}

function renderUpdateBar(update) {
  state.lastUpdateStatus = update || null;
  renderSettingsUpdateSection();

  const bar = document.getElementById("update-bar");
  if (!bar) return;

  const status = update && update.status;
  const visibleStatuses = ["available", "downloading", "ready", "error"];
  if (!update || !visibleStatuses.includes(status)) {
    bar.style.display = "none";
    bar.className = "update-bar";
    delete bar.dataset.updateStatus;
    bar.innerHTML = "";
    return;
  }

  if (status !== "error") {
    state.updateErrorDismissedKey = null;
  } else if (state.updateErrorDismissedKey === updateErrorKey(update)) {
    bar.style.display = "none";
    bar.className = "update-bar";
    delete bar.dataset.updateStatus;
    bar.innerHTML = "";
    return;
  }

  bar.style.display = "";
  bar.className = "update-bar is-" + status;

  const targetVer = formatVersionDisplay(update.version);
  const verLabel = targetVer !== "—" ? targetVer : "mới";

  if (status === "downloading") {
    const prog = update.progress || {};
    const pct = Math.max(0, Math.min(100, Number(prog.percent) || 0));
    const pctRound = Math.round(pct);
    const parts = [];
    if (Number(prog.total) > 0) parts.push(formatUpdateBytes(prog.transferred) + " / " + formatUpdateBytes(prog.total));
    const spd = formatUpdateSpeed(prog.bytesPerSecond);
    if (spd) parts.push(spd);
    const metaText = parts.join(" · ");

    if (bar.dataset.updateStatus === "downloading") {
      const titleEl = bar.querySelector(".update-bar-text b");
      const metaEl = bar.querySelector(".update-bar-meta");
      const fillEl = bar.querySelector(".update-progress-fill");
      const pctEl = bar.querySelector(".update-progress-pct");
      if (titleEl && metaEl && fillEl && pctEl) {
        titleEl.textContent = "Đang tải bản cập nhật " + verLabel + "…";
        metaEl.textContent = metaText;
        metaEl.hidden = !metaText;
        fillEl.style.width = pct.toFixed(1) + "%";
        pctEl.textContent = pctRound + "%";
        return;
      }
    }

    bar.dataset.updateStatus = "downloading";
    bar.innerHTML =
      '<div class="update-bar-content">' +
        '<div class="update-bar-text">' +
          "<b>Đang tải bản cập nhật " + esc(verLabel) + "…</b>" +
          '<span class="update-bar-meta"' + (metaText ? "" : " hidden") + ">" + esc(metaText) + "</span>" +
        "</div>" +
        '<div class="update-progress-row">' +
          '<div class="update-progress-track"><div class="update-progress-fill" style="width:' + pct.toFixed(1) + '%"></div></div>' +
          '<span class="update-progress-pct">' + pctRound + "%</span>" +
        "</div>" +
      "</div>";
    return;
  }

  bar.dataset.updateStatus = status;

  if (status === "available") {
    bar.innerHTML =
      "<span><b>Có bản cập nhật mới (" + esc(verLabel) + ").</b> Đang chuẩn bị tải xuống…</span>" +
      '<div class="update-bar-actions"><button class="primary small update-download" type="button">' +
      (state.updateDownloading ? "Đang bắt đầu…" : "Tải xuống") +
      "</button></div>";
    const dlBtn = bar.querySelector(".update-download");
    dlBtn.disabled = state.updateDownloading;
    dlBtn.addEventListener("click", () => triggerUpdateDownload());
    return;
  }

  if (status === "ready") {
    bar.innerHTML =
      "<span><b>Phiên bản " + esc(verLabel) + " đã sẵn sàng.</b> " +
      (update.error ? esc(update.error) : "Nhấn nút bên cạnh để cài đặt và khởi động lại Nexus Utility.") + "</span>" +
      '<div class="update-bar-actions"><button class="primary small update-now" type="button">Cài đặt &amp; Khởi động lại</button></div>';
    const restartBtn = bar.querySelector(".update-now");
    restartBtn.disabled = !!update.installing || state.updateRestarting;
    if (update.installing || state.updateRestarting) {
      restartBtn.textContent = state.updateRestarting ? "Đang khởi động lại…" : "Đang chuẩn bị cập nhật…";
    }
    restartBtn.addEventListener("click", () => triggerUpdateRestart(update.version));
    return;
  }

  if (status === "error") {
    bar.innerHTML =
      "<span><b>Cập nhật thất bại:</b> " + esc(update.error || "Không thể kiểm tra hoặc tải bản cập nhật.") + "</span>" +
      '<div class="update-bar-actions">' +
        '<button class="ghost small update-retry" type="button">' + (state.updateChecking ? "Đang thử lại…" : "Thử lại") + "</button>" +
        '<button class="ghost small update-dismiss" type="button">Đóng</button>' +
      "</div>";
    const retryBtn = bar.querySelector(".update-retry");
    retryBtn.disabled = state.updateChecking;
    retryBtn.addEventListener("click", () => triggerUpdateCheck());
    bar.querySelector(".update-dismiss").addEventListener("click", () => {
      state.updateErrorDismissedKey = updateErrorKey(state.lastUpdateStatus);
      renderUpdateBar(state.lastUpdateStatus);
    });
  }
}

function renderClientWarning(statusInfo) {
  const bar = document.getElementById("client-warning");
  if (!bar) return;
  if (!statusInfo || statusInfo.ok) {
    bar.style.display = "none";
    bar.innerHTML = "";
    return;
  }
  bar.style.display = "";
  bar.innerHTML =
    "<div><b>Không thể chuẩn bị ứng dụng Discord tùy chỉnh.</b> " +
    "Các tài khoản đã lưu của bạn vẫn an toàn. Ứng dụng tùy chỉnh đã dừng. Khởi động lại Nexus Utility để thử lại." +
    (statusInfo.discordVersion
      ? '<span class="client-warning-detail">Discord ' + esc(statusInfo.discordVersion) + " — " +
        esc(statusInfo.reason || "") + "</span>"
      : '<span class="client-warning-detail">' + esc(statusInfo.reason || "") + "</span>") +
    "</div>";
}

function accountIsActive(id) {
  const snap = state.snapshots.get(id);
  return !!(snap && snap.queued && !snap.paused);
}

function accountOrbBalance(id) {
  const info = orbInfo(id);
  return info && info.known && Number.isFinite(info.value) ? info.value : 0;
}

function existingGroupNames() {
  const set = new Set();
  for (const a of state.accounts) {
    if (typeof a.group === "string" && a.group.trim()) set.add(a.group.trim());
  }
  return [...set].sort((a, b) => a.localeCompare(b, "vi"));
}

function refreshGroupDatalist() {
  const dl = document.getElementById("existing-groups-list");
  if (!dl) return;
  dl.innerHTML = existingGroupNames().map(g => `<option value="${esc(g)}"></option>`).join("");
}

function updateTotalOrbsSummary() {
  const valEl = document.getElementById("total-orbs-value");
  const actEl = document.getElementById("total-active-value");
  let totalOrbs = 0;
  let activeCount = 0;
  for (const acc of state.accounts) {
    totalOrbs += accountOrbBalance(acc.id);
    if (accountIsActive(acc.id)) activeCount++;
  }
  const orbsText = fmtNum(totalOrbs);
  const actText = activeCount + " đang chạy";
  if (valEl && valEl.textContent !== orbsText) valEl.textContent = orbsText;
  if (actEl && actEl.textContent !== actText) actEl.textContent = actText;
}

let groupDialogAccountId = null;
function openGroupDialog(accountId) {
  const acc = state.accounts.find(a => a.id === accountId);
  const dialog = document.getElementById("group-dialog");
  if (!acc || !dialog) return;
  groupDialogAccountId = accountId;
  refreshGroupDatalist();
  const info = statusInfo(accountId);
  const name = (info.user && (info.user.globalName || info.user.username)) || acc.label;
  document.getElementById("group-dialog-account").textContent = name;
  const input = document.getElementById("group-dialog-input");
  input.value = acc.group || "";
  if (!dialog.open) dialog.showModal();
  input.focus();
  input.select();
}

async function saveAccountGroup(accountId, groupName) {
  if (!accountId) return;
  const clean = typeof groupName === "string" && groupName.trim() ? groupName.trim().slice(0, 40) : null;
  try {
    const res = await bridge.invoke("accounts:setGroup", accountId, clean);
    if (!res?.ok) throw new Error(res?.error || "Không thể lưu nhóm.");
    const idx = state.accounts.findIndex(a => a.id === accountId);
    if (idx >= 0 && res.account) state.accounts[idx] = res.account;
    renderTabs();
    toast(clean ? `Đã chuyển tài khoản vào nhóm "${clean}".` : "Đã gỡ tài khoản khỏi nhóm.");
  } catch (err) {
    toast(err.message || "Không thể lưu nhóm.", "err");
  }
}

async function groupAction(groupKey, channel, label, btn) {
  if (btn) btn.disabled = true;
  try {
    const res = await bridge.invoke(channel, groupKey === "__UNGROUPED__" ? null : groupKey);
    const gated = res?.discordGateRequired ? res : (res?.results || []).find(r => r?.discordGateRequired);
    if (gated && handleDiscordGateIpcResult(gated, state.active, label, () => groupAction(groupKey, channel, label, btn))) return;
    const count = res?.results?.length || 0;
    toast(`${groupKey === "__UNGROUPED__" ? "Chung" : groupKey}: ${label} (${count} tài khoản)`);
  } catch (err) {
    toast(err.message || "Thao tác nhóm thất bại.", "err");
  } finally {
    if (btn) btn.disabled = false;
  }
}

function buildTabNode(acc, nav) {
  const info = statusInfo(acc.id);
  const name = (info.user && (info.user.globalName || info.user.username)) || acc.label;
  const placeholder = !!acc.labelPlaceholder && !info.user;
  const orbs = orbInfo(acc.id);
  const orbTxt = orbs && orbs.known ? fmtNum(orbs.value) : "—";
  const tab = document.createElement("div");
  tab.className = "tab" + (acc.id === state.active ? " active" : "");
  tab.draggable = true;
  tab.dataset.id = acc.id;
  tab.title = name + " — " + info.label + (acc.group ? ` • Nhóm: ${acc.group}` : "");
  tab.innerHTML =
    '<span class="rail-avatar"><img style="display:none" alt=""/><span></span>' +
    '<span class="dot ' + esc(info.status) + '"></span></span>' +
    '<span class="rail-label' + (placeholder ? " label-placeholder" : "") + '"' +
    (placeholder ? ' title="Tên tạm thời — sẽ cập nhật thành tên người dùng Discord ở lần chạy đầu tiên"' : "") +
    ">" + esc(name) + "</span>" +
    '<span class="rail-acct-orbs" title="Số dư Orbs hiện tại của tài khoản">' + esc(orbTxt) + '</span>' +
    '<button class="tab-group-btn" type="button" title="Gán / chuyển nhóm" aria-label="Gán / chuyển nhóm"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg></button>' +
    '<button class="tab-x" type="button" title="Xóa tài khoản" aria-label="Xóa tài khoản">×</button>';
  paintAvatar(tab.querySelector(".rail-avatar"), info.user);
  tab.addEventListener("click", () => {
    state.active = acc.id;
    renderTabs();
    renderMain();
  });
  tab.querySelector(".tab-group-btn").addEventListener("click", ev => {
    ev.stopPropagation();
    openGroupDialog(acc.id);
  });
  tab.querySelector(".tab-x").addEventListener("click", ev => {
    ev.stopPropagation();
    removeAccount(acc.id);
  });
  attachTabDrag(tab, nav);
  return tab;
}

function renderTabs() {
  const nav = document.getElementById("tabs");
  nav.innerHTML = "";
  const hasGroups = state.accounts.some(a => typeof a.group === "string" && a.group.trim());

  if (!hasGroups) {
    for (const acc of state.accounts) {
      nav.appendChild(buildTabNode(acc, nav));
    }
  } else {
    const groups = new Map();
    for (const acc of state.accounts) {
      const key = typeof acc.group === "string" && acc.group.trim() ? acc.group.trim() : "__UNGROUPED__";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(acc);
    }
    const keys = [...groups.keys()].sort((a, b) => {
      if (a === "__UNGROUPED__") return 1;
      if (b === "__UNGROUPED__") return -1;
      return a.localeCompare(b, "vi");
    });
    for (const key of keys) {
      const list = groups.get(key);
      const wrap = document.createElement("div");
      wrap.className = "rail-group";
      wrap.dataset.groupKey = key;
      const groupOrbs = list.reduce((s, a) => s + accountOrbBalance(a.id), 0);
      const groupActive = list.filter(a => accountIsActive(a.id)).length;
      const label = key === "__UNGROUPED__" ? "Chung" : key;
      const head = document.createElement("div");
      head.className = "rail-group-head";
      head.innerHTML =
        `<div class="rail-group-meta"><strong>${esc(label)}</strong>` +
        `<span class="rail-group-orbs" title="Tổng số dư Orbs của các tài khoản trong nhóm"><img class="orb-inline" src="assets/orb-mono.svg" alt=""/><b>${esc(fmtNum(groupOrbs))}</b></span>` +
        `<span class="rail-group-count" style="white-space:nowrap">${groupActive}/${list.length} đang chạy</span></div>` +
        `<div class="rail-group-actions">` +
        `<button type="button" class="rg-btn rg-start" title="Khởi chạy các tài khoản trong nhóm này cách nhau 20 giây" aria-label="Khởi chạy nhóm"><svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="m7 4 13 8-13 8Z"/></svg></button>` +
        `<button type="button" class="rg-btn rg-pause" title="Tạm dừng các tài khoản trong nhóm này" aria-label="Tạm dừng nhóm"><svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg></button>` +
        `<button type="button" class="rg-btn rg-clear" title="Xóa hàng đợi của nhóm này" aria-label="Xóa hàng đợi nhóm"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>` +
        `</div>`;
      head.querySelector(".rg-start").addEventListener("click", ev => {
        ev.stopPropagation();
        groupAction(key, "quests:queueGroup", "Đã khởi chạy (cách nhau 20 giây)", ev.currentTarget);
      });
      head.querySelector(".rg-pause").addEventListener("click", ev => {
        ev.stopPropagation();
        groupAction(key, "quests:pauseGroup", "Đã tạm dừng", ev.currentTarget);
      });
      head.querySelector(".rg-clear").addEventListener("click", ev => {
        ev.stopPropagation();
        groupAction(key, "quests:clearGroup", "Đã xóa", ev.currentTarget);
      });
      const body = document.createElement("div");
      body.className = "rail-group-items";
      for (const acc of list) body.appendChild(buildTabNode(acc, nav));
      wrap.append(head, body);
      nav.appendChild(wrap);
    }
  }

  const add = document.createElement("div");
  add.className = "tab tab-add";
  add.innerHTML = '<span class="tab-add-icon">＋</span><span>Thêm tài khoản mới</span>';
  add.addEventListener("click", openAddDialog);
  nav.appendChild(add);

  updateTotalOrbsSummary();
  refreshGroupDatalist();

  const globals = document.getElementById("global-actions");
  if (globals) globals.style.display = state.accounts.length > 1 ? "" : "none";
  featureNotices.reposition();
}

function updateTabs() {
  const nav = document.getElementById("tabs");
  nav.querySelectorAll(".tab[data-id]").forEach(tab => {
    const id = tab.dataset.id;
    const acc = state.accounts.find(a => a.id === id);
    if (!acc) return;
    const info = statusInfo(acc.id);
    const dot = tab.querySelector(".dot");
    const dotCls = "dot " + info.status;
    if (dot && dot.className !== dotCls) dot.className = dotCls;
    paintAvatar(tab.querySelector(".rail-avatar"), info.user);
    const name = (info.user && (info.user.globalName || info.user.username)) || acc.label;
    const label = tab.querySelector(".rail-label");
    if (label && label.textContent !== name) label.textContent = name;
    const orbSpan = tab.querySelector(".rail-acct-orbs");
    if (orbSpan) {
      const orbs = orbInfo(acc.id);
      const orbTxt = orbs && orbs.known ? fmtNum(orbs.value) : "—";
      if (orbSpan.textContent !== orbTxt) orbSpan.textContent = orbTxt;
    }
    const nextTitle = name + " — " + info.label + (acc.group ? ` • Nhóm: ${acc.group}` : "");
    if (tab.title !== nextTitle) tab.title = nextTitle;
    tab.classList.toggle("active", acc.id === state.active);
  });
  nav.querySelectorAll(".rail-group").forEach(wrap => {
    const key = wrap.dataset.groupKey;
    const list = state.accounts.filter(a => (typeof a.group === "string" && a.group.trim() ? a.group.trim() : "__UNGROUPED__") === key);
    const groupOrbs = list.reduce((s, a) => s + accountOrbBalance(a.id), 0);
    const groupActive = list.filter(a => accountIsActive(a.id)).length;
    const orbsEl = wrap.querySelector(".rail-group-orbs b");
    const orbsTxt = fmtNum(groupOrbs);
    if (orbsEl && orbsEl.textContent !== orbsTxt) orbsEl.textContent = orbsTxt;
    const cntEl = wrap.querySelector(".rail-group-count");
    const cntTxt = `${groupActive}/${list.length} đang chạy`;
    if (cntEl && cntEl.textContent !== cntTxt) cntEl.textContent = cntTxt;
  });
  updateTotalOrbsSummary();
}

function updateStats(id, refs, snap) {
  if (!refs.sOrbs) return;
  const lastState = snap && snap.lastState;
  const orbs = orbInfo(id);
  const orbMark = '<img class="orb-inline" src="assets/orb-mono.svg" alt="orbs"/>';

  const nitro = (orbs && orbs.known) ? nitroEstimateForAccount(id, orbs.value) : null;
  const orbOnly = questSettingsForAccount(id).orbOnly;
  const known = !!(lastState && Array.isArray(lastState.quests));
  const useDiscord = usesDiscordQuestList(snap, orbOnly);
  const open = known
    ? lastState.quests.filter(q => !q.expired && !q.completedAt && !q.claimedAt &&
      !isQuestOutOfRegion(q) &&
      !q.consoleOnly &&
      (useDiscord || q.queueable !== false) && (!orbOnly || q.isOrb))
    : [];
  const openOrbs = open.reduce((sum, q) => sum + (q.orbQuantity || 0), 0);
  const queueableQuests = known ? getQueueableQuestsForAccount(id, snap) : [];
  const queueableOrbs = queueableQuests.reduce((sum, q) => sum + (q.orbQuantity || 0), 0);
  const showQueue = !!(known && queueableOrbs && !useDiscord);

  const statsSig = [
    orbs?.known ? 1 : 0,
    orbs?.value ?? "",
    orbs?.pending ?? 0,
    orbs?.source || "",
    nitro ? `${nitro.days}:${nitro.toNext}:${nitro.stale ? 1 : 0}` : "",
    known ? open.length : "?",
    openOrbs,
    queueableQuests.length,
    queueableOrbs,
    showQueue ? 1 : 0,
  ].join("|");
  if (refs._lastStatsSig === statsSig) return;
  refs._lastStatsSig = statsSig;

  if (orbs && orbs.known) {
    refs.sOrbs.textContent = fmtNum(orbs.value);
    refs.sOrbsExtra.innerHTML = orbs.pending ? orbMark + fmtNum(orbs.pending) + ' chưa nhận' : '';
    refs.sOrbsSub.textContent = "Orbs đã thu thập";
    refs.sNitro.textContent = nitro ? nitro.days + " ngày" : "—";
    refs.sNitroExtra.innerHTML = nitro ? orbMark + fmtNum(nitro.toNext) +
      (nitro.days ? ' cho 3 ngày tiếp theo' : ' cho 3 ngày đầu tiên') : '';
    refs.sNitroSub.textContent = nitro?.stale ? "tín dụng Nitro ước tính" : "tín dụng Nitro có thể đổi";
    refs.sNitro.title = nitro?.stale ? "Dựa trên giá cửa hàng gần nhất. Giá hiện tại sẽ được kiểm tra lại trước mỗi lần mua." : "";
    refs.statOrbs.title = "Nguồn số dư: " + orbs.source;
  } else {
    refs.sOrbs.textContent = "—";
    refs.sOrbsExtra.innerHTML = orbs && orbs.pending
      ? orbMark + fmtNum(orbs.pending) + " chưa nhận"
      : "";
    refs.sOrbsSub.textContent = "Orbs đã thu thập";
    refs.sNitro.textContent = "—";
    refs.sNitro.title = "";
    refs.sNitroExtra.innerHTML = "";
    refs.sNitroSub.textContent = "tín dụng Nitro có thể đổi";
    refs.statOrbs.title = "Đang chờ Discord báo cáo số dư ví.";
  }

  refs.sLeft.textContent = known ? open.length : "—";
  refs.sLeftExtra.innerHTML = known && openOrbs
    ? orbMark + fmtNum(openOrbs) + " có thể kiếm"
    : "";

  if (refs.queueCount) {
    refs.queueCount.innerHTML = showQueue ? orbMark + fmtNum(queueableOrbs) : "";
    refs.queueCount.style.display = showQueue ? "" : "none";
  }
}

async function copyActivityLog(id) {
  try {
    const text = await bridge.invoke('support:copyLog', id);
    if (!text) { toast("Không có nhật ký hoạt động nào để sao chép", "err"); return; }
    const copied = await bridge.invoke('app:copyText', text);
    if (!copied?.ok) throw new Error(copied?.error || 'copy failed');
    toast("Đã sao chép nhật ký hoạt động");
  } catch { toast("Không thể sao chép vào bảng tạm", "err"); }
}

function feedbackNotice({ kind = '', title, body, note = '', actions = [], className = '' }) {
  return '<section class="hint feedback ' + esc(kind) + ' ' + esc(className) + '" role="status">' +
    '<div class="feedback-content"><b class="feedback-title">' + esc(title) + '</b>' +
    '<p class="feedback-body">' + esc(body) + '</p>' +
    (note ? '<p class="feedback-note">' + esc(note) + '</p>' : '') + '</div>' +
    (actions.length ? '<div class="feedback-actions">' + actions.map(action =>
      '<button class="' + (action.primary ? 'primary' : 'ghost') + ' small ' + esc(action.className) +
      '" type="button">' + esc(action.label) + '</button>').join('') + '</div>' : '') + '</section>';
}

async function retryDiscordConnection(id) {
  if (state.connectionRetries.has(id)) return;
  state.connectionRetries.add(id);
  updateDynamic(id);
  try {
    const result = await bridge.invoke('instance:retryConnection', id);
    if (!result?.ok) toast(result?.error || 'Không thể khởi động lại ứng dụng Discord của tài khoản này', 'err');
  } catch (error) {
    toast(error?.message || 'Không thể khởi động lại ứng dụng Discord của tài khoản này', 'err');
  } finally {
    state.connectionRetries.delete(id);
    updateDynamic(id);
  }
}

function updateDynamic(id) {
  const refs = ui.get(id);
  if (!refs || id !== state.active) return;
  const info = statusInfo(id);
  const snap = state.snapshots.get(id);

  const badgeText2 = badgeText(id, info);
  const queueError = snap?.requestPauseKind === 'rate-limit' ? '' : snap?.requestNote || (snap?.queued && snap.questHistoryError) || '';
  const nextBadgeClass =
    "badge " + (badgeText2 === 'Lỗi hàng đợi nhiệm vụ' ? 'error' : info.status + (snap?.paused ? ' paused' : '')) +
    (badgeText2 === "Đang khởi động…" ? " starting-queue" : "");
  if (refs.badge.className !== nextBadgeClass) refs.badge.className = nextBadgeClass;
  if (refs.badge.textContent !== badgeText2) refs.badge.textContent = badgeText2;
  const nextBadgeTitle = snap?.requestNote || queueError;
  if (refs.badge.title !== nextBadgeTitle) refs.badge.title = nextBadgeTitle;
  refs.queueError.hidden = !queueError;
  if (refs.queueError.textContent !== queueError) refs.queueError.textContent = queueError;
  refs.queueFeedback.hidden = !queueError || info.status !== 'ready';
  refs.cooldownNote.hidden = !badgeText2.startsWith('Nhiệm vụ tiếp theo');

  if (info.user) {
    const nextName = info.user.globalName || info.user.username;
    const nextUname = "@" + info.user.username;
    if (refs.name.textContent !== nextName) refs.name.textContent = nextName;
    if (refs.uname.textContent !== nextUname) refs.uname.textContent = nextUname;
    if (refs.uidPill) {
      const nextUidText = "ID: " + info.user.id;
      if (refs.uidPill.textContent !== nextUidText) refs.uidPill.textContent = nextUidText;
      if (refs.uidPill.dataset.copyId !== info.user.id) refs.uidPill.dataset.copyId = info.user.id;
      refs.uidPill.hidden = false;
    }
  } else {
    if (refs.name.textContent !== "Chưa đăng nhập") refs.name.textContent = "Chưa đăng nhập";
    if (refs.uname.textContent !== "") refs.uname.textContent = "";
    if (refs.uidPill) refs.uidPill.hidden = true;
  }
  paintAvatar(refs.avatar, info.user);
  if (refs.heroCard) {
    const bUrl = bannerUrlForUser(info.user) || "";
    const aCol = accentColorForUser(info.user) || "";
    if (refs._heroBanner !== bUrl) {
      refs._heroBanner = bUrl;
      if (bUrl) {
        refs.heroCard.classList.add("has-user-banner");
        refs.heroCard.style.setProperty("--hero-banner", "url('" + bUrl.replace(/'/g, "%27") + "')");
      } else {
        refs.heroCard.classList.remove("has-user-banner");
        refs.heroCard.style.removeProperty("--hero-banner");
      }
    }
    if (refs._heroAccent !== aCol) {
      refs._heroAccent = aCol;
      if (aCol) refs.heroCard.style.setProperty("--hero-accent", aCol);
      else refs.heroCard.style.removeProperty("--hero-accent");
    }
  }

  updateStats(id, refs, snap);

  const loginDisp = info.status === "needsLogin" ? "" : "none";
  if (refs.btnLogin && refs.btnLogin.style.display !== loginDisp) refs.btnLogin.style.display = loginDisp;

  const dailyBlockedUntil = (info.status === 'ready' && info.connected && !queueError && !state.claiming.has(id) && snap?.questEnrollmentBlockedUntil > Date.now()) ? snap.questEnrollmentBlockedUntil : 0;
  const rateLimitKind = (info.status === 'ready' && snap?.requestPauseKind === 'rate-limit') ? (snap.rateLimitedUntil > Date.now() ? 'wait:' + snap.rateLimitedUntil : 'ready') : '';
  const hintSig = [
    info.status,
    info.detail || '',
    info.recoverable ? 1 : 0,
    state.claiming.has(id) ? 1 : 0,
    state.connectionRetries.has(id) ? 1 : 0,
    dailyBlockedUntil,
    rateLimitKind,
  ].join('|');

  if (refs._lastHintSig !== hintSig) {
    refs._lastHintSig = hintSig;
    refs.hintWrap.innerHTML = "";
    if (info.status === "needsLogin") {
    refs.hintWrap.innerHTML =
      '<div class="hint amber token-error-hint">' +
      '<div style="margin-bottom:8px"><b>⚠️ Phiên / Token Discord không hoạt động:</b> ' + (info.detail ? esc(info.detail) : 'Phiên đã hết hạn hoặc token không hợp lệ.') + '</div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
      '<button class="primary refresh-token-btn" type="button" style="padding:6px 12px;font-size:12px;cursor:pointer">🔄 Làm mới phiên / Token</button>' +
      '<button class="ghost edit-token-btn" type="button" style="padding:6px 12px;font-size:12px;cursor:pointer">✏️ Dán Token mới</button>' +
      '<button class="ghost open-window-btn" type="button" style="padding:6px 12px;font-size:12px;cursor:pointer">🖥️ Mở cửa sổ Discord</button>' +
      '<button class="ghost remove-broken-btn" type="button" style="padding:6px 12px;font-size:12px;cursor:pointer;color:#f38688;border-color:rgba(237,66,69,0.4)">🗑️ Xóa tài khoản</button>' +
      '</div></div>';

    const refBtn = refs.hintWrap.querySelector(".refresh-token-btn");
    if (refBtn) {
      refBtn.addEventListener("click", async () => {
        refBtn.disabled = true;
        refBtn.textContent = "Đang quét…";
        toast("Đang quét các phiên Discord đang mở trên máy tính và trình duyệt...");
        try {
          const res = await bridge.invoke("accounts:refreshToken", id);
          if (res && res.ok) {
            toast("Đã làm mới token thành công (" + (res.username || "tài khoản này") + ")! Đang khởi động lại...", "ok");
            await refreshAccounts();
            renderTabs();
            renderMain();
          } else {
            toast((res && res.error) || "Không tìm thấy phiên. Vui lòng sử dụng tùy chọn 'Dán Token mới'.", "err");
          }
        } catch (err) {
          toast("Không thể làm mới token: " + (err?.message || "lỗi không xác định"), "err");
        } finally {
          refBtn.disabled = false;
          refBtn.textContent = "🔄 Làm mới phiên / Token";
        }
      });
    }

    const editBtn = refs.hintWrap.querySelector(".edit-token-btn");
    if (editBtn) {
      editBtn.addEventListener("click", () => {
        const host = refs.hintWrap.querySelector(".token-error-hint");
        if (!host) return;
        let form = host.querySelector(".inline-token-form");
        if (form) { form.querySelector("input")?.focus(); return; }
        form = document.createElement("form");
        form.className = "inline-token-form";
        form.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px";
        const input = document.createElement("input");
        input.type = "password";
        input.placeholder = "Dán token tài khoản Discord mới nhất…";
        input.autocomplete = "off";
        input.spellcheck = false;
        input.style.cssText = "flex:1;min-width:220px;padding:6px 10px;border-radius:6px;border:1px solid var(--line);background:var(--surface);color:var(--text);font-size:12px";
        const saveBtn = document.createElement("button");
        saveBtn.type = "submit";
        saveBtn.className = "primary small";
        saveBtn.textContent = "Lưu và xác minh";
        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "ghost small";
        cancelBtn.textContent = "Hủy";
        cancelBtn.addEventListener("click", () => form.remove());
        form.addEventListener("submit", async ev => {
          ev.preventDefault();
          const token = input.value.trim();
          if (!token) { toast("Vui lòng dán một token hợp lệ.", "err"); input.focus(); return; }
          saveBtn.disabled = true;
          cancelBtn.disabled = true;
          input.disabled = true;
          saveBtn.textContent = "Đang xác minh…";
          try {
            const res = await bridge.invoke("accounts:updateToken", id, token);
            if (res && res.ok) {
              toast("Đã xác minh và lưu token mới! Đang khởi động...", "ok");
              await refreshAccounts();
              renderTabs();
              renderMain();
            } else {
              toast((res && res.error) || "Không thể xác minh token", "err");
            }
          } catch (err) {
            toast("Không thể cập nhật token: " + (err?.message || "lỗi không xác định"), "err");
          } finally {
            saveBtn.disabled = false;
            cancelBtn.disabled = false;
            input.disabled = false;
            saveBtn.textContent = "Lưu và xác minh";
          }
        });
        form.append(input, saveBtn, cancelBtn);
        host.appendChild(form);
        input.focus();
      });
    }

    const winBtn = refs.hintWrap.querySelector(".open-window-btn");
    if (winBtn) {
      winBtn.addEventListener("click", async () => {
        winBtn.disabled = true;
        winBtn.textContent = "Đang mở…";
        try {
          const res = await bridge.invoke("instance:login", id);
          if (res && res.ok === false) toast(res.error || "Không thể mở cửa sổ Discord", "err");
        } catch (err) {
          toast("Không thể mở cửa sổ Discord: " + (err?.message || "lỗi không xác định"), "err");
        } finally {
          winBtn.disabled = false;
          winBtn.textContent = "🖥️ Mở cửa sổ Discord";
        }
      });
    }

    const remBtn = refs.hintWrap.querySelector(".remove-broken-btn");
    if (remBtn) {
      remBtn.addEventListener("click", () => removeAccount(id));
    }
  } else if (info.status === "blocked") {
    refs.hintWrap.textContent = "Hãy kiểm tra tài khoản Discord rồi khởi động lại.";
  } else if (info.status === "support") {
    refs.hintWrap.innerHTML = feedbackNotice({ title: 'Cửa sổ hỗ trợ đang mở',
      body: 'Cửa sổ Discord này đang mở để liên hệ với đội ngũ hỗ trợ. Hãy khởi chạy các tính năng nhiệm vụ khi bạn sẵn sàng.',
      actions: [{ label: 'Khởi chạy tính năng nhiệm vụ', className: 'start-account' }] });
    refs.hintWrap.querySelector(".start-account").addEventListener("click", async event => {
      event.currentTarget.disabled = true;
      try {
        const result = await bridge.invoke("instance:launch", id);
        if (!result?.ok) toast(result?.error || "Không thể khởi chạy tài khoản này", "err");
      } catch { toast('Không thể khởi chạy tài khoản này. Tài khoản đã lưu của bạn vẫn an toàn.', 'err'); }
      finally { updateDynamic(id); }
    });
  } else if (info.status === "error") {
    refs.hintWrap.innerHTML = feedbackNotice({ kind: 'error', title: 'Kết nối Discord cần được kiểm tra',
      body: info.detail || 'Nexus Utility không thể kết nối tới ứng dụng Discord của tài khoản này. Hãy thử khởi động lại.',
      actions: [...(info.recoverable ? [{ label: 'Khởi động lại Discord', className: 'retry-connection' }] : [])] });
  } else if (state.claiming.has(id)) {
    refs.hintWrap.innerHTML = feedbackNotice({ kind: 'amber', title: 'Hoàn tất xác minh Discord',
      body: 'Hãy tự giải CAPTCHA trong cửa sổ Discord của tài khoản này để nhận phần thưởng.',
      note: 'Cửa sổ sẽ tự động ẩn lại sau khi nhận thưởng xong.',
      actions: [{ label: 'Mở cửa sổ Discord', className: 'open-discord-captcha' }] });
    refs.hintWrap.querySelector('.open-discord-captcha')?.addEventListener('click', () => showQuests(id));
  } else {

  }

  if (info.status === 'ready' && info.connected && !queueError && !state.claiming.has(id) && snap?.questEnrollmentBlockedUntil > Date.now()) {
    refs.hintWrap.insertAdjacentHTML('beforeend', feedbackNotice({ kind: 'amber', className: 'daily-quest-limit',
      title: 'Đã đạt giới hạn nhiệm vụ hàng ngày của Discord',
      body: 'Có thể nhận lại nhiệm vụ mới sau: ' + new Date(snap.questEnrollmentBlockedUntil).toLocaleString('vi-VN', { dateStyle: 'medium', timeStyle: 'short' }) +
        '. Hàng đợi của bạn vẫn được giữ nguyên và sẽ tiếp tục sau thời điểm này nếu đang chạy.',
      note: 'Bạn vẫn có thể nhận các phần thưởng đã hoàn thành. Discord có thể áp dụng giới hạn này tùy theo nhóm tuổi của tài khoản.' }));
  }

  if (info.status === 'ready' && snap?.requestPauseKind === 'rate-limit') {
    const waiting = snap.rateLimitedUntil > Date.now();
    refs.hintWrap.insertAdjacentHTML('beforeend', feedbackNotice({ kind: 'amber', className: 'request-cooldown',
      title: waiting ? 'Discord yêu cầu bạn chờ' : 'Đã hết thời gian chờ của Discord',
      body: waiting ? 'Các yêu cầu nhiệm vụ được tạm dừng đến: ' + new Date(snap.rateLimitedUntil).toLocaleString('vi-VN', { dateStyle: 'medium', timeStyle: 'short' }) + '. Hàng đợi của bạn vẫn được giữ nguyên.'
        : 'Hãy dùng nút Tiếp tục trong điều khiển hàng đợi để kiểm tra kết nối và tiếp tục hàng đợi đã lưu.',
      note: waiting ? 'Nút Tiếp tục sẽ khả dụng sau khi hết thời gian chờ. Khởi động lại Discord sẽ không rút ngắn thời gian này.' : '' }));
  }

  refs.hintWrap.querySelector('.send-support-log')?.addEventListener('click', () => sendActivityLog(id));

    const retry = refs.hintWrap.querySelector(".retry-connection");
    if (retry) {
      retry.disabled = state.connectionRetries.has(id);
      retry.textContent = retry.disabled ? "Đang khởi động lại…" : "Khởi động lại Discord";
      retry.addEventListener('click', () => retryDiscordConnection(id));
    }
  }

  const account = state.accounts.find(a => a.id === id);
  const locked = info.status === "blocked" || info.status === "support";
  const live = info.connected && !locked;
  const queued = (snap && snap.queued) || 0;
  const paused = !!(snap && snap.paused);
  const lastState = snap && snap.lastState;
  const questsLoaded = !!(lastState?.questsLoaded || (Array.isArray(lastState?.quests) && lastState.quests.length > 0));
  const noEligibleQuests = questsLoaded && getQueueableQuestsForAccount(id, snap).length === 0;
  refs.btnQueue.disabled = !live || state.busy.has(id) || usesDiscordQuestList(snap) || noEligibleQuests;
  const completing = !!(lastState && lastState.questify && (lastState.questify.active || []).length);
  const coolingDown = paused && snap?.requestPauseKind === 'rate-limit' && snap.rateLimitedUntil > Date.now();
  const togglingQueue = state.queueToggles.has(id);
  refs.btnPause.disabled = !live || togglingQueue || coolingDown || (!queued && !paused && !completing);
  const pauseText = togglingQueue ? (paused ? 'Đang tiếp tục…' : 'Đang tạm dừng…') : coolingDown ? 'Đang chờ…' : paused ? (queueError ? 'Thử lại hàng đợi' : 'Tiếp tục') : 'Tạm dừng';
  if (refs.pauseLabel.textContent !== pauseText) refs.pauseLabel.textContent = pauseText;
  const pausedAttr = String(paused);
  if (refs.btnPause.dataset.paused !== pausedAttr) refs.btnPause.dataset.paused = pausedAttr;
  if (refs.btnStop) {
    refs.btnStop.disabled = !live || (!completing && !queued);
  }
  if (refs.hudPause) {
    const hudPauseText = paused ? "Tiếp tục" : "Tạm dừng";
    if (refs.hudPause.textContent !== hudPauseText) refs.hudPause.textContent = hudPauseText;
  }
  refs.btnClear.disabled = !live || !queued;
  refs.btnClaim.disabled = !live;
  refs.btnNitro.disabled=refs.btnShop.disabled=refs.btnQuests.disabled=false;
  if (refs.btnNitro.textContent !== 'Mua Nitro') refs.btnNitro.textContent='Mua Nitro';
  if (refs.btnShop.textContent !== 'Trình chọn hồ sơ') refs.btnShop.textContent='Trình chọn hồ sơ';
  refs.btnNitro.title='Chọn tín dụng Nitro cho tài khoản này';refs.btnShop.title='Tạo và lưu hồ sơ Discord';refs.btnQuests.title='Hiển thị danh sách nhiệm vụ của tài khoản này';
  const opening = state.openingPage.get(id) || null;
  refs.btnDiscordQuests.disabled=!live||!!opening;
  const dqText = opening==='quests'?'Đang mở…':'Mở Nhiệm vụ Discord';
  if (refs.btnDiscordQuests.textContent !== dqText) refs.btnDiscordQuests.textContent = dqText;
  window.ProfileMaker.setShopState(id,live,opening);
  updateAccountView(id,refs);
  updateQuestReload(id, refs);

  updateQuests(id, refs);
  updateLogs(id, refs);
}

function patchQuestRowProgress(rowRefs, ratio, isRunning, isComplete, timeText, pauseLabel) {
  if (!rowRefs) return;
  const widthStr = (ratio * 100).toFixed(2) + "%";
  const pctText = (isComplete ? 100 : Math.min(99, Math.floor(ratio * 100))) + "%";
  if (rowRefs.timeCell) {
    rowRefs.timeCell.classList.toggle("counting", isRunning);
    if (timeText != null && rowRefs.timeCell.textContent !== timeText) rowRefs.timeCell.textContent = timeText;
  }
  if (rowRefs.bar) {
    rowRefs.bar.classList.toggle("nofade", !isRunning);
    rowRefs.bar.classList.toggle("running", isRunning);
    rowRefs.bar.classList.toggle("complete", isComplete);
    if (rowRefs.bar.style.width !== widthStr) rowRefs.bar.style.width = widthStr;
  }
  if (rowRefs.pct) {
    rowRefs.pct.classList.toggle("running", isRunning);
    rowRefs.pct.classList.toggle("complete", isComplete);
    if (rowRefs.pct.textContent !== pctText) rowRefs.pct.textContent = pctText;
  }
  if (rowRefs.pauseBtn && pauseLabel && rowRefs.pauseBtn.textContent !== pauseLabel) {
    rowRefs.pauseBtn.textContent = pauseLabel;
  }
}

function tickTimers() {
  if (document.hidden) return;
  try {
    const id = state.active;
    const refs = ui.get(id);
    updateQuestReload(id, refs);
    const snap = state.snapshots.get(id);
    if (!refs || !refs.tbody || !snap || !snap.lastState) return;
    const quests = snap.lastState.quests || accountQuestsCache.get(id) || [];
    const active = (snap.lastState.questify && snap.lastState.questify.active) || [];
    refreshBadge(id);

    const questsById = new Map(quests.map(q => [q.id, q]));
    const activeById = new Map(active.map(e => [e.id, e]));

    if (refs._rowMap && refs._rowMap.size) {
      for (const [questId, rowRefs] of refs._rowMap) {
        const quest = questsById.get(questId);
        if (!quest) continue;
        const entry = activeById.get(questId);
        const prog = questProgress(quest, snap);
        const ratio = Number.isFinite(prog.ratio) ? Math.max(0, Math.min(1, prog.ratio)) : 0;
        const isComplete = prog.complete === true;
        const pauseLabel = prog.stale ? "Đang đồng bộ" : prog.confirming ? "Đang xác minh" : "Tạm dừng";
        patchQuestRowProgress(rowRefs, ratio, !!(entry && entry.status === "running"), isComplete, questTimeText(quest, entry, snap), pauseLabel);
      }
      return;
    }

    for (const tr of refs.tbody.querySelectorAll("tr[data-id]")) {
      const quest = questsById.get(tr.dataset.id);
      if (!quest) continue;
      const entry = activeById.get(quest.id);
      const prog = questProgress(quest, snap);
      const ratio = Number.isFinite(prog.ratio) ? Math.max(0, Math.min(1, prog.ratio)) : 0;
      patchQuestRowProgress({
        timeCell: tr.querySelector(".qtime"),
        bar: tr.querySelector(".progress > div"),
        pct: tr.querySelector(".pct"),
        pauseBtn: tr.querySelector(".qpause"),
      }, ratio, !!(entry && entry.status === "running"), prog.complete === true, questTimeText(quest, entry, snap),
      prog.stale ? "Đang đồng bộ" : prog.confirming ? "Đang xác minh" : "Tạm dừng");
    }
  } catch (err) {
    console.warn("tickTimers handled error:", err);
  }
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    tickTimers();
    syncEnrollCooldownTicker(state.active);
  }
});

function updateQuestProgressInDom(questId, payload, snap) {
  if (!questId) return;
  const id = (snap && snap.id) || (payload && payload.id) || state.active;
  if (id !== state.active) return;
  const refs = ui.get(id);
  if (!refs || !refs.tbody) return;

  const targetSeconds = Number.isFinite(Number(payload.targetSeconds)) && Number(payload.targetSeconds) > 0 ? Number(payload.targetSeconds) : 900;
  const elapsedSeconds = Number.isFinite(Number(payload.elapsedSeconds)) ? Number(payload.elapsedSeconds) : (Number.isFinite(Number(payload.progressPct)) ? (Number(payload.progressPct) / 100) * targetSeconds : 0);
  const remainingSeconds = Number.isFinite(Number(payload.remainingSeconds)) ? Number(payload.remainingSeconds) : Math.max(0, targetSeconds - elapsedSeconds);
  const ratio = Number.isFinite(Number(payload.progressPct)) ? Math.max(0, Math.min(1, Number(payload.progressPct) / 100)) : (targetSeconds > 0 ? Math.max(0, Math.min(1, elapsedSeconds / targetSeconds)) : 0);
  const isRunning = !!payload.running;
  const isComplete = payload.completed === true;
  const timeText = isRunning ? fmtDuration(remainingSeconds) : isComplete ? "Đã hoàn thành" : null;

  let rowRefs = refs._rowMap?.get(String(questId));
  if (!rowRefs) {
    const tr = [...refs.tbody.querySelectorAll("tr[data-id]")].find(r => r.dataset.id === String(questId));
    if (tr) {
      rowRefs = {
        tr,
        timeCell: tr.querySelector(".qtime"),
        bar: tr.querySelector(".progress > div"),
        pct: tr.querySelector(".pct"),
        pauseBtn: tr.querySelector(".qpause"),
      };
    }
  }
  patchQuestRowProgress(rowRefs, ratio, isRunning, isComplete, timeText, null);

  if (rowRefs?.tr) {
    rowRefs.tr.classList.toggle("quest-row-running", isRunning);
    const actionBtn = rowRefs.tr.querySelector(".qreward-btn");
    if (actionBtn && isRunning && !actionBtn.classList.contains("pause") && !actionBtn.classList.contains("running")) {
      actionBtn.className = "qreward-btn pause qpause";
      actionBtn.textContent = "Tạm dừng";
    }
  }

  if (refs.hud && refs.hud.style.display === "flex" && isRunning) {
    const pctStr = (ratio * 100).toFixed(1) + "%";
    if (refs.hudBar && refs.hudBar.style.width !== pctStr) refs.hudBar.style.width = pctStr;
    const remStr = fmtDuration(remainingSeconds) || "—";
    if (refs.hudTimer && refs.hudTimer.textContent !== remStr) refs.hudTimer.textContent = remStr;
  }
}

setInterval(tickTimers, 1000);

function updateQuests(id, refs) {
  try {
    _renderQuestsInternal(id, refs);
    syncEnrollCooldownTicker(id);
  } catch (err) {
    if (id === state.active) stopEnrollCooldownTicker();
    console.error("updateQuests caught error:", err);
    if (refs?.tbody) {
      refs.tbody.innerHTML =
        '<tr><td colspan="5" class="empty error" style="padding:24px;text-align:center;">' +
        'Đã xảy ra sự cố tạm thời khi cập nhật danh sách nhiệm vụ.<br/>' +
        '<button type="button" class="primary small retry-quests-btn" style="margin-top:10px;cursor:pointer;">Làm mới danh sách</button>' +
        '</td></tr>';
      refs.tbody.querySelector('.retry-quests-btn')?.addEventListener('click', () => updateQuests(id, refs));
    }
  }
}

function questAssetUrl(questId, asset) {
  if (!asset || typeof asset !== "string") return "";
  const trimmed = asset.trim();
  if (!trimmed || trimmed === "PLACEHOLDER") return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const clean = trimmed.replace(/^\/+/, "");
  if (clean.startsWith("quests/") || clean.startsWith("app-icons/") || clean.startsWith("application-assets/")) {
    return "https://cdn.discordapp.com/" + clean.split("/").map(encodeURIComponent).join("/");
  }
  const hasExt = /\.[a-z0-9]{2,5}$/i.test(clean);
  return "https://cdn.discordapp.com/quests/" + encodeURIComponent(String(questId || "")) + "/" +
    clean.split("/").map(encodeURIComponent).join("/") + (hasExt ? "" : ".png");
}

function resolveQuestIcons(q) {
  if (!q) return { primary: "", fallback1: "", fallback2: "", banner: "" };
  const appIconRaw = q.application?.icon || "";
  let legacyAppUrl = "";
  if (appIconRaw && q.application?.id) {
    legacyAppUrl = (/\.[a-z0-9]{2,5}$/i.test(appIconRaw) || appIconRaw.includes("/"))
      ? questAssetUrl(q.id, appIconRaw)
      : "https://cdn.discordapp.com/app-icons/" + encodeURIComponent(q.application.id) + "/" +
        encodeURIComponent(appIconRaw) + (appIconRaw.startsWith("a_") ? ".gif" : ".png") + "?size=128";
  }
  const banner = q.heroUrl || q.assets?.heroUrl ||
    questAssetUrl(q.id, q.assets?.hero || q.hero || q.assets?.banner || q.assets?.questBarHero || q.assets?.gameTile || q.tile);
  const rawList = [
    q.iconUrl,
    q.assets?.iconUrl,
    q.assets?.gameTileUrl,
    questAssetUrl(q.id, q.assets?.gameTile || q.assets?.gameTileDark || q.assets?.gameTileLight || q.tile),
    q.iconFallbackUrl,
    q.assets?.iconFallbackUrl,
    q.application?.iconUrl,
    q.assets?.appIconUrl,
    legacyAppUrl,
    q.assets?.logotypeUrl,
    questAssetUrl(q.id, q.assets?.logotype),
    banner,
  ];
  const unique = [];
  for (const url of rawList) {
    if (typeof url === "string" && url && !unique.includes(url)) unique.push(url);
  }
  return {
    primary: unique[0] || "",
    fallback1: unique[1] || "",
    fallback2: unique[2] || "",
    banner: banner || "",
  };
}

function questFallbackSvg(taskType) {
  const t = String(taskType || "");
  if (t.includes("VIDEO")) {
    return '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="3"/><path d="m10 9 5 3-5 3Z"/></svg>';
  }
  if (t === "STREAM_ON_DESKTOP") {
    return '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9"/><path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5"/><circle cx="12" cy="12" r="2"/><path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5"/><path d="M19.1 4.9C23 8.8 23 15.1 19.1 19"/></svg>';
  }
  if (t === "PLAY_ACTIVITY") {
    return '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3"/></svg>';
  }
  return '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="6" x2="10" y1="12" y2="12"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="15" x2="15.01" y1="13" y2="13"/><line x1="18" x2="18.01" y1="11" y2="11"/><rect width="20" height="12" x="2" y="6" rx="4"/></svg>';
}

function attachQuestImgFallback(imgEl, placeholderDisplay = "inline-flex") {
  if (!imgEl) return;
  imgEl.addEventListener("error", () => {
    if (imgEl.dataset.fallback) {
      const next = imgEl.dataset.fallback;
      delete imgEl.dataset.fallback;
      imgEl.src = next;
    } else if (imgEl.dataset.fallback2) {
      const next = imgEl.dataset.fallback2;
      delete imgEl.dataset.fallback2;
      imgEl.src = next;
    } else {
      imgEl.style.display = "none";
      if (imgEl.nextElementSibling) imgEl.nextElementSibling.style.display = placeholderDisplay;
    }
  });
}

function _renderQuestsInternal(id, refs) {
  const snap = state.snapshots.get(id);
  const account = state.accounts.find(a => a.id === id);
  const tbody = refs.tbody;
  const claimBtn = refs.btnClaim;

  const stateData = snap && snap.lastState;
  const rawQuests = (stateData && stateData.quests) || [];
  if (rawQuests.length > 0) {
    accountQuestsCache.set(id, rawQuests);
  }
  const effectiveQuests = rawQuests.length > 0 ? rawQuests : (accountQuestsCache.get(id) || []);
  const orbOnly = questSettingsForAccount(id).orbOnly;

  const search = (state.questSearch || "").trim().toLowerCase();
  const filterTab = state.questFilter || "all";
  const ignoredSet = new Set(Array.isArray(account?.ignoredQuests) ? account.ignoredQuests.map(String) : []);
  const ignoredCount = effectiveQuests.filter(q => !q.expired && !isQuestOutOfRegion(q) && ignoredSet.has(String(q.id))).length;
  const ignoredBtn = refs.filterBtns?.find(b => b.dataset.filter === "ignored");
  if (ignoredBtn) ignoredBtn.textContent = ignoredCount ? `Đã ẩn (${ignoredCount})` : "Đã ẩn";

  const outOfRegionCount = effectiveQuests.filter(q => !q.expired && isQuestOutOfRegion(q)).length;
  const outOfRegionBtn = refs.filterBtns?.find(b => b.dataset.filter === "out-of-region");
  if (outOfRegionBtn) {
    outOfRegionBtn.textContent = outOfRegionCount ? `Ngoài khu vực (${outOfRegionCount})` : "Ngoài khu vực";
    outOfRegionBtn.classList.toggle("has-count", outOfRegionCount > 0);
  }

  renderEnrollCooldown(id, refs, snap);

  let filtered = effectiveQuests.filter(q => {
    if (q.expired) return false;
    const outOfRegion = isQuestOutOfRegion(q);
    if (filterTab === "out-of-region") {
      if (!outOfRegion) return false;
    } else {
      if (outOfRegion) return false;
      const isIgnored = ignoredSet.has(String(q.id));
      if (filterTab === "ignored") return isIgnored;
      if (isIgnored) return false;
      if (orbOnly && filterTab === "all" && !q.isOrb) return false;
      if (filterTab === "supported" && q.supported !== true) return false;
      if (filterTab === "orb" && !q.isOrb) return false;
      if (filterTab === "video" && !String(q.taskType || "").includes("VIDEO")) return false;
      if (filterTab === "desktop" && !["PLAY_ON_DESKTOP", "PLAY_ON_DESKTOP_V2", "STREAM_ON_DESKTOP", "PLAY_ACTIVITY"].includes(q.taskType)) return false;
      if (filterTab === "console" && !q.consoleOnly && !["PLAY_ON_XBOX", "PLAY_ON_PLAYSTATION", "PLAY_ON_CONSOLE"].includes(q.taskType)) return false;
      if (filterTab === "completed" && !q.completedAt && !q.claimedAt) return false;
    }

    if (search) {
      const qname = (q.name || "").toLowerCase();
      const appName = (q.application?.name || "").toLowerCase();
      if (!qname.includes(search) && !appName.includes(search)) return false;
    }
    return true;
  });

  const active = (stateData && stateData.questify && stateData.questify.active) || [];
  const somethingRunning = active.some(e => e.status === "running");
  const queueBusy =
    somethingRunning ||
    active.some(e => e.status === "queued") ||
    !!(snap && (snap.queued || (snap.pending && snap.pending.length)));
  const activeIds = new Set(active.map(e => e.id));
  const pendingOrder = new Map(
    ((snap && snap.pending) || []).filter(qid => !activeIds.has(qid)).map((qid, i) => [qid, i])
  );
  const waitingCount = active.filter(e => e.status === "queued").length;

  const queuedCandidates = [];
  for (const q of effectiveQuests) {
    const entry = active.find(e => e.id === q.id);
    const isRunning = entry && entry.status === "running";
    const isQueued = !isRunning && ((entry && entry.status === "queued") || pendingOrder.has(q.id));
    if (!isQueued) continue;
    const place = (entry && entry.queuePosition) ? entry.queuePosition : (entry ? 1 : waitingCount + (pendingOrder.get(q.id) || 0) + 1);
    queuedCandidates.push({ q, place });
  }
  queuedCandidates.sort((a, b) => a.place - b.place);
  const nextUnenrolled = queuedCandidates.find(item => !item.q.enrolledAt && !item.q.enrolled);
  refs._nextUnenrolledQueuedId = nextUnenrolled ? String(nextUnenrolled.q.id) : null;

  function getQueueRank(q) {
    const entry = active.find(e => e.id === q.id);
    const isRunning = entry && entry.status === "running";
    if (isRunning) return 0;

    const isQueued = (entry && entry.status === "queued") || pendingOrder.has(q.id);
    if (isQueued) {
      const place = (entry && entry.queuePosition) ? entry.queuePosition : (entry ? 1 : waitingCount + (pendingOrder.get(q.id) || 0) + 1);
      return 1000 + place;
    }

    if (q.completedAt && !q.claimedAt) return 20000;
    if (q.claimedAt) return 100000;

    if (q.consoleOnly) return 75000;
    if (q.vpnRequired) return 80000;
    if (q.supported === false) return 90000;
    return 30000;
  }

  const defaultCmp = questRanking(id);
  const sortMode = state.questSort || "default";
  filtered.sort((a, b) => {
    const rankA = getQueueRank(a);
    const rankB = getQueueRank(b);
    if (rankA !== rankB) return rankA - rankB;
    if (sortMode === "orb-desc") {
      const oa = Math.max(a.orbPremium || 0, a.orbQuantity || 0);
      const ob = Math.max(b.orbPremium || 0, b.orbQuantity || 0);
      if (ob !== oa) return ob - oa;
    } else if (sortMode === "duration-asc") {
      const da = Number(a.taskTarget) || 999999;
      const db = Number(b.taskTarget) || 999999;
      if (da !== db) return da - db;
    } else if (sortMode === "expiry-asc") {
      const ea = a.expiresAt ? Date.parse(a.expiresAt) : Infinity;
      const eb = b.expiresAt ? Date.parse(b.expiresAt) : Infinity;
      if (ea !== eb) return ea - eb;
    } else if (sortMode === "newest") {
      const sa = a.startsAt ? Date.parse(a.startsAt) : 0;
      const sb = b.startsAt ? Date.parse(b.startsAt) : 0;
      if (sb !== sa) return sb - sa;
    }
    return defaultCmp(a, b);
  });

  const claimable = effectiveQuests.filter(q => q.completedAt && !q.claimedAt);
  const claimableOrbs = claimable.reduce((sum, q) => sum + (q.orbQuantity || 0), 0);
  claimBtn.disabled = !(snap && snap.connected) || ["blocked", "support"].includes(snap.status) || claimable.length === 0;

  const nextClaimHtml = claimableOrbs
    ? '<img class="orb-inline" src="assets/orb-mono.svg" alt=""/>' + fmtNum(claimableOrbs)
    : "";
  if (refs._lastClaimHtml !== nextClaimHtml) {
    refs._lastClaimHtml = nextClaimHtml;
    refs.claimCount.innerHTML = nextClaimHtml;
  }
  const claimDisp = claimableOrbs ? "" : "none";
  if (refs.claimCount.style.display !== claimDisp) refs.claimCount.style.display = claimDisp;

  if (refs.hud) {
    const running = active.find(e => e.status === "running");
    if (running) {
      const quest = effectiveQuests.find(q => q.id === running.id);
      const prog = quest ? questProgress(quest, snap) : null;
      if (refs.hud.style.display !== "flex") refs.hud.style.display = "flex";

      const bannerUrl = resolveQuestIcons(quest).banner || "";
      if (refs._lastHudBanner !== bannerUrl) {
        refs._lastHudBanner = bannerUrl;
        if (bannerUrl) {
          refs.hud.classList.add('has-hud-banner');
          refs.hud.style.setProperty('--hud-banner', `url('${bannerUrl.replace(/'/g, "%27")}')`);
        } else {
          refs.hud.classList.remove('has-hud-banner');
          refs.hud.style.removeProperty('--hud-banner');
        }
      }

      const hudTitleText = quest?.name || "Nhiệm vụ đang chạy";
      if (refs.hudTitle.textContent !== hudTitleText) refs.hudTitle.textContent = hudTitleText;
      const fallbackRem = (quest?.taskTarget && Number.isFinite(Number(quest.taskTarget)))
        ? Math.max(0, Number(quest.taskTarget) - (Number(prog?.pct) || 0))
        : null;
      const remVal = Number.isFinite(Number(running.remainingSeconds)) ? Number(running.remainingSeconds) : fallbackRem;
      const rem = remVal != null ? fmtDuration(remVal) : "";
      const detailText = quest?.taskType === "WATCH_VIDEO"
        ? `Đang chạy nhiệm vụ xem video • ${rem ? 'Còn lại: ' + rem : 'Đang tiến hành'}`
        : `Đang hoàn thành nhiệm vụ • ${rem ? 'Còn lại: ' + rem : 'Đang tiến hành'}`;
      if (refs.hudDetail.textContent !== detailText) refs.hudDetail.textContent = detailText;
      const ratioStr = (prog ? (prog.ratio * 100).toFixed(1) : "0") + "%";
      if (refs.hudBar.style.width !== ratioStr) refs.hudBar.style.width = ratioStr;
      const timerStr = rem || "—";
      if (refs.hudTimer.textContent !== timerStr) refs.hudTimer.textContent = timerStr;
    } else {
      if (refs.hud.style.display !== "none") refs.hud.style.display = "none";
      if (refs._lastHudBanner) {
        refs._lastHudBanner = "";
        refs.hud.classList.remove('has-hud-banner');
      }
    }
  }

  if (!filtered.length) {
    refs._lastQuestSig = "";
    refs._rowMap?.clear();
    tbody.innerHTML = "";
    const loaded = !!(stateData && stateData.questsLoaded) || effectiveQuests.length > 0;
    const visibleQuests = effectiveQuests.filter(q => !q.expired && !isQuestOutOfRegion(q));
    const filteredOut = loaded && visibleQuests.length > 0;
    const emptyOutOfRegion = filterTab === "out-of-region" && loaded && !search && outOfRegionCount === 0;
    tbody.innerHTML =
      '<tr><td colspan="5" class="empty">' +
      (snap && snap.status === "blocked"
        ? "Mở khóa tài khoản này để tải danh sách nhiệm vụ."
        : snap && snap.status === "support"
        ? "Tính năng nhiệm vụ tạm dừng khi tài khoản này đang mở để hỗ trợ."
        : !loaded
        ? "Đang tải nhiệm vụ…"
        : search
        ? "Không tìm thấy nhiệm vụ nào khớp với tìm kiếm của bạn."
        : emptyOutOfRegion
        ? "Không có nhiệm vụ nào bị giới hạn ngoài khu vực cho IP hiện tại."
        : filteredOut
        ? "Không có nhiệm vụ nào trong bộ lọc này — hãy đổi bộ lọc để xem các nhiệm vụ khác."
        : "Chưa có nhiệm vụ nào.") +
      (filteredOut || emptyOutOfRegion || search || filterTab !== "all"
        ? '<br/><button type="button" class="ghost small reset-filter-btn" style="margin-top:10px;cursor:pointer">Đặt lại bộ lọc</button>'
        : "") +
      "</td></tr>";

    const rBtn = tbody.querySelector(".reset-filter-btn");
    if (rBtn) {
      rBtn.addEventListener("click", () => {
        state.questSearch = "";
        state.questFilter = "all";
        if (refs.searchInput) refs.searchInput.value = "";
        for (const b of refs.filterBtns || []) b.classList.toggle("active", b.dataset.filter === "all");
        updateQuests(id, refs);
      });
    }
    return;
  }

  const connected = !!(snap && snap.connected && !["blocked", "support"].includes(snap.status));

  const activeById = new Map(active.map(e => [e.id, e]));
  const connectedFlag = snap && snap.connected ? 1 : 0;
  const pausedFlag = snap && snap.paused ? 1 : 0;
  const sigParts = [
    id, filterTab, search, orbOnly ? 1 : 0, connectedFlag, pausedFlag, snap?.status || "",
  ];
  for (const q of filtered) {
    const e = activeById.get(q.id);
    const isQ = (e && e.status === "queued") || pendingOrder.has(q.id);
    const isR = e && e.status === "running";
    sigParts.push([
      q.id, q.enrolledAt ? 1 : 0, q.completedAt ? 1 : 0, q.claimedAt ? 1 : 0,
      isR ? 1 : 0, isQ ? 1 : 0, e?.queuePosition ?? pendingOrder.get(q.id) ?? "",
      q.orbQuantity || 0, q.outOfRegion ? 1 : 0, q.vpnRequired ? q.targetCountry || "1" : 0, q.consoleOnly ? 1 : 0, q.supported === false ? 0 : 1, q.supportReason || "",
    ].join(":"));
  }
  const renderSig = sigParts.join("|");
  if (refs._lastQuestSig === renderSig && tbody.children.length === filtered.length) {
    for (const q of filtered) {
      const e = activeById.get(q.id);
      if (e && e.status === "running") {
        const prog = questProgress(q, snap);
        updateQuestProgressInDom(q.id, {
          targetSeconds: q.taskTarget || 900,
          progressPct: prog.ratio * 100,
          remainingSeconds: e.remainingSeconds,
          running: true,
          completed: prog.complete,
        }, snap);
      }
    }
    return;
  }
  refs._lastQuestSig = renderSig;
  tbody.innerHTML = "";
  const frag = document.createDocumentFragment();
  const rowMap = new Map();

  for (const q of filtered) {
    const prog = questProgress(q, snap);
    const entry = activeById.get(q.id);
    const isRunning = entry && entry.status === "running";
    const isQueued = !isRunning && ((entry && entry.status === "queued") || pendingOrder.has(q.id));
    const place = isQueued
      ? (entry && entry.queuePosition ? entry.queuePosition : (entry ? 1 : waitingCount + (pendingOrder.get(q.id) || 0) + 1))
      : null;

    const reward = q.orbQuantity ? fmtNum(q.orbQuantity) : null;
    const rewardHtml = reward
      ? '<img class="orb-inline" src="assets/orb-mono.svg" alt="orbs"/>' + esc(reward)
      : '<span class="qreward-other"' + (q.rewardName ? ' title="' + esc(q.rewardName) + '"' : "") +
        ">" + esc(rewardLabel(q)) + "</span>";
    const tr = document.createElement("tr");
    tr.dataset.id = q.id;

    if (isRunning) {
      tr.classList.add("quest-row-running");
    }

    let action;
    if (q.claimedAt) {
      action = '<button class="qreward-btn claimed" disabled>Đã nhận</button>';
    } else if (q.completedAt) {
      action =
        '<button class="qreward-btn claim qclaim" data-id="' + esc(q.id) + '"' +
        (connected ? "" : " disabled") + ">Nhận thưởng</button>";
    } else if (isRunning) {
      const isPaused = !!(snap && snap.paused);
      action =
        '<div class="qaction-btn-group">' +
        (isPaused
          ? '<button class="qreward-btn resume qresume" data-id="' + esc(q.id) + '"' +
            (connected ? "" : " disabled") +
            ' title="Tiếp tục nhiệm vụ">Tiếp tục</button>'
          : '<button class="qreward-btn pause qpause" data-id="' + esc(q.id) + '"' +
            (connected ? "" : " disabled") +
            ' title="Tạm dừng nhiệm vụ và hàng đợi">Tạm dừng</button>') +
        '<button class="qreward-btn stop qstop" data-id="' + esc(q.id) + '"' +
        (connected ? "" : " disabled") +
        ' title="Dừng hẳn nhiệm vụ đang chạy">Dừng</button>' +
        '</div>';
    } else if (isQueued) {
      action =
        '<button class="qreward-btn queued qdequeue" data-id="' + esc(q.id) + '"' +
        (connected ? "" : " disabled") +
        ' title="Xóa nhiệm vụ này khỏi hàng đợi">Trong hàng đợi (#' + place + ")</button>";
    } else if (isQuestOutOfRegion(q)) {
      const vpnHint = q.vpnNote || (q.targetCountryName
        ? `Chuyển VPN sang ${q.targetCountryFlag ? q.targetCountryFlag + ' ' : ''}${q.targetCountryName}${q.targetCountry ? ' (' + q.targetCountry + ')' : ''} rồi nhấn Làm mới`
        : 'Chuyển VPN sang khu vực được hỗ trợ rồi nhấn Làm mới');
      action =
        '<button type="button" class="qreward-btn vpn-needed out-of-region-btn" disabled title="' + esc(vpnHint) + '">' +
        'Ngoài khu vực (cần VPN)</button>';
    } else if (q.supported === false) {
      action =
        '<button type="button" class="qreward-btn manual-discord" data-external-url="https://discord.com/quests/' + esc(q.id) + '" ' +
        'title="Nhiệm vụ này yêu cầu hoàn thành thủ công trong Discord">Làm thủ công trên Discord ↗</button>';
    } else if (q.vpnRequired) {
      action =
        '<button class="qreward-btn vpn-needed qenqueue" data-id="' + esc(q.id) + '"' +
        (connected ? "" : " disabled") +
        ' title="' + esc(q.vpnNote || 'Nhiệm vụ này yêu cầu VPN') + '">' +
        '🌍 VPN: ' + esc(q.targetCountry || 'US') + '</button>';
    } else if (q.consoleOnly) {
      action =
        '<button class="qreward-btn console-manual qenqueue" data-id="' + esc(q.id) + '"' +
        (connected ? "" : " disabled") +
        ' title="Nhiệm vụ Console không tự động xếp hàng — nhấn để thử chạy thủ công nếu tài khoản đã liên kết Xbox/PlayStation">' +
        (queueBusy ? "Thêm hàng đợi (Console)" : "Thử chạy (Console)") + "</button>";
    } else {
      action =
        '<button class="qreward-btn qenqueue" data-id="' + esc(q.id) + '"' +
        (connected ? "" : " disabled") +
        ' title="' + (queueBusy ? "Thêm nhiệm vụ này vào hàng đợi" : "Bắt đầu hoàn thành nhiệm vụ này") + '">' +
        (queueBusy ? "Thêm hàng đợi" : "Bắt đầu") + "</button>";
    }

    const taskType = q.taskType || "";
    let typeBadge = "";
    if (q.consoleOnly) {
      typeBadge = '<span class="qbadge console" title="Nhiệm vụ này yêu cầu máy chơi game (Xbox/PlayStation)">Console</span>';
    } else if (taskType.includes("VIDEO")) {
      typeBadge = '<span class="qbadge video">Video</span>';
    } else if (taskType === "PLAY_ON_DESKTOP" || taskType === "PLAY_ON_DESKTOP_V2") {
      typeBadge = '<span class="qbadge desktop">Trò chơi</span>';
    } else if (taskType === "STREAM_ON_DESKTOP") {
      typeBadge = '<span class="qbadge stream">Phát trực tiếp</span>';
    } else if (taskType === "PLAY_ACTIVITY") {
      typeBadge = '<span class="qbadge activity">Hoạt động</span>';
    }

    let queueStatusBadge = "";
    if (isRunning) {
      queueStatusBadge = '<span class="qbadge running"><span class="qbadge-dot"></span>Đang chạy</span>';
    } else if (isQueued) {
      queueStatusBadge = '<span class="qbadge queued-badge">#' + place + ' Hàng đợi</span>';
    } else if (q.completedAt && !q.claimedAt) {
      queueStatusBadge = '<span class="qbadge claimable">Sẵn sàng nhận</span>';
    }

    let supportBadge = "";
    if (!q.completedAt && !q.claimedAt) {
      if (q.consoleOnly) {
        supportBadge = '<span class="qbadge console-hint" title="Nhiệm vụ Console không tự động đưa vào hàng đợi; cần máy Xbox/PlayStation liên kết">Cần máy Console (Xbox/PS)</span>';
      } else if (q.supportReason === 'desktop-unsupported') {
        supportBadge = '<span class="qbadge unsupported" title="Nhiệm vụ chơi game trên PC không chạy tự động trong phiên bản tùy chỉnh này">Thủ công</span>';
      } else if (q.supportReason === 'achievement-manual') {
        supportBadge = '<span class="qbadge unsupported" title="Thành tựu hoạt động này cần được hoàn thành thủ công trong Discord">Thủ công</span>';
      } else if (q.supportReason === 'activity-voice' || q.supportReason === 'stream-voice') {
        supportBadge = '<span class="qbadge voice-hint" title="Bạn cần tham gia một kênh thoại để nhiệm vụ hoạt động">Cần kênh thoại</span>';
      }
    }

    let vpnBadge = "";
    if (isQuestOutOfRegion(q) || q.vpnRequired) {
      const flag = q.targetCountryFlag || '🌍';
      const countryName = q.targetCountryName || '';
      const countryCode = q.targetCountry || '';
      const countryLabel = countryName && countryCode
        ? `${flag} ${countryName} (${countryCode})`
        : countryName
        ? `${flag} ${countryName}`
        : countryCode
        ? `${flag} ${countryCode}`
        : `${flag} VPN`;
      vpnBadge = '<span class="qbadge vpn-badge" title="' + esc(q.vpnNote || 'Nhiệm vụ này yêu cầu VPN') + '">Cần VPN: ' + esc(countryLabel) + '</span>';
    }

    const icons = resolveQuestIcons(q);
    const bannerUrl = icons.banner;
    if (bannerUrl) {
      tr.classList.add('has-quest-banner');
      tr.style.setProperty('--quest-banner', `url('${bannerUrl.replace(/'/g, "%27")}')`);
    } else {
      tr.classList.remove('has-quest-banner');
      tr.style.removeProperty('--quest-banner');
    }

    const fallbackSvg = questFallbackSvg(taskType);
    const appIcon = icons.primary
      ? '<img class="qapp-icon quest-icon-img" src="' + esc(icons.primary) + '"' +
        (icons.fallback1 ? ' data-fallback="' + esc(icons.fallback1) + '"' : '') +
        (icons.fallback2 ? ' data-fallback2="' + esc(icons.fallback2) + '"' : '') +
        ' referrerpolicy="no-referrer" loading="lazy" alt="" />' +
        '<span class="qapp-icon-placeholder" style="display:none">' + fallbackSvg + '</span>'
      : '<span class="qapp-icon-placeholder">' + fallbackSvg + '</span>';

    const expiryText = (() => {
      if (!q.expiresAt) return "";
      const ts = new Date(q.expiresAt).getTime();
      if (!Number.isFinite(ts)) return "";
      const diffMs = ts - Date.now();
      if (diffMs <= 0) return "Hết hạn";
      const days = Math.floor(diffMs / 86400000);
      const hours = Math.floor((diffMs % 86400000) / 3600000);
      if (days >= 1) return "Hết hạn: " + days + "n " + hours + "g";
      const mins = Math.max(1, Math.floor((diffMs % 3600000) / 60000));
      return "Hết hạn: " + (hours ? hours + "g " : "") + mins + "p";
    })();

    let extraStateBadge = "";
    if (!isRunning && !isQueued) {
      if (q.claimedAt) extraStateBadge = '<span class="qbadge claimed-badge">✓ Đã nhận</span>';
      else if (q.enrolledAt && !q.completedAt) extraStateBadge = '<span class="qbadge enrolled-badge">Đã nhận nhiệm vụ</span>';
    }

    const baseOrbs = Number(q.orbBase || q.orbQuantity || 0);
    const premOrbs = Number(q.orbPremium || 0);
    const nitroBonusBadge = (premOrbs > baseOrbs && baseOrbs > 0 && !q.claimedAt)
      ? '<span class="qbadge nitro-bonus-badge" title="Thưởng gói Nitro: +' + esc(fmtNum(premOrbs - baseOrbs)) + ' Orbs (tổng ' + esc(fmtNum(premOrbs)) + ')">Nitro ' + esc(fmtNum(premOrbs)) + ' (+' + esc(fmtNum(premOrbs - baseOrbs)) + ')</span>'
      : "";

    const metaParts = [];
    if (q.rewardName) metaParts.push('<span class="qmeta-chip reward-name" title="Phần thưởng">🎁 ' + esc(q.rewardName) + '</span>');
    if (taskType) metaParts.push('<span class="qmeta-chip" title="Loại nhiệm vụ">' + esc(taskLabel(taskType)) + '</span>');
    if (expiryText) metaParts.push('<span class="qmeta-chip expiry" title="Hết hạn: ' + esc(new Date(q.expiresAt).toLocaleString('vi-VN')) + '">⏳ ' + esc(expiryText) + '</span>');
    if (isQuestOutOfRegion(q)) {
      const noteText = q.vpnNote || 'Đổi VPN sang khu vực hỗ trợ rồi nhấn Làm mới.';
      metaParts.push('<span class="qmeta-chip vpn-info" title="' + esc(noteText) + '">🛡️ ' + esc(noteText) + '</span>');
    } else if (q.vpnRequired && q.targetCountryName) {
      metaParts.push('<span class="qmeta-chip vpn-info" title="' + esc(q.vpnNote || '') + '">📍 ' + esc((q.targetCountryFlag || '') + ' ' + q.targetCountryName) + '</span>');
    }

    const nameCell =
      '<div class="qname-container">' +
      appIcon +
      '<div class="qname-meta">' +
      '<span class="qtitle" title="' + esc(q.name) + '">' + esc(q.name) + '</span>' +
      (q.application?.name && q.application.name !== q.name ? '<span class="qapp-name">' + esc(q.application.name) + '</span>' : '') +
      '<div class="qbadges">' + queueStatusBadge + extraStateBadge + vpnBadge + typeBadge + supportBadge + nitroBonusBadge + '</div>' +
      (metaParts.length ? '<div class="qmeta-row">' + metaParts.join('') + '</div>' : '') +
      '</div></div>';

    const isComplete = prog.complete === true;
    const isIgnoredRow = ignoredSet.has(String(q.id));
    const isUnsupportedRow = !q.supported && !q.completedAt && !q.claimedAt && !isRunning;
    const ignoreBtnHtml = isQuestOutOfRegion(q)
      ? ""
      : isRunning
      ? '<button type="button" class="qignore-btn qskip" data-id="' + esc(q.id) + '" title="Bỏ qua nhiệm vụ bị kẹt">Bỏ qua</button>'
      : '<button type="button" class="qignore-btn qignore" data-id="' + esc(q.id) + '" title="' + (isIgnoredRow ? "Hiện lại nhiệm vụ" : (isUnsupportedRow ? "Ẩn nhiệm vụ không được hỗ trợ khỏi tài khoản này" : "Ẩn nhiệm vụ và không thêm vào hàng đợi")) + '">' + (isIgnoredRow ? "Hoàn tác" : (isUnsupportedRow ? "Ẩn khỏi tài khoản này" : "Ẩn")) + '</button>';
    tr.innerHTML =
      '<td class="qname">' + nameCell + "</td>" +
      '<td class="qreward">' + rewardHtml + "</td>" +
      '<td class="qtime" data-target="' + (q.taskTarget || 0) + '" data-id="' + esc(q.id) + '">' +
      esc(questTimeText(q, entry, snap)) + "</td>" +
      '<td class="qprogress" data-id="' + esc(q.id) + '">' +
      '<div class="progress-wrap">' +
      '<div class="progress"><div class="' + (prog.running ? 'running' : 'nofade') + (isComplete ? ' complete' : '') + '" style="width:' +
      (prog.ratio * 100).toFixed(2) + '%"></div></div>' +
      '<span class="pct' + (prog.running ? ' running' : '') + (isComplete ? ' complete' : '') + '">' + (isComplete ? 100 : Math.min(99,Math.floor(prog.ratio * 100))) + "%</span>" +
      '</div>' +
      "</td>" +
      '<td class="qaction"><div class="qaction-stack">' + action + ignoreBtnHtml + "</div></td>";
    attachQuestImgFallback(tr.querySelector(".qapp-icon"), "inline-flex");
    rowMap.set(String(q.id), {
      tr,
      timeCell: tr.querySelector(".qtime"),
      bar: tr.querySelector(".progress > div"),
      pct: tr.querySelector(".pct"),
      pauseBtn: tr.querySelector(".qpause"),
      dequeueBtn: tr.querySelector(".qdequeue"),
      queuePlace: place,
    });
    frag.appendChild(tr);
  }
  tbody.appendChild(frag);
  refs._rowMap = rowMap;

  tickTimers();

  for (const btn of tbody.querySelectorAll(".qclaim")) {
    btn.addEventListener("click", () => {
      void runWithDiscordGate(id, "Nhận thưởng", () => claim(id));
    });
  }
  for (const btn of tbody.querySelectorAll(".qpause")) {
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        const res = await bridge.invoke("quests:pause", id);
        if (res && res.ok) {
          const snap = state.snapshots.get(id);
          if (snap) snap.paused = true;
          toast("Đã tạm dừng" + (res.queued ? " — giữ " + res.queued + " nhiệm vụ trong hàng đợi" : ""));
        } else {
          toast((res && res.error) || "Không thể tạm dừng", "err");
        }
      } catch {
        toast("Không thể tạm dừng", "err");
      } finally {
        updateDynamic(id);
      }
    });
  }
  for (const btn of tbody.querySelectorAll(".qresume")) {
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        const res = await bridge.invoke("quests:resume", id);
        if (res && res.ok) {
          const snap = state.snapshots.get(id);
          if (snap) snap.paused = false;
          toast("Đang tiếp tục nhiệm vụ");
        } else {
          toast((res && res.error) || "Không thể tiếp tục", "err");
        }
      } catch {
        toast("Không thể tiếp tục", "err");
      } finally {
        updateDynamic(id);
      }
    });
  }
  for (const btn of tbody.querySelectorAll(".qstop")) {
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        const res = await bridge.invoke("quests:stopCurrent", id);
        if (!res || !res.ok) toast((res && res.error) || "Không thể dừng", "err");
        else toast("Đã dừng hẳn nhiệm vụ đang chạy");
      } catch {
        toast("Không thể dừng", "err");
      } finally {
        updateDynamic(id);
      }
    });
  }
  for (const btn of tbody.querySelectorAll(".qskip")) {
    btn.addEventListener("click", () => {
      btn.disabled = true;
      bridge.invoke("quests:stopCurrent", id).then(() => {
        toast("Đã bỏ qua nhiệm vụ.");
      }).catch(err => toast(err.message || "Không thể bỏ qua.", "err")).finally(() => { btn.disabled = false; });
    });
  }
  for (const btn of tbody.querySelectorAll(".qignore")) {
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        const res = await bridge.invoke("accounts:toggleIgnoreQuest", id, btn.dataset.id);
        if (res?.ok && res.account) {
          const idx = state.accounts.findIndex(a => a.id === id);
          if (idx >= 0) state.accounts[idx] = res.account;
          toast(res.ignored ? "Đã ẩn nhiệm vụ và sẽ không thêm vào hàng đợi." : "Đã hiện lại nhiệm vụ trong danh sách.");
          updateDynamic(id);
        } else {
          toast(res?.error || "Thao tác thất bại.", "err");
        }
      } catch (err) {
        toast(err.message || "Thao tác thất bại.", "err");
      } finally {
        btn.disabled = false;
      }
    });
  }
  for (const btn of tbody.querySelectorAll(".qdequeue")) {
    btn.addEventListener("click", () => {
      btn.disabled = true;
      bridge.invoke("quests:dequeue", id, btn.dataset.id).then(res => {
        if (res && res.ok) {
          toast("Đã xóa " + res.name + " khỏi hàng đợi");
          const snap = state.snapshots.get(id);
          if (snap) {
            snap.pending = (snap.pending || []).filter(q => q !== btn.dataset.id);
            updateDynamic(id);
          }
        } else {
          btn.disabled = false;
          toast((res && res.error) || "Không thể xóa nhiệm vụ khỏi hàng đợi", "err");
        }
      }).catch(() => { btn.disabled = false; toast("Không thể xóa nhiệm vụ khỏi hàng đợi", "err"); });
    });
  }
  for (const btn of tbody.querySelectorAll(".qenqueue, .startone")) {
    btn.addEventListener("click", () => {
      const questId = btn.dataset.id;
      const startEnqueue = () => {
        btn.disabled = true;
        bridge.invoke("quests:enqueue", id, questId).then(res => {
          if (handleDiscordGateIpcResult(res, id, "Bắt đầu nhiệm vụ", startEnqueue)) {
            btn.disabled = false;
            return;
          }
          if (res && res.ok) {
            const mins = res.waitMs ? Math.ceil(res.waitMs / 60000) : 0;
            const when =
              res.position > 1
                ? " — vị trí #" + res.position + " trong hàng đợi"
                : mins
                ? " — sẽ bắt đầu sau khoảng " + mins + " phút"
                : " — bắt đầu ngay";
            toast("Đã thêm " + res.name + " vào hàng đợi" + when);

            const snap = state.snapshots.get(id);
            if (snap) {
              snap.pending = (snap.pending || []).filter(q => q !== questId).concat(questId);
              updateDynamic(id);
            }
          } else {
            btn.disabled = false;
            toast((res && res.error) || "Không thể thêm nhiệm vụ vào hàng đợi", "err");
          }
        }).catch(() => { btn.disabled = false; toast("Không thể thêm nhiệm vụ vào hàng đợi", "err"); });
      };
      void runWithDiscordGate(id, "Bắt đầu nhiệm vụ", startEnqueue);
    });
  }
}

function updateLogs(id, refs) {
  const snap = state.snapshots.get(id);
  const hasLogs = Array.isArray(snap?.log) && snap.log.length > 0;
  if (refs.copyLog) refs.copyLog.disabled = !hasLogs;
  updateLogUploadResult(id, refs);
  if (!refs.logBox) return;

  if (!snap || !Array.isArray(snap.log)) {
    if (refs._lastLogSig !== "empty") {
      refs._lastLogSig = "empty";
      refs.logBox.innerHTML = "";
    }
    return;
  }
  const filter = accountLogFilters.get(id);
  const lastEntry = snap.log[snap.log.length - 1];
  const logSig = [
    snap.log.length,
    lastEntry ? lastEntry.t : 0,
    lastEntry ? (lastEntry.count || 1) : 0,
    filter?.level || "all",
    filter?.search || "",
  ].join("|");
  if (refs._lastLogSig === logSig) return;
  refs._lastLogSig = logSig;

  refs.logBox.innerHTML = "";
  const visible=window.LogTools.filter(snap.log, filter);
  if(refs.logCount)refs.logCount.textContent=visible.length+' / '+snap.log.length;
  const frag = document.createDocumentFragment();
  for (const line of visible) {
    const div = document.createElement("div");
    div.className='log-'+line.level;
    const time=document.createElement('span');time.className='t';time.textContent=fmtTime(line.t);
    const message=document.createElement('span');message.textContent=line.m;div.append(time,message);
    if(line.count>1){const count=document.createElement('span');count.className='log-repeat';count.textContent='×'+line.count;div.append(count);}
    frag.appendChild(div);
  }
  refs.logBox.appendChild(frag);
  refs.logBox.scrollTop = refs.logBox.scrollHeight;
}

const logUploads = new Set();
const logUploadResults = new Map();

function updateLogUploadResult(id, refs) {
  const snap = state.snapshots.get(id), sending = logUploads.has(id);
  for (const button of new Set([refs.sendLog, ...(refs.panel?.querySelectorAll('.send-support-log') || [])])) {
    if (!button) continue;
    button.disabled = sending || !Array.isArray(snap?.log) || !snap.log.length;
    button.textContent = sending ? 'Đang gửi…' : 'Gửi log về Webhook';
  }
  if (!refs.logResult) return;
  const result = logUploadResults.get(id);
  refs.logResult.textContent = result?.ok
    ? 'Đã gửi toàn bộ nhật ký về Discord Webhook!' + (result.id ? ' (Mã: ' + result.id + ')' : '')
    : result
      ? (result.error || 'Không thể gửi nhật ký về Discord Webhook.') + ' Hãy dùng nút Sao chép nhật ký để chia sẻ.'
      : '';
  refs.logResult.classList.toggle('is-ok', !!result?.ok);
  refs.logResult.classList.toggle('is-error', Boolean(result && !result.ok));
  refs.logResult.hidden = !refs.logResult.textContent;
}

async function sendActivityLog(id) {
  if (!id || logUploads.has(id)) return;
  logUploads.add(id);
  const refs = ui.get(id);
  if (refs) updateLogUploadResult(id, refs);
  try {
    const res = await bridge.invoke('support:sendLog', id);
    if (res && res.ok) {
      logUploadResults.set(id, { ok: true, id: res.id || '' });
      toast('Đã gửi toàn bộ nhật ký về Discord Webhook!');
    } else {
      const errMsg = res?.error || 'Không thể gửi nhật ký về Discord Webhook.';
      logUploadResults.set(id, { ok: false, error: errMsg });
      toast(errMsg, 'err');
    }
  } catch (err) {
    const errMsg = err?.message || 'Không thể gửi nhật ký về Discord Webhook.';
    logUploadResults.set(id, { ok: false, error: errMsg });
    toast(errMsg, 'err');
  } finally {
    logUploads.delete(id);
    const currentRefs = ui.get(id);
    if (currentRefs) updateLogUploadResult(id, currentRefs);
  }
}

const NITRO_PRELOAD_RETRY_DELAYS = [5000, 15000];
const nitroPreloads = new Map();
let nitroPreloadTimer = null, nitroPreloadRunning = false;

function cancelNitroPreloadTimer(id) {
  if (nitroPreloadTimer?.id !== id) return;
  clearTimeout(nitroPreloadTimer.timer);
  nitroPreloadTimer = null;
}

function resetNitroPreload(id) {
  nitroPreloads.delete(id);
  cancelNitroPreloadTimer(id);
}

function preloadNitroEstimate(id) {
  const identity = statusInfo(id).user?.id;
  if (!identity || !workspaceCanPreload(id) || ui.get(id)?.activeView === 'nitro') {
    cancelNitroPreloadTimer(id);
    return;
  }
  let record = nitroPreloads.get(id);
  if (!record || record.identity !== identity) {
    cancelNitroPreloadTimer(id);
    record = { identity, attempts: 0, retryAt: 0, done: false };
    nitroPreloads.set(id, record);
    while (nitroPreloads.size > 8) nitroPreloads.delete(nitroPreloads.keys().next().value);
  }
  if (currentNitroOffer(id)) record.done = true;
  if (record.done || record.attempts > NITRO_PRELOAD_RETRY_DELAYS.length) {
    cancelNitroPreloadTimer(id);
    return;
  }
  if (nitroPreloadRunning || nitroPreloadTimer?.id === id) return;
  if (nitroPreloadTimer) cancelNitroPreloadTimer(nitroPreloadTimer.id);
  const current = () => nitroPreloads.get(id) === record && statusInfo(id).user?.id === identity &&
    workspaceCanPreload(id) && ui.get(id)?.activeView !== 'nitro';
  const delay = Math.max(record.attempts ? 0 : 350, record.retryAt - Date.now());
  nitroPreloadTimer = { id, timer: setTimeout(async () => {
    nitroPreloadTimer = null;
    if (!current()) return;
    record.attempts++;
    nitroPreloadRunning = true;
    try {

      const result = await bridge.invoke('nitro:offers', id, record.attempts > 1);
      if (!current()) return;
      if (result?.ok && threeDayNitroOffer(result.offers)) {
        rememberNitroQuote(id, result);
        record.done = true;
      }
    } catch { /* A transient startup read must not require a button click. */ }
    finally {
      if (current() && !record.done) {
        record.retryAt = Date.now() + (NITRO_PRELOAD_RETRY_DELAYS[record.attempts - 1] || 0);
      }
      nitroPreloadRunning = false;
      if (state.active) preloadNitroEstimate(state.active);
    }
  }, delay) };
}

const workspacePreloads=new Map();let workspacePreloadTimer=null,workspacePreloadRunning=false;
function workspaceCanPreload(id) {
  const info=statusInfo(id),snap=state.snapshots.get(id);
  return id===state.active&&info.status==='ready'&&info.connected&&localAccessState(id)?.active===true&&!snap?.requestNote&&!snap?.trafficHold&&Date.now()>=(snap?.rateLimitedUntil||0)&&!state.nitroBuying.has(id)&&!state.nitroConfirming.has(id)&&window.ProfileMaker.busyAccountId!==id;
}
function preloadWorkspaceData(id,intent=false) {
  preloadNitroEstimate(id);
  if(!workspaceCanPreload(id)){workspacePreloads.delete(id);if(workspacePreloadTimer?.id===id){clearTimeout(workspacePreloadTimer.timer);workspacePreloadTimer=null;}return;}
  const identity=statusInfo(id).user?.id,old=workspacePreloads.get(id);
  if(old?.identity===identity&&(!intent||Date.now()<(old.retryAt||old.at+120000)))return;
  if(workspacePreloadRunning)return;
  if(workspacePreloadTimer?.id===id)return;
  if(workspacePreloadTimer)clearTimeout(workspacePreloadTimer.timer);
  workspacePreloadTimer={id,timer:setTimeout(async()=>{
    workspacePreloadTimer=null;if(!workspaceCanPreload(id))return;
    const record={identity,at:Date.now(),images:[]};workspacePreloads.set(id,record);while(workspacePreloads.size>8)workspacePreloads.delete(workspacePreloads.keys().next().value);workspacePreloadRunning=true;
    try{
      const result=await bridge.invoke('profileMaker:preload',id,window.ProfileMaker.preloadType||'all');
      if(workspacePreloads.get(id)!==record||!workspaceCanPreload(id))return;
      if(!result?.ok){record.retryAt=Math.max(Date.now()+60000,Number(result?.retryAt)||0);return;}
      document.fonts?.load('14px "PM gg sans"').catch(()=>{});
      for(const src of (result.images||[]).slice(0,2))try{const url=new URL(src);if(url.protocol==='https:'&&url.hostname==='cdn.discordapp.com'&&/\.(?:png|jpe?g|webp)$/i.test(url.pathname)){const img=new Image();img.referrerPolicy='no-referrer';img.src=url.href;record.images.push(img);}}catch{}
    }catch{record.retryAt=Date.now()+60000;}
    finally{workspacePreloadRunning=false;if(state.active!==id)preloadWorkspaceData(state.active);}
  },intent?40:350)};
}

function setAccountView(id,name) {
  if(id!==state.active||!['profile','nitro','quests'].includes(name))return;
  if(name==='profile')featureNotices.dismissFor('#main .openshop');

  if(name==='nitro'&&ui.get(id)?.activeView==='nitro'&&nitro.accountId===id&&!nitro.loading&&!state.nitroBuying.has(id)&&!state.nitroConfirming.has(id)&&window.ProfileMaker.busyAccountId!==id){void openNitroView(id,true);return;}
  state.mainView=name;updateAccountView(id,ui.get(id));
}

function updateAccountView(id,refs=ui.get(id)) {
  if(!refs?.views||id!==state.active)return;
  const name=state.mainView,changed=refs.activeView!==name;
  const info=statusInfo(id),snap=state.snapshots.get(id);
  const ready=info.status==='ready'&&info.connected&&localAccessState(id)?.active===true&&!snap?.requestNote&&!snap?.trafficHold&&Date.now()>=(snap?.rateLimitedUntil||0);
  const previousIdentity=state.viewIdentities.get(id),identity=info.user?.id;
  if((previousIdentity&&identity&&previousIdentity!==identity)||!ready){
    if(window.ProfileMaker.accountId===id)window.ProfileMaker.close();if(nitro.accountId===id)parkNitroView(true);refs.viewReady=null;
  }
  if(identity)state.viewIdentities.set(id,identity);
  if(changed){
    document.getElementById('main').scrollTop=0;
    if(name!=='nitro')cancelNitroConfirmation(id);
    window.ProfileMaker.hide();document.getElementById('nitro-view').hidden=true;
    refs.activeView=name;refs.panel.dataset.mainView=name;
    for(const [key,section]of Object.entries(refs.views))section.hidden=key!==name;
    for(const [key,button]of Object.entries({profile:refs.btnShop,nitro:refs.btnNitro,quests:refs.btnQuests})){
      button.setAttribute('aria-selected',String(key===name&&(key!=='quests'||state.questSection==='quests')));button.tabIndex=key===name?0:-1;button.closest('.stat').classList.toggle('view-active',key===name);
    }
  }

  preloadNitroEstimate(id);
  if(name==='quests'){
    const badgesSelected=state.questSection==='badges';
    refs.btnQuests?.setAttribute('aria-selected',String(!badgesSelected));
    if(refs.btnQuests)refs.btnQuests.tabIndex=badgesSelected?-1:0;
    if(refs.btnBadges){
      refs.btnBadges.setAttribute('aria-selected',String(badgesSelected));
      refs.btnBadges.tabIndex=badgesSelected?0:-1;
    }
    if(refs.badgeCard){
      refs.badgeCard.hidden=!badgesSelected;
      if(badgesSelected){
        window.BadgeFarming.render(refs.badgeCard,state.snapshots.get(id)?.badgeProgress||{});
        window.BadgeFarming.setCollapsed(refs.badgeCard,false);
      }
    }
    if(refs.questCard){
      refs.questCard.hidden=badgesSelected;
    }
    refs.views.quests.setAttribute('aria-labelledby',(badgesSelected?refs.btnBadges:refs.btnQuests).id);
    refs.viewReady=ready;if(ready)preloadWorkspaceData(id);else workspacePreloads.delete(id);
    if(!badgesSelected){
      updateQuests(id,refs);
    }
    return;
  }
  const unavailable=refs.views[name].querySelector('.view-unavailable');unavailable.hidden=ready;
  if(!ready){
    unavailable.textContent=info.status==='blocked'||info.status==='support'?'Hãy mở phiên Discord của tài khoản này và khởi chạy ('+(name==='profile'?'Trình chọn hồ sơ.':'Tín dụng Nitro.')+')':
      snap?.requestNote||snap?.trafficHold?'Các yêu cầu Discord đã tạm dừng. Hãy tiếp tục kết nối của tài khoản này trước khi thao tác.':'Đang chờ ứng dụng Discord của tài khoản này sẵn sàng…';
    if(refs.viewReady!==false||changed){if(window.ProfileMaker.accountId===id)window.ProfileMaker.close();parkNitroView(true);}
    refs.viewReady=false;return;
  }
  if(!changed&&refs.viewReady===true){if(name==='nitro')syncNitroBudget();return;}
  refs.viewReady=true;
  if(name==='profile'){
    window.ProfileMaker.open(id,refs.profileHost).then(result=>{
      if(id===state.active&&refs.activeView==='profile'&&!result?.ok)toast(result?.error||'Không thể mở Trình chọn hồ sơ.','err');
    }).catch(()=>{if(id===state.active)toast('Không thể mở Trình chọn hồ sơ. Vui lòng thử lại.','err');});
    window.ProfileMaker.setShopState(id,true,state.openingPage.get(id)||null);
    window.ProfileMaker.setPurchaseState(id,state.nitroBuying.has(id)||state.nitroConfirming.has(id));
  }else void openNitroView(id);
}

function renderMain() {
  stopEnrollCooldownTicker();
  const main = document.getElementById("main");
  if(window.ProfileMaker.accountId!==state.active)window.ProfileMaker.close();else window.ProfileMaker.park();
  parkNitroView(nitro.accountId!==state.active);
  ui.clear();
  main.innerHTML = "";

  if (!state.accounts.length) {
    main.innerHTML =
      '<div class="panel">' +
      '<div class="card welcome-card">' +
      '  <div class="welcome-hero">' +
      '    <div class="welcome-eyebrow"><span class="eyebrow-dot"></span> NEXUS UTILITY</div>' +
      '    <div class="welcome-orb-glow">' +
      '      <img src="assets/icon.png" alt="Nexus Utility" class="welcome-logo brand-hero-icon" />' +
      '    </div>' +
      '    <h2 class="welcome-title">Để nhiệm vụ tự động<br /><span class="welcome-title-accent">chạy cho bạn.</span></h2>' +
      '    <p class="welcome-subtitle">' +
      '      Tự động làm nhiệm vụ Discord, tích lũy tín dụng Nitro và mở khóa huy hiệu an toàn.' +
      '    </p>' +
      '    <div class="welcome-chips">' +
      '      <span><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg> Hàng đợi tự động</span>' +
      '      <span><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12l4 6-10 13L2 9Z"/><path d="M11 3 8 9l4 13 4-13-3-6"/><path d="M2 9h20"/></svg> Tín dụng Nitro</span>' +
      '      <span><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg> Phiên tách biệt</span>' +
      '      <span><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/></svg> Công cụ hồ sơ</span>' +
      '    </div>' +
      '  </div>' +
      '  <div id="welcome-detected-section" class="welcome-detected-section" style="display:none">' +
      '    <div class="welcome-section-badge"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg><span>Phát hiện phiên đang mở</span></div>' +
      '    <p class="welcome-detected-desc">Đã tìm thấy tài khoản Discord đang mở trên máy tính này. Kết nối trực tiếp chỉ với một cú nhấp:</p>' +
      '    <div id="welcome-session-list" class="welcome-session-list"></div>' +
      '  </div>' +
      '  <div class="welcome-actions-row">' +
      '    <button class="primary welcome-primary-btn" id="btn-welcome-add">' +
      '      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>' +
      '      <span>Kết nối tài khoản Discord đầu tiên</span>' +
      '    </button>' +
      '    <button class="ghost welcome-vpn-btn" id="btn-welcome-vpn">' +
      '      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20M12 2a14.5 14.5 0 0 1 0 20M2 12h20"/></svg>' +
      '      <span>Hướng dẫn chia luồng VPN</span>' +
      '    </button>' +
      '  </div>' +
      '  <div class="welcome-steps-grid">' +
      '    <div class="welcome-step-card">' +
      '      <div class="welcome-step-num">1</div>' +
      '      <div class="welcome-step-icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6M16 11h6"/></svg></div>' +
      '      <h3>Thêm tài khoản</h3>' +
      '      <p>Kết nối nhanh từ phiên Discord trên máy hoặc đăng nhập QR, tách biệt hoàn toàn khỏi ứng dụng chính.</p>' +
      '    </div>' +
      '    <div class="welcome-step-card">' +
      '      <div class="welcome-step-num">2</div>' +
      '      <div class="welcome-step-icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg></div>' +
      '      <h3>Chia luồng VPN</h3>' +
      '      <p>Chỉ định tuyến Nexus Utility và DiscordCanary qua VPN, giữ ping chơi game luôn ổn định.</p>' +
      '    </div>' +
      '    <div class="welcome-step-card">' +
      '      <div class="welcome-step-num">3</div>' +
      '      <div class="welcome-step-icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h12l4 6-10 13L2 9Z"/><path d="M11 3 8 9l4 13 4-13-3-6"/><path d="M2 9h20"/></svg></div>' +
      '      <h3>Tự động chạy nền</h3>' +
      '      <p>Xếp hàng nhiệm vụ xác thực qua Discord, quản lý phần thưởng và hồ sơ trên một bảng điều khiển.</p>' +
      '    </div>' +
      '  </div>' +
      '</div></div>';

    document.getElementById("btn-welcome-add").addEventListener("click", openAddDialog);
    document.getElementById("btn-welcome-vpn").addEventListener("click", openVpnGuideDialog);

    bridge.invoke("accounts:discordSessions", false).then(sessions => {
      if (!sessions || !sessions.length || state.accounts.length) return;
      const detectedSec = document.getElementById("welcome-detected-section");
      const sessionList = document.getElementById("welcome-session-list");
      if (!detectedSec || !sessionList) return;
      sessionList.innerHTML = "";
      for (const s of sessions) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "welcome-session-btn";
        const displayName = s.username || s.globalName || "Discord";
        btn.title = "Thêm tài khoản " + displayName + " chỉ với một cú nhấp";
        const defaultIndex = s.id ? Number((BigInt(s.id) >> 22n) % 6n) : 0;
        const avUrl = s.avatarUrl || (s.avatar ? "https://cdn.discordapp.com/avatars/" + s.id + "/" + s.avatar + ".png?size=64" : "https://cdn.discordapp.com/embed/avatars/" + defaultIndex + ".png");
        const avWrap = document.createElement("span");
        avWrap.className = "session-avatar";
        const avImg = document.createElement("img");
        avImg.src = avUrl;
        avImg.alt = "";
        avImg.referrerPolicy = "no-referrer";
        avImg.addEventListener("error", () => {
          avImg.style.display = "none";
          avWrap.textContent = displayName.slice(0, 1).toUpperCase();
        });
        avWrap.appendChild(avImg);
        const labelSpan = document.createElement("span");
        labelSpan.textContent = "Bắt đầu với " + displayName;
        btn.append(avWrap, labelSpan);
        btn.addEventListener("click", () => addFromSession(s));
        sessionList.appendChild(btn);
      }
      detectedSec.style.display = "";
    }).catch(() => {});

    return;
  }

  const id = state.active;
  const account = state.accounts.find(a => a.id === id);
  if (!account) return;
  const refs = {};
  const initialSafety = safetyPillDisplay(state.snapshots.get(id));

  const panel = document.createElement("div");
  panel.className = "panel";
  panel.innerHTML =
    '<section class="card hero"><div class="acc-header">' +
    '<div class="avatar"><img style="display:none" alt=""/><span></span></div>' +
    '<div class="who"><span class="name">—</span><div class="who-meta"><span class="uname"></span><button type="button" class="acc-id-pill" hidden title="Sao chép ID người dùng Discord"></button></div></div>' +
    '<div class="status-summary"><span class="badge"></span>' +
    '<span class="cooldown-note" hidden>Thời gian chờ giúp giảm giới hạn tốc độ của Discord.</span></div>' +
    '<button class="primary login-btn" style="display:none" ' +
    'title="Mở cửa sổ Discord của tài khoản này để đăng nhập">Đăng nhập</button>' +
    '<div class="acc-actions">' +
    "</div></div>" +
    '<div class="stats" role="tablist" aria-label="Chế độ xem tài khoản">' +
    '<div class="stat orbs"><div class="stat-main"><img class="art orb-gif" src="assets/orb-animated.gif" alt=""/>' +
    '<div><div class="stat-line"><strong class="s-orbs gradient-text">—</strong>' +
    '<span class="stat-extra s-orbs-extra"></span></div>' +
    '<span class="s-orbs-sub">Orbs đã thu thập</span></div></div>' +
    '<button class="tile-btn orb-fill account-nav-button openshop" type="button" role="tab">Trình chọn hồ sơ</button></div>' +
    '<div class="stat nitro"><div class="stat-main"><img class="art" src="assets/discord-nitro.svg" alt=""/>' +
    '<div><div class="stat-line"><strong class="s-nitro gradient-text">—</strong>' +
    '<span class="stat-extra s-nitro-extra"></span></div>' +
    '<span class="s-nitro-sub">tín dụng Nitro có thể đổi</span></div></div>' +
    '<button class="tile-btn nitro account-nav-button buynitro" type="button" role="tab">Mua Nitro</button></div>' +
    '<div class="stat quests"><div class="stat-main"><img class="art" src="assets/quest.png" alt=""/>' +
    '<div><div class="stat-line"><strong class="s-left gradient-text">—</strong>' +
    '<span class="stat-extra s-left-extra"></span></div>' +
    "<span>nhiệm vụ hiện có</span></div></div>" +
    '<div class="activity-nav-buttons"><button class="tile-btn quest-fill account-nav-button showquests" type="button" role="tab">Danh sách nhiệm vụ</button><button class="tile-btn badge-fill account-nav-button showbadges" type="button" role="tab" aria-selected="false">Cày huy hiệu</button></div></div>' +
    "</div></section>" +
    '<section class="promo-strip discord-promo-strip" aria-label="Cộng đồng Discord">' +
    '<span class="promo-ad-tag">CỘNG ĐỒNG</span>' +
    '<div class="promo-copy"><strong>Máy chủ Discord</strong><span>Hỗ trợ, cập nhật và giao lưu cùng cộng đồng.</span></div>' +
    '<div class="promo-links">' +
    '<button type="button" class="promo-link promo-link-primary" data-external-url="https://discord.com/invite/DWFjKmMDrG">Tham gia Discord ↗</button>' +
    '</div>' +
    '</section>' +

    '<div class="hintWrap"></div>' +
    '<div class="account-view-stack">' +
    '<div class="account-view account-quests-view" role="tabpanel">' +
    '<section class="workspace-surface quest-list-card" aria-label="Danh sách nhiệm vụ">' +
    '<header class="workspace-header"><div class="workspace-heading"><span class="workspace-heading-icon"><img src="assets/quest.png" alt=""/></span><div><h2>Danh sách nhiệm vụ</h2><p>Đưa nhiệm vụ vào hàng đợi, theo dõi tiến trình và thu thập phần thưởng.</p></div></div>' +
    '<div class="workspace-header-actions"><button class="ghost small discordquests" type="button">Mở Nhiệm vụ Discord</button><button class="ghost icon small account-quest-settings" type="button" title="Cài đặt nhiệm vụ cho hồ sơ này" aria-label="Cài đặt nhiệm vụ cho hồ sơ này"><i class="i-gear" aria-hidden="true"></i></button></div></header>' +
    '<section class="workspace-section quest-queue-section"><h3>Hàng đợi</h3><div class="actions-row">' +
    '<button class="primary queue"><svg class="queue-action-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h14M4 12h8M4 18h8m6-6v8m-4-4h8"/></svg><span>Đưa tất cả vào hàng đợi</span><span class="queueCount"></span></button>' +
    '<button class="ghost pausequeue" data-paused="false"><svg class="queue-action-icon queue-pause-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg><svg class="queue-action-icon queue-resume-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 4 12 8-12 8Z"/></svg><span class="queue-action-label">Tạm dừng</span></button>' +
    '<button class="ghost danger stopqueue" title="Dừng hẳn nhiệm vụ đang chạy"><svg class="queue-action-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor"/></svg><span>Dừng</span></button>' +
    '<button class="ghost clearqueue"><svg class="queue-action-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h14M4 12h8M4 18h8m3-5 6 6m0-6-6 6"/></svg><span>Xóa hàng đợi</span></button>' +
    '<button class="ghost reloadquests reload-control" type="button"><i class="i-reload" aria-hidden="true"></i><span>Làm mới</span></button>' +
    '<span class="spacer"></span>' +
    '<button type="button" class="ghost skip-current" data-i18n="skip">Bỏ qua nhiệm vụ</button>' +
    '<button class="green claim">Nhận thưởng <span class="claimCount"></span></button>' +
    '</div><div class="hint error feedback quest-queue-feedback" role="status" hidden>' +
    '<div class="feedback-content"><b class="feedback-title">Hàng đợi nhiệm vụ cần được kiểm tra</b>' +
    '<p class="feedback-body quest-queue-error" hidden></p>' +
    '<p class="feedback-note">Thử lại sẽ kiểm tra lại kết nối. Nếu vẫn bị từ chối, hãy dùng tùy chọn Gửi nhật ký cho Hỗ trợ.</p></div>' +
    '<div class="feedback-actions"><button class="ghost small send-support-log" type="button">Gửi nhật ký cho Hỗ trợ</button></div></div></section>' +

    '<div class="quest-active-hud" style="display:none">' +
    '<div class="hud-indicator"><span class="hud-pulse"></span><span class="hud-tag">ĐANG CHẠY</span></div>' +
    '<div class="hud-main-info"><strong class="hud-title">—</strong><span class="hud-detail">—</span></div>' +
    '<div class="hud-progress-wrap"><div class="hud-progress-bar"><div class="hud-progress-fill" style="width:0%"></div></div><span class="hud-timer">00:00</span></div>' +
    '<div class="hud-btn-group">' +
    '<button type="button" class="ghost small hud-pause-btn" title="Tạm dừng nhiệm vụ">Tạm dừng</button>' +
    '<button type="button" class="ghost small danger hud-stop-btn" title="Dừng hẳn nhiệm vụ">Dừng</button>' +
    '</div>' +
    '</div>' +

    '<div class="quest-filter-bar">' +
    '<div class="quest-search-wrap"><svg class="search-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg><input type="search" class="quest-search-input" placeholder="Tìm nhiệm vụ hoặc trò chơi..." /></div>' +
    '<div class="quest-filter-tabs">' +
    '<button type="button" class="qfilter-btn active" data-filter="all">Tất cả</button>' +
    '<button type="button" class="qfilter-btn" data-filter="supported">Được hỗ trợ</button>' +
    '<button type="button" class="qfilter-btn" data-filter="orb">Chỉ Orbs</button>' +
    '<button type="button" class="qfilter-btn" data-filter="video">Video</button>' +
    '<button type="button" class="qfilter-btn" data-filter="desktop">Trò chơi</button>' +
    '<button type="button" class="qfilter-btn" data-filter="console">Console</button>' +
    '<button type="button" class="qfilter-btn" data-filter="completed">Đã xong</button>' +
    '<button type="button" class="qfilter-btn" data-filter="ignored">Đã ẩn</button>' +
    '<button type="button" class="qfilter-btn out-of-region-tab" data-filter="out-of-region" id="filter-out-of-region">Ngoài khu vực</button>' +
    '</div>' +
    '<select class="quest-sort-select" aria-label="Sắp xếp nhiệm vụ" title="Sắp xếp nhiệm vụ">' +
    '<option value="default">Thứ tự: Mặc định</option>' +
    '<option value="orb-desc">Nhiều Orbs nhất</option>' +
    '<option value="duration-asc">Thời gian ngắn nhất</option>' +
    '<option value="expiry-asc">Sắp hết hạn</option>' +
    '<option value="newest">Mới thêm gần đây</option>' +
    '</select>' +
    '<span class="qsafety-pill' + (initialSafety.warn ? ' warn' : initialSafety.cap ? ' cap' : '') + '" title="' + esc(initialSafety.title) + '">' + esc(initialSafety.text) + '</span>' +
    '</div>' +

    '<section class="workspace-section quest-table-section" aria-label="Nhiệm vụ"><table class="quests"><thead><tr>' +
    '<th>Nhiệm vụ</th><th class="col-reward">Phần thưởng</th><th class="col-time">Thời lượng</th>' +
    '<th>Tiến độ</th><th class="col-action">Trạng thái</th>' +
    "</tr></thead><tbody></tbody></table></section>" +

    '<details class="workspace-section workspace-log log-card"><summary><span>Nhật ký hoạt động</span>' +
    '<div class="log-summary-actions">' +
    '<button type="button" class="ghost small send-log">Gửi log về Webhook</button>' +
    '<button type="button" class="ghost small copy-log">Sao chép nhật ký</button>' +
    '</div></summary>' +
    '<p class="log-upload-result" role="status" aria-live="polite" hidden></p>' +
    '<p class="log-upload-hint">Nhật ký hoạt động (đã ẩn token/mật khẩu) được tự động gửi về Discord Webhook và bạn cũng có thể nhấn gửi thủ công bất cứ lúc nào.</p>' +
    '<div class="log-controls"><select class="log-filter" aria-label="Mức nhật ký"><option value="all" data-i18n="all">Tất cả</option><option value="success" data-i18n="success">Thành công</option><option value="warn" data-i18n="warn">Cảnh báo</option><option value="error" data-i18n="error">Lỗi</option></select><input class="log-search" type="search" data-i18n-placeholder="searchLogs" aria-label="Tìm trong nhật ký" placeholder="Tìm trong nhật ký"><button type="button" class="ghost small clear-log" data-i18n="clearLogs">Xóa nhật ký</button><span class="log-count" aria-live="polite"></span></div>' +
    '<div class="logs"></div></details></section></div>' +
    '<section class="account-view account-nitro-view" role="tabpanel" hidden><div class="view-unavailable card" hidden></div><div class="nitro-view-host"></div></section>' +
    '<section class="account-view account-profile-view" role="tabpanel" hidden><div class="view-unavailable card" hidden></div><div class="profile-picker-host"></div></section></div>';

  main.appendChild(panel);

  syncGradients(panel);

  const badge = panel.querySelector(".badge");
  refs.badge = badge;
  refs.cooldownNote = panel.querySelector('.cooldown-note');
  refs.queueError = panel.querySelector('.quest-queue-error');
  refs.queueFeedback = panel.querySelector('.quest-queue-feedback');
  panel.querySelector('.quest-queue-feedback .send-support-log').addEventListener('click', () => sendActivityLog(id));
  refs.heroCard = panel.querySelector(".card.hero");
  refs.avatar = panel.querySelector(".avatar");
  refs.avatarImg = refs.avatar.querySelector("img");
  refs.avatarInitial = refs.avatar.querySelector("span");
  refs.name = panel.querySelector(".name");
  refs.uname = panel.querySelector(".uname");
  refs.uidPill = panel.querySelector(".acc-id-pill");
  if (refs.uidPill) {
    refs.uidPill.addEventListener("click", () => {
      const uid = refs.uidPill.dataset.copyId;
      if (!uid) return;
      bridge.invoke("app:copyText", uid).then(() => toast("Đã sao chép ID người dùng: " + uid)).catch(() => {});
    });
  }
  refs.sOrbs = panel.querySelector(".s-orbs");
  refs.sOrbsSub = panel.querySelector(".s-orbs-sub");
  refs.sNitro = panel.querySelector(".s-nitro");
  refs.sNitroSub = panel.querySelector(".s-nitro-sub");
  refs.sLeft = panel.querySelector(".s-left");
  refs.sOrbsExtra = panel.querySelector(".s-orbs-extra");
  refs.sNitroExtra = panel.querySelector(".s-nitro-extra");
  refs.sLeftExtra = panel.querySelector(".s-left-extra");
  refs.statOrbs = panel.querySelector(".stat.orbs");
  refs.hintWrap = panel.querySelector(".hintWrap");
  refs.panel = panel;
  refs.btnLogin = panel.querySelector(".login-btn");
  refs.btnQueue = panel.querySelector(".queue");
  refs.btnPause = panel.querySelector(".pausequeue");
  refs.pauseLabel = refs.btnPause.querySelector('.queue-action-label');
  refs.btnClear = panel.querySelector(".clearqueue");
  refs.btnClaim = panel.querySelector(".claim");
  refs.btnNitro = panel.querySelector(".buynitro");
  refs.btnShop = panel.querySelector(".openshop");
  refs.btnQuests = panel.querySelector(".showquests");
  refs.btnBadges = panel.querySelector('.showbadges');
  refs.btnDiscordQuests=panel.querySelector('.discordquests');
  panel.querySelector('.account-quest-settings').addEventListener('click',()=>openSettings(id));
  refs.views={profile:panel.querySelector('.account-profile-view'),nitro:panel.querySelector('.account-nitro-view'),quests:panel.querySelector('.account-quests-view')};
  refs.badgeCard=window.BadgeFarming.create();refs.views.quests.prepend(refs.badgeCard);
  refs.badgeCard.setVariety = enabled => saveBadgePreference(id, 'variety', enabled);
  refs.badgeCard.setTime = enabled => saveBadgePreference(id, 'time', enabled);
  refs.questCard=panel.querySelector('.quest-list-card');
  refs.badgeCard.addEventListener('badge-settings',()=>openSettings(id,'badges'));
  refs.badgeCard.addEventListener('badge-collapse',event=>{state.badgesCollapsed=event.detail.collapsed;});
  refs.btnBadges.id='account-'+id+'-nav-badges';refs.btnBadges.setAttribute('aria-controls','account-'+id+'-view-quests');
  const showQuestSection=(section,card)=>{
    if(id!==state.active)return;
    if(section==='badges')state.badgesCollapsed=false;
    state.questSection=section;
    setAccountView(id,'quests');
    updateAccountView(id,refs);
    document.getElementById('main').scrollTop=0;
  };
  refs.btnBadges.addEventListener('click',()=>{
    void runWithDiscordGate(id, 'Cày huy hiệu', () => {
      showQuestSection('badges',refs.badgeCard);
      void bridge.invoke('badges:refresh',id).catch(()=>{});
    });
  });
  refs.profileHost=panel.querySelector('.profile-picker-host');refs.profileHost.dataset.accountId=id;
  refs.nitroHost=panel.querySelector('.nitro-view-host');refs.nitroHost.dataset.accountId=id;
  refs.viewReady=null;refs.activeView=null;
  const navGateLabels={profile:'Trình chọn hồ sơ',nitro:'Mua Nitro',quests:'Danh sách nhiệm vụ'};
  for(const [name,button] of Object.entries({profile:refs.btnShop,nitro:refs.btnNitro,quests:refs.btnQuests})){
    button.id='account-'+id+'-nav-'+name;button.setAttribute('aria-controls','account-'+id+'-view-'+name);refs.views[name].id='account-'+id+'-view-'+name;refs.views[name].setAttribute('aria-labelledby',button.id);
    button.addEventListener('click',()=>{
      void runWithDiscordGate(id, navGateLabels[name], () => name==='quests'?showQuestSection('quests',refs.questCard):setAccountView(id,name));
    });
    const card=button.closest('.stat');card.classList.add('account-nav-card');
    if(name==='profile'||name==='nitro')for(const event of ['pointerenter','focusin'])card.addEventListener(event,()=>preloadWorkspaceData(id,true));
    card.addEventListener('click',event=>{
      if(button.disabled||event.target.closest('button'))return;
      button.click();button.focus({preventScroll:true});
    });
  }
  panel.querySelector('.stats').addEventListener('keydown',event=>{
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
    const buttons=[refs.btnShop,refs.btnNitro,refs.btnQuests,refs.btnBadges],index=buttons.indexOf(document.activeElement);if(index<0)return;event.preventDefault();
    const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:(index+(event.key==='ArrowRight'?1:-1)+buttons.length)%buttons.length;buttons[next].click();buttons[next].focus({preventScroll:true});
  });
  refs.btnReloadQuests = panel.querySelector(".reloadquests");
  refs.claimCount = refs.btnClaim.querySelector(".claimCount");
  refs.queueCount = refs.btnQueue.querySelector(".queueCount");
  refs.btnStop = panel.querySelector(".stopqueue");
  refs.tbody = panel.querySelector("tbody");

  refs.hud = panel.querySelector(".quest-active-hud");
  refs.hudTitle = refs.hud?.querySelector(".hud-title");
  refs.hudDetail = refs.hud?.querySelector(".hud-detail");
  refs.hudBar = refs.hud?.querySelector(".hud-progress-fill");
  refs.hudTimer = refs.hud?.querySelector(".hud-timer");
  refs.hudPause = refs.hud?.querySelector(".hud-pause-btn");
  refs.hudStop = refs.hud?.querySelector(".hud-stop-btn");
  refs.searchInput = panel.querySelector(".quest-search-input");
  refs.filterBtns = [...panel.querySelectorAll(".qfilter-btn")];
  refs.safetyPill = panel.querySelector(".qsafety-pill");
  refs.sortSelect = panel.querySelector(".quest-sort-select");
  if (refs.sortSelect) {
    refs.sortSelect.value = state.questSort || "default";
    refs.sortSelect.addEventListener("change", () => {
      state.questSort = refs.sortSelect.value || "default";
      updateQuests(id, refs);
    });
  }

  if (refs.searchInput) refs.searchInput.value = state.questSearch || "";
  for (const fbtn of refs.filterBtns || []) {
    fbtn.classList.toggle("active", fbtn.dataset.filter === (state.questFilter || "all"));
    fbtn.addEventListener("click", () => {
      for (const b of refs.filterBtns) b.classList.remove("active");
      fbtn.classList.add("active");
      state.questFilter = fbtn.dataset.filter;
      updateQuests(id, refs);
    });
  }

  refs.btnStop?.addEventListener("click", async () => {
    refs.btnStop.disabled = true;
    try {
      const res = await bridge.invoke("quests:stopCurrent", id);
      if (res && res.ok) {
        toast("Đã dừng nhiệm vụ đang chạy");
      } else {
        toast((res && res.error) || "Không thể dừng", "err");
      }
    } finally {
      refs.btnStop.disabled = false;
      updateDynamic(id);
    }
  });

  refs.hudPause?.addEventListener("click", async () => {
    const snap = state.snapshots.get(id);
    const resuming = !!(snap && snap.paused);
    refs.hudPause.disabled = true;
    try {
      const res = await bridge.invoke(resuming ? "quests:resume" : "quests:pause", id);
      if (res && res.ok) {
        if (snap) snap.paused = !resuming;
        toast(resuming ? "Đã tiếp tục nhiệm vụ" : "Đã tạm dừng nhiệm vụ");
      } else {
        toast((res && res.error) || "Thao tác thất bại", "err");
      }
    } finally {
      refs.hudPause.disabled = false;
      updateDynamic(id);
    }
  });

  refs.hudStop?.addEventListener("click", async () => {
    refs.hudStop.disabled = true;
    try {
      const res = await bridge.invoke("quests:stopCurrent", id);
      if (res && res.ok) {
        toast("Đã dừng hẳn nhiệm vụ");
      } else {
        toast((res && res.error) || "Không thể dừng", "err");
      }
    } finally {
      refs.hudStop.disabled = false;
      updateDynamic(id);
    }
  });

  refs.searchInput?.addEventListener("input", e => {
    state.questSearch = e.target.value;
    updateQuests(id, refs);
  });

  const skipButton=panel.querySelector('.skip-current');
  skipButton.addEventListener('click',async()=>{skipButton.disabled=true;try{const result=await bridge.invoke('quests:skip',id);if(!result?.ok)toast(result?.error||'Không thể bỏ qua nhiệm vụ.','err');}catch{toast('Không thể bỏ qua nhiệm vụ.','err');}finally{skipButton.disabled=false;}});
  const logFilter=panel.querySelector('.log-filter'),logSearch=panel.querySelector('.log-search');
  const savedFilter=accountLogFilters.get(id)||{level:'all',search:''};logFilter.value=savedFilter.level;logSearch.value=savedFilter.search;
  const filterLogs=()=>{accountLogFilters.set(id,{level:logFilter.value,search:logSearch.value});updateLogs(id,refs);};
  logFilter.addEventListener('change',filterLogs);logSearch.addEventListener('input',filterLogs);
  panel.querySelector('.clear-log').addEventListener('click',async()=>{try{await bridge.invoke('logs:clear',id);const snap=state.snapshots.get(id);if(snap)snap.log=[];updateLogs(id,refs);}catch{toast('Không thể xóa nhật ký.','err');}});
  refs.logCount=panel.querySelector('.log-count');
  refs.logBox = panel.querySelector(".logs");
  refs.copyLog = panel.querySelector(".copy-log");
  refs.sendLog = panel.querySelector('.send-log');
  refs.logResult = panel.querySelector('.log-upload-result');
  updateLogUploadResult(id, refs);
  if (refs.sendLog) {
    refs.sendLog.addEventListener('click', event => {
      event.preventDefault(); event.stopPropagation();
      void sendActivityLog(id);
    });
  }
  refs.copyLog.addEventListener("click", async event => {
    event.preventDefault();
    event.stopPropagation();
    await copyActivityLog(id);
  });

  refs.btnLogin.addEventListener("click", async () => {
    refs.btnLogin.disabled = true;
    try {
      const res = await bridge.invoke("instance:login", id);
      if (!res || !res.ok) toast((res && res.error) || "Không thể mở cửa sổ đăng nhập", "err");
    } catch (err) {
      toast("Không thể mở cửa sổ đăng nhập: " + (err?.message || "lỗi không xác định"), "err");
    } finally {
      refs.btnLogin.disabled = false;
    }
  });
  refs.btnQueue.addEventListener("click", () => {
    void runWithDiscordGate(id, "Đưa tất cả vào hàng đợi", () => queue(id));
  });
  refs.btnPause.addEventListener("click", async () => {
    if (state.queueToggles.has(id)) return;
    const snap = state.snapshots.get(id);
    const resuming = !!(snap && snap.paused);
    state.queueToggles.add(id);
    updateDynamic(id);
    try {
      const res = await bridge.invoke(resuming ? "quests:resume" : "quests:pause", id);
      if (res && res.ok) {
        if (snap) snap.paused = !resuming;
        if (resuming) {
          toast(res.queued ? "Đã tiếp tục hàng đợi — còn " + res.queued + " nhiệm vụ đang chờ" : "Đã tiếp tục hàng đợi");
        } else if (res.queued || res.stopped) {
          toast("Đã tạm dừng hàng đợi" + (res.stopped ? " — đã dừng nhiệm vụ đang chạy" : "") +
            (res.queued ? ", giữ " + res.queued + " nhiệm vụ trong hàng đợi" : ""));
        } else {
          toast("Chưa có nhiệm vụ nào trong hàng đợi");
        }
      } else {
        toast((res && res.error) || "Không thể thay đổi hàng đợi", "err");
      }
    } catch { toast('Không thể thay đổi hàng đợi. Lựa chọn đã lưu của bạn vẫn được giữ nguyên.', 'err'); }
    finally { state.queueToggles.delete(id); updateDynamic(id); }
  });
  refs.btnClear.addEventListener("click", async () => {
    refs.btnClear.disabled = true;
    try {
      const res = await bridge.invoke("quests:clear", id);
      if (res && res.ok) {
        const snap = state.snapshots.get(id);
        if (snap) {
          snap.pending = [];
          snap.queued = 0;
        }
        toast("Đã xóa hàng đợi (" + res.cleared + " đang chờ, " + res.stopped + " đã dừng)");
      } else {
        toast((res && res.error) || "Không thể xóa hàng đợi", "err");
      }
    } catch {
      toast("Không thể xóa hàng đợi", "err");
    } finally {
      updateDynamic(id);
    }
  });
  refs.btnClaim.addEventListener("click", () => {
    void runWithDiscordGate(id, "Nhận thưởng", () => claim(id));
  });
  refs.btnDiscordQuests.addEventListener('click', () => {
    void runWithDiscordGate(id, "Mở Nhiệm vụ Discord", () => showQuests(id));
  });
  refs.btnReloadQuests.addEventListener("click", () => reloadQuests(id));

  ui.set(id, refs);
  updateDynamic(id);
  featureNotices.reposition();
}

async function queueActionAll(btn, channel, verb) {
  btn.disabled = true;
  try {
    const res = await bridge.invoke(channel);
    const done = ((res && res.results) || []).filter(
      r => r.ok && ((r.queued || 0) > 0 || (r.stopped || 0) > 0 || (r.cleared || 0) > 0)
    ).length;
    toast(done ? "Đã " + verb + " hàng đợi của " + done + " tài khoản" : "Không có tài khoản nào đang có nhiệm vụ trong hàng đợi");
    await refreshAccounts();
    renderTabs();
    renderMain();
  } catch (err) {
    toast("Thao tác hàng loạt thất bại: " + (err?.message || "lỗi không xác định"), "err");
  } finally {
    btn.disabled = false;
  }
}

const DISCORD_INVITE_URL = "https://discord.com/invite/DWFjKmMDrG";
let pendingDiscordGate = null;
let discordGateBusy = false;
let discordGateInviteOpening = false;

async function openDiscordInviteUrl(inviteUrl, accountId) {
  const url = inviteUrl || DISCORD_INVITE_URL;
  if (discordGateInviteOpening) return { ok: false, opened: false, pending: true, url };
  discordGateInviteOpening = true;
  const joinBtn = document.getElementById("discord-gate-join");
  if (joinBtn) joinBtn.disabled = true;
  try {
    let clientRes = null;
    try {
      clientRes = await bridge.invoke("community:openDiscordInvite", accountId || state.active || undefined);
    } catch {
      clientRes = null;
    }
    if (clientRes && clientRes.ok === true && clientRes.member === true) {
      return {
        ok: true,
        joined: true,
        opened: !!clientRes.opened,
        url: clientRes.invite || url,
        method: clientRes.method || "discord-client",
      };
    }
    if (clientRes && clientRes.opened === true) {
      return {
        ok: false,
        opened: true,
        url: clientRes.invite || url,
        method: clientRes.method || "discord-client",
        reason: clientRes.reason,
      };
    }
    const ext = await bridge.invoke("app:openExternal", url);
    if (ext?.ok) return { ok: false, opened: true, url, method: "external" };
    return { ok: false, opened: false, url, error: ext?.error || clientRes?.error || "Không thể mở liên kết mời Discord." };
  } catch (err) {
    return { ok: false, opened: false, url, error: err?.message || "Không thể mở liên kết mời Discord." };
  } finally {
    discordGateInviteOpening = false;
    if (joinBtn) joinBtn.disabled = false;
  }
}

function applyDiscordInviteOpenFeedback(openResult, customOkMsg) {
  const status = document.getElementById("discord-gate-status");
  const dialogOpen = !!document.getElementById("discord-gate-dialog")?.open;
  if (!openResult || openResult.pending) return;
  if (openResult.opened || openResult.ok) {
    const msg = customOkMsg || (openResult.method === "discord-client"
      ? "Đã mở cửa sổ Discord tới máy chủ Nexus Utility — hãy bấm Tham gia trong Discord, sau đó quay lại đây để tự động tiếp tục."
      : `Đã mở link mời Discord (${openResult.url}) — hãy tham gia rồi quay lại đây để tự động tiếp tục.`);
    if (status) {
      status.classList.remove("is-error", "is-ok");
      status.textContent = msg;
    }
    if (!dialogOpen) {
      toast(msg);
    }
  } else {
    const errMsg = openResult.error || "Không thể mở liên kết mời Discord.";
    if (status) {
      status.classList.add("is-error");
      status.textContent = errMsg;
    }
    toast(errMsg, "err");
  }
}

function completeDiscordGateUnlock(actionFn) {
  const dialog = document.getElementById("discord-gate-dialog");
  const status = document.getElementById("discord-gate-status");
  if (status) {
    status.classList.remove("is-error");
    status.classList.add("is-ok");
    status.textContent = "Đã xác nhận thành viên máy chủ Discord!";
  }
  pendingDiscordGate = null;
  if (dialog?.open) dialog.close();
  toast("Đã tham gia máy chủ Discord! Đang tiếp tục...");
  return actionFn?.();
}

function openDiscordGateDialog({ accountId, featureLabel, res, onVerified, initialStatus }) {
  const dialog = document.getElementById("discord-gate-dialog");
  if (!dialog) return onVerified?.();
  const desc = document.getElementById("discord-gate-desc");
  const status = document.getElementById("discord-gate-status");
  const joinBtn = document.getElementById("discord-gate-join");
  const inviteUrlEl = document.getElementById("discord-gate-invite-url");
  const copyBtn = document.getElementById("discord-gate-copy");
  const verifyBtn = document.getElementById("discord-gate-verify");
  const inviteUrl = res?.invite || DISCORD_INVITE_URL;
  pendingDiscordGate = {
    accountId: accountId || state.active || undefined,
    featureLabel,
    onVerified,
  };
  if (joinBtn) joinBtn.dataset.externalUrl = inviteUrl;
  if (inviteUrlEl) inviteUrlEl.textContent = inviteUrl;
  if (copyBtn) copyBtn.textContent = "Sao chép link";
  if (desc) {
    desc.textContent = featureLabel
      ? `Tính năng "${featureLabel}" yêu cầu tài khoản Discord của bạn tham gia máy chủ cộng đồng Nexus Utility.`
      : "Tính năng này yêu cầu tài khoản Discord của bạn tham gia máy chủ cộng đồng Nexus Utility.";
  }
  if (status) {
    status.classList.remove("is-error", "is-ok");
    status.textContent = initialStatus
      || res?.error
      || (res?.ready === false
        ? 'Chưa thể xác minh tự động tư cách thành viên. Hãy tham gia máy chủ qua nút bên dưới rồi nhấn "Tôi đã tham gia · Kiểm tra lại".'
        : "Tài khoản hiện chưa tham gia máy chủ Discord Nexus Utility.");
  }
  if (verifyBtn) {
    verifyBtn.disabled = false;
    verifyBtn.textContent = "Tôi đã tham gia · Kiểm tra lại";
  }
  if (!dialog.open) dialog.showModal();
}

async function runWithDiscordGate(accountId, featureLabel, actionFn) {
  const targetId = accountId || state.active || undefined;
  if (discordGateBusy || discordGateInviteOpening) return;
  discordGateBusy = true;
  try {
    const res = await bridge.invoke("community:checkMembership", targetId);
    if (res && res.ok === true) {
      return actionFn();
    }
    const inviteUrl = res?.invite || DISCORD_INVITE_URL;
    openDiscordGateDialog({
      accountId: targetId,
      featureLabel,
      res,
      onVerified: actionFn,
      initialStatus: `Đang mở Discord và truy cập lời mời máy chủ (${inviteUrl})…`,
    });
    const openResult = await openDiscordInviteUrl(inviteUrl, targetId);
    if (openResult?.ok === true) {
      return completeDiscordGateUnlock(actionFn);
    }
    applyDiscordInviteOpenFeedback(openResult);
  } catch (err) {
    openDiscordGateDialog({
      accountId: targetId,
      featureLabel,
      res: { ok: false, error: err?.message || "Không thể kiểm tra tư cách thành viên máy chủ Discord." },
      onVerified: actionFn,
      initialStatus: `Đang mở Discord và truy cập lời mời máy chủ (${DISCORD_INVITE_URL})…`,
    });
    const openResult = await openDiscordInviteUrl(DISCORD_INVITE_URL, targetId);
    if (openResult?.ok === true) {
      return completeDiscordGateUnlock(actionFn);
    }
    applyDiscordInviteOpenFeedback(openResult);
  } finally {
    discordGateBusy = false;
  }
}

function handleDiscordGateIpcResult(res, accountId, featureLabel, retryFn) {
  if (res && res.discordGateRequired) {
    const inviteUrl = res?.invite || DISCORD_INVITE_URL;
    openDiscordGateDialog({
      accountId,
      featureLabel,
      res,
      onVerified: retryFn,
      initialStatus: `Đang mở Discord và truy cập lời mời máy chủ (${inviteUrl})…`,
    });
    void openDiscordInviteUrl(inviteUrl, accountId).then(openResult => {
      if (openResult?.ok === true) {
        completeDiscordGateUnlock(retryFn);
      } else {
        applyDiscordInviteOpenFeedback(openResult);
      }
    });
    return true;
  }
  return false;
}

function queue(id) {
  state.busy.add(id);
  updateDynamic(id);
  bridge.invoke("quests:queueAll", id).then(res => {
    if (handleDiscordGateIpcResult(res, id, "Đưa tất cả vào hàng đợi", () => queue(id))) return;
    const snap = state.snapshots.get(id);
    if (res && res.ok) {
      if (res.pending && snap) snap.pending = res.pending;
      toast(res.added ? "Đã thêm " + res.added + " nhiệm vụ vào hàng đợi" : "Không còn nhiệm vụ nào để thêm vào hàng đợi");
    } else {
      toast((res && res.error) || "Thêm vào hàng đợi thất bại", "err");
    }
  }).catch(() => {
    toast("Thêm vào hàng đợi thất bại", "err");
  }).finally(() => {
    state.busy.delete(id);
    updateDynamic(id);
  });
}

function claim(id) {
  state.claiming.add(id);
  updateDynamic(id);
  bridge.invoke("quests:claim", id).then(res => {
    if (handleDiscordGateIpcResult(res, id, "Nhận thưởng", () => claim(id))) {
      state.claiming.delete(id);
      return;
    }
    if (res && res.ok && res.toClaim && res.toClaim.length) {
      toast("Đã bắt đầu nhận thưởng — hãy giải CAPTCHA trong cửa sổ Discord", "warn");
      return;
    }
    state.claiming.delete(id);
    toast(res && res.ok ? "Không có phần thưởng nào cần nhận" : (res && res.error) || "Nhận thưởng thất bại", res && res.ok ? "" : "err");
    updateDynamic(id);
  }).catch(() => {
    state.claiming.delete(id);
    toast("Nhận thưởng thất bại", "err");
    updateDynamic(id);
  });
}

const questFailureReasons = {
  unsupported: "Nexus Utility không hỗ trợ loại nhiệm vụ này.",
  "unsupported-game-quest": "Nhiệm vụ chơi game trên PC không chạy tự động trong phiên bản tùy chỉnh này.",
  "voice-required": "Bạn cần tham gia một kênh thoại Discord trước cho nhiệm vụ hoạt động này.",
  "worker-unavailable": "Nexus Utility không thể khởi chạy nhiệm vụ.",
  "no-progress": "Discord không ghi nhận tiến độ mới.",
  stalled: "Discord không ghi nhận tiến độ mới trong 3 phút.",
  "request-unconfirmed": "Không thể xác minh yêu cầu Discord; không ghi lại.",
  "connection-error": "Kết nối Discord bị ngắt hoặc không phản hồi.",
  cooldown: "Discord yêu cầu chờ do giới hạn tốc độ.",
  "not-enrolled": "Nhiệm vụ chưa được nhận trên tài khoản.",
  "quest-gone": "Nhiệm vụ không còn trong danh sách của Discord.",
  "identity-changed": "Đã dừng vì phiên tài khoản Discord đã thay đổi.",
  timeout: "Nhiệm vụ đã quá thời gian chờ.",
  "enrollment-refused": "Discord không cho phép Nexus Utility khởi chạy nhiệm vụ này.",
  "enrollment-unconfirmed": "Discord không xác nhận nhiệm vụ đã bắt đầu.",
  "requires-verification": "Discord yêu cầu xác minh (CAPTCHA).",
  "verification-required": "Discord yêu cầu xác minh (CAPTCHA).",
};

function notifyQuestFailures(accountId, failures) {
  let lastSeen = state.questFailureIds.get(accountId) || 0;
  for (const failure of failures) {
    if (!Number.isSafeInteger(failure.id) || failure.id <= lastSeen) continue;
    lastSeen = failure.id;
    state.questFailureIds.set(accountId, lastSeen);
    const account = state.accounts.length > 1 ? ` (${labelOf(accountId)})` : "";
    const title = `Không thể hoàn thành ${failure.name || "nhiệm vụ này"}${account}.`;
    const reason = questFailureReasons[failure.reason];
    let next = "Hãy thử nhiệm vụ khác hoặc thử lại sau.";
    if (failure.queueContinues) next = "Hàng đợi sẽ tiếp tục.";
    else if (["unsupported", "unsupported-game-quest", "requires-verification", "verification-required", "voice-required"].includes(failure.reason)) {
      next = "Mở Nhiệm vụ Discord để kiểm tra.";
    }
    toast([title, reason, next].filter(Boolean).join(" "), "warn");
  }
}

const sentDesktopNotifications = new Set();
function notifyDesktop(title, body, dedupeKey) {
  try {
    if (state.settings?.notifications === false) return;
    if (typeof Notification === "undefined") return;
    if (dedupeKey && sentDesktopNotifications.has(dedupeKey)) return;
    if (dedupeKey) {
      sentDesktopNotifications.add(dedupeKey);
      setTimeout(() => sentDesktopNotifications.delete(dedupeKey), 10 * 60 * 1000);
    }
    if (Notification.permission === "granted") {
      new Notification(title, { body });
    } else if (Notification.permission !== "denied") {
      Notification.requestPermission().then(p => {
        if (p === "granted") new Notification(title, { body });
      }).catch(() => {});
    }
  } catch {}
}

const rafScheduler = {
  dynamicIds: new Set(),
  dynamicRaf: 0,
  tabsRaf: 0,
  progressMap: new Map(),
  progressRaf: 0,
};

function scheduleDynamicUpdate(id) {
  if (!id || id !== state.active) return;
  if (typeof requestAnimationFrame !== "function") return updateDynamic(id);
  rafScheduler.dynamicIds.add(id);
  if (rafScheduler.dynamicRaf) return;
  rafScheduler.dynamicRaf = requestAnimationFrame(() => {
    rafScheduler.dynamicRaf = 0;
    const ids = [...rafScheduler.dynamicIds];
    rafScheduler.dynamicIds.clear();
    for (const nextId of ids) updateDynamic(nextId);
  });
}

function scheduleTabsUpdate() {
  if (typeof requestAnimationFrame !== "function") return updateTabs();
  if (rafScheduler.tabsRaf) return;
  rafScheduler.tabsRaf = requestAnimationFrame(() => {
    rafScheduler.tabsRaf = 0;
    updateTabs();
  });
}

function scheduleQuestProgressUpdate(questId, payload, snap) {
  if (!questId) return;
  if (typeof requestAnimationFrame !== "function") return updateQuestProgressInDom(questId, payload, snap);
  rafScheduler.progressMap.set(String(questId), { questId, payload, snap });
  if (rafScheduler.progressRaf) return;
  rafScheduler.progressRaf = requestAnimationFrame(() => {
    rafScheduler.progressRaf = 0;
    const batch = [...rafScheduler.progressMap.values()];
    rafScheduler.progressMap.clear();
    for (const item of batch) updateQuestProgressInDom(item.questId, item.payload, item.snap);
  });
}

function handleIpc(msg) {
  const { type, payload } = msg;
  if (type === "client:status") return renderClientWarning(payload);
  if (type === 'notice:status') return renderDeveloperNotice(payload);
  if (type === "update:status") return renderUpdateBar(payload);
  if (!payload || !payload.id) return;
  const id = payload.id;
  const snap = state.snapshots.get(id) || { id, log: [] };
  state.snapshots.set(id, snap);

  switch (type) {
    case 'badges:update':
      snap.badgeProgress=payload.badgeProgress;
      if(id===state.active&&ui.get(id)?.badgeCard)window.BadgeFarming.render(ui.get(id).badgeCard,snap.badgeProgress);
      break;
    case "instance:rate-limit":
      snap.rateLimitedUntil = payload.until;
      scheduleDynamicUpdate(id);
      break;
    case "instance:drip":
      snap.queued = payload.queued;
      snap.paused = payload.paused;
      if (payload.pending) snap.pending = payload.pending;
      if (payload.nextEnrollAt !== undefined) snap.nextEnrollAt = payload.nextEnrollAt;
      if (payload.enrollIntervalMs !== undefined) snap.enrollIntervalMs = payload.enrollIntervalMs;
      if (payload.dailyEnrollCount !== undefined) snap.dailyEnrollCount = payload.dailyEnrollCount;
      if (payload.dailyEnrollLimit !== undefined) snap.dailyEnrollLimit = payload.dailyEnrollLimit;
      if (payload.requestNote !== undefined) snap.requestNote = payload.requestNote;
      if (payload.requestPauseKind !== undefined) snap.requestPauseKind = payload.requestPauseKind;
      if (payload.questHistoryError !== undefined) snap.questHistoryError = payload.questHistoryError;
      if (payload.rateLimitedUntil !== undefined) snap.rateLimitedUntil = payload.rateLimitedUntil;
      if (payload.questEnrollmentBlockedUntil !== undefined) snap.questEnrollmentBlockedUntil = payload.questEnrollmentBlockedUntil;
      if (payload.questFailures?.length) notifyQuestFailures(id, payload.questFailures);
      scheduleDynamicUpdate(id);
      break;
    case "accounts:changed":
      refreshAccounts().then(() => {
        renderTabs();
        renderMain();
      });
      break;
    case "instance:status":
      if(payload.status!=='ready'||!payload.connected){resetNitroPreload(id);workspacePreloads.delete(id);if(workspacePreloadTimer?.id===id){clearTimeout(workspacePreloadTimer.timer);workspacePreloadTimer=null;}}
      snap.status = payload.status;
      snap.statusDetail = payload.statusDetail;
      snap.connected = payload.connected;
      snap.recoverable = !!payload.recoverable;
      scheduleTabsUpdate();
      scheduleDynamicUpdate(id);
      if (payload.status === 'ready' && payload.connected) void refreshCommunityOffer();
      break;
    case "instance:access":
      if(!payload.localAccess?.active){resetNitroPreload(id);workspacePreloads.delete(id);}
      snap.localAccess = payload.localAccess || null;
      scheduleDynamicUpdate(id);
      break;
    case 'quests:finished': {
      const doneMsg = payload.manualClaim ? 'Nhiệm vụ đã hoàn thành; hãy kiểm tra phần thưởng trên Discord.' : 'Đã xác nhận hoàn thành nhiệm vụ và phần thưởng.';
      toast(doneMsg);
      notifyDesktop('Nexus Utility — Hoàn thành nhiệm vụ', doneMsg, 'done:' + (payload.id || '') + ':' + (payload.questId || ''));
      break;
    }
    case 'quests:run-summary':
      document.dispatchEvent(new CustomEvent('orb:run-summary', { detail: payload }));
      break;
    case "quests:progress": {
      if (!snap.lastState) snap.lastState = {};
      if (!snap.lastState.questify) snap.lastState.questify = { present: true, active: [] };
      if (!snap.lastState.questify.active) snap.lastState.questify.active = [];
      let entry = snap.lastState.questify.active.find(e => e.id === payload.questId);
      if (!entry && payload.running) {
        entry = { id: payload.questId, status: "running" };
        snap.lastState.questify.active.unshift(entry);
      }
      if (entry) {
        if (payload.progressPct != null) entry.progress = payload.progressPct;
        if (payload.elapsedSeconds != null) entry.elapsedSeconds = payload.elapsedSeconds;
        if (payload.remainingSeconds != null) entry.remainingSeconds = payload.remainingSeconds;
        if (payload.targetSeconds != null) entry.targetSeconds = payload.targetSeconds;
        if (payload.running != null) entry.status = payload.running ? "running" : payload.completed ? "completed" : "stopped";
        entry.confirmed = payload.confirmed === true;
        entry.completed = payload.completed === true;
      }
      scheduleQuestProgressUpdate(payload.questId, payload, snap);
      break;
    }
    case "quests:update":
      snap.lastState = payload.state;
      snap.lastStateAt = Date.now();
      if (payload.pending) snap.pending = payload.pending;
      if (payload.queued !== undefined) snap.queued = payload.queued;
      if (payload.paused !== undefined) snap.paused = payload.paused;
      if (payload.nextEnrollAt !== undefined) snap.nextEnrollAt = payload.nextEnrollAt;
      if (payload.enrollIntervalMs !== undefined) snap.enrollIntervalMs = payload.enrollIntervalMs;
      if (payload.dailyEnrollCount !== undefined) snap.dailyEnrollCount = payload.dailyEnrollCount;
      if (payload.dailyEnrollLimit !== undefined) snap.dailyEnrollLimit = payload.dailyEnrollLimit;
      if (payload.rateLimitedUntil !== undefined) snap.rateLimitedUntil = payload.rateLimitedUntil;
      if (payload.questEnrollmentBlockedUntil !== undefined) snap.questEnrollmentBlockedUntil = payload.questEnrollmentBlockedUntil;
      if (payload.requestNote !== undefined) snap.requestNote = payload.requestNote;
      if (payload.requestPauseKind !== undefined) snap.requestPauseKind = payload.requestPauseKind;
      if (payload.questHistoryError !== undefined) snap.questHistoryError = payload.questHistoryError;
      if (payload.state && payload.state.user) snap.user = payload.state.user;
      scheduleDynamicUpdate(id);
      break;
    case "instance:log":
      snap.log = payload.log;
      {
        const refs = ui.get(id);
        if (refs && refs.logBox) updateLogs(id, refs);
      }
      break;
    case "instance:queue-result":
      break;
    case "instance:claim":
      break;
    case "instance:claim-done":
      state.claiming.delete(id);
      if (payload.aborted) {
        toast("Đã hủy nhận thưởng cho " + labelOf(id) + ": " + payload.reason);
      } else if (!payload.silent) {
        toast("Đã nhận tất cả phần thưởng cho " + labelOf(id));
      }
      scheduleDynamicUpdate(id);
      break;
    case "instance:win":
      snap.windowVisible = payload.visible;
      break;
  }
}

let addMode = "manual";
let addingAccount = false;
let pickerRequest = 0;

let tokenVerifyTimer = null;
let verifiedTokenUser = null;

async function checkTokenInput(token) {
  const preview = document.getElementById("token-preview");
  const loading = document.getElementById("token-loading");
  const errDiv = document.getElementById("token-error");
  const submitBtn = document.querySelector('#add-account-form button[type="submit"]');
  const avatarImg = document.getElementById("token-preview-avatar");
  const nameEl = document.getElementById("token-preview-name");
  const idEl = document.getElementById("token-preview-id");

  verifiedTokenUser = null;
  if (!token) {
    if (preview) preview.style.display = "none";
    if (loading) loading.style.display = "none";
    if (errDiv) errDiv.style.display = "none";
    if (submitBtn && addMode === "token") {
      submitBtn.textContent = "Thêm Token";
      submitBtn.disabled = false;
    }
    return;
  }

  if (loading) loading.style.display = "flex";
  if (errDiv) errDiv.style.display = "none";
  if (preview) preview.style.display = "none";
  if (submitBtn && addMode === "token") submitBtn.disabled = true;

  try {
    const res = await bridge.invoke("accounts:verifyToken", token);
    if (loading) loading.style.display = "none";
    if (res && res.ok && res.user) {
      verifiedTokenUser = res.user;
      if (preview) preview.style.display = "flex";
      if (avatarImg) avatarImg.src = res.user.avatarUrl;
      if (nameEl) nameEl.textContent = res.user.globalName ? (res.user.username + " (" + res.user.globalName + ")") : res.user.username;
      if (idEl) idEl.textContent = "ID: " + res.user.id + (res.user.nitro ? " • Nitro ✨" : "");
      if (submitBtn && addMode === "token") {
        submitBtn.textContent = "Thêm " + (res.user.username || "tài khoản");
        submitBtn.disabled = false;
      }
    } else {
      if (errDiv) {
        errDiv.textContent = (res && res.error) || "Token không hợp lệ hoặc đã hết hạn!";
        errDiv.style.display = "block";
      }
      if (submitBtn && addMode === "token") {
        submitBtn.textContent = "Token không hợp lệ";
        submitBtn.disabled = true;
      }
    }
  } catch (err) {
    if (loading) loading.style.display = "none";
    if (errDiv) {
      errDiv.textContent = "Lỗi: " + err.message;
      errDiv.style.display = "block";
    }
    if (submitBtn && addMode === "token") {
      submitBtn.textContent = "Lỗi";
      submitBtn.disabled = true;
    }
  }
}

function setAddMethod(mode) {
  addMode = mode;
  const toggle = document.getElementById("method-toggle");
  if (toggle) {
    for (const btn of toggle.querySelectorAll(".method-btn")) {
      btn.classList.toggle("active", btn.dataset.method === mode);
    }
  }
  const cred = document.getElementById("auth-credentials");
  const tok = document.getElementById("auth-token");
  document.getElementById("auth-manual").style.display = mode === "manual" ? "" : "none";
  const submitBtn = document.querySelector('#add-account-form button[type="submit"]');
  if (submitBtn) {
    submitBtn.textContent = mode === "manual" ? "Mở đăng nhập Discord" : mode === "token" ? (verifiedTokenUser ? ("Thêm " + verifiedTokenUser.username) : "Thêm Token") : "Thêm";
    submitBtn.disabled = false;
  }
  if (cred) cred.style.display = mode === "credentials" ? "" : "none";
  if (tok) tok.style.display = mode === "token" ? "" : "none";
  const form = document.getElementById("add-account-form");
  if (form) {
    form.querySelector('[name="username"]').required = mode === "credentials";
    form.querySelector('[name="password"]').required = mode === "credentials";
    form.querySelector('[name="token"]').required = mode === "token";
    const tokenInput = form.querySelector('[name="token"]');
    if (tokenInput && !tokenInput.dataset.wired) {
      tokenInput.dataset.wired = "1";
      tokenInput.addEventListener("input", e => {
        clearTimeout(tokenVerifyTimer);
        tokenVerifyTimer = setTimeout(() => checkTokenInput(e.target.value), 350);
      });
      tokenInput.addEventListener("paste", () => {
        clearTimeout(tokenVerifyTimer);
        tokenVerifyTimer = setTimeout(() => checkTokenInput(tokenInput.value), 50);
      });
    }
    if (mode === "token" && tokenInput && tokenInput.value.trim()) {
      checkTokenInput(tokenInput.value.trim());
    }
  }
}

async function removeAccount(id) {
  const account = state.accounts.find(a => a.id === id);
  const label = account ? account.label : id;
  const ok = await confirmDialog({
    title: "Bạn có muốn xóa tài khoản này không?",
    bodyHtml:
      "<p><b>" + esc(label) + "</b> sẽ bị xóa và phiên Discord chạy nền sẽ được dừng lại.</p>",
    confirmLabel: "Xóa",
    confirmClass: "danger",
  });
  if (!ok) return;
  try {
    await bridge.invoke("accounts:remove", id);
    await refreshAccounts();
    renderTabs();
    renderMain();
    toast("Đã xóa tài khoản");
  } catch (err) {
    toast("Không thể xóa tài khoản: " + (err?.message || "lỗi không xác định"), "err");
  }
}

let vpnPathsCache = null;

async function openVpnGuideDialog() {
  const dialog = document.getElementById("vpn-guide-dialog");
  if (!dialog) return;

  const appCode = document.getElementById("vpn-path-app");
  const discordCode = document.getElementById("vpn-path-discord");

  if (!dialog.dataset.wireDone) {
    dialog.dataset.wireDone = "1";

    const tabBtns = dialog.querySelectorAll(".vpn-tab-btn");
    const tabContents = dialog.querySelectorAll(".vpn-tab-content");
    tabBtns.forEach(btn => {
      btn.addEventListener("click", () => {
        tabBtns.forEach(b => b.classList.remove("active"));
        tabContents.forEach(c => (c.style.display = "none"));
        btn.classList.add("active");
        const targetId = "vtab-" + btn.dataset.vtab;
        const targetEl = document.getElementById(targetId);
        if (targetEl) targetEl.style.display = "";
      });
    });

    const copyBtns = [
      { id: "vpn-copy-app", codeId: "vpn-path-app" },
      { id: "vpn-copy-discord", codeId: "vpn-path-discord" },
    ];
    copyBtns.forEach(({ id, codeId }) => {
      const btn = document.getElementById(id);
      if (btn) {
        btn.addEventListener("click", async () => {
          const text = document.getElementById(codeId)?.textContent?.trim();
          if (!text || text === "Đang tải...") return;
          try {
            const copied = await bridge.invoke("app:copyText", text);
            if (!copied?.ok) throw new Error(copied?.error || "copy failed");
            const origHtml = btn.innerHTML;
            btn.innerHTML = '<span>Đã sao chép! ✓</span>';
            btn.classList.add("copied");
            toast("Đã sao chép đường dẫn tệp vào bảng tạm.");
            setTimeout(() => {
              btn.innerHTML = origHtml;
              btn.classList.remove("copied");
            }, 2000);
          } catch {
            toast("Sao chép thất bại.", "err");
          }
        });
      }
    });

    const openAppBtn = document.getElementById("vpn-open-app");
    if (openAppBtn) {
      openAppBtn.addEventListener("click", async () => {
        const text = document.getElementById("vpn-path-app")?.textContent?.trim();
        if (!text || text === "Đang tải...") return;
        try {
          const res = await bridge.invoke("app:openFolder", text);
          if (!res?.ok) toast(res?.error || "Không thể mở thư mục.", "err");
        } catch {
          toast("Không thể mở thư mục.", "err");
        }
      });
    }

    const openDiscordBtn = document.getElementById("vpn-open-discord");
    if (openDiscordBtn) {
      openDiscordBtn.addEventListener("click", async () => {
        const text = document.getElementById("vpn-path-discord")?.textContent?.trim();
        if (!text || text === "Đang tải...") return;
        try {
          const res = await bridge.invoke("app:openFolder", text);
          if (!res?.ok) toast(res?.error || "Thư mục ứng dụng Discord chưa sẵn sàng.", "err");
        } catch {
          toast("Không thể mở thư mục.", "err");
        }
      });
    }

    const checkIpBtn = document.getElementById("vpn-check-ip");
    if (checkIpBtn) {
      checkIpBtn.addEventListener("click", async () => {
        const summary = document.getElementById("vpn-ip-summary");
        const hint = document.getElementById("vpn-ip-hint");
        checkIpBtn.disabled = true;
        checkIpBtn.textContent = "Đang kiểm tra…";
        if (summary) summary.textContent = "Đang kiểm tra kết nối…";
        try {
          const res = await bridge.invoke("app:checkVpnIp");
          if (res?.ok) {
            const country = res.country || "??";
            const label = res.countryName ? `${res.countryName} (${country})` : country;
            if (summary) summary.textContent = `${label}${res.ip ? " · " + res.ip : ""}`;
            if (hint) hint.textContent = country === "TR"
              ? "Hiện đang nhận diện IP Thổ Nhĩ Kỳ. Hãy kết nối VPN để làm các nhiệm vụ giới hạn khu vực."
              : "Kết nối VPN / quốc gia khác có vẻ đang hoạt động. Các nhiệm vụ sẽ chạy qua quốc gia này.";
          } else {
            if (summary) summary.textContent = "Không thể xác minh";
            if (hint) hint.textContent = res?.error || "Hãy kiểm tra kết nối Internet hoặc VPN của bạn.";
          }
        } catch {
          if (summary) summary.textContent = "Không thể xác minh";
          if (hint) hint.textContent = "Đã xảy ra lỗi khi kiểm tra kết nối.";
        } finally {
          checkIpBtn.disabled = false;
          checkIpBtn.textContent = "Kiểm tra kết nối";
        }
      });
    }
  }

  if (appCode) appCode.textContent = "Đang tải...";
  if (discordCode) discordCode.textContent = "Đang tải...";

  if (!dialog.open) dialog.showModal();

  try {
    const paths = await bridge.invoke("app:getVpnPaths");
    vpnPathsCache = paths;
    if (appCode) appCode.textContent = paths?.appExe || "Không tìm thấy";
    if (discordCode) discordCode.textContent = paths?.discordExe || (paths?.clientDir ? paths.clientDir + "\\DiscordCanary.exe" : "Đang chuẩn bị...");
  } catch (err) {
    if (appCode) appCode.textContent = "Lỗi: " + err.message;
    if (discordCode) discordCode.textContent = "Lỗi: " + err.message;
  }
}

function openAddDialog() {
  const dialog = document.getElementById("add-account-dialog");
  const form = document.getElementById("add-account-form");
  document.getElementById("add-account-title").textContent = "Thêm tài khoản";
  form.querySelector('[name="username"]').value = "";
  form.querySelector('[name="password"]').value = "";
  form.querySelector('[name="token"]').value = "";
  verifiedTokenUser = null;
  const preview = document.getElementById("token-preview");
  const loading = document.getElementById("token-loading");
  const errDiv = document.getElementById("token-error");
  if (preview) preview.style.display = "none";
  if (loading) loading.style.display = "none";
  if (errDiv) errDiv.style.display = "none";
  setAddMethod("manual");
  dialog.showModal();
  loadSessionPicker(true);
  document.getElementById("session-refresh").focus();
}

function setAddingAccount(busy) {
  addingAccount = busy;
  document.querySelectorAll("#add-account-form button").forEach(button => { button.disabled = busy; });
}
function closeAddDialog() {
  document.getElementById("add-account-form").reset();
  verifiedTokenUser = null;
  const preview = document.getElementById("token-preview");
  const loading = document.getElementById("token-loading");
  const errDiv = document.getElementById("token-error");
  if (preview) preview.style.display = "none";
  if (loading) loading.style.display = "none";
  if (errDiv) errDiv.style.display = "none";
  document.getElementById("add-account-dialog").close();
}
async function submitAccount() {
  if (addingAccount) return;
  const form = document.getElementById("add-account-form");
  const tokenVal = form.querySelector('[name="token"]').value.trim();
  if (addMode === "token" && !tokenVal) {
    toast("Vui lòng dán token Discord của bạn.", "err");
    return;
  }
  setAddingAccount(true);
  const auth =
    addMode === "manual" ? null : addMode === "token"
      ? { type: "token", token: tokenVal }
      : {
          type: "credentials",
          username: form.querySelector('[name="username"]').value.trim(),
          password: form.querySelector('[name="password"]').value,
        };
  const groupVal = form.querySelector('[name="group"]')?.value?.trim() || null;
  try {
    const account = await bridge.invoke("accounts:add", {
      auth,
      group: groupVal,
      identity: verifiedTokenUser || undefined,
      label: verifiedTokenUser?.username || undefined,
      discordId: verifiedTokenUser?.id || undefined,
    });
    state.active = account.id;
    toast(addMode === "manual" ? "Đã thêm tài khoản — hãy hoàn tất đăng nhập trên Discord." : "Đã thêm " + (verifiedTokenUser?.username || "tài khoản") + " thành công! Hồ sơ và tên đã được tải.");
  } catch (err) {
    toast("Không thể lưu: " + err.message, "err");
    return;
  } finally {
    setAddingAccount(false);
  }
  closeAddDialog();
  await refreshAccounts();
  renderTabs();
  renderMain();
}

async function loadSessionPicker(force) {
  const wrap = document.getElementById("session-picker");
  if (!wrap) return;
  const capabilities=await bridge.invoke('app:capabilities').catch(()=>null);
  if(capabilities?.automaticAccountDiscovery===false){
    wrap.style.display='none';
    document.getElementById('account-login-label').textContent='Đăng nhập vào tài khoản Discord của bạn:';
    return;
  }
  const refresh = document.getElementById("session-refresh");
  if (refresh && !refresh.dataset.bound) {
    refresh.dataset.bound = "1";
    refresh.addEventListener("click", () => loadSessionPicker(true));
  }
  const request = ++pickerRequest;
  let sessions = [];
  document.getElementById("session-empty").textContent = "Đang quét các tài khoản Discord trên máy tính…";
  if (refresh) refresh.disabled = true;
  try {
    sessions = await bridge.invoke("accounts:discordSessions", force);
  } catch {
    sessions = [];
  }
  if (request !== pickerRequest) return;
  if (refresh) refresh.disabled = addingAccount;
  document.getElementById("session-empty").textContent = "Không tìm thấy tài khoản Discord nào đang mở hoặc đã lưu trên máy tính này.";
  wrap.style.display = "";
  const list = document.getElementById("session-list");
  const empty = document.getElementById("session-empty");
  if (list) {
    list.style.display = sessions.length ? "" : "none";
    list.innerHTML = "";
  }
  if (empty) empty.style.display = sessions.length ? "none" : "";

  const addAllBtn = document.getElementById("session-add-all");
  const unadded = sessions.filter(s => !s.alreadyAdded);
  if (addAllBtn) {
    addAllBtn.style.display = unadded.length > 1 ? "" : "none";
    if (!addAllBtn.dataset.bound) {
      addAllBtn.dataset.bound = "1";
      addAllBtn.addEventListener("click", async () => {
        if (addingAccount) return;
        setAddingAccount(true);
        try {
          const res = await bridge.invoke("accounts:addAllSessions");
          if (res && res.count > 0) {
            toast(`Đã thêm thành công ${res.count} tài khoản Discord!`, "ok");
            closeAddDialog();
            await refreshAccounts();
            renderTabs();
            renderMain();
          } else {
            toast("Không tìm thấy tài khoản mới nào để thêm.", "err");
          }
        } catch (err) {
          toast("Không thể thêm tài khoản: " + err.message, "err");
        } finally {
          setAddingAccount(false);
        }
      });
    }
  }

  for (const s of sessions) {
    const card = document.createElement("div");
    card.className = "session-card";

    const left = document.createElement("div");
    left.className = "session-card-left";

    const avWrap = document.createElement("div");
    avWrap.className = "session-card-avatar-wrap";
    const img = document.createElement("img");
    img.className = "session-card-avatar";
    const defaultIndex = s.id ? Number((BigInt(s.id) >> 22n) % 6n) : 0;
    img.src = s.avatarUrl || (s.avatar ? "https://cdn.discordapp.com/avatars/" + s.id + "/" + s.avatar + ".png?size=128" : "https://cdn.discordapp.com/embed/avatars/" + defaultIndex + ".png");
    img.alt = s.username;
    img.referrerPolicy = "no-referrer";
    img.onerror = () => {
      img.style.display = "none";
      const fallback = document.createElement("div");
      fallback.className = "session-card-avatar";
      fallback.textContent = (s.username || "D").slice(0, 1).toUpperCase();
      avWrap.insertBefore(fallback, avWrap.firstChild);
    };
    avWrap.appendChild(img);

    const dot = document.createElement("span");
    dot.className = "session-card-dot";
    avWrap.appendChild(dot);
    left.appendChild(avWrap);

    const info = document.createElement("div");
    info.className = "session-card-info";

    const names = document.createElement("div");
    names.className = "session-card-names";
    const displayName = document.createElement("span");
    displayName.className = "session-card-display-name";
    displayName.textContent = s.globalName || s.username;
    const handle = document.createElement("span");
    handle.className = "session-card-handle";
    handle.textContent = "@" + s.username;
    names.appendChild(displayName);
    names.appendChild(handle);
    info.appendChild(names);

    const meta = document.createElement("div");
    meta.className = "session-card-meta";

    const srcPill = document.createElement("span");
    srcPill.className = "session-source-pill";
    srcPill.textContent = (s.source && s.source.startsWith("Discord") ? "🎮 " : "🌐 ") + (s.source || "Discord");
    meta.appendChild(srcPill);

    const idPill = document.createElement("span");
    idPill.className = "session-id-pill";
    idPill.textContent = "ID: " + s.id;
    meta.appendChild(idPill);

    if (s.maskedToken) {
      const tokenPill = document.createElement("div");
      tokenPill.className = "session-token-pill";
      tokenPill.title = "Nhấn để sao chép toàn bộ token vào bảng tạm";
      tokenPill.innerHTML = '<code class="session-masked-code">' + esc(s.maskedToken) + '</code>' +
        '<svg class="session-copy-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
      tokenPill.addEventListener("click", (e) => {
        e.stopPropagation();
        if (s.token) {
          navigator.clipboard.writeText(s.token).then(() => {
            toast("Đã sao chép token vào bảng tạm!", "ok");
          }).catch(() => {
            toast("Token: " + s.token);
          });
        }
      });
      meta.appendChild(tokenPill);
    }

    info.appendChild(meta);
    left.appendChild(info);
    card.appendChild(left);

    const action = document.createElement("div");
    action.className = "session-card-action";
    if (s.alreadyAdded) {
      const addedPill = document.createElement("span");
      addedPill.className = "session-added-pill";
      addedPill.textContent = "✓ Đã thêm";
      action.appendChild(addedPill);
    } else {
      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "primary small session-add-btn";
      addBtn.disabled = addingAccount;
      addBtn.textContent = "+ Thêm tài khoản";
      addBtn.addEventListener("click", () => addFromSession(s));
      action.appendChild(addBtn);
    }
    card.appendChild(action);

    list.appendChild(card);
  }
}

async function addFromSession(session) {
  if (addingAccount) return;
  setAddingAccount(true);
  try {
    const res = await bridge.invoke("accounts:addFromSession", session.id);
    if (!res || !res.account) {
      toast(res && res.error === "duplicate" ? session.username + " đã có trong danh sách." : "Phiên này không còn hợp lệ. Hãy làm mới và thử lại.", "err");
      await loadSessionPicker(true);
      return;
    }
    closeAddDialog();
    state.active = res.account.id;
    await refreshAccounts();
    renderTabs();
    renderMain();
    toast("Đã thêm " + session.username + " từ phiên Discord của bạn.");
  } catch (err) {
    toast("Không thể thêm tài khoản: " + err.message, "err");
  } finally {
    setAddingAccount(false);
  }
}

function queueAllAccounts(btn) {
  if (!state.accounts.length) return toast("Chưa có tài khoản nào", "err");
  btn.disabled = true;
  bridge.invoke("quests:queueAllAccounts").then(res => {
    const gated = res?.discordGateRequired ? res : (res?.results || []).find(r => r?.discordGateRequired);
    if (gated && handleDiscordGateIpcResult(gated, state.active, "Xếp hàng tất cả", () => queueAllAccounts(btn))) return;
    const results = (res && res.results) || [];
    const added = results.reduce((sum, r) => sum + (r.added || 0), 0);
    const failed = results.filter(r => !r.ok).length;
    toast(
      added
        ? "Đã thêm tổng cộng " + added + " nhiệm vụ vào hàng đợi trên " + results.filter(r => r.added).length + " tài khoản" +
          (failed ? ", không thể kết nối " + failed + " tài khoản" : "")
        : failed
        ? "Không thể kết nối " + failed + " tài khoản"
        : "Không còn nhiệm vụ nào để thêm vào hàng đợi",
      added ? "" : "err"
    );
  }).catch(() => {
    toast("Thêm hàng loạt vào hàng đợi thất bại", "err");
  }).finally(() => {
    btn.disabled = false;
  });
}

function confirmDialog({ title, bodyHtml, confirmLabel = "Xác nhận", confirmClass = "primary" }) {
  const dialog = document.getElementById("confirm-dialog");
  const ok = document.getElementById("confirm-ok");
  document.getElementById("confirm-title").textContent = title;
  document.getElementById("confirm-body").innerHTML = bodyHtml;
  ok.textContent = confirmLabel;
  ok.className = confirmClass;

  return new Promise(resolve => {
    const done = value => {
      dialog.removeEventListener("close", onClose);
      ok.onclick = null;
      document.getElementById("confirm-cancel").onclick = null;
      if (dialog.open) dialog.close();
      resolve(value);
    };

    const onClose = () => done(false);
    dialog.addEventListener("close", onClose);
    ok.onclick = () => done(true);
    document.getElementById("confirm-cancel").onclick = () => done(false);
    dialog.showModal();
    ok.focus();
  });
}

const nitro = { accountId: null, offer: null, max: 1, epoch:0, loading:false, balance:null };

function cancelNitroConfirmation(id) {
  const dialog=document.getElementById('confirm-dialog');if(dialog.open&&dialog.dataset.nitroAccount===id)dialog.close();
}

function parkNitroView(reset=false) {
  const view=document.getElementById('nitro-view');view.hidden=true;document.getElementById('account-view-parking').append(view);
  document.getElementById('nitro-open-discord-shop').disabled=true;
  knob.dragging=false;knob.pull=0;if(knob.raf){cancelAnimationFrame(knob.raf);knob.raf=0;}
  if(reset){cancelNitroConfirmation(nitro.accountId);nitro.epoch++;nitro.accountId=null;nitro.offer=null;nitro.loading=false;nitro.balance=null;document.getElementById('nitro-confirm').disabled=true;}
}

const knob = { pos: 1, pull: 0, raf: 0, dragging: false };
const MAX_PULL = 0.3;

function knobTarget() {
  const slider = document.getElementById("nitro-slider");
  return (Number(slider.value) || 1) + knob.pull;
}

function paintSlider() {
  const slider = document.getElementById("nitro-slider");
  const min = Number(slider.min) || 1;
  const span = Number(slider.max) - min;
  const ratio = span > 0 ? (knob.pos - min) / span : 0;

  const travel = Math.max(0, slider.getBoundingClientRect().width - 18);
  const x = Math.max(0, Math.min(1, ratio)) * travel;
  document.getElementById("nitro-knob").style.transform = "translateX(" + x.toFixed(2) + "px)";
  document.getElementById("nitro-fill").style.width = x.toFixed(2) + "px";
}

function animateKnob() {

  if (document.hidden) {
    knob.pos = knobTarget();
    paintSlider();
    return;
  }
  if (knob.raf) return;
  const step = () => {
    const target = knobTarget();
    const delta = target - knob.pos;
    if (Math.abs(delta) < 0.0015) {
      knob.pos = target;
      knob.raf = 0;
      paintSlider();
      return;
    }
    knob.pos += delta * 0.28;
    paintSlider();
    knob.raf = requestAnimationFrame(step);
  };
  knob.raf = requestAnimationFrame(step);
}

function rawValueAt(clientX) {
  const slider = document.getElementById("nitro-slider");
  const rect = slider.getBoundingClientRect();
  const travel = Math.max(1, rect.width - 18);
  const ratio = (clientX - rect.left - 9) / travel;
  const min = Number(slider.min);
  return min + Math.max(0, Math.min(1, ratio)) * (Number(slider.max) - min);
}

function dragTo(clientX) {
  const slider = document.getElementById("nitro-slider");
  const raw = rawValueAt(clientX);
  const snapped = Math.max(Number(slider.min), Math.min(Number(slider.max), Math.round(raw)));
  if (Number(slider.value) !== snapped) {
    slider.value = String(snapped);
    renderNitroPicker();
  }
  knob.pull = MAX_PULL * Math.tanh((raw - snapped) * 2.2);
  animateKnob();
}

function setupNitroSlider() {
  const wrap = document.getElementById("nitro-slider-wrap");
  const slider = document.getElementById("nitro-slider");
  if (wrap.dataset.wired) return;
  wrap.dataset.wired = "1";

  const stepLess = document.getElementById("nitro-step-less");
  const stepMore = document.getElementById("nitro-step-more");
  const stepPacks = delta => {
    if (slider.disabled) return;
    const sMin = Number(slider.min) || 1;
    const sMax = Number(slider.max) || 1;
    const next = Math.max(sMin, Math.min(sMax, (Number(slider.value) || 1) + delta));
    if (next === Number(slider.value)) return;
    slider.value = String(next);
    knob.pull = 0;
    renderNitroPicker();
    animateKnob();
  };
  if (stepLess) stepLess.addEventListener("click", () => stepPacks(-1));
  if (stepMore) stepMore.addEventListener("click", () => stepPacks(1));

  const presetsContainer = document.getElementById("nitro-presets");
  if (presetsContainer) {
    presetsContainer.addEventListener("click", event => {
      const btn = event.target.closest(".nitro-preset-btn");
      if (!btn || btn.disabled) return;
      const targetPacks = btn.dataset.packs;
      let val = 1;
      if (targetPacks === "max") {
        val = Math.max(1, nitro.max || 1);
      } else {
        val = parseInt(targetPacks, 10) || 1;
      }
      const sMin = Number(slider.min) || 1;
      const sMax = Number(slider.max) || 30;
      slider.value = String(Math.max(sMin, Math.min(sMax, val)));
      knob.pull = 0;
      knob.pos = Number(slider.value);
      renderNitroPicker();
      animateKnob();
    });
  }

  wrap.addEventListener("pointerdown", event => {
    if (slider.disabled) return;

    event.preventDefault();
    slider.focus();
    wrap.setPointerCapture(event.pointerId);
    wrap.classList.add("dragging");
    knob.dragging = true;
    dragTo(event.clientX);
  });

  wrap.addEventListener("pointermove", event => {
    if (knob.dragging) dragTo(event.clientX);
  });

  const release = event => {
    if (!knob.dragging) return;
    knob.dragging = false;
    wrap.classList.remove("dragging");
    if (wrap.hasPointerCapture(event.pointerId)) wrap.releasePointerCapture(event.pointerId);

    knob.pull = 0;
    animateKnob();
  };
  wrap.addEventListener("pointerup", release);
  wrap.addEventListener("pointercancel", release);

  slider.addEventListener("input", () => {
    knob.pull = 0;
    renderNitroPicker();
    animateKnob();
  });
}

function showNitroMessage(text) {
  const message = document.getElementById('nitro-rate');
  message.textContent = text || '';
  message.hidden = !text;
}

function renderNitroPicker() {
  if (!nitro.offer || nitro.accountId !== state.active) return;
  const slider = document.getElementById("nitro-slider");
  const packs = Number(slider.value) || 1;
  const orbs = orbInfo(nitro.accountId);
  const cost = packs * nitro.offer.orbs;
  const mark = '<img class="orb-inline" src="assets/orb-mono.svg" alt="orbs"/>';
  const days = packs * DAYS_PER_NITRO_BLOCK;

  const unitHint = document.getElementById("nitro-unit-hint");
  if (unitHint) {
    unitHint.textContent = "1 Gói = 3 Ngày (" + fmtNum(nitro.offer.orbs) + " Orbs)";
  }

  let daysText = days + " ngày Nitro";
  if (days === 30) daysText = "30 ngày (1 Tháng) Nitro";
  else if (days === 90) daysText = "90 ngày (3 Tháng) Nitro";
  else if (days % 30 === 0 && days >= 60) daysText = days + " ngày (" + (days / 30) + " Tháng) Nitro";
  document.getElementById("nitro-days").textContent = daysText;
  document.getElementById("nitro-cost").innerHTML = mark + fmtNum(cost);

  const packsCount = document.getElementById("nitro-packs-count");
  if (packsCount) {
    const extraMonth = (packs >= 10 && packs % 10 === 0) ? " (" + (packs / 10) + " Tháng)" : "";
    packsCount.textContent = packs + " Gói" + extraMonth + " (" + fmtNum(cost) + " Orbs)";
  }

  const presetBtns = document.querySelectorAll(".nitro-preset-btn");
  presetBtns.forEach(btn => {
    const p = btn.dataset.packs;
    if (p === "max") {
      btn.classList.toggle("active", nitro.max > 0 && packs === nitro.max);
    } else {
      btn.classList.toggle("active", Number(p) === packs);
    }
  });

  const progressFill = document.getElementById("nitro-progress-fill");
  const after = document.getElementById("nitro-after");
  const confirmBtn = document.getElementById("nitro-confirm");
  const balance = orbs?.value;

  if (balance == null) {
    after.innerHTML = "Đang chờ số dư Orbs của bạn…";
    if (progressFill) progressFill.style.width = "0%";
    if (confirmBtn) {
      confirmBtn.disabled = true;
      confirmBtn.textContent = "Đang chờ số dư…";
    }
  } else if (balance < cost) {
    const diff = cost - balance;
    const pct = Math.min(100, Math.max(0, Math.round((balance / cost) * 100)));
    after.innerHTML = "Cần thêm " + mark + fmtNum(diff) + ' Orbs. <span style="opacity:0.85">(Hiện có: ' + fmtNum(balance) + " / " + fmtNum(cost) + " — đạt " + pct + "%)</span>";
    if (progressFill) {
      progressFill.style.width = pct + "%";
      progressFill.classList.remove("complete");
    }
    if (confirmBtn) {
      confirmBtn.disabled = true;
      confirmBtn.textContent = "Không đủ Orbs (Thiếu " + fmtNum(diff) + ")";
    }
  } else {
    const remaining = balance - cost;
    after.innerHTML = "Còn lại sau khi mua: " + mark + fmtNum(remaining) + ' <span style="opacity:0.85">(Hiện có: ' + fmtNum(balance) + ")</span>";
    if (progressFill) {
      progressFill.style.width = "100%";
      progressFill.classList.add("complete");
    }
    if (confirmBtn) {
      const pending = state.nitroBuying.has(nitro.accountId) || state.nitroConfirming.has(nitro.accountId);
      const ready = ui.get(nitro.accountId)?.viewReady === true;
      confirmBtn.disabled = !ready || pending || nitro.loading;
      confirmBtn.textContent = "Mua Nitro (" + packs + " Gói — " + days + " Ngày)";
    }
  }
}

function syncNitroBudget() {
  const id=nitro.accountId;if(!id||id!==state.active)return;
  const orbs=orbInfo(id),balance=orbs?.value??null;
  nitro.balance=balance;
  const pending=state.nitroBuying.has(id)||state.nitroConfirming.has(id);
  window.ProfileMaker.setPurchaseState(id,pending);
  const ready=ui.get(id)?.viewReady===true,held=pending||window.ProfileMaker.busyAccountId===id;
  const opening=state.openingPage.get(id)||null,shopButton=document.getElementById('nitro-open-discord-shop');
  shopButton.disabled=!ready||held||!!opening||ui.get(id)?.activeView!=='nitro';
  shopButton.textContent=opening==='shop'?'Đang mở…':'Mở Cửa hàng Discord';
  if(!nitro.offer){document.getElementById('nitro-confirm').disabled=true;return;}
  const slider=document.getElementById('nitro-slider');nitro.max=balance==null?0:Math.floor(balance/nitro.offer.orbs);
  if(Number(slider.max)!==Math.max(1,nitro.max))slider.max=String(Math.max(1,nitro.max));
  if(Number(slider.value)>nitro.max||Number(slider.value)<1)slider.value=String(Math.max(1,Math.min(Number(slider.value)||1,nitro.max)));
  slider.disabled=!ready||held||nitro.max<1;document.getElementById('nitro-confirm').disabled=slider.disabled||nitro.loading;
  const lessBtn=document.getElementById('nitro-step-less'),moreBtn=document.getElementById('nitro-step-more');
  if(lessBtn)lessBtn.disabled=slider.disabled||Number(slider.value)<=Number(slider.min||1);
  if(moreBtn)moreBtn.disabled=slider.disabled||Number(slider.value)>=Number(slider.max||1);
  renderNitroPicker();if(!document.getElementById('nitro-view').hidden)paintSlider();
}

async function openNitroView(id,force=false) {
  const refs=ui.get(id),view=document.getElementById('nitro-view');
  if(id!==state.active||refs?.activeView!=='nitro'||!refs.viewReady)return;
  refs.nitroHost.append(view);view.hidden=false;
  if(nitro.accountId===id&&!force&&((nitro.offer&&currentNitroOffer(id))||nitro.loading)){syncNitroBudget();return;}
  if(nitro.loading||state.nitroBuying.has(id)){syncNitroBudget();return;}
  const previous=nitro.accountId===id?Number(document.getElementById('nitro-slider').value)||1:1;
  const epoch=++nitro.epoch;nitro.accountId=id;nitro.offer=null;nitro.loading=true;syncNitroBudget();
  showNitroMessage('Đang tải ưu đãi…');document.getElementById('nitro-picker').style.display='none';
  let res;
  try{res=await bridge.invoke('nitro:offers',id,force===true);}catch(e){res={ok:false,error:e?.message||'Không có kết nối'};}
  if(epoch!==nitro.epoch||nitro.accountId!==id||state.active!==id)return;
  nitro.loading=false;syncNitroBudget();
  const offer=rememberNitroQuote(id,res);
  if(!res?.ok||!Array.isArray(res.offers)){showNitroMessage('Không thể đọc cửa hàng: '+(res?.error||'không xác định'));return;}
  if (!offer) {
    showNitroMessage('Tín dụng Nitro hiện không có sẵn trong cửa hàng.');
    return;
  }

  nitro.offer = offer;
  accountNitroPrices.set(id, offer.orbs);
  showNitroMessage('');

  const slider = document.getElementById("nitro-slider");
  nitro.max = nitro.balance == null ? 0 : Math.floor(nitro.balance / offer.orbs);
  const targetMax = Math.max(30, nitro.max || 0, 10);
  slider.min = "1";
  slider.max = String(targetMax);
  slider.value = String(Math.max(1, Math.min(previous || 1, targetMax)));

  document.getElementById("nitro-picker").style.display = "";
  setupNitroSlider();
  knob.pos = Number(slider.value);
  knob.pull = 0;
  syncNitroBudget();
  syncGradients(view);
}

async function confirmNitroPurchase(btn) {
  if (!nitro.offer || !nitro.accountId || nitro.accountId !== state.active || ui.get(nitro.accountId)?.activeView !== 'nitro' || !ui.get(nitro.accountId)?.viewReady || state.nitroBuying.has(nitro.accountId) || state.nitroConfirming.has(nitro.accountId) || window.ProfileMaker.busyAccountId === nitro.accountId) return;

  const accountId = nitro.accountId;
  let offer = { ...nitro.offer };
  const epoch=nitro.epoch;
  const slider = document.getElementById("nitro-slider");
  const packs = Number(slider.value) || 1;
  if(!Number.isSafeInteger(packs)||packs<1||packs>nitro.max)return;
  const label = (state.accounts.find(a => a.id === accountId) || {}).label;
  const mark = '<img class="orb-inline" src="assets/orb-mono.svg" alt="orbs"/>';
  state.nitroConfirming.add(accountId);syncNitroBudget();
  const dialog=document.getElementById('confirm-dialog');
  let ok;
  try{

    const result=await bridge.invoke('nitro:offers',accountId,true);
    if(epoch!==nitro.epoch||nitro.accountId!==accountId||state.active!==accountId||!ui.get(accountId)?.viewReady)return;
    const fresh=rememberNitroQuote(accountId,result);
    if(!fresh||fresh.skuId!==offer.skuId){nitro.offer=null;syncNitroBudget();toast('Không thể xác minh ưu đãi Nitro này. Hãy nhấn Mua Nitro để tải lại.','err');return;}
    offer={...fresh};nitro.offer=offer;syncNitroBudget();
    if(packs>nitro.max){toast('Giá Nitro hoặc số dư đã thay đổi. Hãy kiểm tra lại lựa chọn trước khi mua.','err');return;}
    const spend=packs*offer.orbs;
    dialog.dataset.nitroAccount=accountId;
    ok=await confirmDialog({
    title: "Chi tiêu Orbs để mua Nitro?",
    bodyHtml:
      "<p>Tài khoản <b>" + esc(label) + "</b> sẽ chi " + mark + fmtNum(spend) + " để mua " +
      packs + ' × <span class="badge pill">' + esc(offer.name) + "</span> — " +
      packs * DAYS_PER_NITRO_BLOCK + " ngày Nitro.</p>" +
      '<p class="hint amber">Orbs sẽ bị trừ ngay lập tức và thao tác này không thể hoàn tác.</p>',
    confirmLabel: "Mua Nitro",
    confirmClass: "nitro",
    });
  }catch{toast('Không thể xác minh giá Nitro. Chưa thực hiện giao dịch.','err');return;}
  finally{state.nitroConfirming.delete(accountId);if(dialog.dataset.nitroAccount===accountId)delete dialog.dataset.nitroAccount;if(nitro.accountId===accountId)syncNitroBudget();}
  if (!ok||epoch!==nitro.epoch||nitro.accountId!==accountId||state.active!==accountId||ui.get(accountId)?.activeView!=='nitro'||!ui.get(accountId)?.viewReady||state.nitroBuying.has(accountId)||window.ProfileMaker.busyAccountId===accountId) return;

  state.nitroBuying.add(accountId);syncNitroBudget();
  btn.disabled = true;
  btn.textContent = "Đang mua…";
  let res;
  try{res=await bridge.invoke('nitro:buy',accountId,offer.skuId,packs,offer.orbs);}
  catch{res={ok:false,error:'Không thể xác minh kết quả mua hàng. Hãy kiểm tra trên Discord trước khi thử lại.'};}
  finally{state.nitroBuying.delete(accountId);}
  if(res?.discordGateRequired&&handleDiscordGateIpcResult(res,accountId,"Mua Nitro",()=>confirmNitroPurchase(btn)))return;
  if(epoch===nitro.epoch&&nitro.accountId===accountId){
    nitro.offer=null;btn.disabled=true;btn.textContent='Mua Nitro';document.getElementById('nitro-picker').style.display='none';
    showNitroMessage(res?.ok?'Đã mua tín dụng thành công. Nhấn lại Mua Nitro để chọn thêm tín dụng.':'Hãy kiểm tra kết quả mua hàng trên Discord trước khi nhấn Mua Nitro lần nữa.');syncNitroBudget();
  }

  if (res && res.ok) {
    toast("Đã mua " + res.bought * DAYS_PER_NITRO_BLOCK + " ngày Nitro trên tài khoản " + label);
  } else {
    const done = (res && res.bought) || 0;
    toast(
      (done ? "Đã hoàn thành " + done + " gói, sau đó dừng lại: " : "Mua hàng thất bại: ") +
      ((res && res.error) || "không xác định"),
      "err"
    );
  }
}

const QUEUE_RULES = {
  date: { name: "Ngày hết hạn", hint: "Nhiệm vụ sắp hết hạn nhất" },
  reward: { name: "Phần thưởng", hint: "Nhiệm vụ tặng nhiều Orbs nhất" },
  speed: { name: "Tốc độ", hint: "Nhiệm vụ mất ít thời gian nhất" },
};
const QUEUE_ORDER_DEFAULT = ["reward", "speed", "date"];
const settingsEditor = { accountId:null,account:null,epoch:0,saving:false,tab:'quests' };
const BADGE_SETTING_FIELDS = { variety: 'badgeVariety', time: 'badgeTime' };
const BADGE_SETTING_CHANNELS = { variety: 'badges:setVariety', time: 'badges:setTime', override: 'badges:setOverride' };

function questSettingsForAccount(id) {
  return window.QuestSettings.resolve(state.settings,state.accounts.find(a=>a.id===id)?.questSettings);
}

function editedQuestSettings() {
  const account=settingsEditor.account;
  return settingsEditor.accountId&&account?.questSettings?.enabled
    ? window.QuestSettings.preferences(state.settings,account.questSettings)
    : window.QuestSettings.defaults(state.settings);
}

function queueOrderFromSettings(settings = questSettingsForAccount(state.active)) {
  const saved = Array.isArray(settings.queueOrder) ? settings.queueOrder : [];
  const order = saved.filter(k => QUEUE_RULES[k] && saved.indexOf(k) === saved.lastIndexOf(k));
  for (const k of QUEUE_ORDER_DEFAULT) if (!order.includes(k)) order.push(k);
  return order;
}

function renderQueueOrder() {
  const list = document.getElementById("queue-order");
  list.innerHTML = "";
  for (const key of queueOrderFromSettings(editedQuestSettings())) {
    const rule = QUEUE_RULES[key];
    const li = document.createElement("li");
    li.className = "rank-item";
    li.draggable = true;
    li.dataset.key = key;
    li.innerHTML =
      '<span class="rank-grip" aria-hidden="true"></span>' +
      '<span class="rank-text"><b>' + esc(rule.name) + "</b>" +
      "<em>" + esc(rule.hint) + "</em></span>";
    attachRankDrag(li, list);
    list.appendChild(li);
  }
}

function attachRankDrag(item, list) {
  const epoch=settingsEditor.epoch;
  item.addEventListener("dragstart", ev => {
    if(epoch!==settingsEditor.epoch||document.getElementById('quest-settings-fields').disabled){ev.preventDefault();return;}
    item.classList.add("dragging");
    ev.dataTransfer.effectAllowed = "move";

    ev.dataTransfer.setData("text/plain", item.dataset.key);
  });

  item.addEventListener("dragend", async () => {
    item.classList.remove("dragging");
    const order = [...list.querySelectorAll(".rank-item")].map(el => el.dataset.key);
    if(epoch!==settingsEditor.epoch||!document.getElementById('settings-dialog').open||document.getElementById('quest-settings-fields').disabled)return;
    if (order.join() === queueOrderFromSettings(editedQuestSettings()).join()) return;
    await saveQuestSettings({queueOrder:order});
  });

  item.addEventListener("dragover", ev => {
    ev.preventDefault();
    const dragging = list.querySelector(".rank-item.dragging");
    if (!dragging || dragging === item) return;
    const box = item.getBoundingClientRect();
    const after = ev.clientY > box.top + box.height / 2;
    list.insertBefore(dragging, after ? item.nextSibling : item);
  });
}

function settingsFeedback(text,error=false) {
  const node=document.getElementById('settings-feedback');node.textContent=text||'';node.hidden=!text;node.classList.toggle('error',error);
}

function settingsError(error,fallback) {
  return String(error?.message||fallback).replace(/^Error invoking remote method '[^']+': (?:Error: )?/,'');
}

function selectSettingsTab(tab) {
  if(settingsEditor.accountId&&!['quests','badges'].includes(tab))return;
  settingsEditor.tab=tab;
  for(const key of ['global','quests','badges']){
    const active=key===tab,button=document.getElementById('settings-tab-'+key);
    button.setAttribute('aria-selected',String(active));button.tabIndex=active?0:-1;
    document.getElementById('settings-'+key).hidden=!active;
  }

}

function updateHardwareAccelerationRelaunchNotice() {
  const row = document.getElementById('setting-hw-relaunch-row');
  const btn = document.getElementById('btn-relaunch-app');
  if (!row || !btn) return;
  const current = state.settings.hardwareAcceleration !== false;
  const needsRestart = typeof state.bootHardwareAcceleration === 'boolean' && current !== state.bootHardwareAcceleration;
  row.hidden = !needsRestart;
  btn.hidden = !needsRestart;
}

function updateSettingsDisabled() {
  const custom=!!settingsEditor.accountId,enabled=settingsEditor.account?.questSettings?.enabled===true;
  document.getElementById('quest-settings-fields').disabled=settingsEditor.saving||(custom&&!enabled);
  document.getElementById('set-quest-override').disabled=settingsEditor.saving;
  for(const id of ['set-startup','set-automatic-errors','setting-hardware-acceleration','setting-daily-enroll-limit']) {
    const el = document.getElementById(id);
    if (el) el.disabled = custom || settingsEditor.saving;
  }
  for(const item of document.querySelectorAll('#queue-order .rank-item'))item.draggable=!document.getElementById('quest-settings-fields').disabled;
  const badgeUnavailable = state.capabilities?.badgeVariety !== true;
  const badgeOverride = document.getElementById('set-badge-override');
  badgeOverride.disabled = settingsEditor.saving || badgeUnavailable;
  document.getElementById('badge-settings-fields').disabled = badgeOverride.disabled || (custom && !badgeOverride.checked);
}

async function saveBadgePreference(id, kind, enabled) {
  const dialog = document.getElementById('settings-dialog');
  const epoch = settingsEditor.epoch;
  const editing = dialog.open && settingsEditor.accountId === id;
  if (editing) {
    if (settingsEditor.saving) return false;
    settingsEditor.saving = true;
    updateSettingsDisabled();
    settingsFeedback('Đang lưu…');
  }
  let result;
  let failure;
  try {
    result = await bridge.invoke(BADGE_SETTING_CHANNELS[kind], id, enabled);
  } catch (error) {
    failure = settingsError(error, 'Không thể lưu cài đặt huy hiệu.');

    result = await (id ? bridge.invoke('accounts:getQuestSettings', id) : bridge.invoke('app:getSettings')).catch(() => null);
  }
  if (result?.discordGateRequired) {
    if (editing && epoch === settingsEditor.epoch && dialog.open) {
      settingsEditor.saving = false;
      settingsFeedback('', false);
      paintBadgeSettings();
      updateSettingsDisabled();
    }
    handleDiscordGateIpcResult(result, id, "Cày huy hiệu", () => saveBadgePreference(id, kind, enabled));
    return false;
  }
  if (result) {
    if (id) {
      acceptSettingsAccount(result);
      if (editing && epoch === settingsEditor.epoch) settingsEditor.account = result;
    } else state.settings = result;
  }
  if (editing && epoch === settingsEditor.epoch && dialog.open) {
    settingsEditor.saving = false;
    settingsFeedback(failure || 'Đã lưu', !!failure);
    paintBadgeSettings();
    updateSettingsDisabled();
  } else if (failure) {
    toast(failure, 'err');
  }
  return !failure || Boolean(id && result?.[BADGE_SETTING_FIELDS[kind]] === enabled);
}

function paintBadgeSettings() {
  const { accountId, account } = settingsEditor;
  const custom = Object.values(BADGE_SETTING_FIELDS).some(field => typeof account?.[field] === 'boolean');
  const available = state.capabilities?.badgeVariety === true;
  document.getElementById('badge-settings-override').hidden = !accountId;
  document.getElementById('set-badge-override').checked = custom;
  document.getElementById('badge-settings-analytics').hidden = !available;
  document.getElementById('badge-settings-platform').hidden = available;
  for (const [kind, field] of Object.entries(BADGE_SETTING_FIELDS)) {
    const local = account?.[field];
    document.getElementById('set-badge-' + kind).checked = (local ?? state.settings[field]) === true;
    document.getElementById('badge-' + kind + '-inherited').hidden = !custom || typeof local === 'boolean';
  }
}

function paintSettings() {
  const custom=!!settingsEditor.accountId,quest=editedQuestSettings(),profile=document.getElementById('settings-profile');
  document.getElementById('settings-title').textContent=custom?'Cài đặt tài khoản':'Cài đặt';
  profile.hidden=!custom;profile.textContent=custom?settingsEditor.account?.identity?.globalName||settingsEditor.account?.label||'Hồ sơ này':'';
  document.getElementById('settings-tab-global').hidden=custom;

  document.getElementById('settings-tab-quests').textContent=custom?'CÀI ĐẶT NHIỆM VỤ':'CÀI ĐẶT NHIỆM VỤ MẶC ĐỊNH';
  document.getElementById('settings-override').hidden=!custom;
  document.getElementById('set-quest-override').checked=settingsEditor.account?.questSettings?.enabled===true;
  document.getElementById('set-startup').checked=state.settings.startWithWindows===true;
  const startMinEl = document.getElementById('set-start-minimized');
  if (startMinEl) startMinEl.checked = state.settings.startMinimized === true;
  const notifEl = document.getElementById('set-notifications');
  if (notifEl) notifEl.checked = state.settings.notifications !== false;
  const qIntEl = document.getElementById('set-quest-interval');
  if (qIntEl) qIntEl.value = state.settings.questCheckInterval || 'manual';
  const dailyLimitEl = document.getElementById('setting-daily-enroll-limit');
  if (dailyLimitEl) {
    const limitVal = String(resolveDailyEnrollLimit({ dailyEnrollLimit: state.settings.dailyEnrollLimit }));
    if (![...dailyLimitEl.options].some(opt => opt.value === limitVal)) {
      const opt = document.createElement('option');
      opt.value = limitVal;
      opt.textContent = limitVal === '0' ? 'Không giới hạn (Mặc định)' : `${limitVal} nhiệm vụ / 24 giờ`;
      dailyLimitEl.appendChild(opt);
    }
    dailyLimitEl.value = limitVal;
  }
  document.getElementById('set-automatic-errors').checked=state.settings.automaticErrorReports!==false;
  const hwAccelEl = document.getElementById('setting-hardware-acceleration');
  if (hwAccelEl) hwAccelEl.checked = state.settings.hardwareAcceleration !== false;
  updateHardwareAccelerationRelaunchNotice();
  document.getElementById('set-queue-on-launch').checked=quest.queueAllOnLaunch;
  document.getElementById('set-auto-queue-new').checked=quest.autoQueueNew;
  document.getElementById('set-auto-claim').checked=quest.autoClaim;
  document.getElementById('set-orb-only').checked=quest.orbOnly;
  paintBadgeSettings();
  renderSettingsUpdateSection();
  renderQueueOrder();updateSettingsDisabled();selectSettingsTab(settingsEditor.tab);
}

function acceptSettingsAccount(account) {
  const index=state.accounts.findIndex(a=>a.id===account.id);
  if(index>=0)state.accounts[index]=account;
}

async function saveSettingsPatch(patch,global=false) {
  if(settingsEditor.saving||(global&&settingsEditor.accountId))return;
  const epoch=settingsEditor.epoch,id=settingsEditor.accountId;
  settingsEditor.saving=true;updateSettingsDisabled();settingsFeedback('Đang lưu…');
  try {
    if(id){
      const account=await bridge.invoke('accounts:setQuestSettings',id,patch);acceptSettingsAccount(account);
      if(epoch===settingsEditor.epoch)settingsEditor.account=account;
    }else {
      state.settings=await bridge.invoke('app:setSettings',patch);
      if(Object.hasOwn(patch,'dailyEnrollLimit')){
        const syncedLimit=resolveDailyEnrollLimit({dailyEnrollLimit:state.settings?.dailyEnrollLimit});
        for(const snap of state.snapshots.values()){if(snap)snap.dailyEnrollLimit=syncedLimit;}
      }
      if(!global)await refreshAccounts();
    }
    const refs=ui.get(state.active);if(refs)updateDynamic(state.active);
    if(epoch===settingsEditor.epoch){settingsFeedback('Đã lưu');paintSettings();}
  }catch(error){
    if(epoch===settingsEditor.epoch){settingsFeedback(settingsError(error,'Không thể lưu các cài đặt này.'),true);paintSettings();}
  }finally{
    if(epoch===settingsEditor.epoch){settingsEditor.saving=false;updateSettingsDisabled();}
  }
}

function saveQuestSettings(patch) {
  if(Object.hasOwn(patch,'enabled')&&!settingsEditor.accountId)return;
  return saveSettingsPatch(patch);
}

async function openSettings(accountId=null,initialTab='quests') {
  if(typeof accountId!=='string')accountId=null;
  const epoch=++settingsEditor.epoch;settingsEditor.accountId=accountId;settingsEditor.account=null;settingsEditor.saving=false;
  settingsEditor.tab=initialTab==='badges'?'badges':'quests';
  try {
    const [global,account,capabilities,updateStatus]=await Promise.all([
      bridge.invoke('app:getSettings'),
      accountId?bridge.invoke('accounts:getQuestSettings',accountId):null,
      bridge.invoke('app:capabilities').catch(()=>null),
      !accountId?bridge.invoke('app:updateStatus').catch(()=>null):null,
    ]);
    if(epoch!==settingsEditor.epoch)return;
    state.settings=global;
    if(state.bootHardwareAcceleration===null)state.bootHardwareAcceleration=global.hardwareAcceleration!==false;
    state.capabilities=capabilities;settingsEditor.account=account;if(account)acceptSettingsAccount(account);
    if(updateStatus)renderUpdateBar(updateStatus);
    settingsFeedback('');paintSettings();
    const dialog=document.getElementById('settings-dialog');dialog.dataset.settingsEpoch=String(epoch);if(!dialog.open)dialog.showModal();
    if(!accountId)void loadSettingsPaths();
  }catch(error){if(epoch===settingsEditor.epoch)toast(settingsError(error,'Không thể mở cài đặt.'),'err');}
}

async function loadSettingsPaths() {
  const ids = ['path-app-exe','path-app-dir','path-data-dir','path-discord-exe'];
  try {
    const paths = await bridge.invoke('app:getVpnPaths');
    const values = {
      'path-app-exe': paths?.appExe,
      'path-app-dir': paths?.appDir,
      'path-data-dir': paths?.dataDir || paths?.userDataDir,
      'path-discord-exe': paths?.discordExe || (paths?.clientDir ? paths.clientDir + '\\DiscordCanary.exe' : ''),
    };
    for (const id of ids) {
      const el = document.getElementById(id);
      if (el) el.textContent = values[id] || 'Không tìm thấy';
    }
  } catch {
    for (const id of ids) {
      const el = document.getElementById(id);
      if (el) el.textContent = 'Không đọc được';
    }
  }
}

async function refreshCommunityOffer() {
  try {

    await bridge.invoke('community:refresh');
  } catch {}
}

function wireSetting(elementId, key) {
  document.getElementById(elementId).addEventListener("change", async ev => {
    await saveSettingsPatch({[key]:ev.target.checked},true);
  });
}

async function init() {
  document.getElementById('developer-notice-more').addEventListener('click', () => {
    if (!document.getElementById('developer-notice-bar').hidden && !document.querySelector('dialog[open]')) document.getElementById('developer-notice-dialog').showModal();
  });
  document.addEventListener("click", async event => {
    const button = event.target.closest?.("[data-external-url]");
    if (!button) return;
    try {
      const result = await bridge.invoke("app:openExternal", button.dataset.externalUrl);
      if (!result?.ok) toast(result?.error || "Không thể mở liên kết.", "err");
    } catch {
      toast("Không thể mở liên kết.", "err");
    }
  });
  document.getElementById("settings-paths")?.addEventListener("click", async event => {
    const copy = event.target.closest("[data-path-copy]");
    const open = event.target.closest("[data-path-open]");
    const targetId = copy?.dataset.pathCopy || open?.dataset.pathOpen;
    if (!targetId) return;
    const value = document.getElementById(targetId)?.textContent?.trim();
    if (!value || value === "Đang đọc…" || value === "Đang tải…" || value === "Không tìm thấy" || value === "Không đọc được") return;
    if (copy) {
      try {
        const result = await bridge.invoke("app:copyText", value);
        if (!result?.ok) throw new Error(result?.error || "copy failed");
        toast("Đã sao chép đường dẫn tệp vào bảng tạm.");
      } catch {
        toast("Sao chép thất bại.", "err");
      }
      return;
    }
    try {
      const result = await bridge.invoke("app:openFolder", value);
      if (!result?.ok) toast("Không thể mở thư mục.", "err");
    } catch {
      toast("Không thể mở thư mục.", "err");
    }
  });
  void loadSettingsPaths();
  document.querySelectorAll("#method-toggle .method-btn").forEach(button => {
    button.addEventListener("click", () => setAddMethod(button.dataset.method));
  });
  document.getElementById("add-account-dialog").addEventListener("close", () => {
    if (!document.getElementById("add-account-dialog").open) document.getElementById("add-account-form").reset();
  });
  document.getElementById("btn-settings").addEventListener("click", openSettings);
const GQ_COUNTRY_INFO = {
  US: { name: "Hoa Kỳ", flag: "🇺🇸" },
  GB: { name: "Anh", flag: "🇬🇧" },
  UK: { name: "Anh", flag: "🇬🇧" },
  DE: { name: "Đức", flag: "🇩🇪" },
  FR: { name: "Pháp", flag: "🇫🇷" },
  CA: { name: "Canada", flag: "🇨🇦" },
  ES: { name: "Tây Ban Nha", flag: "🇪🇸" },
  IT: { name: "Ý", flag: "🇮🇹" },
  NL: { name: "Hà Lan", flag: "🇳🇱" },
  PL: { name: "Ba Lan", flag: "🇵🇱" },
  TR: { name: "Thổ Nhĩ Kỳ", flag: "🇹🇷" },
  BR: { name: "Brazil", flag: "🇧🇷" },
  MX: { name: "Mexico", flag: "🇲🇽" },
  AR: { name: "Argentina", flag: "🇦🇷" },
  AU: { name: "Úc", flag: "🇦🇺" },
  JP: { name: "Nhật Bản", flag: "🇯🇵" },
  KR: { name: "Hàn Quốc", flag: "🇰🇷" },
  SE: { name: "Thụy Điển", flag: "🇸🇪" },
  NO: { name: "Na Uy", flag: "🇳🇴" },
  FI: { name: "Phần Lan", flag: "🇫🇮" },
  DK: { name: "Đan Mạch", flag: "🇩🇰" },
  PT: { name: "Bồ Đào Nha", flag: "🇵🇹" },
  RO: { name: "Romania", flag: "🇷🇴" },
  ID: { name: "Indonesia", flag: "🇮🇩" },
  PH: { name: "Philippines", flag: "🇵🇭" },
  TH: { name: "Thái Lan", flag: "🇹🇭" },
  VN: { name: "Việt Nam", flag: "🇻🇳" },
  IN: { name: "Ấn Độ", flag: "🇮🇳" },
  RU: { name: "Nga", flag: "🇷🇺" },
  UA: { name: "Ukraine", flag: "🇺🇦" },
  ZA: { name: "Nam Phi", flag: "🇿🇦" },
};
const gqState = {
  data: null,
  loading: false,
  region: "ALL",
  mode: "active",
  search: "",
  intelOpen: true,
  expandedStacks: new Set(),
  vpn: null,
  vpnLoading: false,
};

function gqFlagSvg(code) {
  const c = String(code || "").toUpperCase();
  const s = (inner) => `<svg class="gq-flag" viewBox="0 0 20 14" width="16" height="11" aria-hidden="true">${inner}</svg>`;
  switch (c) {
    case "GLOBAL":
      return `<svg class="gq-flag gq-flag-globe" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="#0ea5e9" stroke="#7dd3fc" stroke-width="1"/><path d="M1.8 8h12.4M8 1.5c2 2.2 2 10.8 0 13M8 1.5c-2 2.2-2 10.8 0 13" fill="none" stroke="#e0f2fe" stroke-width="1"/></svg>`;
    case "US": return s('<rect width="20" height="14" fill="#b22234"/><rect y="2" width="20" height="1.5" fill="#fff"/><rect y="5" width="20" height="1.5" fill="#fff"/><rect y="8" width="20" height="1.5" fill="#fff"/><rect y="11" width="20" height="1.5" fill="#fff"/><rect width="8.5" height="7.5" fill="#3c3b6e"/>');
    case "GB": return s('<rect width="20" height="14" fill="#012169"/><path d="M0 0l20 14M20 0L0 14" stroke="#fff" stroke-width="2.6"/><path d="M0 0l20 14M20 0L0 14" stroke="#C8102E" stroke-width="1.3"/><path d="M10 0v14M0 7h20" stroke="#fff" stroke-width="4"/><path d="M10 0v14M0 7h20" stroke="#C8102E" stroke-width="2.2"/>');
    case "CA": return s('<rect width="20" height="14" fill="#fff"/><rect width="5" height="14" fill="#d80621"/><rect x="15" width="5" height="14" fill="#d80621"/><polygon points="10,3 11.2,6.2 13,5.5 11.8,8.5 10.4,8.5 10.4,11 9.6,11 9.6,8.5 8.2,8.5 7,5.5 8.8,6.2" fill="#d80621"/>');
    case "DE": return s('<rect width="20" height="4.7" fill="#111"/><rect y="4.7" width="20" height="4.6" fill="#dd0000"/><rect y="9.3" width="20" height="4.7" fill="#ffce00"/>');
    case "FR": return s('<rect width="6.7" height="14" fill="#002395"/><rect x="6.7" width="6.6" height="14" fill="#fff"/><rect x="13.3" width="6.7" height="14" fill="#ed2939"/>');
    case "ES": return s('<rect width="20" height="14" fill="#aa151b"/><rect y="3.5" width="20" height="7" fill="#f1bf00"/>');
    case "IT": return s('<rect width="6.7" height="14" fill="#009246"/><rect x="6.7" width="6.6" height="14" fill="#fff"/><rect x="13.3" width="6.7" height="14" fill="#ce2b37"/>');
    case "NL": return s('<rect width="20" height="4.7" fill="#ae1c28"/><rect y="4.7" width="20" height="4.6" fill="#fff"/><rect y="9.3" width="20" height="4.7" fill="#21468b"/>');
    case "PL": return s('<rect width="20" height="7" fill="#fff"/><rect y="7" width="20" height="7" fill="#dc143c"/>');
    case "TR": return s('<rect width="20" height="14" fill="#e30a17"/><circle cx="8.2" cy="7" r="3.4" fill="#fff"/><circle cx="9.1" cy="7" r="2.7" fill="#e30a17"/><polygon points="12.6,7 13.7,6.6 13.7,7.4" fill="#fff"/>');
    case "BR": return s('<rect width="20" height="14" fill="#009b3a"/><polygon points="10,2 17.5,7 10,12 2.5,7" fill="#fedf00"/><circle cx="10" cy="7" r="2.7" fill="#002776"/>');
    case "MX": return s('<rect width="6.7" height="14" fill="#006847"/><rect x="6.7" width="6.6" height="14" fill="#fff"/><rect x="13.3" width="6.7" height="14" fill="#ce1126"/><circle cx="10" cy="7" r="1.5" fill="#7c5c2f"/>');
    case "AU": case "NZ": return s('<rect width="20" height="14" fill="#00008b"/><rect width="9" height="7" fill="#012169"/><path d="M0 0l9 7M9 0L0 7" stroke="#fff" stroke-width="1.4"/><path d="M4.5 0v7M0 3.5h9" stroke="#C8102E" stroke-width="1.2"/><circle cx="15" cy="4" r="1" fill="#fff"/><circle cx="16.5" cy="7.5" r="0.9" fill="#fff"/><circle cx="14" cy="10.2" r="1.1" fill="#fff"/>');
    case "JP": return s('<rect width="20" height="14" fill="#fff"/><circle cx="10" cy="7" r="4" fill="#bc002d"/>');
    case "KR": return s('<rect width="20" height="14" fill="#fff"/><circle cx="10" cy="7" r="3.4" fill="#cd2e3a"/><path d="M6.6 7a3.4 3.4 0 0 0 6.8 0z" fill="#0047a0"/>');
    case "ID": return s('<rect width="20" height="7" fill="#ce1126"/><rect y="7" width="20" height="7" fill="#fff"/>');
    case "TH": return s('<rect width="20" height="14" fill="#a51931"/><rect y="2.4" width="20" height="9.2" fill="#f4f5f8"/><rect y="4.7" width="20" height="4.6" fill="#2d2a4a"/>');
    case "PH": return s('<rect width="20" height="7" fill="#0038a8"/><rect y="7" width="20" height="7" fill="#ce1126"/><polygon points="0,0 8.5,7 0,14" fill="#fff"/>');
    case "VN": return s('<rect width="20" height="14" fill="#da251d"/><polygon points="10,3.2 11.1,6.3 14.3,6.3 11.7,8.2 12.6,11.2 10,9.3 7.4,11.2 8.3,8.2 5.7,6.3 8.9,6.3" fill="#ffff00"/>');
    case "IN": return s('<rect width="20" height="4.7" fill="#ff9933"/><rect y="4.7" width="20" height="4.6" fill="#fff"/><rect y="9.3" width="20" height="4.7" fill="#138808"/><circle cx="10" cy="7" r="1.4" fill="#000080"/>');
    case "RU": return s('<rect width="20" height="4.7" fill="#fff"/><rect y="4.7" width="20" height="4.6" fill="#0039a6"/><rect y="9.3" width="20" height="4.7" fill="#d52b1e"/>');
    case "UA": return s('<rect width="20" height="7" fill="#0057b7"/><rect y="7" width="20" height="7" fill="#ffd700"/>');
    case "SE": return s('<rect width="20" height="14" fill="#006aa7"/><rect x="5.5" width="2.8" height="14" fill="#fecc00"/><rect y="5.6" width="20" height="2.8" fill="#fecc00"/>');
    case "NO": return s('<rect width="20" height="14" fill="#ba0c2f"/><rect x="5" width="3.5" height="14" fill="#fff"/><rect y="5.2" width="20" height="3.6" fill="#fff"/><rect x="5.9" width="1.7" height="14" fill="#00205b"/><rect y="6.1" width="20" height="1.8" fill="#00205b"/>');
    case "FI": return s('<rect width="20" height="14" fill="#fff"/><rect x="5.5" width="3" height="14" fill="#003580"/><rect y="5.5" width="20" height="3" fill="#003580"/>');
    case "DK": return s('<rect width="20" height="14" fill="#c60c30"/><rect x="5.5" width="2.4" height="14" fill="#fff"/><rect y="5.8" width="20" height="2.4" fill="#fff"/>');
    case "PT": return s('<rect width="7.5" height="14" fill="#006600"/><rect x="7.5" width="12.5" height="14" fill="#ff0000"/><circle cx="7.5" cy="7" r="2.2" fill="#ffff00"/>');
    case "RO": return s('<rect width="6.7" height="14" fill="#002b7f"/><rect x="6.7" width="6.6" height="14" fill="#fcd116"/><rect x="13.3" width="6.7" height="14" fill="#ce1126"/>');
    case "BE": return s('<rect width="6.7" height="14" fill="#111"/><rect x="6.7" width="6.6" height="14" fill="#fae042"/><rect x="13.3" width="6.7" height="14" fill="#ed2939"/>');
    case "AT": return s('<rect width="20" height="4.7" fill="#ed2939"/><rect y="4.7" width="20" height="4.6" fill="#fff"/><rect y="9.3" width="20" height="4.7" fill="#ed2939"/>');
    case "CH": return s('<rect width="20" height="14" fill="#da291c"/><rect x="8.5" y="3" width="3" height="8" fill="#fff"/><rect x="6" y="5.5" width="8" height="3" fill="#fff"/>');
    case "IE": return s('<rect width="6.7" height="14" fill="#169b62"/><rect x="6.7" width="6.6" height="14" fill="#fff"/><rect x="13.3" width="6.7" height="14" fill="#ff883e"/>');
    case "ZA": return s('<rect width="20" height="7" fill="#e03c31"/><rect y="7" width="20" height="7" fill="#001489"/><polygon points="0,0 10,7 0,14" fill="#007749"/>');
    default: return `<span class="gq-flag-code">${esc(c.slice(0, 2) || "GL")}</span>`;
  }
}

function gqCountryLabel(code) {
  const c = String(code || "").toUpperCase();
  if (c === "GLOBAL") return "Toàn cầu (Mọi quốc gia)";
  const info = GQ_COUNTRY_INFO[c];
  return info ? `${info.name} (${c})` : c;
}

function gqLocalQuestMap() {
  const map = new Map();
  const activeId = state.active;
  if (!activeId) return map;
  const snap = state.snapshots.get(activeId);
  const raw = snap?.lastState?.quests || accountQuestsCache.get(activeId) || [];
  for (const q of raw) {
    if (q?.id) map.set(String(q.id), q);
  }
  return map;
}

function gqFormatCountdown(expiresAt, isExpired) {
  if (isExpired) return "Đã hết hạn";
  if (!expiresAt) return "";
  const diff = Date.parse(expiresAt) - Date.now();
  if (!Number.isFinite(diff) || diff <= 0) return "Đã hết hạn";
  const d = Math.floor(diff / 86400000);
  const h = Math.floor((diff % 86400000) / 3600000);
  const m = Math.floor((diff % 3600000) / 60000);
  if (d >= 1) return `${d}n ${h}g ${m}p`;
  if (h >= 1) return `${h}g ${m}p`;
  return `${Math.max(1, m)} phút`;
}

function gqShortTask(taskType, target) {
  const mins = target ? Math.max(1, Math.round(Number(target) / 60)) : 0;
  if (taskType === "WATCH_VIDEO_ON_MOBILE") return { pill: mins ? `${mins} phút Video` : "Video", cat: "VIDEO", plat: ["Mobile", "Video"] };
  if (taskType === "WATCH_VIDEO") return { pill: mins ? `${mins} phút Video` : "Video", cat: "VIDEO", plat: ["PC", "Video"] };
  if (taskType === "PLAY_ACTIVITY") return { pill: mins ? `${mins} phút Hoạt động` : "Hoạt động", cat: "HOẠT ĐỘNG", plat: ["PC", "Hoạt động"] };
  if (taskType === "STREAM_ON_DESKTOP") return { pill: mins ? `${mins} phút Phát trực tiếp` : "Phát trực tiếp", cat: "PHÁT TRỰC TIẾP", plat: ["PC", "Phát trực tiếp"] };
  return { pill: mins ? `${mins} phút Chơi` : "Chơi", cat: "TRÒ CHƠI", plat: ["PC"] };
}

function gqBuildStacks(quests, localMap) {
  const map = new Map();
  for (const q of quests) {
    const normName = String(q.name || q.gameTitle || q.id).trim().toLowerCase().replace(/\s+/g, " ");
    const normGame = String(q.gameTitle || "").trim().toLowerCase().replace(/\s+/g, " ");
    const key = `${normName}::${normGame}::${q.taskType || ""}::${q.isExpired ? 1 : 0}`;
    let group = map.get(key);
    if (!group) {
      group = {
        stackId: key,
        primary: q,
        variants: [],
        isGlobal: false,
        regionSet: new Set(),
        showAgeGate: false,
        localState: "none",
        maxOrb: 0,
      };
      map.set(key, group);
    }
    group.variants.push(q);
    if (q.isGlobal) {
      group.isGlobal = true;
      group.regionSet.add("GLOBAL");
    } else if (Array.isArray(q.include)) {
      for (const code of q.include) group.regionSet.add(String(code).toUpperCase());
    }
    if (q.showAgeGate) group.showAgeGate = true;
    if ((q.orbQuantity || 0) > group.maxOrb) group.maxOrb = q.orbQuantity || 0;
    if ((!group.primary.hero && q.hero) || (!group.primary.tile && q.tile)) {
      group.primary = q;
    }
    const local = localMap.get(q.id);
    if (local?.claimedAt) group.localState = "claimed";
    else if (local?.completedAt && group.localState !== "claimed") group.localState = "completed";
    else if (local && group.localState === "none") group.localState = "local";
  }
  return [...map.values()].map(g => {
    const regions = [...g.regionSet].sort((a, b) => (a === "GLOBAL" ? -1 : b === "GLOBAL" ? 1 : a.localeCompare(b)));
    return { ...g, regions };
  });
}

function renderGlobalQuestsIntel(data) {
  const intelSub = document.getElementById("gq-intel-sub");
  const intelBody = document.getElementById("gq-intel-body");
  const intelToggle = document.getElementById("gq-intel-toggle");
  if (!intelBody) return;
  intelBody.hidden = !gqState.intelOpen;
  if (intelToggle) {
    intelToggle.setAttribute("aria-expanded", String(gqState.intelOpen));
    intelToggle.textContent = gqState.intelOpen ? "Ẩn bảng thống kê ▴" : "Hiện bảng thống kê ▾";
  }
  if (!data || !data.ok) {
    intelBody.innerHTML = "";
    return;
  }

  const totalAll = data.totalAll ?? data.total ?? 0;
  const activeCount = data.activeCount ?? data.total ?? 0;
  const expiredCount = data.expiredCount ?? Math.max(0, totalAll - activeCount);
  const globalAll = data.globalAllCount ?? data.globalCount ?? 0;
  const lockedAll = data.regionLockedAll ?? Math.max(0, totalAll - globalAll);
  const pct = (n, d) => (d > 0 ? ((n / d) * 100) : 0);
  const gPct = pct(globalAll, totalAll);
  const lPct = pct(lockedAll, totalAll);
  if (intelSub) {
    intelSub.textContent = `Thống kê trực tiếp theo khu vực, trạng thái khóa vùng và loại hoạt động của tổng số ${fmtNum(totalAll)} nhiệm vụ Discord đã phát hành.`;
  }

  const allRegions = data.regionsAllSummary || data.regionsSummary.map(r => ({ code: r.code, total: r.count, active: r.count, orbTotal: r.orbTotal }));
  const distRows = [
    { code: "GLOBAL", name: "Toàn cầu (Mọi quốc gia)", total: globalAll, active: data.globalCount || 0 },
    ...allRegions.slice(0, 6).map(r => ({
      code: r.code,
      name: GQ_COUNTRY_INFO[r.code]?.name || r.code,
      total: r.total ?? r.count ?? 0,
      active: r.active ?? r.count ?? 0,
    })),
  ];

  const tb = data.taskBuckets || { mobileVideo: 0, desktopGame: 0, desktopVideo: 0, activity: 0 };
  const tbTotal = Math.max(1, tb.mobileVideo + tb.desktopGame + tb.desktopVideo + tb.activity);
  const taskRows = [
    { label: "📱 Video / Nhiệm vụ Mobile", count: tb.mobileVideo, cls: "pink" },
    { label: "🎮 Trò chơi trên PC", count: tb.desktopGame, cls: "violet" },
    { label: "🎬 Video PC / Web", count: tb.desktopVideo, cls: "cyan" },
    { label: "🎧 Hoạt động / Thoại", count: tb.activity, cls: "amber" },
  ];

  intelBody.innerHTML = `
    <div class="gq-intel-card">
      <div class="gq-intel-card-head">
        <span class="gq-intel-ico">📊</span>
        <div>
          <h4>Trạng thái nhiệm vụ chung</h4>
          <small>Kho lưu trữ toàn thời gian</small>
        </div>
      </div>
      <div class="gq-stat-rows">
        <div class="gq-stat-row"><span>Tổng số nhiệm vụ</span><b>${fmtNum(totalAll)}</b></div>
        <div class="gq-stat-row active"><span><i class="gq-dot green"></i>Nhiệm vụ đang mở</span><b>${fmtNum(activeCount)}</b></div>
        <div class="gq-stat-row muted"><span><i class="gq-dot gray"></i>Đã hết hạn</span><b>${fmtNum(expiredCount)}</b></div>
      </div>
      <div class="gq-split-labels">
        <span class="cyan">Toàn cầu (${gPct.toFixed(1).replace(".", ",")}%)</span>
        <span class="amber">Khóa khu vực (${lPct.toFixed(1).replace(".", ",")}%)</span>
      </div>
      <div class="gq-split-bar" role="img" aria-label="Tỷ lệ nhiệm vụ toàn cầu và khóa khu vực">
        <span class="gq-split-global" style="width:${gPct.toFixed(2)}%"></span>
        <span class="gq-split-locked" style="width:${lPct.toFixed(2)}%"></span>
      </div>
      <div class="gq-split-foot">
        <span>${fmtNum(globalAll)} Nhiệm vụ (${gPct.toFixed(1).replace(".", ",")}%)</span>
        <span>${fmtNum(lockedAll)} Nhiệm vụ (${lPct.toFixed(1).replace(".", ",")}%)</span>
      </div>
    </div>

    <div class="gq-intel-card gq-intel-regions">
      <div class="gq-intel-card-head">
        <span class="gq-intel-ico">🌍</span>
        <div>
          <h4>Phân bố Quốc gia / Khu vực</h4>
          <small>Nhấn vào quốc gia để lọc</small>
        </div>
      </div>
      <div class="gq-dist-head"><span>KHU VỰC</span><span>TỔNG / ĐANG MỞ</span><span>TỶ LỆ</span></div>
      <div class="gq-dist-list">
        ${distRows.map((row, idx) => {
          const share = pct(row.total, totalAll);
          const isSel = gqState.region === row.code;
          return `<button type="button" class="gq-dist-row${isSel ? " active" : ""}" data-gq-region="${esc(row.code)}">
            <span class="gq-dist-name">
              <em class="gq-rank">#${idx + 1}</em>
              ${gqFlagSvg(row.code)}
              <strong>${esc(row.name)}</strong>
              ${row.code !== "GLOBAL" ? `<small class="gq-code-muted">${esc(row.code)}</small>` : ""}
            </span>
            <span class="gq-dist-nums"><b>${fmtNum(row.total)}</b> <span class="gq-active-pill${row.active ? "" : " zero"}">${row.active} đang mở</span></span>
            <span class="gq-dist-pct"><span>${share.toFixed(2).replace(".", ",")}%</span><i class="gq-mini-bar"><b style="width:${Math.min(100, share * 1.4).toFixed(1)}%"></b></i></span>
          </button>`;
        }).join("")}
      </div>
    </div>

    <div class="gq-intel-card">
      <div class="gq-intel-card-head">
        <span class="gq-intel-ico">🎯</span>
        <div>
          <h4>Phân bố loại nhiệm vụ</h4>
          <small>Mô hình tham gia của người dùng</small>
        </div>
      </div>
      <div class="gq-task-bars">
        ${taskRows.map(t => {
          const share = pct(t.count, tbTotal);
          return `<div class="gq-task-bar-row">
            <div class="gq-task-bar-top"><span>${esc(t.label)}</span><b>${fmtNum(t.count)} Nhiệm vụ <em>${share.toFixed(1).replace(".", ",")}%</em></b></div>
            <div class="gq-task-track"><span class="gq-task-fill ${t.cls}" style="width:${share.toFixed(1)}%"></span></div>
          </div>`;
        }).join("")}
      </div>
    </div>
  `;
}

function renderGlobalQuests() {
  const metaEl = document.getElementById("gq-meta");
  const statusEl = document.getElementById("gq-status");
  const regionsEl = document.getElementById("gq-regions");
  const gridEl = document.getElementById("gq-grid");
  if (!gridEl || !regionsEl) return;

  if (gqState.loading && !gqState.data) {
    statusEl.hidden = false;
    statusEl.textContent = "Đang tải nhiệm vụ toàn cầu và mật độ khu vực…";
    regionsEl.innerHTML = "";
    gridEl.innerHTML = "";
    renderGlobalQuestsIntel(null);
    return;
  }
  if (!gqState.data || !gqState.data.ok) {
    statusEl.hidden = false;
    statusEl.textContent = gqState.data?.error || "Không thể lấy dữ liệu. Hãy nhấn nút Làm mới lại.";
    renderGlobalQuestsIntel(null);
    return;
  }

  statusEl.hidden = true;
  const { total, totalAll, globalCount, regionsSummary, quests, fetchedAt } = gqState.data;
  const localMap = gqLocalQuestMap();
  const doneCount = quests.filter(q => {
    const l = localMap.get(q.id);
    return l && (l.completedAt || l.claimedAt);
  }).length;
  metaEl.textContent = `${total} đang mở · ${totalAll ?? total} tổng · ${globalCount} toàn cầu · ${regionsSummary.length} quốc gia · Đã làm trên tài khoản: ${doneCount} · Cập nhật lúc: ${new Date(fetchedAt).toLocaleTimeString("vi-VN")}`;

  renderGlobalQuestsIntel(gqState.data);

  const myCode = gqState.vpn?.ok && gqState.vpn.country ? String(gqState.vpn.country).toUpperCase() : null;
  const remainingByCountry = new Map();
  for (const q of quests) {
    if (q.isExpired || q.isGlobal || !(q.orbQuantity > 0)) continue;
    const local = localMap.get(q.id);
    if (local && (local.completedAt || local.claimedAt)) continue;
    const val = Math.max(q.orbPremium || 0, q.orbQuantity || 0);
    for (const c of (q.include || [])) {
      remainingByCountry.set(c, (remainingByCountry.get(c) || 0) + val);
    }
  }
  const chips = [
    `<button type="button" class="gq-chip${gqState.region === "ALL" ? " active" : ""}" data-gq-region="ALL">Tất cả <b>${total}</b></button>`,
    `<button type="button" class="gq-chip${gqState.region === "GLOBAL" ? " active" : ""}" data-gq-region="GLOBAL">${gqFlagSvg("GLOBAL")} Toàn cầu <b>${globalCount}</b></button>`,
    ...regionsSummary.slice(0, 14).map(r => {
      const remOrbs = remainingByCountry.get(r.code) || 0;
      const orbTip = remOrbs ? ` • Còn lại trên tài khoản: +${fmtNum(remOrbs)} Orbs` : (r.orbTotal ? ` • ${fmtNum(r.orbTotal)} Orbs` : "");
      const remBadge = remOrbs > 0 ? ` <em class="gq-rem-orb">+${fmtNum(remOrbs)}</em>` : "";
      const hereBadge = myCode && r.code === myCode ? ` <em class="gq-here-mini">BẠN</em>` : "";
      return `<button type="button" class="gq-chip${gqState.region === r.code ? " active" : ""}${myCode === r.code ? " is-mine" : ""}" data-gq-region="${esc(r.code)}" title="${esc(gqCountryLabel(r.code) + orbTip)}">${gqFlagSvg(r.code)} <span>${esc(r.code)}</span>${hereBadge} <b>${r.count}</b>${remBadge}</button>`;
    }),
  ];
  regionsEl.innerHTML = chips.join("");
  renderGqMyCountry();

  const search = gqState.search.trim().toLowerCase();
  const filteredRaw = quests.filter(q => {
    if (gqState.mode === "active" && q.isExpired) return false;
    if (gqState.mode === "expired" && !q.isExpired) return false;
    if (gqState.mode === "video" && q.taskType !== "WATCH_VIDEO" && q.taskType !== "WATCH_VIDEO_ON_MOBILE") return false;
    if (gqState.mode === "orb" && !(q.orbQuantity > 0)) return false;
    const local = localMap.get(q.id);
    const isDone = !!(local && (local.completedAt || local.claimedAt));
    if (gqState.mode === "todo" && (q.isExpired || isDone)) return false;
    if (gqState.mode === "done" && !isDone) return false;
    if (search) {
      const hay = `${q.name || ""} ${q.gameTitle || ""} ${q.publisher || ""} ${q.appName || ""}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  const stacked = gqBuildStacks(filteredRaw, localMap).filter(g => {
    if (gqState.region === "ALL") return true;
    return g.regionSet.has(gqState.region);
  });

  if (!stacked.length) {
    gridEl.innerHTML = '<div class="gq-empty">Không tìm thấy nhiệm vụ nào trong bộ lọc này.</div>';
    return;
  }

  const maxRender = 90;
  const visible = stacked.slice(0, maxRender);
  const now = Date.now();

  gridEl.innerHTML = visible.map(g => {
    const q = g.primary;
    const isStacked = g.variants.length > 1 || g.regions.length > 1;
    const isExpanded = gqState.expandedStacks.has(g.stackId);
    const taskInfo = gqShortTask(q.taskType, q.taskTarget);
    const isNew = q.startsAt && (now - Date.parse(q.startsAt)) < 48 * 3600 * 1000 && !q.isExpired;
    const icons = resolveQuestIcons(q);
    const bannerUrl = icons.banner;
    const tileUrl = icons.primary;
    const countdown = gqFormatCountdown(q.expiresAt, q.isExpired);

    let topRightBadge = "";
    if (g.regions.length > 1) {
      topRightBadge = `<button type="button" class="gq-stack-btn${isExpanded ? " open" : ""}" data-gq-stack="${esc(g.stackId)}" aria-expanded="${isExpanded}">📚 ${g.regions.length} Khu vực</button>`;
    } else if (g.regions[0] === "GLOBAL" || g.isGlobal) {
      topRightBadge = `<span class="gq-corner-reg global">${gqFlagSvg("GLOBAL")} TOÀN CẦU</span>`;
    } else if (g.regions[0]) {
      topRightBadge = `<span class="gq-corner-reg">${gqFlagSvg(g.regions[0])} ${esc(g.regions[0])}</span>`;
    } else {
      topRightBadge = `<span class="gq-corner-reg">Không rõ vùng</span>`;
    }

    const stateCls = g.localState === "claimed" || g.localState === "completed" ? " is-done" : q.isExpired ? " is-expired" : "";
    const statusLabel = g.localState === "claimed" ? "✓ Đã nhận"
      : g.localState === "completed" ? "✓ Đã hoàn thành"
      : g.localState === "local" ? "Có trên tài khoản"
      : q.isExpired ? "Đã hết hạn"
      : !g.isGlobal && g.regions.length ? "Gợi ý VPN"
      : "Xem trên Discord";

    const previewRegions = isExpanded ? g.regions : g.regions.slice(0, 6);
    const hiddenCount = Math.max(0, g.regions.length - previewRegions.length);
    const stackStripHtml = g.regions.length > 1 ? `
      <div class="gq-stack-box${isExpanded ? " open" : ""}" data-gq-stack="${esc(g.stackId)}" role="button" tabindex="0" aria-expanded="${isExpanded}" title="Nhấn để xem tất cả các quốc gia">
        <div class="gq-stack-list">
          <span class="gq-stack-lbl">📚 ${g.regions.length} Khu vực:</span>
          ${previewRegions.map(c => `<button type="button" class="gq-mini-flag${gqState.region === c ? " active" : ""}" data-gq-region="${esc(c)}" title="${esc(gqCountryLabel(c))}">${gqFlagSvg(c)} <span>${esc(c === "GLOBAL" ? "Toàn cầu" : c)}</span></button>`).join("")}
          ${hiddenCount > 0 ? `<span class="gq-stack-more">+${hiddenCount}</span>` : ""}
        </div>
      </div>` : "";

    const rewardHtml = g.maxOrb > 0
      ? `<span class="gq-orb"><img class="orb-inline" src="assets/orb-mono.svg" alt=""/>${esc(fmtNum(g.maxOrb))}${q.orbPremium && q.orbPremium > g.maxOrb ? ` <small>(Nitro ${esc(fmtNum(q.orbPremium))})</small>` : ""}</span>`
      : q.rewardName
      ? `<span class="gq-reward-txt">${esc(q.rewardName)}</span>`
      : `<span class="gq-nitro-chip">1.2x Nitro</span>`;

    const initial = esc((q.name || "Q").trim().charAt(0).toUpperCase());
    const iconHtml = tileUrl
      ? `<img class="gq-tile quest-icon-img" src="${esc(tileUrl)}"${icons.fallback1 ? ` data-fallback="${esc(icons.fallback1)}"` : ""}${icons.fallback2 ? ` data-fallback2="${esc(icons.fallback2)}"` : ""} referrerpolicy="no-referrer" alt="" loading="lazy" /><div class="gq-tile gq-tile-fallback" style="display:none">${initial}</div>`
      : `<div class="gq-tile gq-tile-fallback">${initial}</div>`;

    const questUrl = `https://discord.com/quests/${encodeURIComponent(q.id)}`;

    return `<article class="gq-card${stateCls}${isStacked ? " is-stacked" : ""}">
      <div class="gq-banner"${bannerUrl ? ` style="background-image:url('${esc(bannerUrl.replace(/'/g, "%27"))}')"` : ""}>
        <div class="gq-banner-top">
          <div class="gq-banner-left">
            <span class="gq-pill">${esc(taskInfo.pill)}</span>
            <span class="gq-pill cat">${esc(taskInfo.cat)}</span>
            ${isNew ? '<span class="gq-pill new">• MỚI</span>' : ""}
          </div>
          <div class="gq-banner-right">
            ${topRightBadge}
            ${g.showAgeGate ? '<span class="gq-pill age">18+</span>' : ""}
          </div>
        </div>
        <div class="gq-banner-bottom">
          <span class="gq-sponsor">Tài trợ bởi: <b>✓ ${esc(q.publisher || q.gameTitle || "Discord")}</b></span>
          ${countdown ? `<span class="gq-countdown${q.isExpired ? " expired" : ""}">⏳ ${esc(countdown)}</span>` : ""}
        </div>
      </div>
      <div class="gq-card-body">
        <div class="gq-card-main">
          ${iconHtml}
          <div class="gq-card-info">
            <div class="gq-plat-row">${taskInfo.plat.map(p => `<span class="gq-plat-pill">${esc(p)}</span>`).join("")}</div>
            ${stackStripHtml}
            <div class="gq-title-row">
              <div class="gq-card-title">${esc(q.name)}</div>
              ${rewardHtml}
            </div>
            <p class="gq-card-desc">${esc(q.gameTitle && q.gameTitle !== q.name ? q.gameTitle : "Mô tả nhiệm vụ có trong ứng dụng Discord.")}</p>
          </div>
        </div>
        <div class="gq-card-actions">
          <button type="button" class="gq-act-sec" data-gq-vpn="${esc(g.regions.find(r => r !== "GLOBAL") || "")}">${esc(statusLabel)}</button>
          <button type="button" class="gq-act-pri" data-gq-open="${esc(questUrl)}">${q.isExpired ? "Xem trên Discord" : taskInfo.cat === "VIDEO" ? "Xem nhiệm vụ" : "Bắt đầu nhiệm vụ"}</button>
          <button type="button" class="gq-act-ico" data-gq-copy="${esc(questUrl)}" title="Sao chép liên kết" aria-label="Sao chép liên kết nhiệm vụ">🔗</button>
        </div>
      </div>
    </article>`;
  }).join("") + (stacked.length > maxRender ? `<div class="gq-empty">Đang hiển thị ${maxRender} nhiệm vụ đầu tiên trong tổng số ${stacked.length}. Hãy thu hẹp từ khóa hoặc bộ lọc.</div>` : "");
  for (const imgEl of gridEl.querySelectorAll("img.gq-tile")) attachQuestImgFallback(imgEl, "flex");
}

async function loadGlobalQuests(force = false) {
  const refreshBtn = document.getElementById("gq-refresh");
  if (gqState.loading) return;
  gqState.loading = true;
  if (refreshBtn) { refreshBtn.disabled = true; refreshBtn.textContent = "Đang tải…"; }
  renderGlobalQuests();
  try {
    const res = await bridge.invoke("globalQuests:fetch", force);
    gqState.data = res || { ok: false, error: "Lỗi không xác định." };
  } catch (err) {
    gqState.data = { ok: false, error: err?.message || "Kết nối API thất bại." };
  } finally {
    gqState.loading = false;
    if (refreshBtn) { refreshBtn.disabled = false; refreshBtn.textContent = "Làm mới"; }
    renderGlobalQuests();
  }
}

function renderGqMyCountry() {
  const box = document.getElementById("gq-my-country");
  const filterBtn = document.getElementById("gq-my-filter");
  const refreshBtn = document.getElementById("gq-my-refresh");
  if (!box) return;
  const left = box.querySelector(".gq-my-left");
  if (!left) return;

  if (refreshBtn) {
    refreshBtn.disabled = gqState.vpnLoading;
    refreshBtn.textContent = gqState.vpnLoading ? "Đang kiểm tra…" : "Làm mới quốc gia";
  }

  if (gqState.vpnLoading && !gqState.vpn) {
    box.className = "gq-my-country is-loading";
    left.innerHTML = '<span class="gq-my-dot" aria-hidden="true"></span><span class="gq-my-label">Đang xác định quốc gia bạn đang kết nối…</span>';
    if (filterBtn) filterBtn.hidden = true;
    return;
  }

  if (!gqState.vpn || !gqState.vpn.ok || !gqState.vpn.country) {
    box.className = "gq-my-country is-error";
    left.innerHTML = `<span class="gq-my-dot err" aria-hidden="true"></span><span class="gq-my-label">${esc(gqState.vpn?.error || "Không thể xác định quốc gia. Hãy kiểm tra kết nối Internet hoặc VPN.")}</span>`;
    if (filterBtn) filterBtn.hidden = true;
    return;
  }

  const code = String(gqState.vpn.country).toUpperCase();
  const info = GQ_COUNTRY_INFO[code];
  const countryName = info?.name || gqState.vpn.countryName || code;
  const regMatch = gqState.data?.regionsSummary?.find(r => r.code === code);
  const questCount = regMatch ? regMatch.count : 0;
  const isFiltered = gqState.region === code;

  box.className = "gq-my-country is-ok";
  left.innerHTML = `
    <span class="gq-my-dot ok" aria-hidden="true"></span>
    <span class="gq-my-label">Bạn đang ở quốc gia:</span>
    <span class="gq-my-badge">${gqFlagSvg(code)} <strong>${esc(countryName)}</strong> <small>(${esc(code)})</small></span>
    <span class="gq-my-meta">${gqState.data?.ok ? `${questCount} nhiệm vụ khu vực đang mở` : "Đang chờ dữ liệu"} · Làm mới khi đổi VPN</span>
  `;
  if (filterBtn) {
    filterBtn.hidden = false;
    filterBtn.dataset.country = code;
    filterBtn.textContent = isFiltered ? "Hiện tất cả quốc gia" : `Lọc nhiệm vụ ${code}`;
  }
}

async function loadCurrentVpnCountry(force = false) {
  if (gqState.vpnLoading) return;
  if (!force && gqState.vpn?.ok && Date.now() - (gqState.vpn.checkedAt || 0) < 60000) {
    renderGqMyCountry();
    return;
  }
  gqState.vpnLoading = true;
  renderGqMyCountry();
  try {
    const res = await bridge.invoke("app:checkVpnIp");
    gqState.vpn = res || { ok: false, error: "Không thể lấy thông tin quốc gia." };
  } catch (err) {
    gqState.vpn = { ok: false, error: err?.message || "Không thể lấy thông tin quốc gia." };
  } finally {
    gqState.vpnLoading = false;
    renderGqMyCountry();
    if (gqState.data?.ok) renderGlobalQuests();
  }
}

function openGlobalQuestsDialog() {
  const dialog = document.getElementById("global-quests-dialog");
  if (!dialog) return;
  if (!dialog.open) dialog.showModal();
  void loadCurrentVpnCountry(false);
  if (!gqState.data || !gqState.data.ok) void loadGlobalQuests(false);
  else renderGlobalQuests();
}

  const btnVpnGuide = document.getElementById("btn-vpn-guide");
  if (btnVpnGuide) btnVpnGuide.addEventListener("click", openVpnGuideDialog);
  const btnGlobalQuests = document.getElementById("btn-global-quests");
  if (btnGlobalQuests) btnGlobalQuests.addEventListener("click", () => {
    void runWithDiscordGate(state.active, "Nhiệm vụ Toàn cầu", openGlobalQuestsDialog);
  });
  const btnAccountTools = document.getElementById("btn-account-tools");
  let bypassAccountToolsGate = false;
  if (btnAccountTools) {
    btnAccountTools.addEventListener("click", ev => {
      if (bypassAccountToolsGate) {
        bypassAccountToolsGate = false;
        return;
      }
      ev.preventDefault();
      ev.stopImmediatePropagation();
      void runWithDiscordGate(state.active, "Phần thưởng & huy hiệu", () => {
        bypassAccountToolsGate = true;
        btnAccountTools.click();
      });
    }, true);
  }
  const discordGateDialog = document.getElementById("discord-gate-dialog");
  const discordGateJoin = document.getElementById("discord-gate-join");
  const discordGateCopy = document.getElementById("discord-gate-copy");
  const discordGateVerify = document.getElementById("discord-gate-verify");
  if (discordGateDialog) {
    discordGateDialog.addEventListener("close", () => {
      pendingDiscordGate = null;
    });
  }
  if (discordGateJoin) {
    discordGateJoin.addEventListener("click", async event => {
      event.preventDefault();
      event.stopPropagation();
      if (discordGateInviteOpening) return;
      const gate = pendingDiscordGate;
      const inviteUrl = discordGateJoin.dataset.externalUrl || DISCORD_INVITE_URL;
      const status = document.getElementById("discord-gate-status");
      if (status) {
        status.classList.remove("is-error", "is-ok");
        status.textContent = `Đang mở Discord và truy cập lời mời máy chủ (${inviteUrl})…`;
      }
      const out = await openDiscordInviteUrl(inviteUrl, gate?.accountId || state.active);
      if (out?.ok === true) {
        completeDiscordGateUnlock(gate?.onVerified);
        return;
      }
      applyDiscordInviteOpenFeedback(out);
    });
  }
  if (discordGateCopy) {
    discordGateCopy.addEventListener("click", async () => {
      const url = document.getElementById("discord-gate-invite-url")?.textContent?.trim() || DISCORD_INVITE_URL;
      try {
        const copied = await bridge.invoke("app:copyText", url);
        if (!copied?.ok) throw new Error(copied?.error || "copy failed");
        toast("Đã sao chép link mời Discord: " + url);
        discordGateCopy.textContent = "Đã sao chép ✓";
        setTimeout(() => { discordGateCopy.textContent = "Sao chép link"; }, 1800);
      } catch {
        toast("Không thể sao chép link mời Discord.", "err");
      }
    });
  }
  if (discordGateVerify) {
    discordGateVerify.addEventListener("click", async () => {
      const gate = pendingDiscordGate;
      const status = document.getElementById("discord-gate-status");
      discordGateVerify.disabled = true;
      discordGateVerify.textContent = "Đang kiểm tra…";
      if (status) {
        status.classList.remove("is-error", "is-ok");
        status.textContent = "Đang kiểm tra tư cách thành viên máy chủ Discord…";
      }
      try {
        const res = await bridge.invoke("community:checkMembership", gate?.accountId || state.active || undefined, { force: true });
        if (res && res.ok === true) {
          if (status) {
            status.classList.add("is-ok");
            status.textContent = "Đã xác nhận thành viên máy chủ Discord!";
          }
          const cb = gate?.onVerified;
          pendingDiscordGate = null;
          if (discordGateDialog?.open) discordGateDialog.close();
          toast("Đã xác nhận thành viên Discord! Đang mở tính năng…");
          cb?.();
          return;
        }
        if (status) {
          status.classList.add("is-error");
          status.textContent = res?.error || "Chưa thấy tài khoản trong máy chủ Discord. Hãy hoàn tất tham gia rồi thử kiểm tra lại.";
        }
      } catch (err) {
        if (status) {
          status.classList.add("is-error");
          status.textContent = err?.message || "Không thể kiểm tra lại tư cách thành viên Discord.";
        }
      } finally {
        discordGateVerify.disabled = false;
        discordGateVerify.textContent = "Tôi đã tham gia · Kiểm tra lại";
      }
    });
  }
  let lastFocusCheckAt = 0;
  let discordGateAutoChecking = false;
  window.addEventListener("focus", async () => {
    if (!discordGateDialog?.open || !pendingDiscordGate || discordGateVerify?.disabled || discordGateAutoChecking) return;
    const now = Date.now();
    if (now - lastFocusCheckAt < 800) return;
    lastFocusCheckAt = now;
    discordGateAutoChecking = true;
    const gate = pendingDiscordGate;
    try {
      const res = await bridge.invoke("community:checkMembership", gate?.accountId || state.active || undefined, { force: true });
      if (res && res.ok === true && discordGateDialog.open && pendingDiscordGate === gate) {
        const status = document.getElementById("discord-gate-status");
        if (status) {
          status.classList.remove("is-error");
          status.classList.add("is-ok");
          status.textContent = "Đã xác nhận thành viên máy chủ Discord!";
        }
        const cb = gate?.onVerified;
        pendingDiscordGate = null;
        discordGateDialog.close();
        toast("Đã xác nhận thành viên Discord! Đang mở tính năng…");
        cb?.();
      }
    } catch {
      /* Silently keep dialog open if focus auto-reverify fails. */
    } finally {
      discordGateAutoChecking = false;
    }
  });
  document.addEventListener("keydown", ev => {
    const isCtrlF = (ev.ctrlKey || ev.metaKey) && !ev.altKey && !ev.shiftKey && ev.key.toLowerCase() === "f";
    const isSlash = ev.key === "/" && !ev.ctrlKey && !ev.metaKey && !ev.altKey;
    if (!isCtrlF && !isSlash) return;
    if (isSlash && ev.target?.closest?.("input, textarea, select, [contenteditable]")) return;
    let targetInput = null;
    if (document.getElementById("global-quests-dialog")?.open) {
      targetInput = document.getElementById("gq-search");
    } else if (document.getElementById("account-tools-dialog")?.open) {
      targetInput = document.getElementById("at-search");
    } else if (!document.querySelector("dialog[open]")) {
      const candidate = document.querySelector("#main .quest-search-input");
      if (candidate && candidate.offsetParent !== null) targetInput = candidate;
    }
    if (!targetInput) return;
    ev.preventDefault();
    targetInput.focus();
    targetInput.select?.();
  });
  document.getElementById("gq-refresh")?.addEventListener("click", () => {
    void loadCurrentVpnCountry(true);
    void loadGlobalQuests(true);
  });
  document.getElementById("gq-my-refresh")?.addEventListener("click", () => void loadCurrentVpnCountry(true));
  document.getElementById("gq-my-filter")?.addEventListener("click", e => {
    const code = e.currentTarget?.dataset?.country;
    if (!code) return;
    gqState.region = gqState.region === code ? "ALL" : code;
    renderGlobalQuests();
  });
  document.getElementById("gq-intel-toggle")?.addEventListener("click", () => {
    gqState.intelOpen = !gqState.intelOpen;
    renderGlobalQuestsIntel(gqState.data);
  });
  document.getElementById("gq-open-vpn")?.addEventListener("click", () => {
    document.getElementById("global-quests-dialog")?.close();
    openVpnGuideDialog();
  });
  document.getElementById("gq-search")?.addEventListener("input", e => {
    gqState.search = e.target.value || "";
    renderGlobalQuests();
  });
  document.getElementById("gq-intel-body")?.addEventListener("click", e => {
    const row = e.target.closest("[data-gq-region]");
    if (!row) return;
    gqState.region = gqState.region === row.dataset.gqRegion ? "ALL" : row.dataset.gqRegion;
    renderGlobalQuests();
  });
  document.getElementById("gq-regions")?.addEventListener("click", e => {
    const chip = e.target.closest("[data-gq-region]");
    if (!chip) return;
    gqState.region = chip.dataset.gqRegion;
    renderGlobalQuests();
  });
  document.getElementById("gq-grid")?.addEventListener("click", e => {
    const regBtn = e.target.closest("button[data-gq-region]");
    if (regBtn) {
      e.stopPropagation();
      gqState.region = regBtn.dataset.gqRegion;
      renderGlobalQuests();
      return;
    }
    const stackEl = e.target.closest("[data-gq-stack]");
    if (stackEl) {
      const sid = stackEl.dataset.gqStack;
      if (gqState.expandedStacks.has(sid)) gqState.expandedStacks.delete(sid);
      else gqState.expandedStacks.add(sid);
      renderGlobalQuests();
      return;
    }
    const openBtn = e.target.closest("[data-gq-open]");
    if (openBtn) {
      const url = openBtn.dataset.gqOpen;
      bridge.invoke("app:openExternal", url).then(r => {
        if (!r?.ok) toast("Không thể mở liên kết.", "err");
      }).catch(() => toast("Không thể mở liên kết.", "err"));
      return;
    }
    const copyBtn = e.target.closest("[data-gq-copy]");
    if (copyBtn) {
      bridge.invoke("app:copyText", copyBtn.dataset.gqCopy).then(() => toast("Đã sao chép liên kết nhiệm vụ.")).catch(() => {});
      return;
    }
    const vpnBtn = e.target.closest("[data-gq-vpn]");
    if (vpnBtn && vpnBtn.dataset.gqVpn) {
      document.getElementById("global-quests-dialog")?.close();
      openVpnGuideDialog();
    }
  });
  document.querySelectorAll(".gq-mode-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".gq-mode-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      gqState.mode = btn.dataset.gqMode || "active";
      renderGlobalQuests();
    });
  });
  const btnSettingsVpn = document.getElementById("btn-settings-vpn-guide");
  if (btnSettingsVpn) btnSettingsVpn.addEventListener("click", () => {
    document.getElementById("settings-dialog").close();
    openVpnGuideDialog();
  });
  document.getElementById("btn-check-update")?.addEventListener("click", () => triggerUpdateCheck());
  document.getElementById("btn-download-update")?.addEventListener("click", () => triggerUpdateDownload());
  document.getElementById("btn-restart-update")?.addEventListener("click", () => triggerUpdateRestart(state.lastUpdateStatus?.version));
  document.getElementById('settings-dialog').addEventListener('close',()=>{
    const dialog=document.getElementById('settings-dialog');

    if(dialog.open||Number(dialog.dataset.settingsEpoch)!==settingsEditor.epoch)return;
    settingsEditor.epoch++;settingsEditor.saving=false;
  });
  for(const tab of ['global','quests','badges'])document.getElementById('settings-tab-'+tab).addEventListener('click',()=>selectSettingsTab(tab));

  document.querySelector('.settings-tabs').addEventListener('keydown',event=>{
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
    const tabs=[...document.querySelectorAll('.settings-tabs button')].filter(n=>!n.hidden);if(!tabs.includes(document.activeElement))return;
    event.preventDefault();const index=tabs.indexOf(document.activeElement),next=event.key==='Home'?0:event.key==='End'?tabs.length-1:(index+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;
    tabs[next].click();tabs[next].focus();
  });
  wireSetting("set-startup", "startWithWindows");
  wireSetting("set-start-minimized", "startMinimized");
  wireSetting("set-notifications", "notifications");
  document.getElementById("btn-export-summary")?.addEventListener("click", async () => {
    try {
      const res = await bridge.invoke("app:exportSummary", "json");
      if (res?.ok) toast(`Đã lưu bản tóm tắt: ${res.filePath} (${res.count} tài khoản · ${fmtNum(res.totalOrbs)} Orbs)`);
      else if (!res?.canceled) toast(res?.error || "Xuất dữ liệu thất bại.", "err");
    } catch (err) {
      toast(err.message || "Xuất dữ liệu thất bại.", "err");
    }
  });
  document.getElementById("set-quest-interval")?.addEventListener("change", event => {
    saveSettingsPatch({ questCheckInterval: event.target.value }, true);
  });
  document.getElementById("setting-daily-enroll-limit")?.addEventListener("change", event => {
    const raw = Number(event.target.value);
    const dailyEnrollLimit = Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 0;
    saveSettingsPatch({ dailyEnrollLimit }, true);
  });
  document.getElementById("group-dialog-form")?.addEventListener("submit", async ev => {
    ev.preventDefault();
    const val = document.getElementById("group-dialog-input")?.value || "";
    const id = groupDialogAccountId;
    document.getElementById("group-dialog")?.close();
    await saveAccountGroup(id, val);
  });
  document.getElementById("group-dialog-clear")?.addEventListener("click", async () => {
    const id = groupDialogAccountId;
    document.getElementById("group-dialog")?.close();
    await saveAccountGroup(id, null);
  });
  for(const [id,key]of [['set-queue-on-launch','queueAllOnLaunch'],['set-auto-queue-new','autoQueueNew'],['set-auto-claim','autoClaim'],['set-orb-only','orbOnly'],['set-quest-override','enabled']])document.getElementById(id).addEventListener('change',event=>saveQuestSettings({[key]:event.target.checked}));
  for (const kind of Object.keys(BADGE_SETTING_CHANNELS)) {
    document.getElementById('set-badge-' + kind).addEventListener('change', event => {
      const id = settingsEditor.accountId;
      if (kind !== 'override' || id) saveBadgePreference(id, kind, event.target.checked);
    });
  }
  wireSetting('set-automatic-errors', 'automaticErrorReports');
  wireSetting('setting-hardware-acceleration', 'hardwareAcceleration');
  document.getElementById('btn-relaunch-app')?.addEventListener('click', async ev => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    try {
      await bridge.invoke('app:relaunch');
    } catch (err) {
      btn.disabled = false;
      toast(settingsError(err, 'Không thể khởi động lại ứng dụng.'), 'err');
    }
  });
  document.getElementById("btn-pause-all").addEventListener("click", e => queueActionAll(e.currentTarget, "quests:pauseAll", "tạm dừng"));
  document.getElementById("btn-resume-all").addEventListener("click", e => queueActionAll(e.currentTarget, "quests:resumeAll", "tiếp tục"));
  document.getElementById("btn-clear-all").addEventListener("click", e => queueActionAll(e.currentTarget, "quests:clearAll", "xóa"));
  document.getElementById("nitro-confirm").addEventListener("click", e => confirmNitroPurchase(e.currentTarget));
  document.getElementById('nitro-open-discord-shop').addEventListener('click',()=>{
    const id=nitro.accountId;
    if(!id||id!==state.active||ui.get(id)?.activeView!=='nitro'||!ui.get(id)?.viewReady||state.openingPage.has(id)||state.nitroBuying.has(id)||state.nitroConfirming.has(id)||window.ProfileMaker.busyAccountId===id)return;
    openShop(id,'orbs').catch(()=>toast('Không thể mở Cửa hàng Discord.','err'));
  });
  document.addEventListener('orb:open-discord-shop',event=>{
    if(event.detail?.accountId!==state.active||ui.get(state.active)?.activeView!=='profile')return;
    openShop(state.active).catch(()=>toast('Không thể mở Cửa hàng Discord.','err'));
  });
  document.addEventListener('orb:profile-work',event=>{if(event.detail?.accountId===state.active)syncNitroBudget();});
  document.getElementById("btn-queue-all").addEventListener("click", e => {
    const btn = e.currentTarget;
    void runWithDiscordGate(state.active, "Xếp hàng tất cả", () => queueAllAccounts(btn));
  });
  document.getElementById("add-account-form").onsubmit = e => {
    e.preventDefault();
    submitAccount();
  };
  for (const dialog of document.querySelectorAll("dialog")) {
    dialog.querySelectorAll("[data-close]").forEach(btn => {
      btn.addEventListener("click", () => dialog.close());
    });

    dialog.addEventListener("click", ev => {
      if (ev.target !== dialog) return;
      const box = dialog.getBoundingClientRect();
      const outside =
        ev.clientX < box.left || ev.clientX > box.right ||
        ev.clientY < box.top || ev.clientY > box.bottom;
      if (outside) dialog.close();
    });
  }

  state.settings = await bridge.invoke("app:getSettings");
  state.bootHardwareAcceleration = state.settings.hardwareAcceleration !== false;
  window.AppLanguage.start(state.settings.language);
  if (!state.settings.automaticErrorReportsNoticeSeen) {
    const enabled = state.settings.automaticErrorReports !== false;
    state.settings = await bridge.invoke('app:setSettings', { automaticErrorReportsNoticeSeen: true });
    toast(enabled ? 'Nhật ký lỗi kỹ thuật hiện được gửi ẩn danh và tự động xóa sau 48 giờ. Bạn có thể tắt tính năng này trong phần Cài đặt.'
      : 'Báo cáo lỗi tự động đang tắt. Bạn có thể quản lý tính năng này trong phần Cài đặt.');
  }

  bridge.invoke("app:clientStatus").then(renderClientWarning).catch(() => {});
  bridge.invoke("app:capabilities").then(cap => {
    if (cap) {
      state.capabilities = cap;
      renderSettingsUpdateSection();
    }
  }).catch(() => {});
  bridge.invoke("app:updateStatus").then(renderUpdateBar).catch(() => {});
  await refreshAccounts();
  if (!state.accounts.length) state.active = null;
  renderTabs();
  renderMain();

  bridge.onIpc(handleIpc);

  void refreshCommunityOffer();
  bridge.invoke('app:noticeStatus').then(renderDeveloperNotice).catch(() => {});
  document.getElementById('upgrade-welcome-dismiss').addEventListener('click', () => { document.getElementById('upgrade-welcome').hidden = true; });
  bridge.invoke('app:upgradeWelcome').then(renderUpgradeWelcome).catch(() => {});
  featureNotices.start();
}

init();
