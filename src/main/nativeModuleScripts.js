const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { wrap } = require('node:module');
const { Script } = require('node:vm');

function readRegularFile(file) {
  if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return null;
  return fs.readFileSync(file);
}

function matchingModule(source, privateModule, name) {
  const binaryNames = fs.readdirSync(privateModule, { withFileTypes: true })
    .filter(entry => entry.isFile() && (/\.node$/i.test(entry.name) || entry.name === 'core.asar'))
    .map(entry => entry.name);
  if (!source || !binaryNames.length) throw new Error('No matching installed native module');
  const identity = ['manifest.json', ...binaryNames].map(file => [file, readRegularFile(path.join(privateModule, file))]);
  const prefix = name + '-';
  const matches = fs.readdirSync(source, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && entry.name.startsWith(prefix) && /^\d+$/.test(entry.name.slice(prefix.length)))
    .map(entry => path.join(source, entry.name, name))
    .filter(folder => {
      if (!fs.lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) return false;
      return identity.every(([file, bytes]) => {
        const peer = readRegularFile(path.join(folder, file));
        return bytes?.length && peer && bytes.equals(peer);
      });
    });
  if (matches.length !== 1) throw new Error('No unique matching installed native module');
  return matches[0];
}

function replaceScript(file, damaged, replacement) {
  const id = randomUUID();
  const temporary = file + '.' + id + '.tmp';
  const options = { flag: 'wx', mode: 0o600, flush: true };
  fs.writeFileSync(file + '.corrupt-' + id + '.bak', damaged, options);
  const handle = fs.openSync(temporary, 'wx', 0o600);
  try {
    try {
      fs.writeFileSync(handle, replacement);
      fs.fsyncSync(handle);
    } finally {
      fs.closeSync(handle);
    }
    const current = readRegularFile(file);
    if (!current || !damaged.equals(current)) throw new Error('Native script changed during repair');
    fs.renameSync(temporary, file);
    const restored = readRegularFile(file);
    if (!restored || !replacement.equals(restored)) throw new Error('Restored native script failed verification');
  } finally {
    try { fs.unlinkSync(temporary); } catch { /* An unused staged file is inert. */ }
  }
}

function repairNativeModuleScripts(appDir, source) {
  const flat = path.join(appDir, 'local_modules');
  try {
    if (!fs.lstatSync(appDir).isDirectory() || !fs.lstatSync(flat).isDirectory() ||
        path.dirname(fs.realpathSync(flat)) !== fs.realpathSync(appDir)) {
      throw new Error('Private module directory is redirected');
    }
    const repairs = [];
    for (const module of fs.readdirSync(flat, { withFileTypes: true })) {
      if (!module.isDirectory() || !/^discord_[a-z0-9_]+$/.test(module.name)) continue;
      const folder = path.join(flat, module.name);
      let peer;
      for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
        if (!entry.isFile() || !/\.(?:js|cjs)$/.test(entry.name)) continue;
        const file = path.join(folder, entry.name);
        const damaged = readRegularFile(file);
        if (damaged?.[0] !== 0 || !damaged.every(byte => byte === 0)) continue;
        peer ||= matchingModule(source, folder, module.name);
        const replacement = readRegularFile(path.join(peer, entry.name));
        if (!replacement?.length || replacement.includes(0)) throw new Error('Installed native script is damaged');
        new Script(wrap(replacement.toString('utf8')));
        repairs.push({ file, damaged, replacement });
      }
    }
    for (const { file, damaged, replacement } of repairs) replaceScript(file, damaged, replacement);
    return repairs.length;
  } catch (cause) {
    throw Object.assign(new Error('Could not restore damaged private Discord scripts. Repair the matching Discord installation and restart Nexus Utility.', { cause }),
      { code: 'PRIVATE_CLIENT_NATIVE_SCRIPTS' });
  }
}

module.exports = { repairNativeModuleScripts };
