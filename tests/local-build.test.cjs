const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Module = require('node:module');
const root = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
let Manager;
const original = Module._load;
try {
  Module._load = function(name) {
    if (name === 'electron') return { app: { getPath: () => root, getVersion: () => '0.6.10' }, powerMonitor: { on() {} } };
    return original.apply(this, arguments);
  };
  Manager = require('../src/main/instanceManager').InstanceManager;
} finally { Module._load = original; }

test('local account access needs no subscription and binds the actual account identity', async () => {
  const account = { id: 'local', discordId: '123456789012345678', label: 'Fixture', identity: { id: '123456789012345678', username: 'fixture' } };
  const instance = {};
  const manager = Object.create(Manager.prototype);
  manager.store = { getAccount: () => account, getAuth: () => null };
  manager.runtime = () => instance;
  manager.rememberIdentity = (saved, identity) => { assert.equal(saved, account); assert.equal(identity.id, account.discordId); };
  const events = [];
  manager.emit = (type, payload) => events.push({ type, payload });
  const result = await manager.resolveAccountIdentity(account);
  assert.equal(result.localAccess.active, true);
  assert.equal(result.discordId, account.discordId);
  manager.setLocalAccess(instance, result.localAccess);
  manager.bindSessionUser(instance, result.discordId);
  assert.equal(instance.sessionUserId, account.discordId);
  assert.equal(manager.requireAccountReady('local'), null);
  assert.equal(events[0].type, 'instance:access');
  instance.reconnecting = true;
  assert.equal(manager.requireAccountReady('local').ok, false, 'connection guards still apply');
});

test('billing handlers, billing dialogs and account licensing module are absent', () => {
  assert.equal(fs.existsSync(path.join(root, 'src/main/license.js')), false);
  assert.equal(fs.existsSync(path.join(root, 'src/main/licenseCode.js')), false);
  assert.doesNotMatch(read('src/main/ipc.js'), /ipcMain\.handle\(['"]license:/);
  assert.doesNotMatch(read('src/main/serviceClient.js'), /\/api\/(?:check|heartbeat|checkout|portal|referrals|promotion-info|redeem)/);
  assert.doesNotMatch(read('src/renderer/index.html'), /id="(?:license-dialog|referrals-dialog|redeem-code-dialog)"/);
  assert.doesNotMatch(read('src/renderer/app.js'), /(?:bridge\.invoke\(['"]license:|buyLicense\(|openPortal\(|openCodeDialog\()/);
});

test('custom quest engine exports match every manager snippet call', () => {
  const snippets = require('../src/main/quests');
  const source = read('src/main/instanceManager.js') + read('src/main/nativeQuestController.js');
  const names = [...new Set([...source.matchAll(/\bS\.([A-Za-z_]\w*)/g)].map(m => m[1]))];
  for (const name of names) assert.notEqual(snippets[name], undefined, name);
  for (const [name, value] of Object.entries(snippets)) {
    let snippet = value;
    if (typeof value === 'function') {
      if (name === 'listCandidatesSnippet') snippet = value(true, ['reward', 'speed', 'date']);
      else if (name === 'ensureQuestifySnippet') snippet = value({});
      else snippet = value('123456789012345678', 'fixture', '123456789012345678');
    }
    if (typeof snippet === 'string') assert.doesNotThrow(() => new vm.Script(snippet), name);
  }
  assert.equal(typeof snippets.communityInviteSnippet, 'function');
  for (const name of ['runVideoQuest', 'runGameQuest', 'runConsoleQuest', 'runActivityQuest']) assert.equal(typeof Manager.prototype[name], 'function', name);
});

test('shutdown accepts the quit handler flag without using a stale process PID', () => {
  const manager=Object.create(Manager.prototype);let closed=false;
  const inst={proc:{pid:1,adopted:true},cdp:{close:()=>{closed=true;}}};
  manager.instances=new Map([['fixture',inst]]);manager.stopDrip=()=>{};manager.stopPolling=()=>{};manager.clearSessionWatch=()=>{};
  assert.doesNotThrow(()=>manager.dispose({clientsAlreadyStopped:true}));assert.equal(closed,true);
});

test('renderer treats recorded seconds as units and requires explicit completion', () => {
  const source=read('src/renderer/app.js');const start=source.indexOf('function questProgress('),end=source.indexOf('\nfunction usesDiscordQuestList',start);
  const evaluate=vm.runInNewContext(source.slice(start,end)+'\nquestProgress');
  const quest={id:'q',taskType:'PLAY_ACTIVITY',taskTarget:900,progress:{PLAY_ACTIVITY:{value:1}}};
  const one=evaluate(quest,{lastState:{questify:{active:[]}}});assert.equal(one.pct,1);assert.equal(one.complete,false);
  const target=evaluate({...quest,progress:{PLAY_ACTIVITY:{value:900}}},{lastState:{questify:{active:[]}}});assert.equal(target.complete,false);assert.ok(target.ratio<1);
  const done=evaluate({...quest,completedAt:123},{lastState:{questify:{active:[]}}});assert.equal(done.complete,true);assert.equal(done.ratio,1);
});

test('renderer keeps custom UI and new upstream assets with valid fixed IDs', () => {
  const html = read('src/renderer/index.html');
  const ids = [...html.matchAll(/\bid\s*=\s*["']([^"']+)["']/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length, 'duplicate HTML IDs');
  for (const id of ['vpn-guide-dialog', 'btn-discord', 'upgrade-welcome']) assert.ok(ids.includes(id), id);
  assert.ok(!ids.includes('spoofer-dialog'), 'game simulator UI removed');
  for (const name of ['quest-active-hud', 'quest-search-input', 'qfilter-btn']) assert.ok(read('src/renderer/app.js').includes(name), name);
  for (const match of html.matchAll(/<script\s+src="([^"]+)"/g)) assert.ok(fs.existsSync(path.resolve(root, 'src/renderer', match[1])), match[1]);
  const renderer = [...html.matchAll(/<script\s+src="([^"]+)"/g)].map(match => fs.readFileSync(path.resolve(root, 'src/renderer', match[1]), 'utf8')).join('\n');
  for (const match of renderer.matchAll(/getElementById\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    const id = match[1];
    assert.ok(ids.includes(id) || renderer.includes('id="' + id + '"') || renderer.includes("id='" + id + "'"), 'Missing fixed UI ID: ' + id);
  }
});

test('github auto-updater targets thanhphat2006bl-spec/nexus-utility without upstream orbfarmer serviceClient', () => {
  const source = read('src/main/updater.js');
  assert.doesNotMatch(source, /serviceClient|orbfarmer\.app|fetchUpdateManifest/);
  assert.match(source, /thanhphat2006bl-spec/);
  assert.match(source, /nexus-utility/);

  const { createUpdater } = require('../src/main/updater');
  const states = [];
  const updater = createUpdater({
    app: { isPackaged: false, getVersion: () => '1.0.0', getAppPath: () => root },
    autoUpdater: { forceDevUpdateConfig: false },
  });
  updater.start(next => states.push(next));
  assert.equal(states.at(-1).status, 'idle');
  assert.equal(states.at(-1).version, '1.0.0');
  assert.deepEqual(Object.keys(states.at(-1)).sort(), ['error', 'notes', 'progress', 'status', 'version']);
  updater.stop();
});
