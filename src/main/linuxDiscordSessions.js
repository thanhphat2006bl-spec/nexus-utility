'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const MAX_FILE = 32 * 1024 * 1024, MAX_BLOCK = 64 * 1024 * 1024, MAX_TOTAL = 128 * 1024 * 1024, MAX_ENTRIES = 100000;
const CHANNELS = [
  { dir: 'discordcanary', flatpak: 'com.discordapp.DiscordCanary', names: ['discordcanary', 'DiscordCanary', 'discord-canary'] },
  { dir: 'discordptb', flatpak: 'com.discordapp.DiscordPTB', names: ['discordptb', 'DiscordPTB', 'discord-ptb'] },
  { dir: 'discord', flatpak: 'com.discordapp.Discord', names: ['discord', 'Discord'] },
];
const TOKEN = /mfa\.[\w-]{84,}|[\w-]{24,}\.[\w-]{6,}\.[\w-]{27,}/g;

function profileRoots({ home = os.homedir(), env = process.env } = {}) {
  const config = env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : path.join(home, '.config');
  return CHANNELS.flatMap(c => [
    { root: path.join(config, c.dir), names: c.names },
    { root: path.join(home, '.var/app', c.flatpak, 'config', c.dir), names: c.names },
    ...(c.dir === 'discord' ? ['current', 'common'].map(revision => ({ root: path.join(home, 'snap/discord', revision, '.config/discord'), names: c.names })) : []),
  ]);
}

function varint(buf, position, limit = buf.length) {
  let value = 0, scale = 1, p = position;
  for (let i = 0; i < 8 && p < limit; i++, scale *= 128) {
    const b = buf[p++]; value += (b & 127) * scale;
    if (!Number.isSafeInteger(value)) break;
    if (!(b & 128)) return [value, p];
  }
  throw Error('Invalid LevelDB varint');
}
function unsnappy(buf) {
  const [size, begin] = varint(buf, 0);
  if (size > MAX_BLOCK) throw Error('Oversized LevelDB block');
  const out = Buffer.alloc(size); let p = begin, q = 0;
  while (p < buf.length) {
    const tag = buf[p++], type = tag & 3;
    let length, offset;
    if (!type) {
      length = (tag >>> 2) + 1;
      if (length > 60) {
        const n = length - 60;
        if (p + n > buf.length) throw Error('Truncated literal');
        length = buf.readUIntLE(p, n) + 1; p += n;
      }
      if (p + length > buf.length || q + length > size) throw Error('Invalid literal');
      buf.copy(out, q, p, p + length); p += length; q += length;
    } else {
      const n = type === 1 ? 1 : type === 2 ? 2 : 4;
      if (p + n > buf.length) throw Error('Truncated copy');
      offset = buf.readUIntLE(p, n); p += n;
      length = type === 1 ? ((tag >>> 2) & 7) + 4 : (tag >>> 2) + 1;
      if (type === 1) offset |= (tag >>> 5) << 8;
      if (!offset || offset > q || q + length > size) throw Error('Invalid copy');
      for (let i = 0; i < length; i++, q++) out[q] = out[q - offset];
    }
  }
  if (q !== size) throw Error('Truncated block');
  return out;
}
function block(buf, offset, size) {
  if (size > MAX_FILE || offset + size + 5 > buf.length) throw Error('Invalid block');
  const type = buf[offset + size];
  const data = type === 0 ? buf.subarray(offset, offset + size) : type === 1 ? unsnappy(buf.subarray(offset, offset + size)) : null;
  if (!data || data.length < 4) throw Error('Invalid block type');
  const end = data.length - 4 - data.readUInt32LE(data.length - 4) * 4;
  if (end < 0) throw Error('Invalid restarts');
  const entries = []; let p = 0, previous = Buffer.alloc(0);
  while (p < end) {
    const [shared, a] = varint(data, p, end), [length, b] = varint(data, a, end), [size, c] = varint(data, b, end);
    if (shared > previous.length || c + length + size > end || entries.length >= MAX_ENTRIES) throw Error('Invalid entry');
    const key = Buffer.concat([previous.subarray(0, shared), data.subarray(c, c + length)]);
    entries.push({ key, value: data.subarray(c + length, c + length + size) });
    previous = key; p = c + length + size;
  }
  return entries;
}
function parseTable(buf) {
  if (buf.length < 48 || buf.subarray(-8).toString('hex') !== '57fb808b247547db') throw Error('Invalid table footer');
  const footer = buf.subarray(-48); let p = 0; const handles = [];
  for (let i = 0; i < 4; i++) { const r = varint(footer, p, 40); handles.push(r[0]); p = r[1]; }
  const result = [];
  for (const entry of block(buf, handles[2], handles[3])) {
    const [offset, q] = varint(entry.value, 0), [size] = varint(entry.value, q);
    for (const e of block(buf, offset, size)) {
      if (e.key.length < 8 || result.length >= MAX_ENTRIES) throw Error('Invalid internal key');
      const internal = e.key.readBigUInt64LE(e.key.length - 8);
      result.push({ key: e.key.subarray(0, -8), value: e.value, seq: internal >> 8n, deleted: (internal & 255n) === 0n });
    }
  }
  return result;
}
function batch(data) {
  if (data.length < 12) throw Error('Invalid batch');
  const seq = data.readBigUInt64LE(0), count = data.readUInt32LE(8), result = []; let p = 12;
  if (count > MAX_ENTRIES) throw Error('Oversized batch');
  for (let i = 0; i < count; i++) {
    const type = data[p++]; if (type !== 0 && type !== 1) throw Error('Invalid record');
    const [length, q] = varint(data, p); p = q;
    if (p + length > data.length) throw Error('Truncated key');
    const key = data.subarray(p, p + length); p += length; let value = Buffer.alloc(0);
    if (type) {
      const [size, r] = varint(data, p); p = r;
      if (p + size > data.length) throw Error('Truncated value');
      value = data.subarray(p, p + size); p += size;
    }
    result.push({ key, value, seq: seq + BigInt(i), deleted: !type });
  }
  if (p !== data.length) throw Error('Trailing batch bytes');
  return result;
}
function parseWal(buf) {
  const result = []; let fragments = [], fragmentSize = 0;
  for (let start = 0; start < buf.length; start += 32768) {
    const end = Math.min(buf.length, start + 32768); let p = start;
    while (p + 7 <= end) {
      const size = buf.readUInt16LE(p + 4), type = buf[p + 6]; p += 7;
      if (!type && !size) break;
      if (p + size > end) break;
      const data = buf.subarray(p, p + size); p += size;
      if (type === 1) { fragments = []; fragmentSize = 0; result.push(...batch(data)); }
      else if (type >= 2 && type <= 4) {
        if (type === 2) { fragments = []; fragmentSize = 0; }
        else if (!fragments.length) continue;
        fragments.push(data); fragmentSize += size;
        if (fragmentSize > MAX_FILE) throw Error('Oversized fragmented batch');
        if (type === 4) { result.push(...batch(Buffer.concat(fragments))); fragments = []; fragmentSize = 0; }
      } else throw Error('Invalid WAL fragment');
      if (result.length > MAX_ENTRIES) throw Error('Oversized WAL');
    }
  }
  return result;
}
function domString(buf) {
  if (buf[0] === 0) return buf.subarray(1).toString('utf16le');
  if (buf[0] === 1) return buf.subarray(1).toString('latin1');
  return buf.toString('utf8');
}
function tokenKey(key) {
  const split = key.indexOf(0);
  return split > 0 && /^_https:\/\/(?:discord\.com|canary\.discord\.com|ptb\.discord\.com)$/.test(key.subarray(0, split).toString()) &&
    /^tokens?$/.test(domString(key.subarray(split + 1)));
}
function run(file, args) {
  return new Promise(resolve => execFile(file, args, { timeout: 1500, maxBuffer: 8192, windowsHide: true },
    (error, stdout) => resolve(error ? null : String(stdout || '').trim())));
}
async function passwords(names, execute = run) {
  const result = [];

  for (const name of names) {
    const key = await execute('secret-tool', ['lookup', 'application', name]);
    if (key && key.length <= 4096) result.push(key);
  }
  return result;
}
function decrypt(raw, password) {
  if (raw.length < 19 || (raw.length - 3) % 16) return null;
  try {
    const key = crypto.pbkdf2Sync(password, 'saltysalt', 1, 16, 'sha1');
    try { const decipher = crypto.createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, 32));
      return Buffer.concat([decipher.update(raw.subarray(3)), decipher.final()]).toString('utf8');
    } finally { key.fill(0); }
  } catch { return null; }
}
async function tokensFrom(entries, names, lookup = passwords) {
  const current = new Map();
  for (const e of entries) if (tokenKey(e.key)) {
    const key = e.key.toString('hex'), old = current.get(key);
    if (!old || e.seq >= old.seq) current.set(key, e);
  }
  const tokens = new Set(); let keys;
  for (const e of current.values()) if (!e.deleted && e.value.length <= 65536) {
    const value = domString(e.value);
    for (const m of value.matchAll(TOKEN)) if (m[0].length <= 500) tokens.add(m[0]);
    for (const m of value.matchAll(/dQw4w9WgXcQ:([A-Za-z0-9_+/=]{20,2048})/g)) {
      const raw = Buffer.from(m[1], 'base64'), version = raw.subarray(0, 3).toString();
      if (version !== 'v10' && version !== 'v11') continue;
      const candidates = version === 'v10' ? ['peanuts'] : (keys ||= await lookup(names));
      for (const password of candidates) {
        const clear = decrypt(raw, password);
        if (clear && new RegExp('^(?:' + TOKEN.source + ')$').test(clear) && clear.length <= 500) { tokens.add(clear); break; }
      }
    }
  }
  return [...tokens].slice(0, 32);
}
function safeDirectory(root, uid) {
  let part = path.resolve(root);
  while (true) {
    const stat = fs.lstatSync(part);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return false;
    if (part === root && uid !== undefined && stat.uid !== uid) return false;
    const parent = path.dirname(part); if (parent === part) return true; part = parent;
  }
}
async function scanTokens(options = {}) {
  const all = new Set(), uid = process.getuid?.(); let total = 0, filesRead = 0;
  for (const profile of profileRoots(options)) {
    const directory = path.join(profile.root, 'Local Storage/leveldb'); const entries = [];
    try {

      let location = directory;
      if (directory.includes(path.join('snap', 'discord', 'current') + path.sep)) {
        location = fs.realpathSync(directory);
        const base = path.join(options.home || os.homedir(), 'snap/discord') + path.sep;
        if (!location.startsWith(base)) continue;
      }
      if (!safeDirectory(location, uid)) continue;
      const files = fs.readdirSync(location).filter(f => /^\d+\.(?:ldb|sst|log)$/.test(f)).sort().reverse();
      for (const name of files) {
        if (filesRead >= 128 || total >= MAX_TOTAL || entries.length >= MAX_ENTRIES) break;
        let fd;
        try {
          fd = fs.openSync(path.join(location, name), fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
          const stat = fs.fstatSync(fd);
          if (!stat.isFile() || (uid !== undefined && stat.uid !== uid) || stat.size > MAX_FILE || total + stat.size > MAX_TOTAL) continue;
          filesRead++; total += stat.size;
          const data = Buffer.alloc(stat.size); let offset = 0;
          while (offset < data.length) { const n = fs.readSync(fd, data, offset, data.length - offset, offset); if (!n) break; offset += n; }
          if (offset !== data.length) continue;
          const parsed = name.endsWith('.log') ? parseWal(data) : parseTable(data);

          const relevant = parsed.filter(e => tokenKey(e.key));
          if (entries.length + relevant.length <= MAX_ENTRIES) entries.push(...relevant);
        } catch { /* A locked, changing or corrupt native file is not fatal. */ }
        finally { if (fd !== undefined) fs.closeSync(fd); }
      }
      for (const token of await tokensFrom(entries, profile.names, options.lookup)) { all.add(token); if (all.size >= 32) return [...all]; }
    } catch { /* No native installation, or profile not readable by this user. */ }
  }
  return [...all];
}
module.exports = { scanTokens, profileRoots, parseWal, parseTable, tokensFrom, passwords, decrypt };
