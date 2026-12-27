const { app, BrowserWindow, dialog } = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");
const crypto = require("crypto");
const { Store } = require("./store");
const { NoticeStore } = require("./notices");
const { InstanceManager } = require("./instanceManager");
const { registerIpc } = require("./ipc");
const { setWindowTag } = require("./platform");
const serviceClient = require('./serviceClient');
const updater = require("./updater");

if (process.platform === 'linux') {

  app.commandLine.removeSwitch('no-sandbox');
  app.enableSandbox();
}

const primaryInstance = app.requestSingleInstanceLock();
if (!primaryInstance) app.quit();
if (primaryInstance) app.on('second-instance', () => {
  if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
});

const WIN_ICON_INFO = process.platform === "win32" ? (() => {
  const srcIco = path.join(__dirname, "..", "renderer", "assets", "app.ico");
  const unpackedIco = srcIco.replace(/app\.asar([\\/])/i, "app.asar.unpacked$1");
  try {
    const buf = fs.readFileSync(srcIco);
    const hash = crypto.createHash("sha1").update(buf).digest("hex").slice(0, 8);
    if (app.isPackaged) {
      const iconPath = unpackedIco !== srcIco && fs.existsSync(unpackedIco)
        ? unpackedIco
        : (() => {
            const cached = path.join(os.tmpdir(), `nexus-utility-icon-${hash}.ico`);
            if (!fs.existsSync(cached)) fs.writeFileSync(cached, buf);
            return cached;
          })();
      return { iconPath, appId: "com.nexusutility.app" };
    }
    const cachedIco = path.join(os.tmpdir(), `nexus-utility-icon-${hash}.ico`);
    if (!fs.existsSync(cachedIco)) fs.writeFileSync(cachedIco, buf);
    return { iconPath: cachedIco, appId: `com.nexusutility.app.${hash}` };
  } catch {
    return { iconPath: app.isPackaged ? process.execPath : srcIco, appId: "com.nexusutility.app" };
  }
})() : null;

const APP_ICON = process.platform === 'linux'
  ? path.join(__dirname, '..', 'renderer', 'assets', 'icon.png')
  : WIN_ICON_INFO.iconPath;

let win = null;
let store = null;
let manager = null;
let developerNotice = null;

async function prepareClient(root) {
  const { preparePrivateClient } = require('./privateClientSetup');
  return preparePrivateClient({ root, manager, serviceClient,
    provisioner: require('./provision'), paths: require('./paths'), setClientStatus,
    say: line => { console.log('[client] ' + line); manager.logAll(line); },
  });
}

let clientStatus = { ok: true, reason: null, discordVersion: null };
function setClientStatus(next) {
  clientStatus = next;
  if (win && !win.isDestroyed()) {
    win.webContents.send("ipc", { type: "client:status", payload: clientStatus });
  }
}
function getClientStatus() {
  return clientStatus;
}

function startUpdater() {
  updater.start(next => {
    if (win && !win.isDestroyed()) {
      win.webContents.send("ipc", { type: "update:status", payload: next });
    }
  });
}

function createWindow() {
  const title = "Nexus Utility " + app.getVersion();
  win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 960,
    minHeight: 620,
    title,

    icon: APP_ICON,
    backgroundColor: "#0b0d14",
    webPreferences: {
      preload: path.join(__dirname, "..", "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,

      sandbox: process.platform === 'linux',
    },
  });
  win.on("page-title-updated", event => event.preventDefault());
  win.removeMenu();
  win.loadFile(path.join(__dirname, "..", "renderer", "index.html"));
  win.on("closed", () => {
    win = null;
  });

  if (process.platform === "win32") {
    try { win.setIcon(APP_ICON); } catch { /* cosmetic only */ }
  }

  win.once("ready-to-show", () => {
    setWindowTag(process.pid, WIN_ICON_INFO ? WIN_ICON_INFO.appId : "Nexus Utility", APP_ICON, title, {
      waitMs: 5000,
      processMatch: "electron|[Nn]exus ?[Uu]tility|[Oo]rb ?[Ff]armer",
      exePath: process.execPath,
      displayName: "Nexus Utility",
    }).catch(() => {
      /* sadece görsel */
    });
  });
}

if (process.platform === 'win32') app.setAppUserModelId(WIN_ICON_INFO ? WIN_ICON_INFO.appId : "com.nexusutility.app");

function applyHardwareAccelerationPreference({ electronApp = app, argv = process.argv, fsImpl = fs } = {}) {
  let disableGpu = Array.isArray(argv) && argv.includes("--disable-gpu");
  if (!disableGpu) {
    try {
      const dataDir = electronApp.isPackaged
        ? path.join(electronApp.getPath("userData"), "data")
        : path.join(electronApp.getAppPath(), "data");
      const raw = JSON.parse(fsImpl.readFileSync(path.join(dataDir, "accounts.json"), "utf8"));
      disableGpu = raw?.settings?.hardwareAcceleration === false;
    } catch {
      disableGpu = false;
    }
  }
  if (disableGpu) {
    electronApp.disableHardwareAcceleration();
    electronApp.commandLine.appendSwitch("disable-gpu");
  }
  return disableGpu;
}

applyHardwareAccelerationPreference();

app.whenReady().then(() => {
  if (!primaryInstance) return;

  const dataDir = app.isPackaged
    ? path.join(app.getPath("userData"), "data")
    : path.join(app.getAppPath(), "data");

  try {
    store = new Store(path.join(dataDir, "accounts.json"));
  } catch (error) {
    dialog.showErrorBox('Nexus Utility không thể mở danh sách tài khoản', error.message + '\n\n' + path.join(dataDir, 'accounts.json'));
    app.quit();
    return;
  }
  manager = new InstanceManager(store, (type, payload) => {
    if (win && !win.isDestroyed()) {
      win.webContents.send("ipc", { type, payload });
    }
  });
  manager.clientReady = new Promise(resolve => {
    setTimeout(() => {
      prepareClient(path.join(dataDir, "client")).catch(() => {}).then(resolve);
    }, 2500);
  });

  developerNotice = new (require('./developerNotice').DeveloperNoticeClient)(path.join(app.getPath('userData'), 'developer-notice-cache.json'), {appVersion:app.getVersion()});
  registerIpc({
    upgradeWelcome: new (require('./upgradeWelcome').UpgradeWelcome)(path.join(dataDir,'upgrade-welcome.json'), {
      version:app.getVersion(),packaged:app.isPackaged,existingProfile:fs.existsSync(store.file),
      receiptFile:path.join(path.dirname(app.getAppPath()),'upgrade.ini'),
    }),
    developerNotice,
    notices: new NoticeStore(path.join(dataDir, "notices.json")),
    getClientStatus,
    updater,
    store,
    manager,
    appPaths: {
      profilesDir: path.join(dataDir, "profiles"),
    },
  });

  createWindow();

  startUpdater();
  developerNotice.start(payload => {
    if (win && !win.isDestroyed()) win.webContents.send('ipc', { type: 'notice:status', payload });
  });

  manager.clientReady.then(() => manager.launchAll().catch(() => {}));
});

app.on("window-all-closed", () => {
  app.quit();
});

require('./quitClients').installQuitHandler(app, {
  getManager: () => manager,
  stopServices: () => { developerNotice?.stop(); updater.stop(); },
  installUpdateOnQuit: () => updater.installOnQuit(),
});
