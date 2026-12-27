'use strict';

let fs; try { fs = require('original-fs'); } catch { fs = require('node:fs'); }
const path = require('node:path');
const https = require('node:https');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { pipeline } = require('node:stream/promises');
const { Readable } = require('node:stream');
const Runtime = require('./discordRuntime');
const pins = require('./discordDistributionPins.json');
const selectedInputs = require('./runtimeSelection.json');
const VERSION = /^\d{1,9}(?:\.\d{1,9}){2}$/;
const REQUIRED = ['discord_desktop_core', 'discord_erlpack', 'discord_spellcheck', 'discord_utils', 'discord_voice'];

const REVIEWED_OPTIONAL = {
  win: ['discord_clips', 'discord_cloudsync', 'discord_desktop_overlay', 'discord_dispatch',
    'discord_game_utils', 'discord_hook', 'discord_krisp', 'discord_media', 'discord_modules',
    'discord_ndi', 'discord_overlay2', 'discord_premap', 'discord_rpc', 'discord_sysimg', 'discord_zstd'],
  linux: ['discord_cloudsync', 'discord_dispatch', 'discord_game_utils', 'discord_krisp',
    'discord_modules', 'discord_ndi', 'discord_rpc', 'discord_sysimg', 'discord_zstd'],
};
const LIMIT = 1024 * 1024 * 1024;
function failure(code, message) { return Object.assign(new Error(message), { code }); }

const STORAGE_CODES = new Set(['ENOSPC', 'EDQUOT', 'EACCES', 'EPERM', 'EBUSY', 'EROFS', 'EIO', 'EMFILE', 'ENFILE']);
function storageFailure(error) {
  return STORAGE_CODES.has(error?.code)
    ? failure(error.code, 'Could not read or write private Discord files (' + error.code + ').')
    : null;
}
const TRANSIENT = new Set(['ENOTFOUND','EAI_AGAIN','ECONNRESET','ECONNREFUSED','ETIMEDOUT',
  'ERR_NAME_NOT_RESOLVED','ERR_DNS_TIMED_OUT','ERR_CONNECTION_TIMED_OUT','ERR_CONNECTION_RESET',
  'ERR_CONNECTION_CLOSED','ERR_CONNECTION_REFUSED','ERR_ADDRESS_UNREACHABLE','ERR_NETWORK_CHANGED','ERR_EMPTY_RESPONSE','ERR_TIMED_OUT']);
function networkFailure(error, deadlineExceeded = false) {
  const nativeCode = /^net::([A-Z0-9_]+)$/.exec(error?.message || '')?.[1];
  const code = error?.code || nativeCode;
  return Object.assign(failure('PRIVATE_DISTRIBUTION_NETWORK','Official Discord app download unavailable.'),
    { ...(TRANSIENT.has(code) ? { transportCode: code } : {}), ...(deadlineExceeded ? { deadlineExceeded: true } : {}) });
}
function alternateOfficialSource(entry) {

  const approved = Object.values(selectedInputs.platforms || {}).some(target => target.files?.some(file =>
    file.name === entry.name && file.url === entry.url && file.bytes === entry.bytes && file.sha256 === entry.sha256));
  return approved && entry.url.startsWith('https://stable.dl2.discordapp.net/distro/app/stable/')
    ? entry.url.replace('https://stable.dl2.discordapp.net/', 'https://dl.discordapp.net/') : null;
}
function canUseAlternate(error) {
  return !error.deadlineExceeded && (TRANSIENT.has(error.transportCode) || [404,410,408,500,502,503,504].includes(error.statusCode));
}
function compare(a, b) {
  if (!VERSION.test(a) || !VERSION.test(b)) throw failure('PRIVATE_DISTRIBUTION_MANIFEST', 'Invalid private Discord version.');
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  return Math.sign(x[0] - y[0] || x[1] - y[1] || x[2] - y[2]);
}
function endpoint(platform) {
  if (!['win', 'linux'].includes(platform)) throw failure('PRIVATE_DISTRIBUTION_PLATFORM', 'Unsupported private Discord platform.');
  return 'https://updates.discord.com/distributions/app/manifests/latest?channel=stable&platform=' + platform + '&arch=x64';
}
function reviewedModules(platform) {
  endpoint(platform);
  return [...REQUIRED, ...(platform === 'win' ? ['discord_notifications'] : []), ...REVIEWED_OPTIONAL[platform]];
}
function validate(input, platform) {
  endpoint(platform);
  const version = input?.version;
  const names = ['host', ...REQUIRED, ...(platform === 'win' ? ['discord_notifications'] : []),
    ...REVIEWED_OPTIONAL[platform].filter(name => Array.isArray(input?.files) && input.files.some(file => file?.name === name))];
  if (!VERSION.test(version || '') || !Array.isArray(input.files) || input.files.length !== names.length)
    throw failure('PRIVATE_DISTRIBUTION_MANIFEST', 'Discord app distribution metadata changed.');
  const files = names.map(name => {
    const all = input.files.filter(f => f?.name === name);
    const f = all[0];
    const prefix = 'https://stable.dl2.discordapp.net/distro/app/stable/' + platform + '/x64/' + version + '/';
    const suffix = name === 'host' ? 'full.distro' : name + '/\\d+/full\\.distro';
    const urlValid = name === 'host' ? f?.url === prefix + suffix : typeof f?.url === 'string' && f.url.startsWith(prefix) && new RegExp('^' + suffix + '$').test(f.url.slice(prefix.length));
    if (all.length !== 1 || !urlValid || !/^[a-f0-9]{64}$/.test(f.sha256 || '') || !Number.isSafeInteger(f.bytes) || f.bytes < 1 || f.bytes > LIMIT)
      throw failure('PRIVATE_DISTRIBUTION_MANIFEST', 'Discord app distribution metadata changed.');
    return { name, url: f.url, bytes: f.bytes, sha256: f.sha256 };
  });
  return { format: 1, family: 'app', platform, arch: 'x64', channel: 'stable', version, files };
}
function fromManifest(data, platform) {
  if (!Array.isArray(data?.full?.host_version) || data.full.host_version.length !== 3 || !data.full.host_version.every(n => Number.isInteger(n) && n >= 0 && n <= 999999999))
    throw failure('PRIVATE_DISTRIBUTION_MANIFEST', 'Discord app host version changed.');
  const version = Array.isArray(data?.full?.host_version) ? data.full.host_version.join('.') : '';
  const modules = REQUIRED.concat(platform === 'win' ? ['discord_notifications'] : []);
  if (!Array.isArray(data.required_modules) || data.required_modules.length !== modules.length || new Set(data.required_modules).size !== modules.length || modules.some(name => !data.required_modules.includes(name)))
    throw failure('PRIVATE_DISTRIBUTION_MANIFEST', 'Discord app required modules changed; a compatible recipe is required.');
  const rows = [['host', data?.full], ...modules.map(name => [name, data?.modules?.[name]?.full])];
  if (rows.some(([, f]) => !f || !Array.isArray(f.host_version) || f.host_version.join('.') !== version))
    throw failure('PRIVATE_DISTRIBUTION_MANIFEST', 'Discord app modules do not match the host.');
  return validate({ version, files: rows.map(([name, f]) => ({ name, url: f.url, bytes: f.package_size, sha256: f.package_sha256 })) }, platform);
}
function nativeNetworking() {
  try {
    const { app, net } = require('electron');
    return app && typeof net?.fetch === 'function' ? net : null;
  } catch { return null; }
}
async function chromiumResponse(url, native, timeout) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  let result;
  try {

    result = await native.fetch(url, { method: 'GET', redirect: 'error', credentials: 'omit',
      headers: { 'user-agent': 'orb-farmer-private-app' }, signal: controller.signal });
    if (result.status !== 200) {
      const error = failure(result.status === 429 ? 'PRIVATE_DISTRIBUTION_RATE_LIMIT' : 'PRIVATE_DISTRIBUTION_NETWORK', 'Official Discord app download returned HTTP ' + result.status + '.');
      error.retryAfter = result.headers.get('retry-after'); error.statusCode = result.status;
      throw error;
    }
    if (!result.body) throw failure('PRIVATE_DISTRIBUTION_NETWORK', 'Official Discord app download has no body.');
    const stream = Readable.from((async function* () {
      try { for await (const chunk of Readable.fromWeb(result.body)) yield chunk; }
      catch { throw failure('PRIVATE_DISTRIBUTION_NETWORK', 'Official Discord app download unavailable.'); }
    })(), { objectMode: false });
    stream.statusCode = result.status;
    stream.headers = Object.fromEntries(result.headers);
    stream.once('close', () => { clearTimeout(timer); controller.abort(); });
    stream.once('error', () => {});
    return stream;
  } catch (error) {
    const deadlineExceeded = controller.signal.aborted;
    clearTimeout(timer); controller.abort();
    try { await result?.body?.cancel(); } catch { /* Already errored or consumed. */ }
    if (['PRIVATE_DISTRIBUTION_NETWORK', 'PRIVATE_DISTRIBUTION_RATE_LIMIT'].includes(error.code)) throw error;
    throw networkFailure(error, deadlineExceeded);
  }
}
function response(url, { get, timeout = 30000 } = {}) {
  const native = !get && nativeNetworking();
  if (native) return chromiumResponse(url, native, timeout);
  get ||= https.get;
  return new Promise((resolve, reject) => {
    let req, res;
    const fail = (deadlineExceeded = false) => { const error = networkFailure({ code: 'ETIMEDOUT' }, deadlineExceeded); res?.destroy(error); req?.destroy(error); reject(error); };
    const timer = setTimeout(() => fail(true), timeout);
    try {
      req = get(url, { headers: { 'user-agent': 'orb-farmer-private-app' } }, incoming => {
        res = incoming;
        if (res.statusCode !== 200) {
          clearTimeout(timer); res.resume();
          const error = failure(res.statusCode === 429 ? 'PRIVATE_DISTRIBUTION_RATE_LIMIT' : 'PRIVATE_DISTRIBUTION_NETWORK', 'Official Discord app download returned HTTP ' + res.statusCode + '.');
          error.retryAfter = res.headers['retry-after']; error.statusCode = res.statusCode; reject(error); return;
        }

        res.once('close', () => clearTimeout(timer));
        res.once('error', () => {});
        resolve(res);
      });
      req.once('error', error => { clearTimeout(timer); reject(networkFailure(error)); });
      req.setTimeout(Math.min(30000,timeout), () => fail(false));
    } catch { clearTimeout(timer); reject(failure('PRIVATE_DISTRIBUTION_NETWORK', 'Official Discord app download unavailable.')); }
  });
}
async function latest(platform, options) {
  const res = await response(endpoint(platform), options);
  const chunks = []; let size = 0;
  try {
    for await (const chunk of res) { size += chunk.length; if (size > 2 * 1024 * 1024) throw new Error('size'); chunks.push(chunk); }
    return fromManifest(JSON.parse(Buffer.concat(chunks).toString('utf8')), platform);
  } catch { res.destroy(); throw failure('PRIVATE_DISTRIBUTION_MANIFEST', 'Discord app distribution metadata unavailable or changed.'); }
}
async function download(entry, destination, onProgress = () => {}, options) {
  const deadline = Date.now() + 5 * 60 * 1000;
  let res;
  try { res = await response(entry.url, { ...options, timeout: 5 * 60 * 1000 }); }
  catch (error) {
    const alternate = alternateOfficialSource(entry), remaining = deadline - Date.now();
    if (!alternate || !canUseAlternate(error) || remaining <= 0) throw error;

    res = await response(alternate, { ...options, timeout: remaining });
  }
  const hash = crypto.createHash('sha256'); let size = 0;
  const advertised = res.headers['content-length'];
  if (advertised !== undefined && String(advertised) !== String(entry.bytes)) { res.destroy(); throw failure('PRIVATE_DISTRIBUTION_INTEGRITY', 'Discord app download size mismatch.'); }
  let output, closed;
  try {
    output = fs.createWriteStream(destination, { flags: 'wx', mode: 0o600 });

    closed = new Promise(resolve => output.once('close', resolve));
    await pipeline(res, async function* (input) {
      for await (const chunk of input) {
        size += chunk.length;
        if (size > entry.bytes) throw failure('PRIVATE_DISTRIBUTION_INTEGRITY', 'Discord app download exceeded its verified size.');
        hash.update(chunk); onProgress(Math.floor(size * 100 / entry.bytes)); yield chunk;
      }
    }, output);
    if (size !== entry.bytes || hash.digest('hex') !== entry.sha256)
      throw failure('PRIVATE_DISTRIBUTION_INTEGRITY', 'Discord app download failed its SHA-256 verification.');
  } catch (error) { res.destroy(); throw error; }
  finally {
    if (output) { output.destroy(); await closed; }
  }
}
async function verified(file, entry, { optional = false } = {}) {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== entry.bytes) return false;
    const hash = crypto.createHash('sha256'); let size = 0;
    for await (const chunk of fs.createReadStream(file)) { size += chunk.length; if (size > entry.bytes) return false; hash.update(chunk); }
    return size === entry.bytes && hash.digest('hex') === entry.sha256;
  } catch (error) {

    const local = !optional && storageFailure(error);
    if (local) throw local;
    return false;
  }
}
function artifactCache(stage, directory, protect) {
  if (!directory) return null;

  const parent = path.dirname(path.resolve(stage)), logicalRoot = path.resolve(directory);
  if (path.basename(logicalRoot) !== '.distribution-cache' || path.dirname(logicalRoot) !== parent || !path.basename(stage).startsWith('.provision-'))
    throw failure('PRIVATE_DISTRIBUTION_CACHE', 'Invalid private distribution cache path.');
  try {
    fs.mkdirSync(logicalRoot, { mode: 0o700 });
  } catch (error) { if (error.code !== 'EEXIST') return null; }
  let root;
  try {
    if (!fs.lstatSync(logicalRoot).isDirectory() || fs.lstatSync(logicalRoot).isSymbolicLink()) return null;

    const canonicalParent = fs.realpathSync(parent);
    root = fs.realpathSync(logicalRoot);
    if (root !== path.join(canonicalParent, '.distribution-cache')) return null;
  } catch { return null; }
  return {
    async read(entry, destination) {
      const file = path.join(root, entry.sha256 + '.distro');
      if (!await verified(file, entry, { optional: true })) return false;
      try { fs.copyFileSync(file, destination, fs.constants.COPYFILE_EXCL); return true; }
      catch (error) {
        if (error.code === 'EEXIST') throw error;

        try { const stat = fs.lstatSync(destination); if (!stat.isFile() || stat.isSymbolicLink()) throw error; fs.unlinkSync(destination); }
        catch (cleanup) { if (cleanup.code !== 'ENOENT') throw error; }
        return false;
      }
    },
    save(entry, source) {
      let temp;
      try {
        const partials = fs.readdirSync(root).filter(name => /^\.part-[a-f0-9]{16}$/.test(name)).map(name => {
          const file = path.join(root, name), stat = fs.lstatSync(file);
          if (!stat.isFile() || stat.isSymbolicLink()) return null;
          if (Date.now() - stat.mtimeMs > 24 * 60 * 60 * 1000) { try { fs.unlinkSync(file); return null; } catch { /* count a locked partial against the budget */ } }
          return stat.size;
        }).filter(value => value !== null);
        const files = fs.readdirSync(root).filter(name => /^[a-f0-9]{64}\.distro$/.test(name)).map(name => {
          const file = path.join(root, name), stat = fs.lstatSync(file);
          return stat.isFile() && !stat.isSymbolicLink() ? { file, size: stat.size, time: stat.mtimeMs, hash: name.slice(0, 64) } : null;
        }).filter(Boolean).sort((a, b) => a.time - b.time);
        const file = path.join(root, entry.sha256 + '.distro');
        let total = files.reduce((n, f) => n + f.size, partials.reduce((n, size) => n + size, 0)), count = files.length + partials.length;
        for (const old of files) {
          if (old.hash === entry.sha256 || ((total + entry.bytes > 512 * 1024 * 1024 || count >= 32) && !protect.has(old.hash))) {
            try { fs.unlinkSync(old.file); total -= old.size; count--; } catch { /* a locked cache entry is not an app error */ }
          }
        }
        if (total + entry.bytes > 512 * 1024 * 1024 || count >= 32 || fs.existsSync(file)) return;
        temp = path.join(root, '.part-' + crypto.randomBytes(8).toString('hex'));
        fs.copyFileSync(source, temp, fs.constants.COPYFILE_EXCL); fs.renameSync(temp, file); temp = null;
      } catch { /* caching is optional; the verified private stage still works */ }
      finally { if (temp) try { fs.unlinkSync(temp); } catch { /* leave inert partial file */ } }
    }
  };
}

async function extract(file, destination, { maxExpanded = 2 * LIMIT, maxFile = LIMIT } = {}) {
  fs.mkdirSync(destination, { mode: 0o700 });
  const canonicalDestination = fs.realpathSync(destination);
  const source = fs.createReadStream(file), input = zlib.createBrotliDecompress();
  source.on('error', error => input.destroy(error)); source.pipe(input);
  const iterator = input[Symbol.asyncIterator](); let pending = Buffer.alloc(0), ended = false, expanded = 0;
  async function take(size) {
    while (pending.length < size && !ended) { const next = await iterator.next(); ended = !!next.done; if (!ended) pending = Buffer.concat([pending, next.value]); }
    if (pending.length < size) throw failure('PRIVATE_DISTRIBUTION_ARCHIVE', 'Truncated Discord app archive.');
    const out = pending.subarray(0, size); pending = pending.subarray(size); return out;
  }
  const number = bytes => { const str = bytes.toString('ascii').replace(/\0.*$/s, '').trim(); if (!str) return 0; if (!/^[0-7]+$/.test(str)) throw failure('PRIVATE_DISTRIBUTION_ARCHIVE', 'Unsupported Discord app archive number.'); return parseInt(str, 8); };
  const text = bytes => new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, bytes.indexOf(0) < 0 ? bytes.length : bytes.indexOf(0)));
  const paths = new Map(), links = []; let count = 0, metadata = false, files = 0;
  function remember(name, type) {
    const key = name.toLowerCase(); const old = paths.get(key);
    if (old && (old.name !== name || old.type !== 'dir' || type !== 'dir')) throw failure('PRIVATE_DISTRIBUTION_ARCHIVE', 'Conflicting Discord app archive paths.');
    paths.set(key, { name, type });
  }
  try {
    for (;;) {
      const header = await take(512);
      if (header.every(b => b === 0)) {
        if (!(await take(512)).every(b => b === 0)) throw new Error('invalid tar ending');
        let trailing = pending.length; if (pending.some(b => b !== 0)) throw new Error('trailing data');
        for await (const chunk of { [Symbol.asyncIterator]: () => iterator }) { trailing += chunk.length; if (trailing > 65536 || chunk.some(b => b !== 0)) throw new Error('trailing data'); }
        break;
      }
      if (++count > 10000) throw new Error('too many files');
      const checksum = number(header.subarray(148, 156)); let sum = 0;
      for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : header[i];
      if (checksum !== sum) throw new Error('header checksum');
      const rawName = text(header.subarray(0, 100)); const prefix = text(header.subarray(345, 500));
      const name = (prefix ? prefix + '/' : '') + rawName;
      const size = number(header.subarray(124, 136)), mode = number(header.subarray(100, 108)), type = header[156];
      expanded += size;
      if (!Number.isSafeInteger(size) || size > maxFile || expanded > maxExpanded || ![0, 48, 50, 53].includes(type)) throw new Error('unsupported entry');
      if (name === 'delta_manifest.json' && [0, 48].includes(type) && !metadata && size <= 4 * 1024 * 1024) {
        metadata = true; await take(size);
      } else {
        if (!name.startsWith('files/')) throw new Error('unexpected path');
        const relative = name.slice(6).replace(/\/$/, ''); const parts = relative.split('/');
        if (!relative || parts.some(p => !p || p === '.' || p === '..' || /[\x00-\x1f\\:<>"|?*]/.test(p) || /[. ]$/.test(p) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(p))) throw new Error('unsafe path');
        for (let i = 1; i < parts.length; i++) { const parent = parts.slice(0, i).join('/'); remember(parent, 'dir'); const full = path.join(destination, parent); if (!fs.existsSync(full)) fs.mkdirSync(full, { mode: 0o755 }); if (!fs.lstatSync(full).isDirectory() || fs.lstatSync(full).isSymbolicLink()) throw new Error('unsafe parent'); }
        remember(relative, type === 53 ? 'dir' : type === 50 ? 'link' : 'file');
        const target = path.join(destination, ...parts);
        if (type === 53) { if (size !== 0) throw new Error('directory contents'); if (!fs.existsSync(target)) fs.mkdirSync(target, { mode: 0o755 }); }
        else if (type === 50) {
          const link = text(header.subarray(157, 257));
          const resolved = path.resolve(path.dirname(target), link), within = path.relative(destination, resolved);
          if (size || !link || /[\x00-\x1f\\:]/.test(link) || link.startsWith('/') || path.isAbsolute(link) || !within || within === '..' || within.startsWith('..' + path.sep) || path.isAbsolute(within)) throw new Error('unsafe link');
          links.push({ target, link, resolved });
        } else {
          const handle = await fs.promises.open(target, 'wx', mode & 0o111 ? 0o755 : 0o644);
          try { let remaining = size; while (remaining) { const chunk = await take(Math.min(remaining, 65536)); let offset = 0; while (offset < chunk.length) { const { bytesWritten } = await handle.write(chunk, offset); if (!bytesWritten) throw failure('EIO', 'Short write.'); offset += bytesWritten; } remaining -= chunk.length; } }
          finally { await handle.close(); }
          files++;
        }
      }
      if (size % 512) await take(512 - size % 512);
    }
    if (!metadata || !files) throw new Error('empty package');

    for (const { resolved } of links) {
      const stat = fs.lstatSync(resolved);
      const expected = path.resolve(canonicalDestination, path.relative(destination, resolved));

      if (!stat.isFile() || stat.isSymbolicLink() || fs.realpathSync(resolved) !== expected) throw new Error('unsafe link target');
    }
    for (const { target, link } of links) fs.symlinkSync(link, target, 'file');
    return { files, expanded, links: links.length };
  } catch (error) {
    const local = storageFailure(error);
    if (local) throw Object.assign(local, { archiveReason: local.code });
    const result = failure('PRIVATE_DISTRIBUTION_ARCHIVE', 'Discord app archive is not a supported complete distribution.');
    result.archiveReason = /^[A-Z0-9_]{1,32}$/.test(error.code || '') ? error.code : 'layout';
    throw result;
  }
  finally { source.destroy(); input.destroy(); }
}
async function prepare(stage, { platform = process.platform === 'win32' ? 'win' : process.platform,
  minimumVersion = null, onStep = () => {}, getLatest = latest, getFile = download,
  verifyWindowsSignature, pinnedOnly = false, cacheRoot = null, selectedManifest = null, bundledArtifact = null } = {}) {
  const frozen = validate(pins[platform], platform);
  let selected = selectedManifest ? validate(selectedManifest, platform) : frozen, source = selectedManifest ? 'selected-runtime-set' : 'verified-pin';
  if (!selectedManifest && !pinnedOnly) {
    try { selected = validate(await getLatest(platform), platform); source = 'official-app-manifest'; }
    catch (error) { if (error.code === 'PRIVATE_DISTRIBUTION_RATE_LIMIT') throw error; onStep({ step: 'private-distribution-fallback', detail: 'Using the verified Electron distribution; the current app manifest is unavailable.' }); }
  }
  const work = fs.mkdtempSync(path.join(stage, '.distribution-'));
  const choices = [selected];
  if (!selectedManifest && selected.files.some((f, i) => f.sha256 !== frozen.files[i].sha256) && (!minimumVersion || compare(frozen.version, minimumVersion) >= 0)) choices.push(frozen);
  const cache = artifactCache(stage, cacheRoot, new Set(choices.flatMap(c => c.files.map(f => f.sha256))));
  let last;
  for (let attempt = 0; attempt < choices.length; attempt++) {
    const manifest = choices[attempt];
    if (minimumVersion && compare(manifest.version, minimumVersion) < 0) throw failure('PRIVATE_DISTRIBUTION_OLDER', 'No compatible Electron distribution meets the required version; the existing private client is kept.');
    const directory = path.join(work, 'attempt-' + attempt); fs.mkdirSync(directory);
    const appDir = path.join(directory, 'app-' + manifest.version);
    try {
      for (const entry of manifest.files) {
        const downloaded = path.join(directory, entry.name + '.distro');
        onStep({ step: 'download-private-distribution', percent: 0, detail: entry.name });
        const reused = await cache?.read(entry, downloaded);
        if (!reused) {
          const bundled = bundledArtifact ? await bundledArtifact(entry, platform) : null;
          if (bundled) fs.copyFileSync(bundled, downloaded);
          else await getFile(entry, downloaded, percent => onStep({ step: 'download-private-distribution', percent, detail: entry.name }));
        }

        onStep({ step: 'verify-private-distribution', detail: entry.name });
        if (!await verified(downloaded, entry)) throw failure('PRIVATE_DISTRIBUTION_INTEGRITY', 'Discord app download failed its SHA-256 verification.');
        if (!reused) cache?.save(entry, downloaded);
        onStep({ step: 'extract-private-distribution', detail: entry.name });
        await extract(downloaded, entry.name === 'host' ? appDir : path.join(appDir, 'local_modules', entry.name));
        if (entry.name === 'host') fs.mkdirSync(path.join(appDir, 'local_modules'));
      }
      onStep({ step: 'validate-private-distribution' });
      const info = JSON.parse(fs.readFileSync(path.join(appDir, 'resources', 'build_info.json'), 'utf8'));
      if (info.version !== manifest.version || info.releaseChannel !== 'stable') throw failure('PRIVATE_DISTRIBUTION_MANIFEST', 'Discord app metadata does not match the verified distribution.');
      Runtime.assertSupported(appDir, { modules: true });
      const exe = path.join(appDir, platform === 'win' ? 'Discord.exe' : 'Discord');
      if (platform === 'win') {
        if (typeof verifyWindowsSignature !== 'function') throw failure('PRIVATE_DISTRIBUTION_SIGNATURE', 'Windows Discord signature verification is required.');
        await verifyWindowsSignature(exe);
      } else { const header = Buffer.alloc(20), fd = fs.openSync(exe, 'r'); try { fs.readSync(fd, header); } finally { fs.closeSync(fd); }
        if (!header.subarray(0, 4).equals(Buffer.from([127,69,76,70])) || header[4] !== 2 || header[5] !== 1 || header.readUInt16LE(18) !== 62) throw failure('PRIVATE_DISTRIBUTION_PLATFORM', 'Discord app is not a Linux x86-64 executable.');
        fs.accessSync(exe, fs.constants.X_OK);
      }
      const provenance = { format: 1, family: 'electron', adapter: Runtime.SUPPORTED, platform, channel: 'stable', version: manifest.version, source: attempt ? 'verified-pin' : source, verifiedAt: new Date().toISOString(), artifacts: manifest.files.map(({ name, bytes, sha256 }) => ({ name, bytes, sha256 })) };
      fs.writeFileSync(path.join(appDir, 'orb-distribution.json'), JSON.stringify(provenance, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
      onStep({ step: 'private-client-runtime', detail: 'Verified private Electron runtime ' + manifest.version + ' (' + provenance.source + ').' });
      return { appDir, version: manifest.version, channel: 'stable', executable: path.basename(exe), provenance };
    } catch (error) {
      const local = storageFailure(error);
      if (local) throw local;
      last = error;
      if (!['PRIVATE_DISTRIBUTION_NETWORK', 'PRIVATE_DISTRIBUTION_INTEGRITY', 'PRIVATE_DISTRIBUTION_ARCHIVE', 'PRIVATE_DISTRIBUTION_MANIFEST', 'PRIVATE_CLIENT_RUNTIME_UNSUPPORTED', 'PRIVATE_DISTRIBUTION_SIGNATURE'].includes(error.code) || attempt + 1 === choices.length) throw error;
      onStep({ step: 'private-distribution-fallback', detail: 'The current distribution was not activated; trying the verified Electron distribution.' }); }
  }
  throw last;
}
module.exports = { endpoint, validate, fromManifest, latest, download, extract, prepare, compare, reviewedModules };
