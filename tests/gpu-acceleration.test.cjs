const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const Module = require('node:module');

const root = path.resolve(__dirname, '..');
const mainDir = path.join(root, 'src', 'main');

function createStoreFixture(initialFiles = {}) {
  const files = new Map(Object.entries(initialFiles));
  const descriptors = new Map();
  let nextDescriptor = 1;
  const disk = {
    mkdirSync() {},
    chmodSync() {},
    readFileSync(file) {
      if (!files.has(file)) throw Object.assign(Error('ENOENT'), { code: 'ENOENT' });
      return files.get(file);
    },
    openSync(file) {
      const fd = nextDescriptor++;
      descriptors.set(fd, file);
      files.set(file, '');
      return fd;
    },
    closeSync(fd) {
      descriptors.delete(fd);
    },
    fsyncSync() {},
    writeFileSync(file, content) {
      files.set(descriptors.get(file) || file, content);
    },
    renameSync(from, to) {
      files.set(to, disk.readFileSync(from));
      files.delete(from);
    },
    unlinkSync(file) {
      files.delete(file);
    },
  };

  function loadStore(file = 'fixture/accounts.json') {
    const mod = { exports: {} };
    vm.runInNewContext(fs.readFileSync(path.join(mainDir, 'store.js'), 'utf8'), {
      module: mod,
      Buffer,
      process: { platform: 'win32' },
      require: name => (name === 'fs'
        ? disk
        : name === 'electron'
          ? { safeStorage: { isEncryptionAvailable: () => true, encryptString: value => Buffer.from(value) } }
          : require(name.startsWith('.') ? path.resolve(mainDir, name) : name)),
    });
    return new mod.exports.Store(file);
  }

  return { loadStore, files };
}

function runMainWithMocks({ isPackaged = false, appPath, userDataPath, argv = [] }) {
  const mainPath = require.resolve('../src/main/main');
  const originalLoad = Module._load;
  const originalArgv = process.argv;
  const events = [];
  const appendedSwitches = [];
  let disableHardwareAccelerationCalls = 0;

  const mockApp = {
    isPackaged,
    requestSingleInstanceLock: () => true,
    on: () => {},
    quit: () => {},
    enableSandbox: () => {},
    setAppUserModelId: () => {},
    getPath: name => (name === 'userData' ? userDataPath : os.tmpdir()),
    getAppPath: () => appPath,
    getVersion: () => '1.0.1',
    disableHardwareAcceleration: () => {
      disableHardwareAccelerationCalls++;
      events.push('disableHardwareAcceleration');
    },
    commandLine: {
      appendSwitch: (name, value) => {
        appendedSwitches.push(value === undefined ? name : `${name}=${value}`);
        events.push(`appendSwitch:${name}`);
      },
      removeSwitch: () => {},
    },
    whenReady: () => {
      events.push('whenReady');
      return new Promise(() => {});
    },
  };

  try {
    process.argv = ['electron', mainPath, ...argv];
    Module._load = function (name, parent, isMain) {
      if (name === 'electron') {
        return { app: mockApp, BrowserWindow: function BrowserWindow() {}, dialog: { showErrorBox: () => {} } };
      }
      if (parent && parent.filename === mainPath) {
        if (name === './store') return { Store: function Store() {} };
        if (name === './notices') return { NoticeStore: function NoticeStore() {} };
        if (name === './instanceManager') return { InstanceManager: function InstanceManager() {} };
        if (name === './ipc') return { registerIpc: () => {} };
        if (name === './platform') return { setWindowTag: async () => {} };
        if (name === './serviceClient') return {};
        if (name === './updater') return { start: () => {}, stop: () => {}, installOnQuit: async () => {} };
        if (name === './quitClients') return { installQuitHandler: () => {} };
      }
      return originalLoad.apply(this, arguments);
    };

    delete require.cache[mainPath];
    require(mainPath);
  } finally {
    delete require.cache[mainPath];
    Module._load = originalLoad;
    process.argv = originalArgv;
  }

  return { events, appendedSwitches, disableHardwareAccelerationCalls };
}

test('store defaults hardwareAcceleration to true and persists updates across reloads', () => {
  const { loadStore, files } = createStoreFixture();
  const store = loadStore();
  assert.strictEqual(store.getSettings().hardwareAcceleration, true);

  store.setSettings({ hardwareAcceleration: false });
  assert.strictEqual(store.getSettings().hardwareAcceleration, false);
  assert.strictEqual(JSON.parse(files.get('fixture/accounts.json')).settings.hardwareAcceleration, false);

  const reloaded = loadStore();
  assert.strictEqual(reloaded.getSettings().hardwareAcceleration, false);

  reloaded.setSettings({ hardwareAcceleration: true });
  assert.strictEqual(loadStore().getSettings().hardwareAcceleration, true);

  const legacyStore = createStoreFixture({
    'legacy/accounts.json': JSON.stringify({ accounts: [], settings: { pollInterval: 20000 } }),
  }).loadStore('legacy/accounts.json');
  assert.strictEqual(legacyStore.getSettings().hardwareAcceleration, true);
  assert.strictEqual(legacyStore.getSettings().pollInterval, 20000);
});

test('src/main/main.js no longer unconditionally appends enable-gpu-rasterization, disable-gpu-sandbox, or no-sandbox', () => {
  const source = fs.readFileSync(path.join(mainDir, 'main.js'), 'utf8');
  assert.doesNotMatch(source, /enable-gpu-rasterization/);
  assert.doesNotMatch(source, /disable-gpu-sandbox/);
  assert.doesNotMatch(source, /appendSwitch\(\s*['"]no-sandbox['"]\s*\)/);
});

test('main.js keeps hardware acceleration enabled by default when no flag or false setting is present', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-gpu-default-'));
  try {
    const res = runMainWithMocks({ isPackaged: false, appPath: tempRoot, userDataPath: tempRoot });
    assert.equal(res.disableHardwareAccelerationCalls, 0);
    assert.equal(res.appendedSwitches.includes('enable-gpu-rasterization'), false);
    assert.equal(res.appendedSwitches.includes('disable-gpu-sandbox'), false);
    assert.equal(res.appendedSwitches.includes('no-sandbox'), false);
    assert.equal(res.appendedSwitches.includes('disable-gpu'), false);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('main.js disables hardware acceleration before whenReady when --disable-gpu CLI flag is passed', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-gpu-flag-'));
  try {
    const res = runMainWithMocks({ isPackaged: false, appPath: tempRoot, userDataPath: tempRoot, argv: ['--disable-gpu'] });
    assert.equal(res.disableHardwareAccelerationCalls, 1);
    assert.ok(res.appendedSwitches.includes('disable-gpu'));
    assert.ok(res.events.indexOf('disableHardwareAcceleration') < res.events.indexOf('whenReady'));
    assert.ok(res.events.indexOf('appendSwitch:disable-gpu') < res.events.indexOf('whenReady'));
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

for (const isPackaged of [false, true]) {
  test(`main.js disables hardware acceleration before whenReady when accounts.json has hardwareAcceleration: false (isPackaged=${isPackaged})`, () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-gpu-pref-'));
    try {
      const dataDir = path.join(tempRoot, 'data');
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(
        path.join(dataDir, 'accounts.json'),
        JSON.stringify({ accounts: [], settings: { hardwareAcceleration: false } }),
        'utf8'
      );

      const res = runMainWithMocks({
        isPackaged,
        appPath: isPackaged ? path.join(tempRoot, 'unused-app') : tempRoot,
        userDataPath: isPackaged ? tempRoot : path.join(tempRoot, 'unused-user'),
      });
      assert.equal(res.disableHardwareAccelerationCalls, 1);
      assert.ok(res.appendedSwitches.includes('disable-gpu'));
      assert.ok(res.events.indexOf('disableHardwareAcceleration') < res.events.indexOf('whenReady'));
      assert.ok(res.events.indexOf('appendSwitch:disable-gpu') < res.events.indexOf('whenReady'));
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });
}

test('main.js ignores malformed accounts.json without crashing or disabling GPU', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-gpu-corrupt-'));
  try {
    const dataDir = path.join(tempRoot, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'accounts.json'), '{not valid json', 'utf8');

    const res = runMainWithMocks({ isPackaged: false, appPath: tempRoot, userDataPath: tempRoot });
    assert.equal(res.disableHardwareAccelerationCalls, 0);
    assert.equal(res.appendedSwitches.includes('disable-gpu'), false);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('ipc app:setSettings persists hardwareAcceleration and app:relaunch relaunches and quits', async () => {
  const handlers = new Map();
  const originalLoad = Module._load;
  const calls = [];
  const { loadStore, files } = createStoreFixture();
  const store = loadStore();

  try {
    Module._load = function (name) {
      if (name === 'electron') {
        return {
          app: {
            isPackaged: false,
            getVersion: () => '1.0.1',
            getAppPath: () => root,
            getPath: () => root,
            setLoginItemSettings: () => {},
            relaunch: () => calls.push('relaunch'),
            quit: () => calls.push('quit'),
            exit: code => calls.push(`exit:${code}`),
          },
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
      store,
      manager: { badgeVariety: { supported: false }, automaticReports: { settingsChanged: () => {} } },
      appPaths: { profilesDir: root },
      notices: { list: () => [], dismiss: () => {} },
    });
  } finally {
    delete require.cache[require.resolve('../src/main/ipc')];
    Module._load = originalLoad;
  }

  const setSettings = handlers.get('app:setSettings');
  assert.equal(typeof setSettings, 'function');
  assert.throws(() => setSettings({}, { hardwareAcceleration: 'false' }));

  const updated = setSettings({}, { hardwareAcceleration: false });
  assert.strictEqual(updated.hardwareAcceleration, false);
  assert.strictEqual(JSON.parse(files.get('fixture/accounts.json')).settings.hardwareAcceleration, false);

  const restored = setSettings({}, { hardwareAcceleration: true });
  assert.strictEqual(restored.hardwareAcceleration, true);
  assert.strictEqual(JSON.parse(files.get('fixture/accounts.json')).settings.hardwareAcceleration, true);

  const relaunch = handlers.get('app:relaunch');
  assert.equal(typeof relaunch, 'function');
  const result = relaunch({});
  assert.deepEqual(result, { ok: true });
  assert.equal(calls[0], 'relaunch');
  assert.ok(calls[1] === 'quit' || calls[1] === 'exit:0');
});
