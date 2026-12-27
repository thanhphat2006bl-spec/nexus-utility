const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PUBLIC_KEY = 'MCowBQYDK2VwAyEAWnEhYlZQ7qLeyHIx3Zblp4MnUKZc1HVjKGmIs9uFCAQ=';

const NOTICE_URL = 'https://updates.orbfarmer.app/notices/current.json';

const LINUX_NOTICE_URL = 'https://updates.orbfarmer.app/notices/linux/current.json';
function noticeUrl(platform, modern = false) {
  if (modern) return 'https://updates.orbfarmer.app/notices/v2/' + (platform === 'linux' ? 'linux/' : '') + 'current.json';
  return platform === 'linux' ? LINUX_NOTICE_URL : NOTICE_URL;
}
const POLL_MS = 5 * 60 * 1000;
const MAX_BYTES = 64 * 1024;

function versionParts(value) {
  if (typeof value !== 'string' || value.length > 50 || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value)) return null;
  const parts = value.split('.').map(Number);
  return parts.every(Number.isSafeInteger) ? parts : null;
}
function compareNoticeVersions(a, b) {
  const left = versionParts(a), right = versionParts(b);
  if (!left || !right) return null;
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return left[i] < right[i] ? -1 : 1;
  return 0;
}

function verifyNoticeReceipt(receipt, publicKey = PUBLIC_KEY) {
  if (typeof receipt !== 'string' || receipt.length > MAX_BYTES) return null;
  const parts = receipt.split('.');
  if (parts.length !== 2 || !parts.every(part => /^[A-Za-z0-9_-]+$/.test(part))) return null;
  try {
    const [body, signature] = parts;
    const key = crypto.createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
    if (!crypto.verify(null, Buffer.from(body), key, Buffer.from(signature, 'base64url'))) return null;
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch { return null; }
}

function validPayload(payload, now = Date.now()) {
  if (!payload || payload.kind !== 'developer-notice' || ![1, 2].includes(payload.schema) ||
      !Number.isSafeInteger(payload.revision) || payload.revision <= 0 ||
      !Number.isSafeInteger(payload.issuedAt) || payload.issuedAt <= 0 || payload.issuedAt > now + 300000) return false;
  if (payload.platforms !== undefined && (!Array.isArray(payload.platforms) || !payload.platforms.length ||
      payload.platforms.length > 2 || new Set(payload.platforms).size !== payload.platforms.length ||
      payload.platforms.some(p => !['win32', 'linux'].includes(p)))) return false;
  if (payload.notice === null) return true;
  const notice = payload.notice;
  return !!notice && typeof notice.summary === 'string' && !!notice.summary.trim() && notice.summary.length <= 1000 &&
    typeof notice.message === 'string' && !!notice.message.trim() && notice.message.length <= 16000 &&
    (notice.publishedAt === undefined || (Number.isSafeInteger(notice.publishedAt) && notice.publishedAt > 0)) &&
    (notice.minVersion === undefined || versionParts(notice.minVersion) !== null) &&
    (notice.maxVersionExclusive === undefined || versionParts(notice.maxVersionExclusive) !== null) &&
    (!(notice.minVersion && notice.maxVersionExclusive) || compareNoticeVersions(notice.minVersion, notice.maxVersionExclusive) < 0) &&
    (notice.expiresAt === undefined || (Number.isSafeInteger(notice.expiresAt) && notice.expiresAt > (notice.publishedAt ?? payload.issuedAt)));
}

async function readBounded(response) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('notice-body');
  const chunks = []; let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) throw new Error('notice-size');
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } finally { await reader.cancel().catch(() => {}); }
}

class DeveloperNoticeClient {
  constructor(file, { request = fetch, verify = verifyNoticeReceipt, now = Date.now, platform = process.platform,
    appVersion = require('../../package.json').version } = {}) {
    this.file = file; this.request = request; this.verify = verify; this.now = now;
    this.platform = platform; this.appVersion = appVersion; this.url = noticeUrl(platform, true);
    this.visibilityTimer = null; this.running = false;
    this.payload = null; this.receipt = null; this.persistedReceipt = null; this.pending = null; this.timer = null;
    this.notify = () => {}; this.generation = 0;
    try {
      if (fs.statSync(file).size <= MAX_BYTES) this.accept(JSON.parse(fs.readFileSync(file, 'utf8')), false);
    } catch { /* Fresh install or invalid cache: no notice. */ }
  }

  getState() {

    if (this.payload?.schema === 1 && compareNoticeVersions(this.appVersion,'0.6.0') >= 0) return null;
    if (this.payload?.platforms && !this.payload.platforms.includes(this.platform)) return null;
    const notice = this.payload?.notice;
    if (!notice || (notice.publishedAt !== undefined && this.now() < notice.publishedAt) ||
        (notice.expiresAt !== undefined && this.now() >= notice.expiresAt)) return null;
    if ((notice.minVersion !== undefined || notice.maxVersionExclusive !== undefined) && !versionParts(this.appVersion)) return null;
    if (notice.minVersion && compareNoticeVersions(this.appVersion, notice.minVersion) < 0) return null;
    if (notice.maxVersionExclusive && compareNoticeVersions(this.appVersion, notice.maxVersionExclusive) >= 0) return null;
    return { summary: notice.summary, message: notice.message,
      ...(notice.publishedAt !== undefined ? {publishedAt:notice.publishedAt} : {}) };
  }

  armVisibility() {
    clearTimeout(this.visibilityTimer); this.visibilityTimer = null;
    if (!this.running) return;
    const now = this.now(), notice = this.payload?.notice;
    const next = [notice?.publishedAt, notice?.expiresAt].filter(at => Number.isSafeInteger(at) && at > now).sort((a,b) => a-b)[0];
    if (next === undefined) return;
    this.visibilityTimer = setTimeout(() => { this.notify(this.getState()); this.armVisibility(); }, Math.min(next - now, 2147483647));
    this.visibilityTimer.unref?.();
  }

  accept(envelope, persist = true) {
    const payload = this.verify(envelope?.receipt);
    if (!validPayload(payload, this.now())) return false;
    if (this.payload && (payload.revision < this.payload.revision ||
        (payload.revision === this.payload.revision && envelope.receipt !== this.receipt))) return false;
    const changed = envelope.receipt !== this.receipt;
    if (!changed && (!persist || this.persistedReceipt === envelope.receipt)) return true;
    if (persist && this.persistedReceipt !== envelope.receipt) {
      const temporary = this.file + '.' + crypto.randomUUID() + '.tmp';
      try {
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
        fs.writeFileSync(temporary, JSON.stringify({ receipt: envelope.receipt }), { flag: 'wx', mode: 0o600, flush: true });
        fs.renameSync(temporary, this.file);
        this.persistedReceipt = envelope.receipt;
      } catch {

      } finally {
        try { fs.unlinkSync(temporary); } catch { /* Only our own temporary file. */ }
      }
    } else if (!persist) {
      this.persistedReceipt = envelope.receipt;
    }
    this.payload = payload; this.receipt = envelope.receipt;
    if (changed) {
      this.notify(this.getState());
      this.armVisibility();
    }
    return true;
  }

  refresh() {
    return Promise.resolve();
  }

  start(notify) {
    this.stop(); this.running = true; this.notify = notify || (() => {});
    this.notify(null);
  }

  stop() { this.generation++; this.running = false; clearInterval(this.timer); clearTimeout(this.visibilityTimer); this.timer = null; this.visibilityTimer = null; }
}

module.exports = { DeveloperNoticeClient, validPayload, verifyNoticeReceipt, PUBLIC_KEY, NOTICE_URL, LINUX_NOTICE_URL, noticeUrl, POLL_MS, MAX_BYTES, compareNoticeVersions };
