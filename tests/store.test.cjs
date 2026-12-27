const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const directory = path.resolve(__dirname, '../src/main');

function fixture() {
  const files = new Map();
  const descriptors = new Map();
  let nextDescriptor = 1;
  let failure = null;
  const disk = {
    mkdirSync() {},
    readFileSync(file) { if (!files.has(file)) throw Object.assign(Error('ENOENT'), { code: 'ENOENT' }); return files.get(file); },
    openSync(file) { const fd = nextDescriptor++; descriptors.set(fd, file); files.set(file, ''); return fd; },
    closeSync(fd) { descriptors.delete(fd); },
    fsyncSync() {},
    writeFileSync(file, content) { if (failure === 'write') throw Error('ENOSPC'); files.set(descriptors.get(file) || file, content); },
    renameSync(from, to) { if (failure === 'rename') throw Error('EACCES'); files.set(to, disk.readFileSync(from)); files.delete(from); },
    unlinkSync(file) { files.delete(file); },
  };
  const mod = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(directory, 'store.js'), 'utf8'), {
    module: mod, Buffer, process: { platform: 'win32' },
    require: name => name === 'fs' ? disk : name === 'electron'
      ? { safeStorage: { isEncryptionAvailable: () => true, encryptString: value => Buffer.from(value) } }
      : require(name.startsWith('.') ? path.resolve(directory, name) : name),
  });
  return { store: new mod.exports.Store('fixture/accounts.json'), files, fail: value => { failure = value; } };
}

test('account initialization and identity are persisted in one write', () => {
  const { store, files } = fixture();
  const account = store.addAccount({ label: 'one', identity: { id: 'fixture-user' } }, a => 'profiles/' + a.id);
  const saved = JSON.parse(files.get('fixture/accounts.json')).accounts[0];
  assert.equal(saved.profileDir, account.profileDir);
  assert.equal(saved.identity.id, 'fixture-user');
  assert.equal(files.size, 1);
});

for (const failure of ['write', 'rename']) {
  test(`failed ${failure} preserves disk contents and rolls back account changes`, () => {
    const { store, files, fail } = fixture();
    const first = store.addAccount({});
    const second = store.addAccount({ label: 'second' });
    const saved = files.get('fixture/accounts.json');
    fail(failure);
    const operations = [
      () => store.addAccount({ label: 'third' }),
      () => store.updateAccount(first.id, { label: 'changed', auth: { type: 'token', token: 'fixture' } }),
      () => store.adoptLabel(first.id, 'adopted'),
      () => store.reorderAccounts([second.id, first.id]),
      () => store.removeAccount(first.id),
      () => store.setSettings({ autoHide: false }),
      () => store.setAccountBadge(first.id, 'badgeTime', true),
      () => store.setAccountQuestSettings(first.id, { enabled: true, orbOnly: false }),
    ];
    const original = JSON.stringify(store.data);
    for (const operation of operations) {
      assert.throws(operation, /Could not save/);
      assert.equal(JSON.stringify(store.data), original);
      assert.equal(store.getAccount(first.id), first);
      assert.equal(files.get('fixture/accounts.json'), saved);
      assert.equal(files.size, 1, 'temporary files must be cleaned up');
    }
  });
}

test('successful account changes survive reload', () => {
  const { store, files } = fixture();
  const account = store.addAccount({ label: 'before' });
  store.updateAccount(account.id, { label: 'after' });
  store.data.accounts = [];
  store.load();
  assert.equal(store.getAccount(account.id).label, 'after');
  store.removeAccount(account.id);
  assert.equal(JSON.parse(files.get('fixture/accounts.json')).accounts.length, 0);
});
