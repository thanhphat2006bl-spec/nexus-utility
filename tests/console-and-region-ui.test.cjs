const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const Module = require('node:module');

const root = path.resolve(__dirname, '..');

const {
  COUNTRY_MAP,
  getCountryInfo,
  normalizeCountryCode,
  annotateQuestsWithRegion,
  serializeRegionMap,
} = require('../src/main/questRegionFilter');
const S = require('../src/main/quests');
const { installNativeQuestController } = require('../src/main/nativeQuestController');

function loadInstanceManager() {
  const original = Module._load;
  try {
    Module._load = function (name) {
      if (name === 'electron') {
        return {
          app: { isPackaged: false, getPath: () => root, getVersion: () => '1.0.6' },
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

function makeQuestSandbox(mockQuests) {
  return {
    window: {
      Vencord: {
        Webpack: {
          Common: { UserStore: { getCurrentUser: () => ({ id: 'u1', username: 'tester' }) } },
          findByProps: prop => {
            if (prop === 'quests') return { quests: new Map(mockQuests.map(q => [q.id, q])), getQuest: id => mockQuests.find(q => q.id === id) };
            if (prop === 'getCurrentUser') return { getCurrentUser: () => ({ id: 'u1', username: 'tester' }) };
            return null;
          },
          findStore: name => {
            if (name === 'QuestsStore') return { quests: new Map(mockQuests.map(q => [q.id, q])), getQuest: id => mockQuests.find(q => q.id === id) };
            if (name === 'UserStore') return { getCurrentUser: () => ({ id: 'u1', username: 'tester' }) };
            return null;
          },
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
  };
}

test('listCandidatesSnippet excludes consoleOnly quests unless explicitly included via includeConsoleIds', async () => {
  const mockQuests = [
    {
      id: 'q-xbox',
      config: {
        messages: { questName: 'Xbox Quest' },
        rewardsConfig: { rewards: [{ type: 4, orbQuantity: 700 }] },
        taskConfigV2: { tasks: { PLAY_ON_XBOX: { target: 900 } } },
      },
      userStatus: {},
    },
    {
      id: 'q-ps',
      config: {
        messages: { questName: 'PlayStation Quest' },
        rewardsConfig: { rewards: [{ type: 4, orbQuantity: 500 }] },
        taskConfigV2: { tasks: { PLAY_ON_PLAYSTATION: { target: 900 } } },
      },
      userStatus: {},
    },
    {
      id: 'q-hybrid',
      config: {
        messages: { questName: 'Desktop + Console Quest' },
        rewardsConfig: { rewards: [{ type: 4, orbQuantity: 600 }] },
        taskConfigV2: { tasks: { PLAY_ON_XBOX: { target: 900 }, PLAY_ON_DESKTOP: { target: 900 } } },
      },
      userStatus: {},
    },
    {
      id: 'q-video',
      config: {
        messages: { questName: 'Video Quest' },
        rewardsConfig: { rewards: [{ type: 4, orbQuantity: 300 }] },
        taskConfigV2: { tasks: { WATCH_VIDEO: { target: 30 } } },
      },
      userStatus: {},
    },
  ];

  const stateRes = await vm.runInNewContext(
    S.getStateSnippet({ currentCountry: 'VN', regionMap: null }),
    makeQuestSandbox(mockQuests)
  );
  const xboxState = stateRes.quests.find(q => q.id === 'q-xbox');
  const psState = stateRes.quests.find(q => q.id === 'q-ps');
  const hybridState = stateRes.quests.find(q => q.id === 'q-hybrid');
  assert.equal(xboxState.consoleOnly, true);
  assert.equal(xboxState.supported, true);
  assert.equal(psState.consoleOnly, true);
  assert.equal(hybridState.consoleOnly, false);

  const autoList = await vm.runInNewContext(
    S.listCandidatesSnippet(false, ['reward'], { currentCountry: 'VN', regionMap: null }),
    makeQuestSandbox(mockQuests)
  );
  assert.equal(autoList.ok, true);
  assert.equal(autoList.skippedConsole, 2);
  assert.deepEqual(
    Array.from(autoList.candidates, c => c.id),
    ['q-hybrid', 'q-video'],
    'default listCandidatesSnippet excludes console-only quests while keeping hybrid and PC quests'
  );

  const manualDripList = await vm.runInNewContext(
    S.listCandidatesSnippet(false, ['reward'], {
      currentCountry: 'VN',
      regionMap: null,
      includeConsoleIds: ['q-xbox'],
    }),
    makeQuestSandbox(mockQuests)
  );
  assert.equal(manualDripList.skippedConsole, 1);
  assert.deepEqual(
    Array.from(manualDripList.candidates, c => c.id),
    ['q-xbox', 'q-hybrid', 'q-video'],
    'explicitly queued console quest is preserved when includeConsoleIds contains it'
  );
});

test('queueAll, autoQueueNew, and potentialOrbs exclude consoleOnly quests while manual enqueueQuest and dripTick keep working', async () => {
  const Manager = loadInstanceManager();
  const logs = [];
  const account = { id: 'acc1', discordId: '123456789012345678', label: 'ConsoleTester', ignoredQuests: [] };
  const store = {
    file: path.join(root, 'data', 'accounts.json'),
    getAccount: id => (id === 'acc1' ? account : null),
    getAccounts: () => [account],
    getSettings: () => ({ autoQueueNew: true }),
    adoptLabel: () => null,
  };

  const manager = Object.create(Manager.prototype);
  manager.store = store;
  manager.regionService = {
    getCurrentCountry: async () => ({ ok: true, country: 'VN', checkedAt: Date.now() }),
    getQuestRegions: async () => ({ ok: true, regionMap: new Map(), fetchedAt: Date.now() }),
  };
  manager.instances = new Map();
  manager.emit = () => {};
  manager.log = (_inst, msg) => logs.push(msg);
  manager.updateQuestEnrollmentLimit = () => {};
  manager.watchPageWindow = async () => {};
  manager.startDripTimer = () => {};
  manager.badgeVariety = { tick: () => {} };

  const rawState = {
    vencord: true,
    user: { id: '123456789012345678', username: 'ConsoleTester' },
    questsLoaded: true,
    questify: { present: true, active: [] },
    orbs: { balance: 100, pending: 0 },
    quests: [
      { id: 'q-xbox', name: 'Xbox Only', orbQuantity: 700, supported: true, consoleOnly: true, taskTypes: ['PLAY_ON_XBOX'], taskTarget: 900, isOrb: true },
      { id: 'q-ps', name: 'PS Only', orbQuantity: 500, supported: true, consoleOnly: false, taskTypes: ['PLAY_ON_PLAYSTATION'], taskTarget: 900, isOrb: true },
      { id: 'q-video', name: 'Watch Video', orbQuantity: 300, supported: true, consoleOnly: false, taskTypes: ['WATCH_VIDEO'], taskTarget: 30, isOrb: true },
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
        if (code.includes('out.candidates')) {
          return {
            ok: true,
            skippedConsole: 1,
            candidates: [
              { id: 'q-ps', name: 'PS Only', supported: true, consoleOnly: true, taskTypes: ['PLAY_ON_PLAYSTATION'], outOfRegion: false },
              { id: 'q-video', name: 'Watch Video', supported: true, consoleOnly: false, taskTypes: ['WATCH_VIDEO'], outOfRegion: false },
            ],
          };
        }
        return structuredClone(rawState);
      },
    },
  };
  manager.instances.set('acc1', inst);

  await manager.pollState(inst);
  assert.equal(inst.lastState.potentialOrbs, 300, 'potentialOrbs excludes consoleOnly quests (q-xbox and q-ps)');
  assert.equal(inst.lastState.availableQuestCount, 1, 'availableQuestCount excludes consoleOnly quests');

  const qRes = await manager.queueAll('acc1');
  assert.equal(qRes.ok, true);
  assert.equal(qRes.skippedConsole, 2, 'combines list.skippedConsole (1) and console candidate in list (1)');
  assert.deepEqual(inst.drip.queue, ['q-video']);
  assert.ok(
    logs.some(line => line.includes('Đã bỏ qua 2 nhiệm vụ Console (cần máy Xbox/PlayStation)')),
    'queueAll logs clear skipped console count'
  );

  // autoQueueNew also skips newly arrived consoleOnly quests
  inst.drip.queue = [];
  inst.drip.pending = [];
  inst.cdp.evaluate = async () => ({
    ok: true,
    candidates: [
      { id: 'q-xbox', name: 'Xbox Only', supported: true, consoleOnly: true, taskTypes: ['PLAY_ON_XBOX'], outOfRegion: false },
      { id: 'q-new-vid', name: 'New Video', supported: true, consoleOnly: false, taskTypes: ['WATCH_VIDEO'], outOfRegion: false },
    ],
  });
  await manager.autoQueueNew(
    { ...inst, knownQuests: new Set(['q-video']) },
    { quests: [{ id: 'q-video' }, { id: 'q-xbox' }, { id: 'q-new-vid' }] }
  );
  assert.deepEqual(inst.drip.queue, ['q-new-vid']);

  // Manual single-quest enqueue still works for consoleOnly quests
  inst.drip.queue = [];
  inst.drip.pending = [];
  const manualRes = await manager.enqueueQuest('acc1', 'q-xbox');
  assert.equal(manualRes.ok, true);
  assert.equal(manualRes.queued, true);
  assert.deepEqual(inst.drip.queue, ['q-xbox']);

  // dripTick runs manually queued consoleOnly quest via runConsoleQuest while ignoring unqueued consoleOnly quests
  class FakeController {}
  let capturedSnippetOpts = null;
  installNativeQuestController(FakeController, {
    snippets: {
      listCandidatesSnippet: (_orbOnly, _order, opts) => {
        capturedSnippetOpts = opts;
        return 'LIST';
      },
      enrollOneSnippet: id => 'ENROLL:' + id,
    },
    sleep: async () => {},
  });

  const ctrl = new FakeController();
  const consoleRuns = [];
  ctrl.store = store;
  ctrl.requireAccountReady = () => null;
  ctrl.questExcluded = () => false;
  ctrl.enrollCooldown = () => 0;
  ctrl.log = () => {};
  ctrl.emit = () => {};
  ctrl.getRegionContext = async () => ({ currentCountry: 'VN', regionMap: new Map() });
  ctrl.runConsoleQuest = async (_inst, quest, target, platform) => {
    consoleRuns.push({ id: quest.id, target, platform });
    return { ok: true, completed: true };
  };

  const dripInst = {
    id: 'acc1',
    lifecycle: 1,
    drip: { queue: ['q-xbox'], pending: ['q-xbox'], paused: false },
    cdp: {
      connected: true,
      evaluate: async code => {
        if (code === 'LIST') {
          return {
            ok: true,
            candidates: [
              { id: 'q-xbox', name: 'Xbox Only', consoleOnly: true, taskTypes: ['PLAY_ON_XBOX'], taskTarget: 900, enrolled: true },
              { id: 'q-ps', name: 'PS Only', consoleOnly: true, taskTypes: ['PLAY_ON_PLAYSTATION'], taskTarget: 900, enrolled: true },
            ],
          };
        }
        return { ok: true, enrolled: true };
      },
    },
  };

  await ctrl.dripTick(dripInst);
  assert.deepEqual(capturedSnippetOpts.includeConsoleIds, ['q-xbox']);
  assert.deepEqual(consoleRuns, [{ id: 'q-xbox', target: 900, platform: 2 }]);
});

test('COUNTRY_MAP covers SEA/Asia and major Discord regions including GB/UK', () => {
  const expected = [
    ['VN', 'Việt Nam', '🇻🇳', 'VN'],
    ['SG', 'Singapore', '🇸🇬', 'SG'],
    ['TH', 'Thái Lan', '🇹🇭', 'TH'],
    ['ID', 'Indonesia', '🇮🇩', 'ID'],
    ['MY', 'Malaysia', '🇲🇾', 'MY'],
    ['PH', 'Philippines', '🇵🇭', 'PH'],
    ['TW', 'Đài Loan', '🇹🇼', 'TW'],
    ['HK', 'Hồng Kông', '🇭🇰', 'HK'],
    ['IN', 'Ấn Độ', '🇮🇳', 'IN'],
    ['US', 'Hoa Kỳ', '🇺🇸', 'US'],
    ['GB', 'Vương quốc Anh (UK)', '🇬🇧', 'GB'],
    ['UK', 'Vương quốc Anh (UK)', '🇬🇧', 'GB'],
    ['DE', 'Đức', '🇩🇪', 'DE'],
    ['FR', 'Pháp', '🇫🇷', 'FR'],
    ['CA', 'Canada', '🇨🇦', 'CA'],
    ['JP', 'Nhật Bản', '🇯🇵', 'JP'],
    ['KR', 'Hàn Quốc', '🇰🇷', 'KR'],
    ['AU', 'Úc', '🇦🇺', 'AU'],
    ['BR', 'Brazil', '🇧🇷', 'BR'],
    ['NL', 'Hà Lan', '🇳🇱', 'NL'],
    ['ES', 'Tây Ban Nha', '🇪🇸', 'ES'],
    ['IT', 'Ý', '🇮🇹', 'IT'],
    ['PL', 'Ba Lan', '🇵🇱', 'PL'],
    ['MX', 'Mexico', '🇲🇽', 'MX'],
    ['TR', 'Thổ Nhĩ Kỳ', '🇹🇷', 'TR'],
  ];

  for (const [inputCode, expectedName, expectedFlag, expectedNorm] of expected) {
    const mapEntry = COUNTRY_MAP[inputCode];
    assert.ok(mapEntry, `COUNTRY_MAP should define ${inputCode}`);
    assert.equal(mapEntry.name, expectedName);
    assert.equal(mapEntry.flag, expectedFlag);
    assert.equal(mapEntry.code, expectedNorm);

    const info = getCountryInfo(inputCode.toLowerCase());
    assert.deepEqual(info, mapEntry);
  }
  assert.equal(normalizeCountryCode('uk'), 'GB');
});

test('annotateQuestsWithRegion fills targetCountry, targetCountryName, targetCountryFlag, and vpnNote from API include and Discord restrictions', () => {
  const regionMap = new Map([
    ['q-tw-api', { id: 'q-tw-api', is_global: false, regions: { include: ['TW'], exclude: [] } }],
    ['q-mx-api', { id: 'q-mx-api', is_global: false, regions: { include: ['MX'], exclude: [] } }],
    ['q-pl-api', { id: 'q-pl-api', is_global: false, regions: { include: ['PL'], exclude: [] } }],
    ['q-uk-api', { id: 'q-uk-api', is_global: false, regions: { include: ['UK'], exclude: [] } }],
  ]);

  const quests = [
    { id: 'q-tw-api', name: 'TW Quest' },
    { id: 'q-mx-api', name: 'MX Quest' },
    { id: 'q-pl-api', name: 'PL Quest' },
    { id: 'q-uk-api', name: 'UK Quest' },
    { id: 'q-es-discord', name: 'ES Discord Quest', locationRestriction: { allowList: ['ES'] } },
    { id: 'q-id-targeting', name: 'ID Targeting Quest', targeting: { countries: ['ID'] } },
    { id: 'q-vn-ok', name: 'VN Open Quest', targeting: { countries: ['VN', 'SG'] } },
  ];

  const annotated = annotateQuestsWithRegion(quests, regionMap, 'VN');
  const byId = Object.fromEntries(annotated.map(q => [q.id, q]));

  assert.equal(byId['q-tw-api'].outOfRegion, true);
  assert.equal(byId['q-tw-api'].vpnRequired, true);
  assert.equal(byId['q-tw-api'].targetCountry, 'TW');
  assert.equal(byId['q-tw-api'].targetCountryName, 'Đài Loan');
  assert.equal(byId['q-tw-api'].targetCountryFlag, '🇹🇼');
  assert.match(byId['q-tw-api'].vpnNote, /🇹🇼 Đài Loan \(TW\)/);

  assert.equal(byId['q-mx-api'].targetCountry, 'MX');
  assert.equal(byId['q-mx-api'].targetCountryName, 'Mexico');
  assert.equal(byId['q-mx-api'].targetCountryFlag, '🇲🇽');
  assert.match(byId['q-mx-api'].vpnNote, /🇲🇽 Mexico \(MX\)/);

  assert.equal(byId['q-pl-api'].targetCountry, 'PL');
  assert.equal(byId['q-pl-api'].targetCountryName, 'Ba Lan');
  assert.equal(byId['q-pl-api'].targetCountryFlag, '🇵🇱');

  assert.equal(byId['q-uk-api'].targetCountry, 'GB');
  assert.equal(byId['q-uk-api'].targetCountryName, 'Vương quốc Anh (UK)');
  assert.equal(byId['q-uk-api'].targetCountryFlag, '🇬🇧');

  assert.equal(byId['q-es-discord'].outOfRegion, true);
  assert.equal(byId['q-es-discord'].targetCountry, 'ES');
  assert.equal(byId['q-es-discord'].targetCountryName, 'Tây Ban Nha');
  assert.equal(byId['q-es-discord'].targetCountryFlag, '🇪🇸');
  assert.match(byId['q-es-discord'].vpnNote, /🇪🇸 Tây Ban Nha \(ES\)/);

  assert.equal(byId['q-id-targeting'].outOfRegion, true);
  assert.equal(byId['q-id-targeting'].targetCountry, 'ID');
  assert.equal(byId['q-id-targeting'].targetCountryName, 'Indonesia');
  assert.equal(byId['q-id-targeting'].targetCountryFlag, '🇮🇩');

  assert.equal(byId['q-vn-ok'].outOfRegion, false);
  assert.equal(byId['q-vn-ok'].vpnRequired, false);
  assert.equal(byId['q-vn-ok'].targetCountry, null);
  assert.equal(byId['q-vn-ok'].vpnNote, null);

  // Serialized region map works identically for snippets
  const serialized = serializeRegionMap(regionMap);
  assert.deepEqual(serialized['q-uk-api'].regions.include, ['GB']);
});
