'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');

const root = path.resolve(__dirname, '..');
const { installDiscordTraffic } = require('../src/main/discordTraffic');
const { installNativeQuestController } = require('../src/main/nativeQuestController');

function loadInstanceManager() {
  const original = Module._load;
  try {
    Module._load = function (name) {
      if (name === 'electron') {
        return {
          app: { isPackaged: false, getPath: () => root, getVersion: () => '1.0.2' },
          powerMonitor: { on() {} },
          net: { fetch: async () => { throw new Error('offline'); } },
        };
      }
      return original.apply(this, arguments);
    };
    return require('../src/main/instanceManager').InstanceManager;
  } finally {
    Module._load = original;
  }
}

function createFakeCdp({ bodies = {}, rejectBody = false } = {}) {
  const listeners = new Map();
  const sent = [];
  return {
    connected: true,
    sent,
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, []);
      listeners.get(event).push(fn);
    },
    emit(event, params) {
      for (const fn of listeners.get(event) || []) fn(params);
    },
    async send(method, params) {
      sent.push({ method, params });
      if (method === 'Network.getResponseBody') {
        if (rejectBody) throw new Error('No resource with given identifier found');
        const entry = bodies[params.requestId];
        if (entry instanceof Error) throw entry;
        return entry || { body: '', base64Encoded: false };
      }
      return {};
    },
    async evaluate() {
      return {};
    },
  };
}

function createWatchHarness(cdpOptions = {}) {
  const Manager = loadInstanceManager();
  const manager = Object.create(Manager.prototype);
  const logs = [];
  const holds = [];
  const events = [];
  const cdp = createFakeCdp(cdpOptions);
  const inst = {
    id: 'acc-1',
    lifecycle: 1,
    cdp,
    lastState: {
      quests: [
        { id: 'q1', name: 'Quest One' },
        { id: 'q2', name: 'Quest Two' },
        { id: 'q3', name: 'Quest Three' },
      ],
    },
    drip: {
      queue: ['q1', 'q2', 'q3'],
      pending: ['q1', 'q2', 'q3'],
      excluded: new Set(),
      paused: false,
      busy: false,
      currentQuestId: null,
      revision: 0,
    },
  };
  manager.instances = new Map([[inst.id, inst]]);
  manager.log = (_inst, msg) => logs.push(msg);
  manager.emit = (type, payload) => events.push({ type, payload });
  manager.holdDiscordRequests = async (_inst, hold) => {
    holds.push(hold);
    if (hold.blocked || hold.until > Date.now()) {
      inst.trafficHold = { ...hold };
    }
  };
  return { manager, inst, cdp, logs, holds, events };
}

const flushMicrotasks = () => new Promise(resolve => setTimeout(resolve, 10));

test('blockHandoff blocks auth/handoff for isolation without blocking science or metrics telemetry', async () => {
  const Manager = loadInstanceManager();
  const manager = Object.create(Manager.prototype);
  const cdp = createFakeCdp();
  const inst = { id: 'acc-1', cdp };

  const ok = await manager.blockHandoff(inst);
  assert.equal(ok, true);
  const call = cdp.sent.find(item => item.method === 'Network.setBlockedURLs');
  assert.ok(call, 'Network.setBlockedURLs should be called');
  assert.ok(call.params.urls.includes('*auth/handoff*'), 'auth/handoff must remain blocked');
  assert.equal(call.params.urls.some(u => u.includes('science')), false, 'science telemetry must not be blocked');
  assert.equal(call.params.urls.some(u => u.includes('metrics')), false, 'metrics telemetry must not be blocked');
});

test('balance 403 does not trigger holdDiscordRequests and warns once per session while 401/429 still hold', async () => {
  const { manager, inst, cdp, logs, holds } = createWatchHarness({
    bodies: {
      b1: { body: JSON.stringify({ code: 40001, message: 'Unauthorized balance read' }), base64Encoded: false },
      b2: { body: JSON.stringify({ code: 40001, message: 'Unauthorized balance read' }), base64Encoded: false },
    },
  });
  await manager.watchRateLimits(inst);

  cdp.emit('Network.requestWillBeSent', { requestId: 'b1', request: { method: 'GET' } });
  cdp.emit('Network.responseReceived', {
    requestId: 'b1',
    response: { url: 'https://discord.com/api/v9/users/@me/virtual-currency/balance', status: 403, headers: {} },
  });
  cdp.emit('Network.requestWillBeSent', { requestId: 'b2', request: { method: 'GET' } });
  cdp.emit('Network.responseReceived', {
    requestId: 'b2',
    response: { url: 'https://discord.com/api/v9/users/@me/virtual-currency/balance', status: 403, headers: {} },
  });

  await flushMicrotasks();
  assert.equal(holds.length, 0);
  const balance403Logs = logs.filter(l => l.includes('HTTP 403') && l.includes('/users/@me/virtual-currency/balance'));
  assert.equal(balance403Logs.length, 1);
  assert.match(balance403Logs[0], /GET \/users\/@me\/virtual-currency\/balance/);
  assert.match(balance403Logs[0], /code=40001/);

  cdp.emit('Network.responseReceived', {
    requestId: 'b3',
    response: { url: 'https://discord.com/api/v9/users/@me/virtual-currency/balance', status: 401, headers: {} },
  });
  assert.equal(holds.length, 1);
  assert.equal(holds[0].blocked, 401);

  cdp.emit('Network.responseReceived', {
    requestId: 'b4',
    response: { url: 'https://discord.com/api/v9/users/@me/virtual-currency/balance', status: 429, headers: { 'retry-after': '120' } },
  });
  assert.equal(holds.length, 2);
  assert.ok(holds[1].until > Date.now());
});

test('single enroll 403 skips quest without holding; two consecutive different-quest enroll 403s trigger hold; 200 resets streak', async () => {
  const { manager, inst, cdp, logs, holds } = createWatchHarness({
    bodies: {
      e1: { body: JSON.stringify({ code: 50001, message: 'Missing Access' }), base64Encoded: false },
      e2: { body: JSON.stringify({ code: 50001, message: 'Missing Access' }), base64Encoded: false },
      e3: { body: JSON.stringify({ code: 50001, message: 'Missing Access' }), base64Encoded: false },
    },
  });
  await manager.watchRateLimits(inst);

  // First quest enroll 403 -> skip q1, do NOT hold, queue continues with q2 and q3
  cdp.emit('Network.requestWillBeSent', { requestId: 'e1', request: { method: 'POST' } });
  cdp.emit('Network.responseReceived', {
    requestId: 'e1',
    response: { url: 'https://discord.com/api/v9/quests/q1/enroll', status: 403, headers: {} },
  });
  await flushMicrotasks();

  assert.equal(holds.length, 0);
  assert.equal(inst.quest403Streak.size, 1);
  assert.equal(inst.enroll403Streak.size, 1);
  assert.deepEqual(inst.drip.queue, ['q2', 'q3']);
  assert.equal(manager.questExcluded(inst, 'q1'), true);
  assert.ok(logs.some(l => l.includes('HTTP 403 tại POST /quests/q1/enroll') && l.includes('Quest One — code=50001')));

  // Successful enroll 200 on q2 resets the streak (background GET /quests/@me 200 must not interfere)
  cdp.emit('Network.responseReceived', {
    requestId: 'q2-ok',
    response: { url: 'https://discord.com/api/v9/quests/q2/enroll', status: 200, headers: {} },
  });
  assert.equal(inst.quest403Streak.size, 0);
  assert.equal(inst.enroll403Streak.size, 0);

  // Next single 403 on q2 does not trigger hold because streak was reset
  cdp.emit('Network.requestWillBeSent', { requestId: 'e2', request: { method: 'POST' } });
  cdp.emit('Network.responseReceived', {
    requestId: 'e2',
    response: { url: 'https://discord.com/api/v9/quests/q2/enroll', status: 403, headers: {} },
  });
  await flushMicrotasks();
  assert.equal(holds.length, 0);
  assert.equal(inst.quest403Streak.size, 1);
  assert.deepEqual(inst.drip.queue, ['q3']);

  // Second consecutive different-quest enroll 403 on q3 -> holdDiscordRequests({ blocked: 403 })
  cdp.emit('Network.requestWillBeSent', { requestId: 'e3', request: { method: 'POST' } });
  cdp.emit('Network.responseReceived', {
    requestId: 'e3',
    response: { url: 'https://discord.com/api/v9/quests/q3/enroll', status: 403, headers: {} },
  });
  await flushMicrotasks();
  assert.equal(holds.length, 1);
  assert.deepEqual(holds[0], { blocked: 403 });
  assert.equal(inst.quest403Streak.size, 2);
});

test('single heartbeat or video-progress 403 skips quest without holding; two consecutive distinct-quest 403s trigger hold; 2xx resets streak', async () => {
  const { manager, inst, cdp, logs, holds } = createWatchHarness({
    bodies: {
      h1: { body: JSON.stringify({ code: 40333, message: 'Forbidden progress' }), base64Encoded: false },
      v1: { body: JSON.stringify({ code: 40333, message: 'Forbidden progress' }), base64Encoded: false },
      v2: { body: JSON.stringify({ message: 'Video forbidden' }), base64Encoded: false },
      h3: { body: JSON.stringify({ message: 'Heartbeat blocked' }), base64Encoded: false },
    },
  });
  await manager.watchRateLimits(inst);

  // 1st quest heartbeat 403 -> skip q1, do NOT hold
  cdp.emit('Network.requestWillBeSent', { requestId: 'h1', request: { method: 'POST' } });
  cdp.emit('Network.responseReceived', {
    requestId: 'h1',
    response: { url: 'https://discord.com/api/v9/quests/q1/heartbeat', status: 403, headers: {} },
  });
  await flushMicrotasks();

  assert.equal(holds.length, 0);
  assert.equal(inst.quest403Streak.size, 1);
  assert.deepEqual(inst.drip.queue, ['q2', 'q3']);
  assert.equal(manager.questExcluded(inst, 'q1'), true);
  assert.ok(logs.some(l => l.includes('HTTP 403 tại POST /quests/q1/heartbeat') && l.includes('Quest One — code=40333')));

  // Same quest (q1) retrying video-progress 403 must still count as 1 quest and NOT hold
  cdp.emit('Network.requestWillBeSent', { requestId: 'v1', request: { method: 'POST' } });
  cdp.emit('Network.responseReceived', {
    requestId: 'v1',
    response: { url: 'https://discord.com/api/v9/quests/q1/video-progress', status: 403, headers: {} },
  });
  await flushMicrotasks();
  assert.equal(holds.length, 0);
  assert.equal(inst.quest403Streak.size, 1);

  // Background GET /quests/@me 200 must NOT reset quest403Streak
  cdp.emit('Network.responseReceived', {
    requestId: 'me-ok',
    response: { url: 'https://discord.com/api/v9/quests/@me', status: 200, headers: {} },
  });
  assert.equal(inst.quest403Streak.size, 1);

  // 200 on heartbeat resets quest403Streak
  cdp.emit('Network.responseReceived', {
    requestId: 'hb-ok',
    response: { url: 'https://discord.com/api/v9/quests/q2/heartbeat', status: 200, headers: {} },
  });
  assert.equal(inst.quest403Streak.size, 0);

  // 1st quest after reset: q2 video-progress 403 -> skip q2 without hold
  cdp.emit('Network.requestWillBeSent', { requestId: 'v2', request: { method: 'POST' } });
  cdp.emit('Network.responseReceived', {
    requestId: 'v2',
    response: { url: 'https://discord.com/api/v9/quests/q2/video-progress', status: 403, headers: {} },
  });
  await flushMicrotasks();
  assert.equal(holds.length, 0);
  assert.equal(inst.quest403Streak.size, 1);
  assert.deepEqual(inst.drip.queue, ['q3']);
  assert.ok(logs.some(l => l.includes('HTTP 403 tại POST /quests/q2/video-progress') && l.includes('Quest Two — message="Video forbidden"')));

  // 2nd consecutive distinct quest: q3 heartbeat 403 -> holdDiscordRequests({ blocked: 403 })
  cdp.emit('Network.requestWillBeSent', { requestId: 'h3', request: { method: 'POST' } });
  cdp.emit('Network.responseReceived', {
    requestId: 'h3',
    response: { url: 'https://discord.com/api/v9/quests/q3/heartbeat', status: 403, headers: {} },
  });
  await flushMicrotasks();
  assert.equal(holds.length, 1);
  assert.deepEqual(holds[0], { blocked: 403 });
  assert.equal(inst.quest403Streak.size, 2);
});

test('quests/@me and claim-reward 403 trigger hold immediately and log safe Cloudflare/JSON details', async () => {
  const routes = [
    {
      method: 'GET',
      url: 'https://discord.com/api/v9/quests/@me',
      reqId: 'r-me',
      headers: { 'cf-ray': '99aa11bb-SIN', server: 'cloudflare' },
      body: '<html><head><title>Just a moment...</title></head><body><div>secret-html-body</div></body></html>',
      expectMatch: /GET \/quests\/@me.*cloudflare.*title="Just a moment\.\.\.".*cf-ray=99aa11bb-SIN/,
      forbidSubstring: 'secret-html-body',
    },
    {
      method: 'POST',
      url: 'https://discord.com/api/v9/quests/q1/claim-reward',
      reqId: 'r-claim',
      headers: { 'cf-ray': '77cc88dd-SJC' },
      rejectBody: true,
      expectMatch: /POST \/quests\/q1\/claim-reward.*cf-ray=77cc88dd-SJC/,
    },
  ];

  for (const r of routes) {
    const { manager, inst, cdp, logs, holds } = createWatchHarness({
      rejectBody: !!r.rejectBody,
      bodies: r.rejectBody ? {} : { [r.reqId]: { body: r.body, base64Encoded: false } },
    });
    await manager.watchRateLimits(inst);

    cdp.emit('Network.requestWillBeSent', { requestId: r.reqId, request: { method: r.method } });
    cdp.emit('Network.responseReceived', {
      requestId: r.reqId,
      response: { url: r.url, status: 403, headers: r.headers },
    });
    await flushMicrotasks();

    assert.equal(holds.length, 1, r.url + ' must trigger holdDiscordRequests immediately');
    assert.deepEqual(holds[0], { blocked: 403 });
    assert.ok(logs.some(l => r.expectMatch.test(l)), 'Expected diagnostic 403 log for ' + r.url + ', got: ' + JSON.stringify(logs));
    if (r.forbidSubstring) {
      assert.equal(logs.some(l => l.includes(r.forbidSubstring)), false, 'Must not dump raw HTML body');
    }
  }
});

test('dripTick removes quest and advances cleanly on per-quest enroll 403 without looping', async () => {
  const Manager = loadInstanceManager();
  class FakeManager {}
  installNativeQuestController(FakeManager, {
    snippets: {
      listCandidatesSnippet: () => 'LIST',
      enrollOneSnippet: id => 'ENROLL:' + id,
    },
    sleep: async () => {},
  });
  FakeManager.prototype.questExcluded = Manager.prototype.questExcluded;
  FakeManager.prototype.forgetQueueQuests = Manager.prototype.forgetQueueQuests;
  FakeManager.prototype.skipQueuedQuest = Manager.prototype.skipQueuedQuest;
  FakeManager.prototype.emitQuestQueue = Manager.prototype.emitQuestQueue;
  FakeManager.prototype.questName = Manager.prototype.questName;

  const manager = new FakeManager();
  const account = { id: 'a', discordId: '123456789012345678' };
  const logs = [];
  const settled = [];
  const enrollCalls = [];
  manager.store = { getAccount: () => account, getSettings: () => ({}) };
  manager.requireAccountReady = () => null;
  manager.enrollCooldown = inst => Math.max(0, (inst.drip.nextEnrollAt || 0) - Date.now());
  manager.log = (_i, msg) => logs.push(msg);
  manager.emit = () => {};
  manager.questRetryBudget = {
    reserveEnrollment: () => ({ ok: true, until: Date.now() + 720000, previous: 0 }),
    settleEnrollment: (_id, res, _int, dispatched) => { settled.push({ res, dispatched }); return 0; },
  };

  const candidates = [
    { id: 'q403', name: 'Ineligible Quest', enrolled: false, taskTypes: ['WATCH_VIDEO'] },
    { id: 'qNext', name: 'Eligible Quest', enrolled: false, taskTypes: ['WATCH_VIDEO'] },
  ];
  const streak = new Set(['q403']);
  const inst = {
    id: 'a',
    lifecycle: 1,
    quest403Streak: streak,
    enroll403Streak: streak,
    lastState: { quests: candidates },
    drip: { queue: ['q403', 'qNext'], pending: ['q403', 'qNext'], excluded: new Set(), paused: false, nextEnrollAt: 0 },
    cdp: {
      connected: true,
      evaluate: async code => {
        if (code === 'LIST') return { ok: true, candidates };
        enrollCalls.push(code);
        if (code === 'ENROLL:q403') return { ok: true, enrolled: false, reason: 'enroll-http-403', status: 403 };
        if (code === 'ENROLL:qNext') return { ok: true, enrolled: true, status: 200 };
        return { ok: false };
      },
    },
  };

  await manager.dripTick(inst);
  assert.deepEqual(enrollCalls, ['ENROLL:q403']);
  assert.deepEqual(inst.drip.queue, ['qNext']);
  assert.equal(manager.questExcluded(inst, 'q403'), true);
  assert.equal(inst.drip.nextEnrollAt, 0, 'cooldown should be settled back so next quest can enroll');
  assert.equal(settled.length, 1);
  assert.equal(settled[0].dispatched, false);

  await manager.dripTick(inst);
  assert.deepEqual(enrollCalls, ['ENROLL:q403', 'ENROLL:qNext']);
  assert.equal(inst.quest403Streak.size, 0, 'successful enroll resets quest403Streak');
  assert.equal(inst.enroll403Streak.size, 0, 'successful enroll resets enroll403Streak');
  assert.ok(logs.some(l => l.includes('Ineligible Quest')));
});

test('dripTick skips on quest-forbidden or quest403Streak cooldown without 2-minute wait and advances to next quest', async () => {
  const Manager = loadInstanceManager();
  class FakeManager {}
  installNativeQuestController(FakeManager, {
    snippets: {
      listCandidatesSnippet: () => 'LIST',
    },
    sleep: async () => {},
  });
  FakeManager.prototype.questExcluded = Manager.prototype.questExcluded;
  FakeManager.prototype.forgetQueueQuests = Manager.prototype.forgetQueueQuests;
  FakeManager.prototype.skipQueuedQuest = Manager.prototype.skipQueuedQuest;
  FakeManager.prototype.emitQuestQueue = Manager.prototype.emitQuestQueue;
  FakeManager.prototype.questName = Manager.prototype.questName;

  const manager = new FakeManager();
  const account = { id: 'a', discordId: '123456789012345678' };
  const logs = [];
  const emitted = [];
  const ranQuests = [];
  manager.store = { getAccount: () => account, getSettings: () => ({}) };
  manager.requireAccountReady = () => null;
  manager.log = (_i, msg) => logs.push(msg);
  manager.emit = (type, payload) => emitted.push({ type, payload });
  manager.runVideoQuest = async (_inst, quest) => {
    ranQuests.push(quest.id);
    if (quest.id === 'q403') return { ok: false, reason: 'quest-forbidden', progress: 0 };
    if (quest.id === 'q403-cd') return { ok: false, reason: 'cooldown', progress: 0 };
    return { ok: true, completed: true, progress: quest.taskTarget || 60 };
  };

  const candidates = [
    { id: 'q403', name: 'Forbidden Video', enrolled: true, taskTypes: ['WATCH_VIDEO'], taskTarget: 60 },
    { id: 'q403-cd', name: 'Streak Cooldown Video', enrolled: true, taskTypes: ['WATCH_VIDEO'], taskTarget: 60 },
    { id: 'qNext', name: 'Good Video', enrolled: true, taskTypes: ['WATCH_VIDEO'], taskTarget: 60 },
  ];
  const inst = {
    id: 'a',
    lifecycle: 1,
    quest403Streak: new Set(['q403-cd']),
    lastState: { quests: candidates },
    drip: { queue: ['q403', 'q403-cd', 'qNext'], pending: ['q403', 'q403-cd', 'qNext'], excluded: new Set(), paused: false },
    cdp: {
      connected: true,
      evaluate: async code => (code === 'LIST' ? { ok: true, candidates } : { ok: false }),
    },
  };

  await manager.dripTick(inst);
  assert.deepEqual(ranQuests, ['q403']);
  assert.deepEqual(inst.drip.queue, ['q403-cd', 'qNext']);
  assert.equal(inst.drip.paused, false);
  assert.equal(manager.questExcluded(inst, 'q403'), true);
  assert.equal(logs.some(l => l.includes('chế độ chờ')), false, 'must not enter 2-minute wait');
  assert.ok(emitted.some(e => e.type === 'instance:drip' && e.payload.questFailures?.some(f => f.questId === 'q403' && f.reason === 'quest-403')));

  await manager.dripTick(inst);
  assert.deepEqual(ranQuests, ['q403', 'q403-cd']);
  assert.deepEqual(inst.drip.queue, ['qNext']);
  assert.equal(inst.drip.paused, false);
  assert.equal(manager.questExcluded(inst, 'q403-cd'), true);
  assert.equal(logs.some(l => l.includes('chế độ chờ') || l.includes('giới hạn tốc độ')), false);
  assert.ok(emitted.some(e => e.type === 'instance:drip' && e.payload.questFailures?.some(f => f.questId === 'q403-cd' && f.reason === 'quest-403')));

  await manager.dripTick(inst);
  assert.deepEqual(ranQuests, ['q403', 'q403-cd', 'qNext']);
  assert.deepEqual(inst.drip.queue, []);
  assert.ok(emitted.some(e => e.type === 'quests:finished' && e.payload.questId === 'qNext'));
});

test('runNativeQuest omits null application_id on console quests', async () => {
  class FakeManager {}
  installNativeQuestController(FakeManager, {
    snippets: {
      nativeRunStateSnippet: (token, active) => `STATE:${token}:${active}`,
      verifiedQuestSnippet: (id, type, operation, payload) => JSON.stringify({ id, type, operation, payload }),
    },
    sleep: async () => {},
  });
  const manager = new FakeManager();
  const account = { id: 'a', discordId: '123456789012345678' };
  const sentPayloads = [];
  let readCalls = 0;
  manager.store = { getAccount: () => account, getSettings: () => ({}) };
  manager.log = () => {};
  manager.emit = () => {};
  const inst = {
    id: 'a',
    lifecycle: 1,
    sessionUserId: '123456789012345678',
    drip: { queue: ['q-ps'], paused: false },
    cdp: {
      connected: true,
      evaluate: async code => {
        if (code.startsWith('STATE:')) return true;
        const parsed = JSON.parse(code);
        if (parsed.operation === 'read') {
          readCalls++;
          const done = sentPayloads.length > 0;
          return { ok: true, progress: done ? 60 : 0, completed: done };
        }
        sentPayloads.push(parsed);
        return { ok: true };
      },
    },
  };

  const res = await manager.runConsoleQuest(inst, { id: 'q-ps', name: 'PS Quest', taskTypes: ['PLAY_ON_PLAYSTATION'], taskTarget: 60 }, 60, 3);
  assert.equal(res.completed, true);
  assert.equal(sentPayloads.length, 1);
  assert.equal(sentPayloads[0].operation, 'heartbeat');
  assert.equal(Object.prototype.hasOwnProperty.call(sentPayloads[0].payload, 'application_id'), false);
  assert.equal(sentPayloads[0].payload.platform, 3);
});

test('resumeQueue resets quest403Streak and dripTick preserves queue when trafficHold is set', async () => {
  const { manager, inst } = createWatchHarness();
  inst.quest403Streak = new Set(['q1', 'q2']);
  inst.enroll403Streak = inst.quest403Streak;
  inst.trafficHold = { blocked: 403, until: 0 };
  inst.requestNote = 'blocked';
  inst.requestRevision = 1;
  inst.sessionUserId = '123456789012345678';
  inst.drip.paused = true;
  inst.cdp.evaluate = async code => {
    if (code.includes('snapshot')) return { guarded: true, revision: 5 };
    if (code.includes('resume(5)')) return true;
    return { loggedIn: true, user: { id: '123456789012345678' } };
  };
  manager.requireAccountReady = () => null;
  manager.checkQuestHistory = () => true;
  manager.isExpectedUser = () => true;
  manager.questRetryBudget = { reset: () => true };
  manager.startDripTimer = () => {};

  const res = await manager.resumeQueue(inst.id);
  assert.equal(res.ok, true);
  assert.equal(inst.quest403Streak.size, 0);
  assert.equal(inst.enroll403Streak.size, 0);
  assert.equal(inst.drip.paused, false);

  // Also verify dripTick preserves queue when trafficHold is already set during enroll failure
  class FakeManager {}
  installNativeQuestController(FakeManager, {
    snippets: { listCandidatesSnippet: () => 'LIST', enrollOneSnippet: id => 'ENROLL:' + id },
    sleep: async () => {},
  });
  const m2 = new FakeManager();
  const account2 = { id: 'a2', discordId: '123456789012345678' };
  m2.store = { getAccount: () => account2, getSettings: () => ({}) };
  m2.requireAccountReady = () => null;
  m2.questExcluded = () => false;
  m2.enrollCooldown = () => 0;
  m2.log = () => {};
  m2.emit = () => {};
  const inst2 = {
    id: 'a2',
    lifecycle: 1,
    drip: { queue: ['q2'], pending: ['q2'], paused: false },
    cdp: {
      connected: true,
      evaluate: async code => {
        if (code === 'LIST') return { ok: true, candidates: [{ id: 'q2', name: 'Q2', enrolled: false, taskTypes: ['WATCH_VIDEO'] }] };
        inst2.trafficHold = { blocked: 403 };
        return { ok: true, enrolled: false, reason: 'enroll-http-403', status: 403 };
      },
    },
  };
  await m2.dripTick(inst2);
  assert.deepEqual(inst2.drip.queue, ['q2']);
});

test('discordTraffic tolerates single distinct-quest 403 across enroll/heartbeat/video-progress, resets on 200/resume, and snapshots cleanly', () => {
  const win = {};
  const traffic = installDiscordTraffic(win, null);

  // First quest 403 on enroll must NOT block account; repeating same quest on heartbeat must still count as 1 quest
  traffic.observe(403, '/quests/111/enroll', { status: 403 });
  assert.deepEqual(traffic.consecutive403Quests, ['111']);
  assert.equal(traffic.consecutiveQuest403, 1);
  assert.equal(traffic.blocked, null);

  traffic.observe(403, '/quests/111/heartbeat', { status: 403 });
  assert.deepEqual(traffic.consecutive403Quests, ['111']);
  assert.equal(traffic.consecutiveQuest403, 1);
  assert.equal(traffic.blocked, null);

  // 200 on video-progress resets consecutive quest 403 state
  traffic.observe(200, '/quests/222/video-progress', { status: 200, ok: true });
  assert.deepEqual(traffic.consecutive403Quests, []);
  assert.equal(traffic.consecutiveQuest403, 0);
  assert.equal(traffic.consecutiveEnroll403, 0);
  assert.equal(traffic.blocked, null);

  // Snapshot/restore preserves consecutive403Quests across heartbeat/video-progress
  traffic.observe(403, '/quests/333/heartbeat', { status: 403 });
  assert.deepEqual(traffic.consecutive403Quests, ['333']);
  assert.equal(traffic.consecutiveQuest403, 1);
  const snap = traffic.snapshot();
  assert.deepEqual(snap.consecutive403Quests, ['333']);
  assert.equal(snap.consecutiveQuest403, 1);

  const win2 = {};
  const traffic2 = installDiscordTraffic(win2, null);
  traffic2.restore(snap);
  assert.deepEqual(traffic2.consecutive403Quests, ['333']);
  assert.equal(traffic2.consecutiveQuest403, 1);
  assert.equal(traffic2.blocked, null);

  // Second consecutive distinct quest 403 on video-progress triggers blocked = 403
  traffic2.observe(403, '/quests/444/video-progress', { status: 403 });
  assert.deepEqual(traffic2.consecutive403Quests, ['333', '444']);
  assert.equal(traffic2.consecutiveQuest403, 2);
  assert.equal(traffic2.blocked, 403);

  // resume() clears blocked and resets consecutive 403 state
  assert.equal(traffic2.resume(), true);
  assert.equal(traffic2.blocked, null);
  assert.deepEqual(traffic2.consecutive403Quests, []);
  assert.equal(traffic2.consecutiveQuest403, 0);
  assert.equal(traffic2.consecutiveEnroll403, 0);

  // Non-tolerant 403 on quests/@me and claim-reward blocks immediately
  for (const route of ['/quests/@me', '/quests/555/claim-reward']) {
    const t = installDiscordTraffic({}, null);
    t.observe(403, route, { status: 403 });
    assert.equal(t.blocked, 403, route + ' should block immediately on 403');
  }
});
