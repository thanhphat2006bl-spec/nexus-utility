const test = require('node:test');
const assert = require('node:assert/strict');
const { updateExecutableIntegrity } = require('../scripts/executable-integrity.cjs');
const oldHash = 'a'.repeat(64), newHash = 'b'.repeat(64);
const resource = hash => Buffer.from('PE fixture [{"file":"resources\\\\app.asar","alg":"SHA256","value":"' + hash + '"}] other-resource');

test('integrity update changes only the embedded hash and preserves the original', () => {
  const original = resource(oldHash);
  const next = updateExecutableIntegrity(original, oldHash, newHash);
  assert.deepEqual(next, resource(newHash));
  assert.deepEqual(original, resource(oldHash));
  assert.equal(next.length, original.length);
});
test('integrity update rejects a mismatched, missing or ambiguous resource', () => {
  assert.throws(() => updateExecutableIntegrity(resource(oldHash), newHash, oldHash), /do not match/);
  assert.throws(() => updateExecutableIntegrity(Buffer.from('unknown executable'), oldHash, newHash), /Expected one/);
  assert.throws(() => updateExecutableIntegrity(Buffer.concat([resource(oldHash), resource(oldHash)]), oldHash, newHash), /Expected one/);
});
