const fs = require("fs");
const path = require("path");

const CANDIDATES = [
  ["DiscordCanary", "DiscordCanary.exe"],
  ["DiscordPTB", "DiscordPTB.exe"],
  ["Discord", "Discord.exe"],
];

function listCandidates() {
  if (process.platform === 'linux') return require('./linuxDiscordPaths').listCandidates();
  const found = [];
  const local = process.env.LOCALAPPDATA || "";
  for (const [dir, exe] of CANDIDATES) {
    const base = path.join(local, dir);
    if (!fs.existsSync(base)) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(base);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!/^app-\d/.test(entry)) continue;
      const full = path.join(base, entry, exe);
      if (fs.existsSync(full)) {
        found.push({ channel: dir, version: entry, exe: full });
      }
    }
  }
  const num = v => parseInt(String(v).split(".").pop() || "0", 10);
  found.sort((a, b) => {
    const va = num(a.version);
    const vb = num(b.version);
    if (va !== vb) return vb - va;
    return b.version.localeCompare(a.version);
  });
  return found;
}

const PREFERENCE = ["DiscordCanary", "DiscordPTB", "Discord"];

let privateRoot = null;
let privateRequired = false, privateFailure = null;

function setPrivateRoot(root, { required = false, error = null } = {}) {
  privateRoot = root || null;
  privateRequired = required;
  privateFailure = error;
}

function privateClient() {
  if (!privateRoot) return null;
  if (privateFailure) return null;
  const { status } = require("./provision");
  const state = status(privateRoot);
  return state.ready ? state : null;
}

function resolveDiscord(_override) {
  const mine = privateClient();
  if (mine) {
    return { exe: mine.exe, channel: "private", sourceChannel: mine.channel, version: mine.version, preferred: true };
  }

  if (privateRequired) return null;
  const found = listCandidates();
  for (const channel of PREFERENCE) {
    const hit = found.find(c => c.channel === channel);
    if (hit) {
      return {
        exe: hit.exe,
        channel: hit.channel,
        version: hit.version,
        preferred: channel === PREFERENCE[0],
      };
    }
  }
  if (found.length) {
    return { exe: found[0].exe, channel: found[0].channel, version: found[0].version, preferred: false };
  }
  return null;
}

function findDiscordExe(override) {
  const resolved = resolveDiscord(override);
  return resolved ? resolved.exe : null;
}

function privateClientFailure() {
  return privateRequired ? (privateFailure || 'Ứng dụng Discord riêng chưa sẵn sàng. Hãy khởi động lại Nexus Utility để thử chuẩn bị lại.') : null;
}

module.exports = { listCandidates, findDiscordExe, resolveDiscord, PREFERENCE, setPrivateRoot, privateClientFailure };
