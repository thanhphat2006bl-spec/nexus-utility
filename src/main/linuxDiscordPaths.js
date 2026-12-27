'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const CHANNELS = [
  { channel: 'DiscordCanary', binary: 'DiscordCanary', release: 'canary', dir: 'discord-canary' },
  { channel: 'DiscordPTB', binary: 'DiscordPTB', release: 'ptb', dir: 'discord-ptb' },
  { channel: 'Discord', binary: 'Discord', release: 'stable', dir: 'discord' },
];

function listCandidates({ home = os.homedir(), prefixes = ['/usr/share', '/usr/lib', '/opt', path.join(home, '.local/share'), path.join(home, '.local/opt')] } = {}) {
  const found = [], seen = new Set();
  for (const c of CHANNELS) for (const prefix of prefixes) for (const dir of [c.dir, c.binary]) {
    const base = path.join(prefix, dir), dirs = [base];
    try { dirs.push(...fs.readdirSync(base).filter(n => /^app-\d+(?:\.\d+)*$/.test(n)).slice(0, 32).map(n => path.join(base, n))); } catch {}
    for (const appDir of dirs) try {
      const exe = fs.realpathSync(path.join(appDir, c.binary));
      const stat = fs.statSync(exe); if (!stat.isFile()) continue;
      fs.accessSync(exe, fs.constants.X_OK);
      const metadata = path.join(appDir, 'resources/build_info.json');
      if (fs.statSync(metadata).size > 65536) continue;
      const info = JSON.parse(fs.readFileSync(metadata, 'utf8'));
      const identity = stat.dev + ':' + stat.ino;
      if (info.releaseChannel !== c.release || !/^\d+(?:\.\d+){1,4}$/.test(info.version || '') || seen.has(identity)) continue;
      seen.add(identity); found.push({ channel: c.channel, version: info.version, exe, appDir, releaseChannel: c.release });
    } catch { /* Launcher-only, partial or inaccessible installation. */ }
  }
  return found.sort((a, b) => CHANNELS.findIndex(c => c.channel === a.channel) - CHANNELS.findIndex(c => c.channel === b.channel) ||
    b.version.localeCompare(a.version, 'en', { numeric: true }));
}
module.exports = { listCandidates };
