const crypto = require('node:crypto');

function headerHash(asar, archive) {
  return crypto.createHash('sha256').update(asar.getRawHeader(archive).headerString).digest('hex');
}
function updateExecutableIntegrity(executable, previousHash, nextHash) {
  const marker = Buffer.from('{"file":"resources\\\\app.asar","alg":"SHA256","value":"');
  const start = executable.indexOf(marker);
  if (start < 0 || executable.indexOf(marker, start + 1) >= 0) throw Error('Expected one embedded app.asar integrity resource.');
  const offset = start + marker.length;
  const existing = executable.subarray(offset, offset + 64).toString('ascii');
  if (!/^[a-f0-9]{64}$/.test(nextHash) || existing !== previousHash) throw Error('The executable and existing app.asar integrity hashes do not match.');
  const next = Buffer.from(executable);
  next.write(nextHash, offset, 64, 'ascii');
  return next;
}
module.exports = { headerHash, updateExecutableIntegrity };
