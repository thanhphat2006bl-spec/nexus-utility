const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

test('profile GIF renders and saves locally without a receipt or an upload', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orb-local-gif-'));
  const target = path.join(root, 'fixture.gif');
  t.after(() => { if (fs.existsSync(target)) fs.unlinkSync(target); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); });
  const bytes = Buffer.from('GIF89a-local-fixture');
  const mod = { exports: {} };
  const render = async () => ({ bytes, width: 1, height: 1, static: true });
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '../src/main/profileGifShare.js'), 'utf8'), {
    module: mod, AbortController, setTimeout, clearTimeout,
    require: name => name === './profileGif/render' ? { renderGif: render } : require(name),
  });
  const share = new mod.exports.ProfileGifShare(root);
  const result = await share.generate('fixture-owner', {}, { discordId: '123456789012345678' });
  assert.equal(result.ok, true);
  assert.equal(result.gif.shareUrl, null);
  assert.ok(result.gif.dataUrl.startsWith('data:image/gif;base64,'));
  await assert.rejects(share.copyLink('fixture-owner', result.gif.id), /bilgisayarınızda/);
  const saved = await share.save('fixture-owner', result.gif.id, { saveDialog: async () => ({ canceled: false, filePath: target }) });
  assert.equal(saved.saved, true);
  assert.deepEqual(fs.readFileSync(target), bytes);
});
