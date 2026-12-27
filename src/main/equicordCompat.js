

let fs;
try { fs = require('original-fs'); } catch { fs = require('fs'); }
const path = require('path');
const crypto = require('crypto');
const vm = require('vm');
const { removeStagingDirectory } = require('./privateFiles');
const MARKER = 'orb-safe-http-v3';
const UPDATE_MARKER = 'orb-managed-equicord-updates-v1';

function patchedUpdater(source) {
  if (source.includes('/*' + UPDATE_MARKER + '*/')) return source;

  const pattern = /(\b[\w$]+\.ipcMain\.handle\("VencordApplyUpdate",)[\w$]+\([\w$]+\.applyUpdate\)(\))/g;
  const matches = [...source.matchAll(pattern)];
  if (matches.length !== 1) return null;
  return source.replace(pattern, '$1async()=>{/*' + UPDATE_MARKER + '*/return {ok:false,error:{message:"Equicord updates are managed by Nexus Utility. Restart Nexus Utility to update."}}}$2');
}

function safeHttpFromCache(cache) {
  const valid = value => {
    try { return value && typeof value === 'object' && ['get', 'post', 'put', 'patch', 'del'].every(key => typeof value[key] === 'function'); }
    catch { return false; }
  };
  for (const id of Object.keys(cache || {})) {
    try {
      const module = cache[id];
      if (!module || module.loaded === false || module.exports == null) continue;
      const value = module.exports;
      if (valid(value)) return value;
      if (typeof value !== 'object') continue;
      for (const key of Object.keys(value)) {
        try { if (valid(value[key])) return value[key]; } catch { /* Broken lazy export. */ }
      }
    } catch { /* Broken module. */ }
  }
  return null;
}

function patchedRenderer(source) {
  if (source.includes('/*' + MARKER + '*/')) return source;
  const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const replacement = (http, proxy, cache) => http + '=(()=>{let resolving=false;return ' + proxy + '(()=>{/*' + MARKER + '*/if(resolving)return null;resolving=true;try{return (' + safeHttpFromCache.toString() + ')(' + cache + ')}finally{resolving=false}},Infinity)})()';

  const legacyHelper = safeHttpFromCache.toString().replace('!module || module.loaded === false', '!module?.loaded');
  const helperPattern = text => escape(text.replace(/\r\n/g, '\n')).replace(/\n/g, '\\r?\\n');
  if (source.includes('/*orb-safe-http-v2*/')) {
    const pattern = '\\b([\\w$]+)=\\(\\(\\)=>\\{let resolving=false;return ([\\w$]+)\\(\\(\\)=>\\{/\\*orb-safe-http-v2\\*/if\\(resolving\\)return null;resolving=true;try\\{return \\(' + helperPattern(legacyHelper) + '\\)\\(([\\w$]+)\\)\\}finally\\{resolving=false\\}\\},Infinity\\)\\}\\)\\(\\)';
    const matches=[...source.matchAll(new RegExp(pattern,'g'))];
    if(matches.length!==1)return null;
    const [original,http,proxy,cache]=matches[0];
    if(!new RegExp('RestAPI:\\(\\)=>'+escape(http)+'\\b').test(source)||!new RegExp('cache:\\(\\)=>'+escape(cache)+'\\b').test(source))return null;
    return source.replace(original,replacement(http,proxy,cache));
  }

  if (source.includes('/*orb-safe-http-v1*/')) {
    const upgrades = [...source.matchAll(new RegExp('\\b([\\w$]+)=([\\w$]+)\\(\\(\\)=>\\{/\\*orb-safe-http-v1\\*/return \\((?:' + helperPattern(legacyHelper) + '|' + helperPattern(safeHttpFromCache.toString()) + ')\\)\\(([\\w$]+)\\)\\}\\)', 'g'))];
    if (upgrades.length !== 1) return null;
    const [original, http, proxy, cache] = upgrades[0];
    if (!new RegExp('RestAPI:\\(\\)=>'+escape(http)+'\\b').test(source) || !new RegExp('cache:\\(\\)=>'+escape(cache)+'\\b').test(source)) return null;
    return source.replace(original, replacement(http, proxy, cache));
  }
  const matches = [...source.matchAll(/\b([\w$]+)=([\w$]+)\(([\w$]+)=>typeof \3=="object"&&\3\.del&&\3\.put\)/g)];
  if (matches.length !== 1) return null;
  const [original, http, lazy] = matches[0];
  if (!new RegExp('RestAPI:\\(\\)=>'+escape(http)+'\\b').test(source)) return null;
  const helper = new RegExp('function '+escape(lazy)+'\\(([\\w$]+),[^)]*\\)\\{return ([\\w$]+)\\(\\(\\)=>([\\w$]+)\\(\\1\\)\\)\\}').exec(source);
  if (!helper) return null;
  const [, , proxy, finder] = helper;
  const start = source.indexOf(finder + '=');
  const cache = start < 0 ? null : /for\(let [\w$]+ in ([\w$]+)\)/.exec(source.slice(start, start + 1000))?.[1];
  if (!cache) return null;
  return source.replace(original, replacement(http, proxy, cache));
}

async function repairEquicordHttp(root, { onCleanupWarning = () => {} } = {}) {
  const asar = require('@electron/asar');
  const directory = path.resolve(root), file = path.join(directory, 'equicord.asar');
  if (!fs.existsSync(file)) return { changed: false, supported: false };
  const bytes = fs.readFileSync(file);
  const stage = fs.mkdtempSync(path.join(directory, '.http-compat-'));

  const input = path.join(stage, 'original.bin'), output = path.join(stage, 'patched.bin'), contents = path.join(stage, 'contents');
  try {
    fs.writeFileSync(input, bytes);
    const entries = asar.listPackage(input);
    for (const entry of entries) {
      const name = entry.replace(/\\/g, '/').replace(/^\//, '');
      if (!name || name.split('/').includes('..') || path.isAbsolute(name) || /^[a-z]:/i.test(name)) throw new Error('Unsupported private-client archive entry');
      const metadata = asar.statFile(input, path.normalize(name));
      if (metadata.link || metadata.unpacked) throw new Error('Unsupported private-client archive entry');
    }
    const source = asar.extractFile(input, 'renderer.js').toString('utf8');
    const repaired = patchedRenderer(source);
    const supported = repaired !== null;
    const fixed = supported ? repaired : source;
    const patcher = asar.extractFile(input, 'patcher.js').toString('utf8');
    const managed = patchedUpdater(patcher);
    if (managed === null) throw Object.assign(new Error('The private Equicord update handler is not recognized; the running client was kept unchanged'), { code: 'PRIVATE_CLIENT_EQ_RUNTIME' });
    if (fixed === source && managed === patcher) return { changed: false, supported };
    new vm.Script(fixed);
    new vm.Script(managed);
    asar.extractAll(input, contents);
    fs.writeFileSync(path.join(contents, 'renderer.js'), fixed);
    fs.writeFileSync(path.join(contents, 'patcher.js'), managed);
    const packing = await asar.createPackage(contents, output);

    await require('node:stream/promises').finished(packing);
    if (asar.extractFile(output, 'renderer.js').toString('utf8') !== fixed) throw new Error('Private-client HTTP repair verification failed');
    if (asar.extractFile(output, 'patcher.js').toString('utf8') !== managed) throw new Error('Private-client update isolation verification failed');
    for (const entry of entries) {
      const name = entry.replace(/\\/g, '/').replace(/^\//, '');
      const member = path.normalize(name);
      if (name === 'renderer.js' || name === 'patcher.js' || asar.statFile(input, member).files) continue;
      if (!asar.extractFile(input, member).equals(asar.extractFile(output, member))) throw new Error('Unexpected private-client file change');
    }
    const hash = crypto.createHash('sha256').update(bytes).digest('hex');
    const backup = path.join(directory, 'http-compat-backups', hash + '.asar');
    fs.mkdirSync(path.dirname(backup), { recursive: true });
    if (!fs.existsSync(backup)) fs.writeFileSync(backup, bytes);
    if (!fs.readFileSync(backup).equals(bytes) || !fs.readFileSync(file).equals(bytes)) throw new Error('Private-client archive changed during repair');

    fs.renameSync(output, file);
    return { changed: true, supported };
  } finally {
    asar.uncache(input); asar.uncache(output);
    if (!await removeStagingDirectory(fs, stage, directory, '.http-compat-')) {
      try { onCleanupWarning('Temporary compatibility files could not be removed.'); } catch { /* Diagnostic only. */ }
    }
  }
}

module.exports = { safeHttpFromCache, patchedRenderer, patchedUpdater, repairEquicordHttp };
