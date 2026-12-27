'use strict';

const fs = require("node:fs");
const path = require("node:path");

const GITHUB_FEED = Object.freeze({
  provider: "github",
  owner: "thanhphat2006bl-spec",
  repo: "nexus-utility",
});

const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;
const UNPACKAGED_ERROR = "Tính năng tự động cập nhật chỉ khả dụng trên bản đóng gói (packaged build).";

function normalizeProgress(progress) {
  if (!progress || typeof progress !== "object") return null;
  const num = value => (Number.isFinite(Number(value)) ? Number(value) : 0);
  return {
    percent: Math.max(0, Math.min(100, num(progress.percent))),
    transferred: Math.max(0, num(progress.transferred)),
    total: Math.max(0, num(progress.total)),
    bytesPerSecond: Math.max(0, num(progress.bytesPerSecond)),
  };
}

function normalizeNotes(releaseNotes) {
  if (!releaseNotes) return null;
  if (typeof releaseNotes === "string") {
    const trimmed = releaseNotes.trim();
    return trimmed || null;
  }
  if (Array.isArray(releaseNotes)) {
    const parts = releaseNotes
      .map(entry => {
        if (!entry) return "";
        if (typeof entry === "string") return entry.trim();
        const note = typeof entry.note === "string" ? entry.note.trim() : "";
        if (!note) return "";
        return entry.version ? `${entry.version}: ${note}` : note;
      })
      .filter(Boolean);
    return parts.length ? parts.join("\n\n") : null;
  }
  return null;
}

function formatError(err, message) {
  const raw = (err && typeof err === "object" ? err.message : err) || message || "Lỗi kiểm tra cập nhật.";
  const firstLine = String(raw).split(/\r?\n/)[0].trim();
  return firstLine || "Lỗi kiểm tra cập nhật.";
}

function createUpdater(deps = {}) {
  const getApp = () => deps.app || require("electron").app;
  const getAutoUpdater = () => deps.autoUpdater || require("electron-updater").autoUpdater;
  const fsImpl = deps.fs || fs;
  const getResourcesPath = () => deps.resourcesPath ?? process.resourcesPath ?? "";
  const getExecPath = () => deps.execPath ?? process.execPath ?? "";
  const platform = deps.platform ?? process.platform;
  const checkIntervalMs = deps.checkIntervalMs ?? CHECK_INTERVAL_MS;
  const setIntervalFn = deps.setInterval || setInterval;
  const clearIntervalFn = deps.clearInterval || clearInterval;

  let state = {
    status: "idle",
    version: null,
    notes: null,
    error: null,
    progress: null,
  };
  let notify = () => {};
  let timer = null;
  let pendingCheck = null;
  let pendingDownload = null;
  let activeUpdater = null;
  let attachedListeners = [];
  let beforeInstall = deps.beforeInstall || null;
  let installing = false;
  let stopped = false;

  function safeVersion(appObj) {
    try {
      const version = appObj?.getVersion?.();
      return typeof version === "string" && version ? version : null;
    } catch {
      return null;
    }
  }

  function getState() {
    return {
      status: state.status,
      version: state.version,
      notes: state.notes,
      error: state.error,
      progress: state.progress ? { ...state.progress } : null,
    };
  }

  function setState(patch) {
    state = { ...state, ...patch };
    notify(getState());
  }

  function isUpdaterEnabled(appObj, updaterObj) {
    return Boolean(appObj?.isPackaged || updaterObj?.forceDevUpdateConfig);
  }

  function detachListeners() {
    if (!activeUpdater || !attachedListeners.length) {
      attachedListeners = [];
      return;
    }
    for (const [event, handler] of attachedListeners) {
      if (typeof activeUpdater.off === "function") {
        activeUpdater.off(event, handler);
      } else if (typeof activeUpdater.removeListener === "function") {
        activeUpdater.removeListener(event, handler);
      }
    }
    attachedListeners = [];
  }

  function attachListener(updaterObj, event, handler) {
    updaterObj.on(event, handler);
    attachedListeners.push([event, handler]);
  }

  function configureUpdater(appObj, updaterObj) {
    updaterObj.autoDownload = true;
    updaterObj.autoInstallOnAppQuit = true;
    if (platform === "win32") {
      const execPath = getExecPath();
      if (execPath) {
        updaterObj.installDirectory = path.dirname(execPath);
      }
    }
    updaterObj.logger = {
      info() {},
      warn(msg) {
        console.warn("[updater]", msg);
      },
      error(msg) {
        console.error("[updater]", msg);
      },
    };

    const configPath = appObj?.isPackaged
      ? path.join(getResourcesPath(), "app-update.yml")
      : path.join(appObj?.getAppPath?.() || "", "dev-app-update.yml");

    if (!fsImpl.existsSync(configPath) && typeof updaterObj.setFeedURL === "function") {
      updaterObj.setFeedURL({ ...GITHUB_FEED });
    }
  }

  function wireEvents(appObj, updaterObj) {
    detachListeners();
    activeUpdater = updaterObj;

    attachListener(updaterObj, "checking-for-update", () => {
      if (stopped || state.status === "ready") return;
      setState({
        status: "checking",
        version: null,
        notes: null,
        error: null,
        progress: null,
      });
    });

    attachListener(updaterObj, "update-available", info => {
      if (stopped || state.status === "ready") return;
      setState({
        status: "available",
        version: info?.version ? String(info.version) : null,
        notes: normalizeNotes(info?.releaseNotes),
        error: null,
        progress: null,
      });
    });

    attachListener(updaterObj, "update-not-available", info => {
      if (stopped || state.status === "ready") return;
      setState({
        status: "up-to-date",
        version: info?.version ? String(info.version) : safeVersion(appObj),
        notes: null,
        error: null,
        progress: null,
      });
    });

    attachListener(updaterObj, "download-progress", progressObj => {
      if (stopped || state.status === "ready") return;
      setState({
        status: "downloading",
        error: null,
        progress: normalizeProgress(progressObj),
      });
    });

    attachListener(updaterObj, "update-downloaded", event => {
      if (stopped) return;
      setState({
        status: "ready",
        version: event?.version ? String(event.version) : state.version,
        notes: normalizeNotes(event?.releaseNotes) ?? state.notes,
        error: null,
        progress: null,
      });
    });

    attachListener(updaterObj, "error", (err, message) => {
      if (stopped) return;
      setState({
        status: "error",
        error: formatError(err, message),
        progress: null,
      });
    });
  }

  function ensureUpdater() {
    if (activeUpdater) return activeUpdater;
    try {
      const updaterObj = getAutoUpdater();
      const appObj = getApp();
      if (updaterObj && isUpdaterEnabled(appObj, updaterObj)) {
        configureUpdater(appObj, updaterObj);
        wireEvents(appObj, updaterObj);
      }
      return updaterObj;
    } catch {
      return null;
    }
  }

  function start(onChange, options = {}) {
    stop();
    stopped = false;
    installing = false;
    pendingCheck = null;
    pendingDownload = null;
    if (typeof options.beforeInstall === "function") {
      beforeInstall = options.beforeInstall;
    }
    notify = typeof onChange === "function" ? onChange : () => {};

    const appObj = getApp();
    let updaterObj = null;
    try {
      updaterObj = getAutoUpdater();
    } catch {
      updaterObj = null;
    }

    setState({
      status: "idle",
      version: safeVersion(appObj),
      notes: null,
      error: null,
      progress: null,
    });

    if (!updaterObj || !isUpdaterEnabled(appObj, updaterObj)) {
      return getState();
    }

    configureUpdater(appObj, updaterObj);
    wireEvents(appObj, updaterObj);

    void checkForUpdates();
    timer = setIntervalFn(() => {
      void checkForUpdates();
    }, checkIntervalMs);
    timer?.unref?.();

    return getState();
  }

  function stop() {
    stopped = true;
    if (timer) {
      clearIntervalFn(timer);
      timer = null;
    }
    if (platform === "win32" && activeUpdater) {
      activeUpdater.autoInstallOnAppQuit = false;
    }
    detachListeners();
  }

  async function checkForUpdates() {
    if (stopped) {
      return { ok: false, state: getState(), error: "Trình cập nhật đã dừng." };
    }
    if (installing) {
      return { ok: false, state: getState(), error: "Đang cài đặt bản cập nhật." };
    }
    if (state.status === "ready") {
      return { ok: true, state: getState() };
    }

    const appObj = getApp();
    const updaterObj = ensureUpdater();
    if (!updaterObj || !isUpdaterEnabled(appObj, updaterObj)) {
      return { ok: false, state: getState(), error: UNPACKAGED_ERROR };
    }

    if (pendingCheck) return pendingCheck;

    pendingCheck = (async () => {
      try {
        const result = await updaterObj.checkForUpdates();
        if (result && result.downloadPromise && typeof result.downloadPromise.catch === "function") {
          result.downloadPromise.catch(() => {});
        }
        if (state.status === "error") {
          return { ok: false, state: getState(), error: state.error };
        }
        return { ok: true, state: getState() };
      } catch (err) {
        const message = formatError(err);
        if (!stopped && state.status !== "ready") {
          setState({ status: "error", error: message, progress: null });
        }
        return { ok: false, state: getState(), error: message };
      } finally {
        pendingCheck = null;
      }
    })();

    return pendingCheck;
  }

  async function downloadUpdate() {
    if (stopped) {
      return { ok: false, state: getState(), error: "Trình cập nhật đã dừng." };
    }
    if (installing) {
      return { ok: false, state: getState(), error: "Đang cài đặt bản cập nhật." };
    }
    if (state.status === "ready") {
      return { ok: true, state: getState() };
    }

    const appObj = getApp();
    const updaterObj = ensureUpdater();
    if (!updaterObj || !isUpdaterEnabled(appObj, updaterObj)) {
      return { ok: false, state: getState(), error: UNPACKAGED_ERROR };
    }

    if (pendingDownload) return pendingDownload;

    pendingDownload = (async () => {
      try {
        if (state.status === "available") {
          setState({ status: "downloading", error: null });
        }
        await updaterObj.downloadUpdate();
        if (state.status === "error") {
          return { ok: false, state: getState(), error: state.error };
        }
        return { ok: true, state: getState() };
      } catch (err) {
        const message = formatError(err);
        if (!stopped && state.status !== "ready") {
          setState({ status: "error", error: message, progress: null });
        }
        return { ok: false, state: getState(), error: message };
      } finally {
        pendingDownload = null;
      }
    })();

    return pendingDownload;
  }

  async function restartAndInstall() {
    const updaterObj = activeUpdater;
    if (!updaterObj || state.status !== "ready" || installing) {
      return { ok: false, error: "Chưa có bản cập nhật nào sẵn sàng để cài đặt." };
    }

    installing = true;
    try {
      if (typeof beforeInstall === "function") {
        await beforeInstall();
      }
      if (platform === "win32") {
        const execPath = getExecPath();
        if (execPath) {
          updaterObj.installDirectory = path.dirname(execPath);
        }
      }
      updaterObj.quitAndInstall(true, true);
      if (state.status === "error") {
        installing = false;
        return { ok: false, error: state.error || "Không thể khởi động lại để cài đặt bản cập nhật." };
      }
      return { ok: true };
    } catch (err) {
      installing = false;
      const message = formatError(err);
      setState({ status: "error", error: message, progress: null });
      return { ok: false, error: message };
    }
  }

  function installOnQuit() {
    if (!activeUpdater || state.status !== "ready" || installing) {
      return { ok: false };
    }
    if (platform === "win32") {
      const execPath = getExecPath();
      if (execPath) {
        activeUpdater.installDirectory = path.dirname(execPath);
      }
    }
    activeUpdater.autoInstallOnAppQuit = true;
    return { ok: true };
  }

  return {
    start,
    stop,
    checkForUpdates,
    check: checkForUpdates,
    downloadUpdate,
    getState,
    restartAndInstall,
    installOnQuit,
  };
}

const defaultUpdater = createUpdater();

module.exports = {
  ...defaultUpdater,
  createUpdater,
  GITHUB_FEED,
  CHECK_INTERVAL_MS,
  normalizeProgress,
  normalizeNotes,
};
