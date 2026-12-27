'use strict';
let fs; try { fs = require('original-fs'); } catch { fs = require('node:fs'); }
const path = require('node:path');
const https = require('node:https');
const crypto = require('node:crypto');
const ENDPOINT = 'https://discord.com/api/updates/stable?platform=linux';
const SUCCESS_INTERVAL = 6 * 60 * 60 * 1000;
const FAILURE_INTERVAL = 15 * 60 * 1000;
const BUILD_INTERVAL = 60 * 60 * 1000;
const VERSION = /^\d{1,9}(?:\.\d{1,9}){1,3}$/;
const isVersion = value => typeof value === 'string' && VERSION.test(value);
const STATE = 'linux-update-state.json';
function compareVersions(a, b) {
  if (!isVersion(a) || !isVersion(b)) throw new Error('Invalid Linux client version');
  const left = a.split('.').map(Number), right = b.split('.').map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const delta = (left[i] || 0) - (right[i] || 0); if (delta) return Math.sign(delta);
  }
  return 0;
}
function retryAt(header, now) {
  if (typeof header !== 'string' || !header.trim()) return now + FAILURE_INTERVAL;
  const value = header.trim();
  const deadline = /^\d+(?:\.\d+)?$/.test(value) ? now + Number(value) * 1000 : Date.parse(value);
  return Number.isSafeInteger(Math.ceil(deadline)) ? Math.max(now + FAILURE_INTERVAL, Math.ceil(deadline)) : now + FAILURE_INTERVAL;
}

function fetchLatest({ get = https.get } = {}) {
  return new Promise((resolve, reject) => {
    let request, response, size = 0, parts = [], settled = false;
    const finish = (error, result) => {
      if (settled) return; settled = true; clearTimeout(timer);
      if (error) { response?.destroy(); request?.destroy(); reject(new Error('Linux version metadata unavailable')); }
      else resolve(result);
    };
    const timer = setTimeout(() => finish(new Error('timeout')), 15000);
    try {
      request = get(ENDPOINT, { headers: { 'user-agent': 'orb-farmer-linux' } }, res => {
        response = res;
        res.on('error', error => finish(error)); res.on('aborted', () => finish(new Error('aborted')));
        if (res.statusCode !== 200) { res.resume(); finish(null, { status: res.statusCode, retryAfter: res.headers['retry-after'] }); return; }
        res.on('data', chunk => { size += chunk.length; if (size > 8192) finish(new Error('oversized')); else parts.push(chunk); });
        res.on('end', () => {
          if (settled) return;
          try { const result = JSON.parse(Buffer.concat(parts).toString('utf8')); if (!isVersion(result.name)) throw new Error('shape'); finish(null, { status: 200, version: result.name }); }
          catch (error) { finish(error); }
        });
      });
      request.on('error', error => finish(error));
      request.setTimeout(10000, () => finish(new Error('idle')));
    } catch (error) { finish(error); }
  });
}
function create({ getLatest = fetchLatest, now = Date.now } = {}) {
  const flights = new Map();
  const initial = () => ({ format: 1, outcome: 'new', latestVersion: null, nextCheckAt: 0, buildRetryAt: 0 });
  function read(root) {
    try {
      const file = path.join(root, STATE), stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4096) return null;
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (data.format !== 1 || !['new', 'pending', 'ok', 'unavailable', 'rate-limited'].includes(data.outcome) ||
          (data.latestVersion !== null && !isVersion(data.latestVersion)) || (data.outcome === 'ok' && !isVersion(data.latestVersion)) ||
          ![data.nextCheckAt, data.buildRetryAt].every(n => Number.isSafeInteger(n) && n >= 0)) return null;
      return data;
    } catch (error) { return error.code === 'ENOENT' ? initial() : null; }
  }
  function write(root, state) {
    const stat = fs.lstatSync(root); if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Invalid Linux client root');
    const temp = path.join(root, '.linux-update-' + crypto.randomBytes(8).toString('hex'));
    try {
      fs.writeFileSync(temp, JSON.stringify(state) + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx', flush: true });
      fs.renameSync(temp, path.join(root, STATE));

      if (process.platform === 'linux') { const fd = fs.openSync(root, 'r'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } }
    } finally { try { fs.rmSync(temp, { force: true }); } catch { /* A complete state file is already authoritative. */ } }
  }
  async function checkOnce(root) {
    let state = read(root);
    if (!state) return { version: null, canBuild: false, reason: 'invalid-state' };
    if (state.nextCheckAt > now()) return { version: state.latestVersion, canBuild: state.outcome === 'ok', cached: true, nextCheckAt: state.nextCheckAt };

    state = { ...state, outcome: 'pending', nextCheckAt: now() + FAILURE_INTERVAL };
    try { write(root, state); } catch { return { version: null, canBuild: false, reason: 'state-unwritable' }; }
    let result;
    try { result = await getLatest(); } catch { result = { status: 0 }; }
    if (result.status === 200 && isVersion(result.version)) state = { ...state, outcome: 'ok', latestVersion: result.version, nextCheckAt: now() + SUCCESS_INTERVAL };
    else state = { ...state, outcome: result.status === 429 ? 'rate-limited' : 'unavailable', nextCheckAt: retryAt(result.retryAfter, now()) };
    try { write(root, state); } catch { return { version: null, canBuild: false, reason: 'state-unwritable' }; }
    return { version: state.latestVersion, canBuild: state.outcome === 'ok', cached: false, nextCheckAt: state.nextCheckAt };
  }
  function check(root) {
    root = path.resolve(root);
    if (!flights.has(root)) { const flight = checkOnce(root).finally(() => flights.delete(root)); flights.set(root, flight); }
    return flights.get(root);
  }
  function reserveBuild(root, targetVersion) {
    const state = read(root);
    if (!state || state.outcome !== 'ok' || state.latestVersion !== targetVersion || state.buildRetryAt > now()) return false;
    try { write(root, { ...state, buildRetryAt: now() + BUILD_INTERVAL }); return true; } catch { return false; }
  }
  function stale(root, installedVersion) {
    const state = read(root);
    const stale = !!(state?.latestVersion && compareVersions(state.latestVersion, installedVersion) > 0);
    return { stale, version: state?.latestVersion || null, reason: stale ? 'Đã có Discord Linux ' + state.latestVersion + '; bản riêng hiện tại là ' + installedVersion : null };
  }
  return { check, reserveBuild, stale };
}
module.exports = { create, compareVersions, retryAt, fetchLatest, ENDPOINT };
