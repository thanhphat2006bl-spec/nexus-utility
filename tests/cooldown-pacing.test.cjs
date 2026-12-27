'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const root = path.resolve(__dirname, '..');
const { installNativeQuestController } = require('../src/main/nativeQuestController');
const { QuestRetryBudget } = require('../src/main/questRetryBudget');

function loadInstanceManagerModule() {
  const original = Module._load;
  try {
    Module._load = function (name) {
      if (name === 'electron') {
        return {
          app: { isPackaged: false, getPath: () => root, getVersion: () => '1.0.3' },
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

test('DRIP_MIN_INTERVAL is 120000 ms (2 minutes)', () => {
  const { DRIP_MIN_INTERVAL } = loadInstanceManagerModule();
  assert.equal(DRIP_MIN_INTERVAL, 120000);
});

test('failed enroll (both 403 and non-403) settles reservation and resets nextEnrollAt without locking queue', async () => {
  const { InstanceManager, DRIP_MIN_INTERVAL } = loadInstanceManagerModule();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cooldown-fail-'));
  try {
    let now = 1_000_000;
    const budget = new QuestRetryBudget(path.join(dir, 'quest-retries.json'), () => now, {
      maxEnrollmentIntervalMs: DRIP_MIN_INTERVAL,
    });
    class FakeManager {}
    installNativeQuestController(FakeManager, {
      snippets: {
        listCandidatesSnippet: () => 'LIST',
        enrollOneSnippet: id => 'ENROLL:' + id,
      },
      sleep: async () => {},
      enrollmentIntervalMs: DRIP_MIN_INTERVAL,
    });
    FakeManager.prototype.questExcluded = InstanceManager.prototype.questExcluded;
    FakeManager.prototype.forgetQueueQuests = InstanceManager.prototype.forgetQueueQuests;
    FakeManager.prototype.skipQueuedQuest = InstanceManager.prototype.skipQueuedQuest;
    FakeManager.prototype.emitQuestQueue = InstanceManager.prototype.emitQuestQueue;
    FakeManager.prototype.questName = InstanceManager.prototype.questName;
    FakeManager.prototype.enrollCooldown = InstanceManager.prototype.enrollCooldown;

    const manager = new FakeManager();
    const account = { id: 'acc1', discordId: '123456789012345678' };
    manager.store = { getAccount: () => account, getSettings: () => ({}) };
    manager.requireAccountReady = () => null;
    manager.questRetryBudget = budget;
    manager.log = () => {};
    manager.emit = () => {};

    const candidates = [
      { id: 'q-timeout', name: 'Timeout Quest', enrolled: false, taskTypes: ['WATCH_VIDEO'] },
      { id: 'q-403', name: '403 Quest', enrolled: false, taskTypes: ['WATCH_VIDEO'] },
    ];
    let enrollBehavior = { ok: true, enrolled: false, reason: 'enroll-timeout' };
    const enrollCalls = [];
    const inst = {
      id: 'acc1',
      lifecycle: 1,
      lastState: { quests: candidates },
      drip: { queue: ['q-timeout', 'q-403'], pending: ['q-timeout', 'q-403'], excluded: new Set(), paused: false, nextEnrollAt: 0 },
      cdp: {
        connected: true,
        evaluate: async code => {
          if (code === 'LIST') return { ok: true, candidates };
          enrollCalls.push(code);
          return enrollBehavior;
        },
      },
    };

    // 1) Non-403 failure: enroll-timeout
    await manager.dripTick(inst);
    assert.deepEqual(enrollCalls, ['ENROLL:q-timeout']);
    assert.equal(inst.drip.nextEnrollAt, 0, 'non-403 enroll-timeout must reset nextEnrollAt');
    assert.equal(budget.enrollmentUntil('acc1'), 0, 'non-403 enroll-timeout must settle reservation back to 0');
    assert.equal(manager.enrollCooldown(inst), 0, 'queue must not be locked after non-403 enroll failure');
    assert.deepEqual(inst.drip.queue, ['q-timeout', 'q-403'], 'transient failure keeps quest in queue');

    // 2) Non-403 failure: enroll-no-userstatus
    enrollBehavior = { ok: true, enrolled: false, reason: 'enroll-no-userstatus' };
    await manager.dripTick(inst);
    assert.deepEqual(enrollCalls, ['ENROLL:q-timeout', 'ENROLL:q-timeout']);
    assert.equal(inst.drip.nextEnrollAt, 0, 'enroll-no-userstatus must reset nextEnrollAt');
    assert.equal(budget.enrollmentUntil('acc1'), 0, 'enroll-no-userstatus must settle reservation back to 0');
    assert.equal(manager.enrollCooldown(inst), 0);

    // 3) 403 failure on q-timeout skips q-timeout and resets nextEnrollAt so q-403 can immediately run next
    enrollBehavior = { ok: true, enrolled: false, reason: 'enroll-http-403', status: 403 };
    await manager.dripTick(inst);
    assert.equal(inst.drip.nextEnrollAt, 0);
    assert.equal(budget.enrollmentUntil('acc1'), 0);
    assert.equal(manager.enrollCooldown(inst), 0);
    assert.deepEqual(inst.drip.queue, ['q-403']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('successful enroll emits instance:drip and executes quest immediately in the same dripTick', async () => {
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
  FakeManager.prototype.enrollCooldown = InstanceManager.prototype.enrollCooldown;
  FakeManager.prototype.effectiveNextEnrollAt = InstanceManager.prototype.effectiveNextEnrollAt;

  const events = [];
  const takeCalls = [];
  const settledCalls = [];
  const runOrder = [];
  const manager = new FakeManager();
  const account = { id: 'acc2', discordId: '123456789012345678' };
  manager.store = { getAccount: () => account, getSettings: () => ({ autoClaim: false }) };
  manager.requireAccountReady = () => null;
  manager.log = () => {};
  manager.emit = (type, payload) => events.push({ type, payload });
  manager.questRetryBudget = {
    enrollmentUntil: () => 0,
    reserveEnrollment: (_id, interval) => ({ ok: true, until: Date.now() + interval, previous: 0 }),
    settleEnrollment: (_id, res, interval, dispatched) => {
      settledCalls.push({ interval, dispatched });
      return res.until;
    },
    take: (id, questId, progress, enrolledAt) => {
      takeCalls.push({ id, questId, progress, enrolledAt });
      return { ok: true, attempt: 1 };
    },
  };

  const quest = {
    id: 'q-video',
    name: 'Video Quest',
    enrolled: false,
    progress: 0,
    taskTypes: ['WATCH_VIDEO'],
    taskTarget: 15,
  };
  let videoCalled = 0;
  manager.runVideoQuest = async (_inst, q, target) => {
    videoCalled++;
    runOrder.push({ id: q.id, enrolled: q.enrolled, enrolledAt: q.enrolledAt, target });
    return { ok: true, completed: true, manualClaim: true };
  };

  const inst = {
    id: 'acc2',
    lifecycle: 1,
    sessionUserId: '123456789012345678',
    drip: { queue: ['q-video'], pending: ['q-video'], excluded: new Set(), paused: false, nextEnrollAt: 0 },
    cdp: {
      connected: true,
      evaluate: async code => {
        if (code === 'LIST') return { ok: true, candidates: [quest] };
        if (code === 'ENROLL:q-video') return { ok: true, enrolled: true, status: 200 };
        return { ok: true };
      },
    },
  };

  const before = Date.now();
  await manager.dripTick(inst);

  assert.equal(videoCalled, 1, 'runVideoQuest must execute immediately in the same dripTick after enroll');
  assert.equal(takeCalls.length, 1, 'questRetryBudget.take must be called after enroll in the same dripTick');
  assert.equal(takeCalls[0].questId, 'q-video');
  assert.ok(Number.isFinite(takeCalls[0].enrolledAt) && takeCalls[0].enrolledAt >= before);
  assert.equal(runOrder[0].enrolled, true);
  assert.equal(settledCalls.length, 1);
  assert.equal(settledCalls[0].dispatched, true);
  assert.equal(settledCalls[0].interval, DRIP_MIN_INTERVAL);

  const dripEvents = events.filter(e => e.type === 'instance:drip').map(e => e.payload);
  assert.ok(dripEvents.length >= 2, 'should emit instance:drip on enroll success and on tick completion');
  const enrollEmit = dripEvents[0];
  assert.equal(enrollEmit.enrollIntervalMs, DRIP_MIN_INTERVAL);
  assert.ok(enrollEmit.nextEnrollAt >= before + DRIP_MIN_INTERVAL - 50 && enrollEmit.nextEnrollAt <= Date.now() + DRIP_MIN_INTERVAL + 50);
  assert.equal(enrollEmit.dailyEnrollCount, 1);
  assert.deepEqual(inst.drip.queue, []);
});

test('successful enroll executes runNativeQuest end-to-end in same dripTick', async () => {
  const { DRIP_MIN_INTERVAL } = loadInstanceManagerModule();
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

  const nativeOps = [];
  let activityStepped = false;
  const manager = new FakeManager();
  const account = { id: 'acc3', discordId: '123456789012345678' };
  manager.store = { getAccount: () => account, getSettings: () => ({ autoClaim: false }) };
  manager.requireAccountReady = () => null;
  manager.questExcluded = () => false;
  manager.forgetQueueQuests = () => {};
  manager.enrollCooldown = () => 0;
  manager.log = () => {};
  manager.emit = () => {};

  const quest = {
    id: 'q-act',
    name: 'Activity Quest',
    enrolled: false,
    taskTypes: ['PLAY_ACTIVITY'],
    taskTarget: 10,
  };
  const inst = {
    id: 'acc3',
    lifecycle: 1,
    sessionUserId: '123456789012345678',
    drip: { queue: ['q-act'], pending: ['q-act'], paused: false, nextEnrollAt: 0 },
    cdp: {
      connected: true,
      evaluate: async code => {
        if (code === 'LIST') return { ok: true, candidates: [quest] };
        if (code === 'ENROLL:q-act') return { ok: true, enrolled: true, status: 200 };
        if (code === 'RUNSTATE') return true;
        const req = JSON.parse(code);
        nativeOps.push(req.op);
        if (req.op === 'read') {
          return activityStepped ? { ok: true, progress: 10, completed: true } : { ok: true, progress: 0, completed: false };
        }
        if (req.op === 'activity') {
          activityStepped = true;
          return { ok: true, progress: 10, completed: true };
        }
        return { ok: true };
      },
    },
  };

  await manager.dripTick(inst);
  assert.ok(nativeOps.includes('read') && nativeOps.includes('activity'), 'runNativeQuest must run immediately in the same dripTick');
  assert.deepEqual(inst.drip.queue, []);
});

test('InstanceManager emits enrollIntervalMs & effective nextEnrollAt on instance:drip and getSnapshot', () => {
  const { InstanceManager, DRIP_MIN_INTERVAL } = loadInstanceManagerModule();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cooldown-snap-'));
  try {
    const emitted = [];
    const storeFile = path.join(dir, 'accounts.json');
    const store = {
      file: storeFile,
      getAccount: id => (id === 'acc1' ? { id: 'acc1', label: 'A1' } : null),
      getAccounts: () => [{ id: 'acc1', label: 'A1' }],
      getSettings: () => ({}),
    };
    const manager = new InstanceManager(store, (type, payload) => emitted.push({ type, payload }));
    const inst = manager.runtime('acc1');
    const futureBudget = Date.now() + 90_000;
    const futureBlocked = Date.now() + 110_000;
    manager.questRetryBudget.enrollments.acc1 = futureBudget;
    inst.drip.nextEnrollAt = Date.now() + 30_000;
    inst.questEnrollmentBlockedUntil = futureBlocked;

    manager.emit('instance:drip', { id: 'acc1', queued: 2, paused: false });
    const ev = emitted.find(e => e.type === 'instance:drip');
    assert.ok(ev, 'instance:drip must be emitted');
    assert.equal(ev.payload.enrollIntervalMs, DRIP_MIN_INTERVAL);
    assert.equal(ev.payload.nextEnrollAt, futureBlocked);

    const snap = manager.getSnapshot('acc1');
    assert.equal(snap.enrollIntervalMs, DRIP_MIN_INTERVAL);
    assert.equal(snap.nextEnrollAt, futureBlocked);

    manager.dispose({ clientsAlreadyStopped: true });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('QuestRetryBudget clamps stale 12-minute persisted timestamp down to 2 minutes on upgrade', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cooldown-clamp-'));
  try {
    const file = path.join(dir, 'quest-retries.json');
    let now = 1_000_000;
    // Simulate older build persisting a 12-minute (720,000 ms) cooldown
    fs.writeFileSync(file, JSON.stringify({
      version: 1,
      entries: [],
      enrollments: [['acc-old', now + 720_000], ['acc-short', now + 45_000]],
    }));

    const budget = new QuestRetryBudget(file, () => now);
    // Clamps stale 12-min timestamp when interval (120,000 ms) is provided
    const clamped = budget.enrollmentUntil('acc-old', 120_000);
    assert.equal(clamped, now + 120_000);
    assert.equal(budget.enrollmentUntil('acc-short', 120_000), now + 45_000, 'shorter remaining cooldown is preserved');

    const waiting = budget.reserveEnrollment('acc-old', 120_000);
    assert.equal(waiting.ok, false);
    assert.equal(waiting.waiting, true);
    assert.equal(waiting.until, now + 120_000);

    // After 2 minutes (120,000 ms), user can immediately enroll instead of waiting 12 minutes
    now += 120_000;
    const reserved = budget.reserveEnrollment('acc-old', 120_000);
    assert.equal(reserved.ok, true);
    assert.equal(reserved.until, now + 120_000);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
