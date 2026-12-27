const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const path = require('node:path');
const Module = require('node:module');

const { createUpdater, GITHUB_FEED } = require('../src/main/updater');

class MockAutoUpdater extends EventEmitter {
  constructor() {
    super();
    this.autoDownload = false;
    this.autoInstallOnAppQuit = false;
    this.forceDevUpdateConfig = false;
    this.feedOptions = null;
    this.checkCalls = 0;
    this.downloadCalls = 0;
    this.quitAndInstallCalls = [];
    this.installDirectory = null;
    this.checkImpl = async () => ({ updateInfo: { version: '1.0.0' } });
    this.downloadImpl = async () => [];
  }

  setFeedURL(options) {
    this.feedOptions = options;
  }

  checkForUpdates() {
    this.checkCalls++;
    return this.checkImpl();
  }

  downloadUpdate() {
    this.downloadCalls++;
    return this.downloadImpl();
  }

  quitAndInstall(isSilent, isForceRunAfter) {
    this.quitAndInstallCalls.push({ isSilent, isForceRunAfter, installDirectory: this.installDirectory });
  }
}

function assertStateShape(state) {
  assert.deepEqual(Object.keys(state).sort(), ['error', 'notes', 'progress', 'status', 'version']);
  assert.ok(['idle', 'checking', 'available', 'downloading', 'ready', 'up-to-date', 'error', 'custom'].includes(state.status));
  if (state.progress !== null) {
    assert.deepEqual(Object.keys(state.progress).sort(), ['bytesPerSecond', 'percent', 'total', 'transferred']);
  }
}

test('packaged updater uses setFeedURL fallback when app-update.yml is absent and wires lifecycle events', async () => {
  const autoUpdater = new MockAutoUpdater();
  let intervalCb = null;
  let cleared = false;
  const fakeTimer = { unrefCalled: false, unref() { this.unrefCalled = true; } };
  const emitted = [];

  autoUpdater.checkImpl = async () => {
    autoUpdater.emit('checking-for-update');
    autoUpdater.emit('update-available', {
      version: '1.2.0',
      releaseNotes: [{ version: '1.2.0', note: 'Bug fixes' }],
    });
    return {
      updateInfo: { version: '1.2.0' },
      downloadPromise: Promise.resolve(['C:\\temp\\setup.exe']),
    };
  };

  const updater = createUpdater({
    app: { isPackaged: true, getVersion: () => '1.0.0', getAppPath: () => 'C:\\app' },
    autoUpdater,
    fs: { existsSync: () => false },
    resourcesPath: 'C:\\app\\resources',
    execPath: 'C:\\app\\Nexus Utility.exe',
    platform: 'win32',
    setInterval: cb => {
      intervalCb = cb;
      return fakeTimer;
    },
    clearInterval: timer => {
      if (timer === fakeTimer) cleared = true;
    },
  });

  updater.start(next => emitted.push(next));
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(autoUpdater.autoDownload, true);
  assert.equal(autoUpdater.autoInstallOnAppQuit, true);
  assert.deepEqual(autoUpdater.feedOptions, GITHUB_FEED);
  assert.equal(autoUpdater.checkCalls, 1);
  assert.equal(fakeTimer.unrefCalled, true);
  assert.equal(typeof intervalCb, 'function');

  assert.equal(emitted[0].status, 'idle');
  assert.equal(emitted[1].status, 'checking');
  assert.equal(emitted[2].status, 'available');
  assert.equal(emitted[2].version, '1.2.0');
  assert.equal(emitted[2].notes, '1.2.0: Bug fixes');

  autoUpdater.emit('download-progress', {
    percent: 42.5,
    transferred: 4250,
    total: 10000,
    bytesPerSecond: 1200,
  });
  assert.equal(updater.getState().status, 'downloading');
  assert.deepEqual(updater.getState().progress, {
    percent: 42.5,
    transferred: 4250,
    total: 10000,
    bytesPerSecond: 1200,
  });

  autoUpdater.emit('update-downloaded', {
    version: '1.2.0',
    releaseNotes: 'Ready notes',
  });
  assert.equal(updater.getState().status, 'ready');
  assert.equal(updater.getState().version, '1.2.0');
  assert.equal(updater.getState().notes, 'Ready notes');
  assert.equal(updater.getState().progress, null);

  for (const s of emitted) assertStateShape(s);

  const installRes = await updater.restartAndInstall();
  assert.equal(installRes.ok, true);
  assert.deepEqual(autoUpdater.quitAndInstallCalls, [{
    isSilent: true,
    isForceRunAfter: true,
    installDirectory: path.dirname('C:\\app\\Nexus Utility.exe'),
  }]);

  updater.stop();
  assert.equal(cleared, true);
  assert.equal(autoUpdater.listenerCount('checking-for-update'), 0);
  assert.equal(autoUpdater.listenerCount('update-downloaded'), 0);
  assert.equal(autoUpdater.listenerCount('error'), 0);
});

test('packaged updater respects existing app-update.yml and transitions to up-to-date and error cleanly', async () => {
  const autoUpdater = new MockAutoUpdater();
  let mode = 'up-to-date';

  autoUpdater.checkImpl = async () => {
    autoUpdater.emit('checking-for-update');
    if (mode === 'up-to-date') {
      autoUpdater.emit('update-not-available', { version: '1.0.0' });
      return { updateInfo: { version: '1.0.0' } };
    }
    const err = new Error('Network timeout\nstack trace hidden');
    autoUpdater.emit('error', err);
    throw err;
  };

  const updater = createUpdater({
    app: { isPackaged: true, getVersion: () => '1.0.0', getAppPath: () => 'C:\\app' },
    autoUpdater,
    fs: { existsSync: file => file === path.join('C:\\app\\resources', 'app-update.yml') },
    resourcesPath: 'C:\\app\\resources',
    setInterval: () => ({ unref() {} }),
    clearInterval: () => {},
  });

  updater.start(() => {});
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(autoUpdater.feedOptions, null);
  assert.equal(updater.getState().status, 'up-to-date');
  assert.equal(updater.getState().version, '1.0.0');

  mode = 'error';
  const res = await updater.checkForUpdates();
  assert.equal(res.ok, false);
  assert.equal(res.state.status, 'error');
  assert.equal(res.error, 'Network timeout');
  assertStateShape(res.state);

  const notReadyInstall = await updater.restartAndInstall();
  assert.equal(notReadyInstall.ok, false);

  updater.stop();
});

test('unpackaged/dev mode handles startup, checkForUpdates, and downloadUpdate without crashing', async () => {
  const autoUpdater = new MockAutoUpdater();
  const updater = createUpdater({
    app: { isPackaged: false, getVersion: () => '1.0.0', getAppPath: () => 'C:\\dev' },
    autoUpdater,
    fs: { existsSync: () => false },
  });

  const initial = updater.start(() => {});
  assert.equal(initial.status, 'idle');
  assert.equal(initial.version, '1.0.0');
  assert.equal(autoUpdater.checkCalls, 0);

  const checkRes = await updater.checkForUpdates();
  assert.equal(checkRes.ok, false);
  assert.equal(checkRes.state.status, 'idle');
  assert.ok(checkRes.error);

  const downloadRes = await updater.downloadUpdate();
  assert.equal(downloadRes.ok, false);
  assert.equal(downloadRes.state.status, 'idle');
  assert.ok(downloadRes.error);

  updater.stop();
});

test('ipc exposes app:updateStatus, app:updateCheck, app:updateDownload, and validates app:updateRestart', async () => {
  const handlers = new Map();
  const originalLoad = Module._load;
  let currentState = { status: 'idle', version: '1.0.0', notes: null, error: null, progress: null };
  let restartCalls = 0;

  const mockUpdater = {
    getState: () => currentState,
    checkForUpdates: async () => {
      currentState = { status: 'available', version: '1.1.0', notes: 'Notes', error: null, progress: null };
      return { ok: true, state: currentState };
    },
    downloadUpdate: async () => {
      currentState = { status: 'ready', version: '1.1.0', notes: 'Notes', error: null, progress: null };
      return { ok: true, state: currentState };
    },
    restartAndInstall: () => {
      restartCalls++;
      return { ok: true };
    },
  };

  try {
    Module._load = function (name, parent, isMain) {
      if (name === 'electron') {
        return {
          app: { isPackaged: false, getVersion: () => '1.0.0', getAppPath: () => process.cwd(), getPath: () => process.cwd() },
          ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
          shell: { openExternal: async () => {} },
        };
      }
      if (name === './profileMakerIpc') return { registerProfileMaker: () => ({ getService: () => ({}) }) };
      if (name === './accountToolsIpc') return { registerAccountTools: () => {} };
      if (name === './community') return { registerCommunityIpc: () => ({ checkMembership: async () => ({ ok: true }) }) };
      if (name === './instanceManager') return { getFreePort: async () => 9000 };
      if (name === './discordSessions') return { listDiscordSessions: async () => [], sessionById: () => null, resolveUser: async () => null, checkToken: async () => null, parseTokenId: () => null };
      return originalLoad.apply(this, arguments);
    };

    delete require.cache[require.resolve('../src/main/ipc')];
    const { registerIpc } = require('../src/main/ipc');
    registerIpc({
      store: { getSettings: () => ({}), getAccounts: () => [], toPublic: a => a },
      manager: { badgeVariety: { supported: false } },
      appPaths: { profilesDir: process.cwd() },
      updater: mockUpdater,
      notices: { list: () => [], dismiss: () => {} },
    });
  } finally {
    Module._load = originalLoad;
  }

  assert.equal(handlers.has('app:updateStatus'), true);
  assert.equal(handlers.has('app:updateCheck'), true);
  assert.equal(handlers.has('app:updateDownload'), true);
  assert.equal(handlers.has('app:updateRestart'), true);

  assert.deepEqual(await handlers.get('app:updateStatus')(), currentState);

  const checkRes = await handlers.get('app:updateCheck')();
  assert.equal(checkRes.ok, true);
  assert.equal(checkRes.state.status, 'available');

  const earlyRestart = await handlers.get('app:updateRestart')({}, '1.1.0');
  assert.equal(earlyRestart.ok, false);
  assert.equal(restartCalls, 0);

  const downloadRes = await handlers.get('app:updateDownload')();
  assert.equal(downloadRes.ok, true);
  assert.equal(downloadRes.state.status, 'ready');

  const missingVersionRestart = await handlers.get('app:updateRestart')({});
  assert.equal(missingVersionRestart.ok, false);
  assert.equal(restartCalls, 0);

  const wrongVersionRestart = await handlers.get('app:updateRestart')({}, '1.0.9');
  assert.equal(wrongVersionRestart.ok, false);
  assert.equal(restartCalls, 0);

  const validRestart = await handlers.get('app:updateRestart')({}, '1.1.0');
  assert.equal(validRestart.ok, true);
  assert.equal(restartCalls, 1);
});

test('periodic background check, manual downloadUpdate, and rejected downloadPromise are handled safely', async () => {
  const autoUpdater = new MockAutoUpdater();
  let intervalCb = null;
  let rejectDownload = null;

  autoUpdater.checkImpl = async () => {
    autoUpdater.emit('checking-for-update');
    autoUpdater.emit('update-available', { version: '1.3.0', releaseNotes: 'Patch' });
    return {
      updateInfo: { version: '1.3.0' },
      downloadPromise: new Promise((_resolve, reject) => {
        rejectDownload = reject;
      }),
    };
  };

  autoUpdater.downloadImpl = async () => {
    autoUpdater.emit('download-progress', { percent: 100, transferred: 500, total: 500, bytesPerSecond: 500 });
    autoUpdater.emit('update-downloaded', { version: '1.3.0' });
    return ['C:\\temp\\setup.exe'];
  };

  const updater = createUpdater({
    app: { isPackaged: true, getVersion: () => '1.0.0', getAppPath: () => 'C:\\app' },
    autoUpdater,
    fs: { existsSync: () => true },
    resourcesPath: 'C:\\app\\resources',
    setInterval: cb => {
      intervalCb = cb;
      return { unref() {} };
    },
    clearInterval: () => {},
  });

  updater.start(() => {});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(autoUpdater.checkCalls, 1);
  assert.equal(updater.getState().status, 'available');

  rejectDownload(new Error('Simulated background download drop'));
  await new Promise(resolve => setImmediate(resolve));

  await intervalCb();
  assert.equal(autoUpdater.checkCalls, 2);

  const downloadRes = await updater.downloadUpdate();
  assert.equal(downloadRes.ok, true);
  assert.equal(downloadRes.state.status, 'ready');
  assert.equal(downloadRes.state.version, '1.3.0');

  updater.stop();
});

test('win32 stop() disables autoInstallOnAppQuit until installOnQuit() confirms ready state with installDirectory', async () => {
  const autoUpdater = new MockAutoUpdater();
  autoUpdater.checkImpl = async () => ({ updateInfo: { version: '1.0.0' } });

  const updater = createUpdater({
    app: { isPackaged: true, getVersion: () => '1.0.0', getAppPath: () => 'C:\\app' },
    autoUpdater,
    fs: { existsSync: () => true },
    resourcesPath: 'C:\\app\\resources',
    execPath: 'C:\\Users\\Test\\Nexus Utility\\Nexus Utility.exe',
    platform: 'win32',
    setInterval: () => ({ unref() {} }),
    clearInterval: () => {},
  });

  updater.start(() => {});
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(autoUpdater.autoInstallOnAppQuit, true);
  assert.equal(autoUpdater.installDirectory, path.dirname('C:\\Users\\Test\\Nexus Utility\\Nexus Utility.exe'));

  // Simulate update not ready yet: stop() disables autoInstallOnAppQuit and installOnQuit() refuses
  updater.stop();
  assert.equal(autoUpdater.autoInstallOnAppQuit, false);
  assert.deepEqual(updater.installOnQuit(), { ok: false });
  assert.equal(autoUpdater.autoInstallOnAppQuit, false);

  // Restart, transition to ready, then stop() (as quitClients does) followed by installOnQuit()
  updater.start(() => {});
  await new Promise(resolve => setImmediate(resolve));
  autoUpdater.emit('update-downloaded', { version: '1.4.0' });
  assert.equal(updater.getState().status, 'ready');

  autoUpdater.installDirectory = null;
  updater.stop();
  assert.equal(autoUpdater.autoInstallOnAppQuit, false);

  assert.deepEqual(updater.installOnQuit(), { ok: true });
  assert.equal(autoUpdater.autoInstallOnAppQuit, true);
  assert.equal(autoUpdater.installDirectory, path.dirname('C:\\Users\\Test\\Nexus Utility\\Nexus Utility.exe'));
});

