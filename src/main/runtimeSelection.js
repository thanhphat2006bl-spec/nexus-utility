'use strict';

let fs; try { fs = require('original-fs'); } catch { fs = require('node:fs'); }
const path = require('node:path');
const crypto = require('node:crypto');
const { Script } = require('node:vm');
const { wrap } = require('node:module');
const configuration = require('./runtimeSelection.json');
const Distribution = require('./discordDistribution');
const VERSION = /^\d{1,9}(?:\.\d{1,9}){2}$/;
const SHA = /^[a-f0-9]{64}$/;
const fail = message => Object.assign(new Error(message), { code: 'PRIVATE_RUNTIME_SELECTION' });
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const fileDigests = new Map();

const DIGEST_SETTLE_MS = 5000;
function fileDigest(file, stat) {
  const identity = [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':');
  const settled = Date.now() - Math.max(stat.mtimeMs,stat.ctimeMs) >= DIGEST_SETTLE_MS;
  if (!settled) fileDigests.delete(file);
  const saved = settled && fileDigests.get(file);
  if (saved?.identity === identity) return saved.sha256;
  const hash = crypto.createHash('sha256'), buffer = Buffer.alloc(Math.max(1, Math.min(stat.size,1024 * 1024)));
  const fd = fs.openSync(file, 'r');
  try { let n; while ((n = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, n)); }
  finally { fs.closeSync(fd); }
  const after = fs.statSync(file);
  if ([after.dev, after.ino, after.size, after.mtimeMs, after.ctimeMs].join(':') !== identity) throw fail('Private runtime changed during verification.');
  const sha256 = hash.digest('hex');
  if (!settled) return sha256;
  if (fileDigests.size >= 30000) fileDigests.clear();
  fileDigests.set(file, { identity, sha256 }); return sha256;
}
function inspectNativeFiles(appDir) {
  try {
    const realRoot = fs.realpathSync(appDir);
    const files = []; let total = 0;
    const walk = (directory, relative = '') => {
      const current = fs.lstatSync(directory);
      if (!current.isDirectory() || current.isSymbolicLink()) throw fail('Invalid runtime directory.');
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const name = relative ? relative + '/' + entry.name : entry.name, file = path.join(directory, entry.name);
        const stat = fs.lstatSync(file);
        if (stat.isSymbolicLink()) {
          const link = fs.readlinkSync(file), target = fs.realpathSync(file), relativeTarget = path.relative(realRoot, target), targetStat = fs.lstatSync(target);
          if (path.isAbsolute(link) || relativeTarget === '..' || relativeTarget.startsWith('..' + path.sep) || path.isAbsolute(relativeTarget) || !targetStat.isFile() || targetStat.isSymbolicLink() || /\.log$/.test(name) || targetStat.size > 1024*1024*1024 || files.length >= 20000 || (total += targetStat.size) > 4*1024*1024*1024) throw fail('Unsafe runtime file link.');
          files.push({relative:name,link,bytes:targetStat.size,sha256:fileDigest(target,targetStat)});continue;
        }
        if (stat.isDirectory()) { walk(file, name); continue; }
        if (!stat.isFile() || stat.isSymbolicLink()) throw fail('Invalid runtime file.');

        if (/^local_modules\/crashlogs\/[^/]+-events\.log$/.test(name) ||
            name === 'local_modules/discord_utils/discord_utils.log' ||
            name === 'local_modules/discord_dispatch/dispatch.log') continue;
        if (stat.size > 1024 * 1024 * 1024 || files.length >= 20000 || (total += stat.size) > 4 * 1024 * 1024 * 1024) throw fail('Invalid runtime file.');
        if (name === 'resources/build_info.json') {

          const info = JSON.parse(fs.readFileSync(file, 'utf8'));
          if (info.localModulesRoot !== path.join(appDir, 'local_modules')) throw fail('Invalid private module path.');
          const canonical = Buffer.from(JSON.stringify({ ...info, localModulesRoot: '<private-app>/local_modules' }));
          files.push({ relative: name, bytes: canonical.length, sha256: digest(canonical) });
        } else files.push({ relative: name, bytes: stat.size, sha256: fileDigest(file, stat) });
      }
    };
    walk(appDir); files.sort((a,b) => a.relative.localeCompare(b.relative, 'en'));
    return { ok: files.length > 0, files };
  } catch (error) {
    const known = new Set(['Invalid runtime directory.', 'Unsafe runtime file link.', 'Invalid runtime file.', 'Invalid private module path.', 'Private runtime changed during verification.']);
    return { ok: false, reason: known.has(error.message) ? error.message : ['EACCES','EPERM','ENOENT','EIO'].includes(error.code) ? error.code : 'Unreadable runtime files.' };
  }
}
function intact(root, value) {
  if (value?.format !== 2 || !VERSION.test(value.version || '')) return false;
  const files = inspectNativeFiles(path.join(root, 'app-' + value.version));
  return files.ok && JSON.stringify(files.files) === JSON.stringify(value.nativeFiles) &&
    value.equicordPatchedSha256 === fileDigest(path.join(root, 'equicord.asar'), fs.statSync(path.join(root, 'equicord.asar')));
}

function validate(set) {
  if (set?.format !== 1 || !/^[a-z0-9][a-z0-9-]{0,80}$/.test(set.id || '') ||
      set.adapter !== 'electron-questify' || set.selection !== 'bundled-set-only' ||
      !Array.isArray(set.revokedSetIds) || set.revokedSetIds.some(id => !/^[a-z0-9][a-z0-9-]{0,80}$/.test(id)) ||
      set.revokedSetIds.includes(set.id)) throw fail('The selected private runtime is not available in this update.');
  for (const platform of ['win', 'linux']) {
    const target = set.platforms?.[platform];
    if (!target || target.platform !== platform || target.family !== 'app' || target.arch !== 'x64' ||
        target.channel !== 'stable' || !VERSION.test(target.version || '') || !Array.isArray(target.files)) throw fail('The selected private runtime metadata is invalid.');
    Distribution.validate(target, platform);
    if (JSON.stringify(target.files.map(file => file.name).sort()) !==
        JSON.stringify(['host', ...Distribution.reviewedModules(platform)].sort()))
      throw fail('The selected private runtime is missing reviewed native components.');
  }
  const eq = set.equicord;
  if (!Number.isSafeInteger(eq?.assetId) || eq.assetId < 1 || !SHA.test(eq.sha256 || '') ||
      !Number.isSafeInteger(eq.bytes) || eq.bytes < 1 || eq.bytes > 128 * 1024 * 1024 ||
      eq.apiUrl !== 'https://api.github.com/repos/Equicord/Equicord/releases/assets/' + eq.assetId ||
      eq.sourceUrl !== 'https://github.com/Equicord/Equicord/releases/download/latest/desktop.asar' ||
      !SHA.test(set.repairs?.equicordCompatSha256 || '') || !/^[a-z0-9-]{1,40}$/.test(set.repairs?.revision || ''))
    throw fail('The selected private client components are invalid.');
  return set;
}
function selected(platform = process.platform === 'win32' ? 'win' : process.platform) {
  const set = validate(configuration);
  if (!['win', 'linux'].includes(platform)) throw fail('This private runtime does not support the current platform.');

  const repairs = require('node:fs').readFileSync(path.join(__dirname, 'equicordCompat.js'), 'utf8').replace(/\r\n/g, '\n');
  if (digest(repairs) !== set.repairs.equicordCompatSha256)
    throw fail('The selected private runtime repairs do not match this app update.');

  return structuredClone({ ...set, platform, distribution: set.platforms[platform] });
}
function compare(a, b) {
  if (!VERSION.test(a || '') || !VERSION.test(b || '')) throw fail('Private runtime versions could not be compared safely.');
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  return Math.sign(x[0] - y[0] || x[1] - y[1] || x[2] - y[2]);
}
function stamp(root) {
  try {
    const value = JSON.parse(fs.readFileSync(path.join(root, 'runtime-set.json'), 'utf8'));
    if (![1,2].includes(value.format) || typeof value.id !== 'string' || !SHA.test(value.equicordOriginalSha256 || '') ||
        !SHA.test(value.equicordPatchedSha256 || '') || typeof value.repairRevision !== 'string') return null;
    return value;
  } catch { return null; }
}
function inspectNativeScripts(appDir) {
  try {
    const root = path.join(appDir, 'local_modules'), files = [];
    if (!fs.lstatSync(root).isDirectory() || fs.lstatSync(root).isSymbolicLink()) return { ok: false };
    for (const module of fs.readdirSync(root, { withFileTypes: true })) {
      if (module.isSymbolicLink() && /^discord_[a-z0-9_]+$/.test(module.name)) return { ok: false };
      if (!module.isDirectory() || !/^discord_[a-z0-9_]+$/.test(module.name)) continue;
      const directory = path.join(root, module.name);
      if (fs.lstatSync(directory).isSymbolicLink()) return { ok: false };
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        if (!/\.(?:js|cjs)$/.test(entry.name)) continue;
        if (!entry.isFile() || entry.isSymbolicLink()) return { ok: false };
        const file = path.join(directory, entry.name), stat = fs.lstatSync(file);
        if (stat.size < 1 || stat.size > 4 * 1024 * 1024 || files.length >= 256) return { ok: false };
        const bytes = fs.readFileSync(file);
        if (!bytes.toString('utf8').trim() || bytes.every(byte => byte === 0)) return { ok: false };
        new Script(wrap(bytes.toString('utf8').replace(/^#![^\n]*\n/, '\n')));
        files.push({ relative: ['local_modules', module.name, entry.name].join('/'), bytes: bytes.length, sha256: digest(bytes) });
      }
    }
    files.sort((a, b) => a.relative.localeCompare(b.relative, 'en'));
    return { ok: files.length > 0, files };
  } catch { return { ok: false }; }
}
function matches(root, set = selected()) {
  const value = stamp(root);
  if (!value || value.id !== set.id || value.version !== set.distribution.version || value.platform !== set.platform ||
      value.equicordOriginalSha256 !== set.equicord.sha256 || value.repairRevision !== set.repairs.revision) return false;
  try {
    if (!intact(root, value)) return false;
    const scripts = inspectNativeScripts(path.join(root, 'app-' + value.version));
    return scripts.ok && JSON.stringify(scripts.files) === JSON.stringify(value.nativeScripts);
  }
  catch { return false; }
}
function writeStamp(root, version, set = selected()) {
  if (version !== set.distribution.version) throw fail('A different private runtime cannot be marked as selected.');
  const file = path.join(root, 'runtime-set.json'), temporary = file + '.' + crypto.randomUUID() + '.tmp';
  const scripts = inspectNativeScripts(path.join(root, 'app-' + version));
  if (!scripts.ok) throw Object.assign(new Error('Prepared private Discord scripts did not pass validation.'), { code: 'PRIVATE_CLIENT_NATIVE_SCRIPTS' });
  const inventory = inspectNativeFiles(path.join(root, 'app-' + version));
  if (!inventory.ok) throw Object.assign(new Error('Prepared private Discord files did not pass validation (' + inventory.reason + ').'), { code: 'PRIVATE_CLIENT_NATIVE_FILES' });
  const value = { format: 2, id: set.id, platform: set.platform, version, nativeScripts: scripts.files, nativeFiles: inventory.files,
    equicordOriginalSha256: set.equicord.sha256, equicordPatchedSha256: digest(fs.readFileSync(path.join(root, 'equicord.asar'))),
    repairRevision: set.repairs.revision };
  try { fs.writeFileSync(temporary, JSON.stringify(value) + '\n', { flag: 'wx', mode: 0o600, flush: true }); fs.renameSync(temporary, file); }
  finally { try { fs.unlinkSync(temporary); } catch { /* Renamed or never written. */ } }
  return value;
}
function decision(root, current, set = selected()) {
  if (!current?.version || !VERSION.test(current.version)) return { prepare: true, reason: 'fresh-setup', set };
  const revoked = set.revokedSetIds.includes(stamp(root)?.id);
  if (['ptb','canary'].includes(current.channel)) {
    if (!current.ready || revoked) throw Object.assign(new Error('This private Discord channel needs a compatible update. Your accounts are kept; this app will not switch their profile to another Discord channel.'), {code:'PRIVATE_RUNTIME_CHANNEL_MIGRATION'});
    return { prepare:false, reason:'preserve-existing-channel', set };
  }
  if (compare(current.version, set.distribution.version) > 0) {
    if (revoked || !current.ready) throw Object.assign(new Error('This private Discord needs a newer reviewed runtime. Your accounts are kept; this app will not downgrade its files.'), { code: 'PRIVATE_RUNTIME_NEWER_REQUIRED' });
    return { prepare: false, reason: 'preserve-newer-profile', set };
  }
  if (revoked) return { prepare: true, reason: 'replace-revoked-set', set };
  if (current.ready && matches(root, set)) return { prepare: false, reason: 'selected-set-ready', set };
  return { prepare: true, reason: current.ready ? 'selected-set-update' : 'repair-selected-set', set };
}
function continuationAllowed(root, set = selected()) {
  const saved = stamp(root);
  if (!saved) {
    try {
      if (fs.existsSync(path.join(root, 'runtime-set.json'))) return false;
      for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        if (!entry.isDirectory() || !/^app-\d+(?:\.\d+){2}$/.test(entry.name)) continue;
        const file = path.join(root, entry.name, 'orb-distribution.json');
        if (!fs.existsSync(file)) continue;
        if (JSON.parse(fs.readFileSync(file, 'utf8')).source === 'selected-runtime-set') return false;
      }
      return true;
    } catch { return false; }
  }
  if (set.revokedSetIds.includes(saved.id)) return false;
  try { return intact(root, saved); } catch { return false; }
}
function diagnostic(root, active, set = selected()) {
  const saved = stamp(root);
  return 'Private runtime: selected=' + set.id + '; version=' + set.distribution.version +
    '; active-version=' + (VERSION.test(active?.version || '') ? active.version : 'unknown') +
    '; active-set=' + (/^[a-z0-9][a-z0-9-]{0,80}$/.test(saved?.id || '') ? saved.id : 'unclassified') +
    '; component=' + set.equicord.assetId + '; repairs=' + set.repairs.revision + '.';
}
function bundledRoot() {

  return process.resourcesPath && !process.defaultApp ? path.join(process.resourcesPath, 'private-runtime') : path.resolve(__dirname, '../../runtime-assets');
}
async function bundledArtifact(entry, platform, kind = 'distribution') {
  if (!['win', 'linux'].includes(platform) || !['distribution', 'equicord'].includes(kind) ||
      !SHA.test(entry.sha256 || '') || !Number.isSafeInteger(entry.bytes) || entry.bytes < 1) throw fail('Invalid selected artifact.');
  const relative = kind === 'equicord' ? path.join('shared', entry.sha256 + '.asar') : path.join(platform, entry.sha256 + '.distro');
  const file = path.join(bundledRoot(), relative);
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== entry.bytes)
      throw fail('A bundled private runtime component failed verification.');
    const hash = crypto.createHash('sha256'); let size = 0;
    for await (const chunk of fs.createReadStream(file)) {
      size += chunk.length;
      if (size > entry.bytes) throw fail('A bundled private runtime component failed verification.');
      hash.update(chunk);
    }
    if (size !== entry.bytes || hash.digest('hex') !== entry.sha256) throw fail('A bundled private runtime component failed verification.');
    return file;
  } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
module.exports = { selected, validate, compare, decision, matches, stamp, writeStamp, inspectNativeScripts, inspectNativeFiles, continuationAllowed, diagnostic, bundledArtifact, bundledRoot, digest };
