'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const Module = require('node:module');

const root = path.resolve(__dirname, '..');
const mainDir = path.join(root, 'src', 'main');
const { installNativeQuestController, resolveDailyEnrollLimit } = require('../src/main/nativeQuestController');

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

function loadInstanceManagerModule() {
  const original = Module._load;
  try {
    Module._load = function (name) {
      if (name === 'electron') {
        return {
          app: { isPackaged: false, getPath: () => root, getVersion: () => '1.0.5' },
          powerMonitor: { on() {} },
          net: { fetch: async () => { throw new Error('offline'); } },
        };
      }
      return original.apply(this, arguments);
    };
    return require('../src/main/instanceManager');
  } finally {
    Module._load = original;
  }
}

function makeDripHarness({ dailyEnrollLimit } = {}) {
  const { InstanceManager, DRIP_MIN_INTERVAL } = loadInstanceManagerModule();
  class FakeManager {}
  installNativeQuestController(FakeManager, {
    snippets: {
      listCandidatesSnippet: () => 'LIST',
      enrollOneSnippet: id => 'ENROLL:' + id,
      nativeRunStateSnippet: () => 'RUNSTATE',
      verifiedQuestSnippet: (id, type, op) => JSON.stringify({ id, type, op }),
    },
    sleep: async () => {},
    enrollmentIntervalMs: DRIP_MIN_INTERVAL,
  });
  FakeManager.prototype.questExcluded = InstanceManager.prototype.questExcluded;
  FakeManager.prototype.forgetQueueQuests = InstanceManager.prototype.forgetQueueQuests;

  const events = [];
  const logs = [];
  const settings = dailyEnrollLimit === undefined ? {} : { dailyEnrollLimit };
  const account = { id: 'acc1', discordId: '123456789012345678' };
  const manager = new FakeManager();
  manager.store = { getAccount: () => account, getSettings: () => settings };
  manager.requireAccountReady = () => null;
  manager.enrollCooldown = () => 0;
  manager.effectiveNextEnrollAt = inst => inst.drip?.nextEnrollAt || 0;
  manager.log = (_inst, text) => logs.push(text);
  manager.emit = (type, payload) => events.push({ type, payload });
  manager.runVideoQuest = async () => ({ ok: true, completed: true, manualClaim: true });

  return { manager, events, logs, settings };
}

test('store defaults dailyEnrollLimit to 0 and normalizes/persists valid limits', () => {
  const { loadStore, files } = createStoreFixture({
    'fixture/legacy.json': JSON.stringify({ accounts: [], settings: { autoHide: false } }),
    'fixture/corrupt-limit.json': JSON.stringify({ accounts: [], settings: { dailyEnrollLimit: -5 } }),
  });

  const fresh = loadStore('fixture/fresh.json');
  assert.equal(fresh.getSettings().dailyEnrollLimit, 0);

  const legacy = loadStore('fixture/legacy.json');
  assert.equal(legacy.getSettings().dailyEnrollLimit, 0);

  const corrupt = loadStore('fixture/corrupt-limit.json');
  assert.equal(corrupt.getSettings().dailyEnrollLimit, 0);

  fresh.setSettings({ dailyEnrollLimit: 10 });
  assert.equal(JSON.parse(files.get('fixture/fresh.json')).settings.dailyEnrollLimit, 10);
  const reloaded = loadStore('fixture/fresh.json');
  assert.equal(reloaded.getSettings().dailyEnrollLimit, 10);

  reloaded.setSettings({ dailyEnrollLimit: 0 });
  assert.equal(loadStore('fixture/fresh.json').getSettings().dailyEnrollLimit, 0);

  assert.throws(() => reloaded.setSettings({ dailyEnrollLimit: -1 }));
  assert.throws(() => reloaded.setSettings({ dailyEnrollLimit: 1001 }));
  assert.throws(() => reloaded.setSettings({ dailyEnrollLimit: 1.5 }));
});

test('resolveDailyEnrollLimit defaults to 0 and accepts finite non-negative integers', () => {
  assert.equal(resolveDailyEnrollLimit(undefined), 0);
  assert.equal(resolveDailyEnrollLimit({}), 0);
  assert.equal(resolveDailyEnrollLimit({ dailyEnrollLimit: 0 }), 0);
  assert.equal(resolveDailyEnrollLimit({ dailyEnrollLimit: -0 }), 0);
  assert.equal(resolveDailyEnrollLimit({ dailyEnrollLimit: 4 }), 4);
  assert.equal(resolveDailyEnrollLimit({ dailyEnrollLimit: 25 }), 25);
  assert.equal(resolveDailyEnrollLimit({ dailyEnrollLimit: -1 }), 0);
  assert.equal(resolveDailyEnrollLimit({ dailyEnrollLimit: Number.NaN }), 0);
  assert.equal(resolveDailyEnrollLimit({ dailyEnrollLimit: Number.POSITIVE_INFINITY }), 0);
  assert.equal(resolveDailyEnrollLimit({ dailyEnrollLimit: 4.5 }), 0);
  assert.equal(resolveDailyEnrollLimit({ dailyEnrollLimit: '10' }), 0);
});

test('default dailyEnrollLimit (0 = unlimited) allows enrolling 6 quests without pausing', async () => {
  const { manager, events } = makeDripHarness();
  const quests = Array.from({ length: 6 }, (_, i) => ({
    id: `q-${i + 1}`,
    name: `Quest ${i + 1}`,
    enrolled: false,
    progress: 0,
    taskTypes: ['WATCH_VIDEO'],
    taskTarget: 15,
  }));
  const inst = {
    id: 'acc1',
    lifecycle: 1,
    sessionUserId: '123456789012345678',
    drip: { queue: quests.map(q => q.id), pending: quests.map(q => q.id), excluded: new Set(), paused: false, nextEnrollAt: 0 },
    cdp: {
      connected: true,
      evaluate: async code => {
        if (code === 'LIST') return { ok: true, candidates: quests.filter(q => inst.drip.queue.includes(q.id)) };
        if (code.startsWith('ENROLL:')) return { ok: true, enrolled: true, status: 200 };
        return { ok: true };
      },
    },
  };

  for (let i = 0; i < 6; i++) {
    await manager.dripTick(inst);
    assert.equal(inst.drip.paused, false, `must not pause at quest ${i + 1}`);
  }

  assert.deepEqual(inst.drip.queue, []);
  assert.equal(inst.dailyEnrollTimestamps.length, 6);
  const dripPayloads = events.filter(e => e.type === 'instance:drip').map(e => e.payload);
  assert.ok(dripPayloads.length > 0);
  assert.ok(dripPayloads.every(p => p.dailyEnrollLimit === 0), 'every instance:drip emit reports dailyEnrollLimit: 0');
  assert.equal(dripPayloads.at(-1).dailyEnrollCount, 6);
});

test('configured dailyEnrollLimit of 4 or 10 enforces cap and pauses at N/N', async () => {
  for (const limit of [4, 10]) {
    const { manager, events, logs } = makeDripHarness({ dailyEnrollLimit: limit });
    const totalQuests = limit + 1;
    const quests = Array.from({ length: totalQuests }, (_, i) => ({
      id: `q-${limit}-${i + 1}`,
      name: `Quest ${i + 1}`,
      enrolled: false,
      progress: 0,
      taskTypes: ['WATCH_VIDEO'],
      taskTarget: 15,
    }));
    const inst = {
      id: 'acc1',
      lifecycle: 1,
      sessionUserId: '123456789012345678',
      drip: { queue: quests.map(q => q.id), pending: quests.map(q => q.id), excluded: new Set(), paused: false, nextEnrollAt: 0 },
      cdp: {
        connected: true,
        evaluate: async code => {
          if (code === 'LIST') return { ok: true, candidates: quests.filter(q => inst.drip.queue.includes(q.id)) };
          if (code.startsWith('ENROLL:')) return { ok: true, enrolled: true, status: 200 };
          return { ok: true };
        },
      },
    };

    for (let i = 0; i < limit; i++) {
      await manager.dripTick(inst);
      assert.equal(inst.drip.paused, false);
    }
    assert.equal(inst.dailyEnrollTimestamps.length, limit);
    assert.deepEqual(inst.drip.queue, [`q-${limit}-${totalQuests}`]);

    // Next attempt hits configured N/N cap and pauses
    await manager.dripTick(inst);
    assert.equal(inst.drip.paused, true);
    assert.equal(inst.dailyEnrollTimestamps.length, limit);
    assert.deepEqual(inst.drip.queue, [`q-${limit}-${totalQuests}`]);

    const pauseEmit = events.filter(e => e.type === 'instance:drip' && e.payload.paused === true).at(-1);
    assert.ok(pauseEmit, `expected paused instance:drip emit at limit ${limit}`);
    assert.equal(pauseEmit.payload.dailyEnrollCount, limit);
    assert.equal(pauseEmit.payload.dailyEnrollLimit, limit);
    assert.ok(logs.some(line => line.includes(`${limit}/24`)), `expected log mentioning ${limit}/24`);
  }
});

test('ipc app:setSettings validates dailyEnrollLimit and notifies InstanceManager', () => {
  const handlers = new Map();
  const originalLoad = Module._load;
  const { loadStore, files } = createStoreFixture();
  const store = loadStore();
  const { InstanceManager } = loadInstanceManagerModule();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-limit-ipc-'));

  try {
    store.addAccount({ label: 'A1' });
    const accountId = store.getAccounts()[0].id;
    const emitted = [];
    const manager = new InstanceManager(store, (type, payload) => emitted.push({ type, payload }));
    manager.runtime(accountId);

    Module._load = function (name) {
      if (name === 'electron') {
        return {
          app: {
            isPackaged: false,
            getVersion: () => '1.0.5',
            getAppPath: () => root,
            getPath: () => dir,
            setLoginItemSettings: () => {},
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
      manager,
      appPaths: { profilesDir: dir },
      notices: { list: () => [], dismiss: () => {} },
    });

    const setSettings = handlers.get('app:setSettings');
    assert.equal(typeof setSettings, 'function');

    // Valid values
    for (const valid of [0, 10, 20, 50]) {
      emitted.length = 0;
      const updated = setSettings({}, { dailyEnrollLimit: valid });
      assert.equal(updated.dailyEnrollLimit, valid);
      assert.equal(JSON.parse(files.get('fixture/accounts.json')).settings.dailyEnrollLimit, valid);
      assert.equal(manager.getSnapshot(accountId).dailyEnrollLimit, valid);
      const drip = emitted.find(e => e.type === 'instance:drip' && e.payload.id === accountId);
      assert.ok(drip, `expected instance:drip update for dailyEnrollLimit=${valid}`);
      assert.equal(drip.payload.dailyEnrollLimit, valid);
    }

    // Invalid values rejected without mutating stored value
    for (const invalid of [-1, -100, Number.NaN, Number.POSITIVE_INFINITY, 1.5, '10', null, {}, 1001]) {
      assert.throws(() => setSettings({}, { dailyEnrollLimit: invalid }), /Giới hạn/);
    }
    assert.equal(store.getSettings().dailyEnrollLimit, 50);
    assert.equal(manager.getSnapshot(accountId).dailyEnrollLimit, 50);

    manager.dispose({ clientsAlreadyStopped: true });
  } finally {
    delete require.cache[require.resolve('../src/main/ipc')];
    Module._load = originalLoad;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('InstanceManager getSnapshot and instance:drip/quests:update reflects configured dailyEnrollLimit', () => {
  const { InstanceManager } = loadInstanceManagerModule();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-limit-snap-'));
  try {
    const emitted = [];
    let currentSettings = {};
    const store = {
      file: path.join(dir, 'accounts.json'),
      getAccount: id => (id === 'acc1' ? { id: 'acc1', label: 'A1' } : null),
      getAccounts: () => [{ id: 'acc1', label: 'A1' }],
      getSettings: () => currentSettings,
    };
    const manager = new InstanceManager(store, (type, payload) => emitted.push({ type, payload }));
    const inst = manager.runtime('acc1');
    inst.dailyEnrollTimestamps = [Date.now() - 1000, Date.now() - 2000];

    assert.equal(manager.getSnapshot('acc1').dailyEnrollLimit, 0);
    assert.equal(manager.getSnapshot('acc1').dailyEnrollCount, 2);

    currentSettings = { dailyEnrollLimit: 20 };
    assert.equal(manager.getSnapshot('acc1').dailyEnrollLimit, 20);

    manager.emit('instance:drip', { id: 'acc1', queued: 1, paused: false });
    manager.emit('quests:update', { id: 'acc1', state: { quests: [] } });
    const dripEv = emitted.find(e => e.type === 'instance:drip');
    const questsEv = emitted.find(e => e.type === 'quests:update');
    assert.equal(dripEv.payload.dailyEnrollLimit, 20);
    assert.equal(dripEv.payload.dailyEnrollCount, 2);
    assert.equal(questsEv.payload.dailyEnrollLimit, 20);
    assert.equal(questsEv.payload.dailyEnrollCount, 2);

    manager.dispose({ clientsAlreadyStopped: true });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
