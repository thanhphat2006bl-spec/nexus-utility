const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Module = require('node:module');

const root = path.resolve(__dirname, '..');

const {
  normalizeCountryCode,
  evaluateQuestRegion,
  annotateQuestsWithRegion,
  serializeRegionMap,
  createQuestRegionService,
} = require('../src/main/questRegionFilter');
const S = require('../src/main/quests');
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

test('evaluateQuestRegion allows is_global: true quests unless Discord restriction excludes country', () => {
  const regionMap = new Map([
    ['q-global', { id: 'q-global', is_global: true, regions: { include: ['US'], exclude: ['VN'] } }],
  ]);

  const vn = evaluateQuestRegion({ id: 'q-global' }, regionMap, 'vn');
  assert.equal(vn.outOfRegion, false);
  assert.equal(vn.vpnRequired, false);
  assert.equal(vn.currentCountry, 'VN');

  const restrictedByDiscord = evaluateQuestRegion({
    id: 'q-global',
    config: { locationRestriction: { allowList: ['US', 'CA'] } },
  }, regionMap, 'VN');
  assert.equal(restrictedByDiscord.outOfRegion, true);
  assert.equal(restrictedByDiscord.vpnRequired, true);
  assert.equal(restrictedByDiscord.targetCountry, 'US');
});

test('evaluateQuestRegion enforces regions.include and regions.exclude rules when is_global is false', () => {
  const regionMap = new Map([
    ['q-us-only', { id: 'q-us-only', is_global: false, regions: { include: ['us', 'ca'], exclude: [] } }],
    ['q-excl-vn', { id: 'q-excl-vn', is_global: false, regions: { include: [], exclude: ['VN', 'RU'] } }],
  ]);

  const usBlockedForVn = evaluateQuestRegion({ id: 'q-us-only' }, regionMap, 'VN');
  assert.equal(usBlockedForVn.outOfRegion, true);
  assert.equal(usBlockedForVn.vpnRequired, true);
  assert.equal(usBlockedForVn.targetCountry, 'US');
  assert.equal(usBlockedForVn.targetCountryName, 'Hoa Kỳ');
  assert.equal(usBlockedForVn.targetCountryFlag, '🇺🇸');
  assert.match(usBlockedForVn.vpnNote, /US/);

  const usAllowedForUs = evaluateQuestRegion({ id: 'q-us-only' }, regionMap, 'US');
  assert.equal(usAllowedForUs.outOfRegion, false);
  assert.equal(usAllowedForUs.vpnRequired, false);

  const exclBlockedForVn = evaluateQuestRegion({ id: 'q-excl-vn' }, regionMap, 'VN');
  assert.equal(exclBlockedForVn.outOfRegion, true);
  assert.equal(exclBlockedForVn.targetCountry, 'US');

  const exclAllowedForDe = evaluateQuestRegion({ id: 'q-excl-vn' }, regionMap, 'DE');
  assert.equal(exclAllowedForDe.outOfRegion, false);
});

test('normalizeCountryCode and evaluateQuestRegion treat UK and GB equivalently', () => {
  assert.equal(normalizeCountryCode('uk'), 'GB');
  assert.equal(normalizeCountryCode('GB'), 'GB');
  assert.equal(normalizeCountryCode('XX'), null);
  assert.equal(normalizeCountryCode(''), null);

  const regionMap = new Map([
    ['q-uk-include', { id: 'q-uk-include', is_global: false, regions: { include: ['UK'], exclude: [] } }],
    ['q-gb-exclude', { id: 'q-gb-exclude', is_global: false, regions: { include: [], exclude: ['GB'] } }],
  ]);

  assert.equal(evaluateQuestRegion({ id: 'q-uk-include' }, regionMap, 'GB').outOfRegion, false);
  assert.equal(evaluateQuestRegion({ id: 'q-uk-include' }, regionMap, 'UK').outOfRegion, false);
  assert.equal(evaluateQuestRegion({ id: 'q-gb-exclude' }, regionMap, 'UK').outOfRegion, true);
  assert.equal(evaluateQuestRegion({ id: 'q-gb-exclude' }, regionMap, 'GB').outOfRegion, true);

  const discordAllowUk = { id: 'q-discord-uk', locationRestriction: { allowList: ['uk'] } };
  assert.equal(evaluateQuestRegion(discordAllowUk, null, 'GB').outOfRegion, false);
  const discordBlockGb = { id: 'q-discord-gb', targeting: { countries: ['DE'] }, locationRestriction: { blockList: ['gb'] } };
  assert.equal(evaluateQuestRegion(discordBlockGb, null, 'UK').outOfRegion, true);
});

test('evaluateQuestRegion fails open when currentCountry is unknown or region data is missing', () => {
  const regionMap = new Map([
    ['q-us-only', { id: 'q-us-only', is_global: false, regions: { include: ['US'], exclude: [] } }],
  ]);

  for (const unknown of [null, undefined, '', 'XX', 'invalid']) {
    const res = evaluateQuestRegion({ id: 'q-us-only' }, regionMap, unknown);
    assert.equal(res.outOfRegion, false);
    assert.equal(res.vpnRequired, false);
    assert.equal(res.currentCountry, null);
  }

  const missingRegion = evaluateQuestRegion({ id: 'q-unlisted' }, regionMap, 'VN');
  assert.equal(missingRegion.outOfRegion, false);
  assert.equal(missingRegion.vpnRequired, false);
  assert.equal(missingRegion.currentCountry, 'VN');

  const nullMap = evaluateQuestRegion({ id: 'q-unlisted' }, null, 'VN');
  assert.equal(nullMap.outOfRegion, false);
});

test('evaluateQuestRegion preserves already enrolled, completed, and claimed quests', () => {
  const regionMap = new Map([
    ['q1', { id: 'q1', is_global: false, regions: { include: ['US'], exclude: [] } }],
  ]);

  for (const patch of [
    { enrolledAt: '2026-12-01T00:00:00Z' },
    { enrolled: true },
    { completedAt: '2026-12-01T00:05:00Z' },
    { claimedAt: '2026-12-01T00:06:00Z' },
    { userStatus: { enrolled_at: '2026-12-01T00:00:00Z' } },
  ]) {
    const res = evaluateQuestRegion({ id: 'q1', ...patch }, regionMap, 'VN');
    assert.equal(res.outOfRegion, false);
    assert.equal(res.vpnRequired, false);
  }
});

test('createQuestRegionService caches country (60s TTL), falls back to ipapi.co, and fails open on network failure', async () => {
  let nowMs = 1_000_000;
  let countryCalls = 0;
  let regionCalls = 0;
  let countryResponse = { ip: '1.1.1.1', country: 'uk' };
  let failPrimary = false;
  let failAll = false;

  const service = createQuestRegionService({
    now: () => nowMs,
    fetcher: async url => {
      if (url.includes('api.country.is')) {
        countryCalls++;
        if (failAll || failPrimary) throw new Error('primary failed');
        return { ok: true, json: async () => countryResponse };
      }
      if (url.includes('ipapi.co')) {
        if (failAll) throw new Error('fallback failed');
        return { ok: true, json: async () => ({ ip: '2.2.2.2', country_code: 'DE', country_name: 'Germany' }) };
      }
      if (url.includes('api.discordquest.com/api/regions')) {
        regionCalls++;
        if (failAll) throw new Error('regions failed');
        return {
          ok: true,
          json: async () => ({ quests: [{ id: 'q1', is_global: false, regions: { include: ['US'], exclude: [] } }] }),
        };
      }
      throw new Error('Unexpected URL: ' + url);
    },
  });

  const c1 = await service.getCurrentCountry();
  assert.equal(c1.ok, true);
  assert.equal(c1.country, 'GB');
  assert.equal(countryCalls, 1);

  nowMs += 30_000;
  const c2 = await service.getCurrentCountry();
  assert.equal(c2.country, 'GB');
  assert.equal(countryCalls, 1, 'uses 60s cache');

  failPrimary = true;
  const cForced = await service.getCurrentCountry({ force: true });
  assert.equal(cForced.ok, true);
  assert.equal(cForced.country, 'DE', 'falls back to ipapi.co when primary fails');
  assert.equal(countryCalls, 2);

  const r1 = await service.getQuestRegions();
  assert.equal(r1.ok, true);
  assert.equal(r1.regionMap.get('q1').regions.include[0], 'US');
  nowMs += 60_000;
  await service.getQuestRegions();
  assert.equal(regionCalls, 1, 'uses 5m regions cache');

  failAll = true;
  const cFail = await service.getCurrentCountry({ force: true });
  assert.equal(cFail.ok, false);
  assert.equal(cFail.country, null);

  nowMs += 6 * 60_000;
  const rFail = await service.getQuestRegions();
  assert.equal(rFail.ok, false);
  assert.equal(rFail.regionMap.size, 0, 'regions fetch fails open');
});

test('src/main/quests.js removes hardcoded TR bias and blocks outOfRegion in snippets', async () => {
  const questsSource = fs.readFileSync(path.join(root, 'src/main/quests.js'), 'utf8');
  assert.doesNotMatch(questsSource, /allowedCountries\.includes\('TR'\)|blockList\.includes\('TR'\)|allowed\.includes\('TR'\)/);

  const regionMap = serializeRegionMap(new Map([
    ['q-us', { id: 'q-us', is_global: false, regions: { include: ['US'], exclude: [] } }],
    ['q-tr', { id: 'q-tr', is_global: false, regions: { include: ['TR'], exclude: [] } }],
    ['q-enrolled', { id: 'q-enrolled', is_global: false, regions: { include: ['US'], exclude: [] } }],
  ]));

  const mockQuests = [
    {
      id: 'q-us',
      config: {
        messages: { questName: 'US Quest' },
        rewardsConfig: { rewards: [{ type: 4, orbQuantity: 700 }] },
        taskConfigV2: { tasks: { WATCH_VIDEO: { target: 30 } } },
      },
      userStatus: {},
    },
    {
      id: 'q-tr',
      config: {
        messages: { questName: 'TR Quest' },
        rewardsConfig: { rewards: [{ type: 4, orbQuantity: 500 }] },
        taskConfigV2: { tasks: { WATCH_VIDEO: { target: 30 } } },
      },
      userStatus: {},
    },
    {
      id: 'q-enrolled',
      config: {
        messages: { questName: 'Enrolled US Quest' },
        rewardsConfig: { rewards: [{ type: 4, orbQuantity: 300 }] },
        taskConfigV2: { tasks: { WATCH_VIDEO: { target: 30 } } },
      },
      userStatus: { enrolledAt: '2026-12-01T00:00:00Z' },
    },
  ];

  const makeSandbox = () => ({
    window: {
      Vencord: {
        Webpack: {
          Common: { UserStore: { getCurrentUser: () => ({ id: 'u1', username: 'tester' }) } },
        },
        Settings: { plugins: { Questify: { enabled: true } } },
      },
      __qomQuestFetch: { doneAt: 1 },
      __orbQuestFetch: {},
      __orbDiscordTraffic: { guarded: true, snapshot: () => ({ guarded: true }) },
    },
    Date,
    Math,
    Object,
    Array,
    Map,
    Set,
    JSON,
    Number,
    String,
    Boolean,
    RegExp,
    Error,
    Promise,
    setTimeout,
  });

  // Verify listCandidatesSnippet filters outOfRegion symmetrically for VN vs TR vs US
  const sandbox = makeSandbox();
  sandbox.window.Vencord.Webpack.findByProps = prop => {
    if (prop === 'quests') return { quests: new Map(mockQuests.map(q => [q.id, q])), getQuest: id => mockQuests.find(q => q.id === id) };
    if (prop === 'getCurrentUser') return { getCurrentUser: () => ({ id: 'u1', username: 'tester' }) };
    return null;
  };
  sandbox.window.Vencord.Webpack.findStore = name => {
    if (name === 'QuestsStore') return { quests: new Map(mockQuests.map(q => [q.id, q])), getQuest: id => mockQuests.find(q => q.id === id) };
    if (name === 'UserStore') return { getCurrentUser: () => ({ id: 'u1', username: 'tester' }) };
    return null;
  };

  const vnList = await vm.runInNewContext(S.listCandidatesSnippet(false, ['reward'], { currentCountry: 'VN', regionMap }), sandbox);
  assert.equal(vnList.ok, true);
  assert.deepEqual(Array.from(vnList.candidates, c => c.id), ['q-enrolled'], 'VN excludes q-us and q-tr, keeps enrolled');

  const trList = await vm.runInNewContext(S.listCandidatesSnippet(false, ['reward'], { currentCountry: 'TR', regionMap }), sandbox);
  assert.deepEqual(Array.from(trList.candidates, c => c.id), ['q-enrolled', 'q-tr'], 'TR excludes q-us, allows q-tr and enrolled');

  const unknownList = await vm.runInNewContext(S.listCandidatesSnippet(false, ['reward'], { currentCountry: null, regionMap }), sandbox);
  assert.equal(unknownList.candidates.length, 3, 'unknown country fails open without assuming TR');

  const enrollBlocked = await vm.runInNewContext(S.enrollOneSnippet('q-us', { currentCountry: 'VN', regionMap }), sandbox);
  assert.equal(enrollBlocked.enrolled, false);
  assert.equal(enrollBlocked.reason, 'out-of-region');
});

test('InstanceManager annotates quests, excludes outOfRegion from potential/queueAll/autoQueue/drip, and refreshes on reloadQuests', async () => {
  const Manager = loadInstanceManager();
  let currentCountry = 'VN';
  let forceRefreshCount = 0;
  const regionMap = new Map([
    ['q-us', { id: 'q-us', is_global: false, regions: { include: ['US'], exclude: [] } }],
    ['q-global', { id: 'q-global', is_global: true, regions: { include: [], exclude: [] } }],
    ['q-enrolled', { id: 'q-enrolled', is_global: false, regions: { include: ['US'], exclude: [] } }],
  ]);

  const regionService = {
    getCurrentCountry: async ({ force = false } = {}) => {
      if (force) forceRefreshCount++;
      return { ok: true, country: currentCountry, checkedAt: Date.now() };
    },
    getQuestRegions: async () => ({ ok: true, regionMap, fetchedAt: Date.now() }),
  };

  const emitted = [];
  const account = { id: 'acc1', discordId: '123456789012345678', label: 'User1', ignoredQuests: [] };
  const store = {
    file: path.join(root, 'data', 'accounts.json'),
    getAccount: id => (id === 'acc1' ? account : null),
    getAccounts: () => [account],
    getSettings: () => ({}),
    adoptLabel: () => null,
  };

  const manager = Object.create(Manager.prototype);
  manager.store = store;
  manager.regionService = regionService;
  manager.instances = new Map();
  manager.onEvent = (type, payload) => emitted.push({ type, payload });
  manager.emit = function (type, payload) { this.onEvent(type, payload); };
  manager.log = () => {};
  manager.updateQuestEnrollmentLimit = () => {};
  manager.watchPageWindow = async () => {};
  manager.startDripTimer = () => {};
  manager.badgeVariety = { tick: () => {} };

  const rawState = {
    vencord: true,
    user: { id: '123456789012345678', username: 'User1' },
    questsLoaded: true,
    questify: { present: true, active: [] },
    orbs: { balance: 1000, pending: 0 },
    quests: [
      { id: 'q-us', name: 'US Only', orbQuantity: 700, supported: true, isOrb: true },
      { id: 'q-global', name: 'Global Quest', orbQuantity: 500, supported: true, isOrb: true },
      { id: 'q-enrolled', name: 'Enrolled US', orbQuantity: 300, supported: true, isOrb: true, enrolledAt: '2026-12-01T00:00:00Z' },
    ],
  };

  const inst = {
    id: 'acc1',
    status: 'ready',
    lifecycle: 1,
    sessionUserId: '123456789012345678',
    localAccess: { active: true },
    drip: { queue: [], pending: [], paused: false, revision: 0, excluded: new Set() },
    cdp: {
      connected: true,
      evaluate: async code => {
        if (code.includes('QUESTS_FETCH_CURRENT_QUESTS') || code.includes('reloadQuests') || code.includes('__qomQuestFetch')) {
          if (code.includes('manual: true')) return { ok: true };
        }
        if (code.includes('out.candidates')) {
          return {
            ok: true,
            candidates: [
              { id: 'q-us', name: 'US Only', supported: true, outOfRegion: true },
              { id: 'q-global', name: 'Global Quest', supported: true, outOfRegion: false },
              { id: 'q-enrolled', name: 'Enrolled US', supported: true, enrolled: true, outOfRegion: false },
            ],
          };
        }
        return structuredClone(rawState);
      },
    },
  };
  manager.instances.set('acc1', inst);

  await manager.pollState(inst);
  const annotatedUs = inst.lastState.quests.find(q => q.id === 'q-us');
  const annotatedGlobal = inst.lastState.quests.find(q => q.id === 'q-global');
  const annotatedEnrolled = inst.lastState.quests.find(q => q.id === 'q-enrolled');

  assert.equal(annotatedUs.outOfRegion, true);
  assert.equal(annotatedUs.vpnRequired, true);
  assert.equal(annotatedUs.targetCountry, 'US');
  assert.equal(annotatedUs.currentCountry, 'VN');
  assert.equal(annotatedGlobal.outOfRegion, false);
  assert.equal(annotatedEnrolled.outOfRegion, false);
  assert.equal(inst.lastState.potentialOrbs, 800, 'potentialOrbs excludes q-us (700) and keeps q-global (500) + q-enrolled (300)');

  // Direct enqueue of outOfRegion quest is rejected
  const enqFail = await manager.enqueueQuest('acc1', 'q-us');
  assert.equal(enqFail.ok, false);
  assert.equal(enqFail.reason, 'out-of-region');

  // queueAll excludes q-us
  const qRes = await manager.queueAll('acc1');
  assert.equal(qRes.ok, true);
  assert.deepEqual(inst.drip.queue, ['q-global', 'q-enrolled']);

  // autoQueueNew excludes newly discovered out-of-region quest
  inst.drip.queue = [];
  await manager.autoQueueNew({ ...inst, knownQuests: new Set(['q-global']) }, {
    quests: [{ id: 'q-global' }, { id: 'q-us' }],
  });
  assert.deepEqual(inst.drip.queue, [], 'autoQueueNew skips q-us');

  // Switch VPN to US + reloadQuests force-refreshes country and updates state immediately
  currentCountry = 'US';
  inst.questReloadNextAt = 0;
  const reloadRes = await manager.reloadQuests('acc1');
  assert.equal(reloadRes.ok, true);
  assert.equal(forceRefreshCount, 1);
  assert.equal(inst.lastState.quests.find(q => q.id === 'q-us').outOfRegion, false);
  assert.equal(inst.lastState.potentialOrbs, 1500);
});

test('dripTick filters out outOfRegion candidates before enrollment', async () => {
  class FakeManager {}
  installNativeQuestController(FakeManager, {
    snippets: {
      listCandidatesSnippet: () => 'LIST',
      enrollOneSnippet: id => 'ENROLL:' + id,
    },
    sleep: async () => {},
  });

  const manager = new FakeManager();
  const enrolledCalls = [];
  const account = { id: 'a', discordId: '123456789012345678' };
  manager.store = { getAccount: () => account, getSettings: () => ({}) };
  manager.requireAccountReady = () => null;
  manager.questExcluded = () => false;
  manager.enrollCooldown = () => 0;
  manager.log = () => {};
  manager.emit = () => {};
  manager.getRegionContext = async () => ({
    currentCountry: 'VN',
    regionMap: new Map([['q-us', { id: 'q-us', is_global: false, regions: { include: ['US'], exclude: [] } }]]),
  });

  const inst = {
    id: 'a',
    lifecycle: 1,
    drip: { queue: ['q-us', 'q-ok'], pending: ['q-us', 'q-ok'], paused: false },
    cdp: {
      connected: true,
      evaluate: async code => {
        if (code === 'LIST') {
          return {
            ok: true,
            candidates: [
              { id: 'q-us', name: 'US Only', taskTypes: ['WATCH_VIDEO'] },
              { id: 'q-ok', name: 'Global', taskTypes: ['WATCH_VIDEO'] },
            ],
          };
        }
        enrolledCalls.push(code);
        return { ok: true, enrolled: true };
      },
    },
  };

  await manager.dripTick(inst);
  assert.deepEqual(enrolledCalls, ['ENROLL:q-ok']);
  assert.deepEqual(inst.drip.queue, ['q-ok']);
});
