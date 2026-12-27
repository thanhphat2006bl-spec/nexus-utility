'use strict';

let fs; try { fs = require('original-fs'); } catch { fs = require('node:fs'); }
const path = require('node:path');
const asar = require('@electron/asar');
const SUPPORTED = 'electron-questify';
function unsupported(reason) {
  return Object.assign(new Error('This Discord runtime is not compatible with Nexus Utility (' + reason + '). No replacement was activated.'),
    { code: 'PRIVATE_CLIENT_RUNTIME_UNSUPPORTED', runtimeReason: reason });
}
function inspect(appDir, { modules = false } = {}) {
  const resources = path.join(appDir, 'resources');
  const original = path.join(resources, '_app.asar');
  const archive = fs.existsSync(original) ? original : path.join(resources, 'app.asar');
  try {
    if (!fs.statSync(archive).isFile()) return { supported: false, family: 'unknown', reason: 'electron-archive-missing' };
    asar.uncache(archive);
    const pkg = JSON.parse(asar.extractFile(archive, 'package.json').toString('utf8'));
    if (pkg.name !== 'discord' || typeof pkg.main !== 'string' || !/^[\w./-]+\.js$/.test(pkg.main) || pkg.main.split('/').includes('..'))
      return { supported: false, family: 'unknown', reason: 'electron-entry-changed' };
    const main = asar.extractFile(archive, pkg.main);
    if (main.length > 32 * 1024 * 1024 || !/require\(["']electron["']\)/.test(main.toString('utf8')))
      return { supported: false, family: 'unknown', reason: 'electron-api-missing' };
    if (modules) {
      const core = path.join(appDir, 'local_modules', 'discord_desktop_core', 'core.asar');
      if (!fs.statSync(core).isFile() || !/require\(["']electron["']\)/.test(fs.readFileSync(core).toString('utf8')))
        return { supported: false, family: 'electron', reason: 'desktop-core-api-changed' };
    }
    return { supported: true, family: 'electron', adapter: SUPPORTED, reason: null };
  } catch { return { supported: false, family: 'unknown', reason: 'electron-archive-unreadable' }; }
  finally { asar.uncache(archive); }
}
function assertSupported(appDir, options) {
  const result = inspect(appDir, options);
  if (!result.supported) throw unsupported(result.reason);
  return result;
}
module.exports = { SUPPORTED, inspect, assertSupported, unsupported };
