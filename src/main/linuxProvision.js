'use strict';

let fs; try { fs = require('original-fs'); } catch { fs = require('node:fs'); }
const path = require('node:path');
const { execFile } = require('node:child_process');
const { repairEquicordHttp } = require('./equicordCompat');
const { removeStagingDirectory } = require('./privateFiles');
const LinuxUpdates = require('./linuxClientUpdates');
const { hasRunningPrivateClient } = require('./linuxProcess');
const MARKER = 'active-client.json';
const VERSION = /^\d+(?:\.\d+)*$/;
const run = (file, args, timeout = 60000) => new Promise((resolve, reject) => {
  execFile(file, args, { timeout, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {

    if (error) {
      const operation = file === 'tar' ? 'archive extraction' : 'native bootstrap';
      const code = error.killed ? 'timeout' : Number.isInteger(error.code) ? error.code : 'process';
      const argument = /unexpected argument|found argument.+(?:not expected|wasn't expected)|unrecognized option/i.test(String(stderr)) ? '; command arguments rejected' : '';
      reject(new Error('Linux Discord ' + operation + ' failed (' + code + argument + ')'));
    }
    else resolve(stdout);
  });
});
function isElf(launcher) { return Buffer.isBuffer(launcher) && launcher.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46])); }
function isLinuxX64Elf(launcher) {
  return isElf(launcher) && launcher.length >= 64 && launcher[4] === 2 && launcher[5] === 1 &&
    [2, 3].includes(launcher.readUInt16LE(16)) && launcher.readUInt16LE(18) === 62;
}
function bootstrapContract(launcher, help = '') {

  if (isElf(launcher)) {
    const text = typeof help === 'string' && help.length <= 65536 ? help.replace(/\r\n/g, '\n') : '';

    const usage = text.match(/^\s*updater_bootstrap \[FLAGS\] \[OPTIONS\] <root-path> <release-channel>( \[repository-url\])?\s*$/m);
    if (isLinuxX64Elf(launcher) && /^updater_bootstrap \d+\.\d+\.\d+\n/.test(text) &&
        usage &&
        /^\s*--no-gui[ \t]+[^\n]+$/m.test(text) &&
        /^\s*--distribution <distribution>[ \t]+Distribution to install \[default: app\]/m.test(text))
      return { option: '--no-gui', repositoryArgument: !!usage[1] };
    throw new Error('Discord Linux bootstrap options changed; compatible setup required.');
  }
  if (/\b(?:gui|zenity)=--no-gui\b/.test(launcher)) return { option: '--no-gui', repositoryArgument: true };
  if (/\b(?:gui|zenity)=--no-zenity\b/.test(launcher)) return { option: '--no-zenity', repositoryArgument: true };
  throw new Error('Discord Linux bootstrap options changed; compatible setup required.');
}
function bootstrapOption(launcher, help = '') { return bootstrapContract(launcher, help).option; }
function file(p) { try { return fs.statSync(p).isFile(); } catch { return false; } }
function directory(p) { try { return fs.lstatSync(p).isDirectory() && !fs.lstatSync(p).isSymbolicLink(); } catch { return false; } }
function candidate(root, version) {
  const appDir = path.join(root, 'app-' + version);
  return { exe: path.join(appDir, 'Discord'), appDir, version, channel: 'stable' };
}
function inspect(root, c) {
  if (!directory(c.appDir) || !file(c.exe)) return { ready: false, exe: null, reason: 'no client' };
  const resources = path.join(c.appDir, 'resources');
  if (!file(path.join(resources, '_app.asar')) || !file(path.join(resources, 'app.asar', 'index.js')) || !file(path.join(root, 'equicord.asar')))
    return { ready: false, ...c, reason: 'equicord missing' };
  const modules = path.join(c.appDir, 'local_modules');
  if (!file(path.join(modules, 'discord_desktop_core', 'index.js')) || !file(path.join(modules, 'discord_desktop_core', 'core.asar')))
    return { ready: false, ...c, reason: 'modules missing' };
  try {
    const info = JSON.parse(fs.readFileSync(path.join(resources, 'build_info.json'), 'utf8'));
    if (info.localModulesRoot !== modules || info.disableUpdater !== true || info.version !== c.version || info.releaseChannel !== 'stable')
      return { ready: false, ...c, reason: 'private module path or updater state invalid' };
    fs.accessSync(c.exe, fs.constants.X_OK);
  } catch { return { ready: false, ...c, reason: 'client metadata unreadable' }; }
  return { ready: true, ...c, reason: null };
}
function status(root) {
  try {
    const marker = JSON.parse(fs.readFileSync(path.join(root, MARKER), 'utf8'));
    if (marker.format !== 2 || marker.platform !== 'linux' || marker.arch !== process.arch || marker.channel !== 'stable' || !VERSION.test(marker.version || ''))
      return { ready: false, exe: null, reason: 'unsupported Linux client marker' };
    return inspect(root, candidate(root, marker.version));
  } catch { return { ready: false, exe: null, reason: 'no client' }; }
}
function create(shared, { execute = run, repair = repairEquicordHttp, updates = LinuxUpdates.create(), isClientRunning = hasRunningPrivateClient } = {}) {
  async function provision(root, onStep = () => {}, { minimumVersion = null } = {}) {
    if (process.arch !== 'x64') throw new Error('Nexus Utility cho Linux yêu cầu máy tính x86-64.');
    root = path.resolve(root);
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    if (!directory(root)) throw new Error('Thư mục gốc của ứng dụng riêng phải là một thư mục thật.');
    if (isClientRunning(root)) throw new Error('Một ứng dụng Discord riêng vẫn đang chạy. Hãy dừng tài khoản của nó trước khi dựng lại ứng dụng.');
    const stage = fs.mkdtempSync(path.join(root, '.provision-'));
    let keep = false;
    try {
      const archive = path.join(stage, 'discord.tar.gz');
      onStep({ step: 'download-discord', percent: 0 });
      await shared.download('https://discord.com/api/download?platform=linux&format=tar.gz', archive,
        percent => onStep({ step: 'download-discord', percent }));
      const unpacked = path.join(stage, 'download'); fs.mkdirSync(unpacked);
      await execute('tar', ['-xzf', archive, '--no-same-owner', '-C', unpacked]);
      const bootstrap = path.join(unpacked, 'Discord', 'updater_bootstrap');
      if (!file(bootstrap)) throw new Error('Discord Linux download changed; compatible bootstrapper required.');
      const launcher = path.join(unpacked, 'Discord', 'discord');
      if (!file(launcher)) throw new Error('Discord Linux download changed; official launcher required.');
      const launcherBytes = fs.readFileSync(launcher);
      const compiled = isElf(launcherBytes);
      if (compiled && !isLinuxX64Elf(launcherBytes)) throw new Error('Discord Linux bootstrap options changed; compatible setup required.');
      onStep({ step: 'extract-discord', percent: 0 });
      const help = compiled ? await execute(bootstrap, ['--help'], 15000) : '';
      const contract = bootstrapContract(launcherBytes, help);
      const native = path.join(stage, 'native');
      fs.mkdirSync(native);

      await execute(bootstrap, [contract.option, ...(compiled ? ['--distribution', 'app'] : []), native, 'stable',
        ...(contract.repositoryArgument ? ['https://updates.discord.com/'] : [])], 15 * 60 * 1000);
      const apps = fs.readdirSync(native).filter(n => /^app-\d+(?:\.\d+)*$/.test(n) && file(path.join(native, n, 'Discord')));
      if (apps.length !== 1) throw new Error('Discord Linux bootstrap returned an ambiguous client.');
      const appDir = path.join(native, apps[0]), version = apps[0].slice(4);
      const previous = status(root);
      if (previous.ready && LinuxUpdates.compareVersions(version, previous.version) < 0) throw new Error('Discord returned an older Linux client; the existing copy is kept.');
      if (minimumVersion && LinuxUpdates.compareVersions(version, minimumVersion) < 0) throw new Error('The Linux download has not reached the advertised Discord version; the existing copy is kept.');
      const info = JSON.parse(fs.readFileSync(path.join(appDir, 'resources', 'build_info.json'), 'utf8'));
      if (info.version !== version || info.releaseChannel !== 'stable') throw new Error('Discord Linux bootstrap metadata mismatch.');
      shared.installModules(appDir, path.join(appDir, 'modules'));
      shared.setLocalModulesRoot(appDir);
      shared.disableUpdater(appDir);
      shared.disableUpdaterBootstrap(appDir);
      await shared.fetchEquicord(stage, percent => onStep({ step: 'download-equicord', percent }), true);
      await repair(stage);

      const prepared = path.join(stage, apps[0]); fs.renameSync(appDir, prepared);
      shared.setLocalModulesRoot(prepared);
      shared.injectEquicord(path.join(prepared, 'resources'), path.join(stage, 'equicord.asar'));
      if (!inspect(stage, candidate(stage, version)).ready) throw new Error('Prepared Linux client did not pass validation.');
      if (isClientRunning(root)) throw new Error('A private Discord started during preparation. Stop its account before rebuilding the client.');
      const destination = path.join(root, apps[0]), old = path.join(stage, 'previous-client');
      const assets = ['equicord.asar', 'equicord.json', MARKER].map(name => ({ name,
        target: path.join(root, name), backup: path.join(stage, 'previous-' + name), existed: file(path.join(root, name)) }));
      for (const a of assets) if (a.existed) fs.copyFileSync(a.target, a.backup);
      let movedOld = false, movedNew = false;
      try {
        if (fs.existsSync(destination)) { if (!directory(destination)) throw new Error('Unsafe client destination'); fs.renameSync(destination, old); movedOld = true; }
        fs.renameSync(prepared, destination); movedNew = true;
        shared.setLocalModulesRoot(destination);
        for (const name of ['equicord.asar', 'equicord.json']) fs.copyFileSync(path.join(stage, name), path.join(root, name));
        const nextMarker = path.join(stage, 'next-marker.json');
        fs.writeFileSync(nextMarker, JSON.stringify({ format: 2, platform: 'linux', arch: process.arch, channel: 'stable', version }));
        const next = inspect(root, candidate(root, version));
        if (!next.ready) throw new Error('Linux private client activation validation failed.');
        fs.renameSync(nextMarker, path.join(root, MARKER));
        onStep({ step: 'done', percent: 100, exe: next.exe, version, channel: 'stable' });
        return { exe: next.exe, version, channel: 'stable' };
      } catch (error) {
        try {
          for (const a of assets) { if (a.existed) fs.copyFileSync(a.backup, a.target); else fs.rmSync(a.target, { force: true }); }
          if (movedNew) fs.rmSync(destination, { recursive: true, force: true });
          if (movedOld) fs.renameSync(old, destination);
        } catch { keep = true; throw new Error('Linux activation failed; recovery files retained in ' + path.basename(stage)); }
        throw error;
      }
    } finally {
      if (!keep && !await removeStagingDirectory(fs, stage, root, '.provision-')) onStep({ step: 'cleanup-pending', detail: 'Temporary Linux client files retained.' });
    }
  }
  async function refresh(root, onStep = () => {}) {
    const current = status(root);
    if (!current.ready) { await provision(root, onStep); return { client: true, equicord: true }; }
    if (isClientRunning(root)) {
      onStep({ step: 'client-maintenance-deferred', detail: 'Giữ nguyên ứng dụng Discord riêng đang chạy. Hãy dừng tài khoản và khởi động lại Nexus Utility để kiểm tra cập nhật ứng dụng.' });
      return { client: false, equicord: false, deferred: true };
    }
    const latest = await updates.check(root);
    if (latest.canBuild && LinuxUpdates.compareVersions(latest.version, current.version) > 0 && updates.reserveBuild(root, latest.version)) {
      onStep({ step: 'refresh-client', percent: 0, detail: 'Đã có Discord Linux ' + latest.version + '.' });
      await provision(root, onStep, { minimumVersion: latest.version });
      return { client: true, equicord: true };
    }
    shared.disableUpdater(current.appDir);
    shared.disableUpdaterBootstrap(current.appDir);
    let eq = { updated: false };
    try { eq = await shared.fetchEquicord(root, percent => onStep({ step: 'update-equicord', percent })); }
    catch { /* A complete private client remains usable while offline. */ }
    await repair(root);
    shared.injectEquicord(path.join(current.appDir, 'resources'), path.join(root, 'equicord.asar'));
    return { client: false, equicord: eq.updated };
  }
  return { provision, refresh, status, exePath: root => status(root).exe,
    findInstalledDiscord: () => { const hit = require('./linuxDiscordPaths').listCandidates()[0]; return hit ? { ...hit, channel: hit.releaseChannel } : null; },
    clientIsStale: root => { const current = status(root); return current.ready ? updates.stale(root, current.version) : { stale: false, reason: null }; } };
}
module.exports = { create, status, inspect, bootstrapOption };
