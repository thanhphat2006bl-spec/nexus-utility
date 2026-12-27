const crypto = require('node:crypto');

function redact(value, secrets = []) {
  let text = String(value || '');
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length >= 8) text = text.split(secret).join('[redacted]');
  }
  return text
    .replace(/https?:\/\/[^\s<>"')]+/gi, raw => {
      try {
        const url = new URL(raw);
        if (['checkout.stripe.com', 'billing.stripe.com'].includes(url.hostname)) return url.origin + '/[redacted]';
        if (/\/api(?:\/v\d+)?\/webhooks\/\d+\//i.test(url.pathname)) return url.origin + '/api/webhooks/[redacted]';
        return url.origin + url.pathname;
      } catch { return '[url]'; }
    })
    .replace(/(\b(?:proxy-authorization|authorization)\b["']?\s*[:=]\s*["']?)(?:Basic|Bearer|Bot)\s+[^\s,"';}]+/gi, '$1[redacted]')
    .replace(/(\b(?:set-cookie|cookie|password|client_secret|api[_-]?key)\b["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*')/gi, '$1[redacted]')
    .replace(/(\b(?:set-cookie|cookie)\b["']?\s*[:=]\s*)(?!\[redacted\])[^\r\n]+/gi, '$1[redacted]')
    .replace(/\b[A-Z]:[\\/]Users[\\/][^\\/\r\n]+/gi, '%USERPROFILE%')
    .replace(/(^|[\s"'`(=])\/(?:home\/[^/\r\n]+|root)(?=\/)/g, '$1%USERPROFILE%')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[email]')
    .replace(/\b(?:mfa\.[\w-]{20,}|[\w-]{20,}\.[\w-]{6}\.[\w-]{20,}|(?:sk|rk)_(?:live|test)_[\w]+|[\w]+_secret_[\w]+)\b/g, '[redacted]')
    .replace(/(\b(?:authorization|token|password|cookie|client_secret|api[_-]?key)\b["']?\s*[:=]\s*["']?)(?:Bearer\s+)?[^\s,"';}]+/gi, '$1[redacted]')
    .replace(/\bOF[\s-]*LIC(?:[\s-]*[a-f\d]){32}\b/gi, '[localAccess code]')
    .replace(/\bBearer\s+[^\s,"';}]+/gi, 'Bearer [redacted]');
}

function buildReport({ account, snapshot, entries, appVersion, kind, message, requestId, secrets }) {
  if (!account || !['log', 'message'].includes(kind)) throw new Error('Hãy chọn một tài khoản khả dụng.');
  if (!/^[a-f0-9]{25,64}$/.test(requestId || '')) throw new Error('Mã tham chiếu hỗ trợ không hợp lệ.');
  if (kind === 'message' && (typeof message !== 'string' || !message.trim() || message.length > 120)) throw new Error('Hãy nhập tin nhắn tối đa 120 ký tự.');
  const log = (Array.isArray(entries) ? entries : []).slice(-300).map(line => ({
    t: Number.isSafeInteger(line?.t) && line.t >= 0 ? line.t : 0,
    m: boundedLogText(redact(line?.m, secrets)),
  }));
  if (kind === 'log' && !log.length) throw new Error('Chưa có nhật ký hoạt động nào để gửi.');
  const id = String(snapshot?.user?.id || account.discordId || '');
  return {
    requestId, kind, discordId: /^\d{17,20}$/.test(id) ? id : null,

    accountName: redact(snapshot?.user?.username || account.label, secrets).slice(0, 64),
    appVersion: String(appVersion || '').slice(0, 32), platform: process.platform,
    status: String(snapshot?.status || 'not-started').slice(0, 64),
    message: kind === 'message' ? redact(message.trim(), secrets) : null,
    log,
  };
}

function boundedLogText(text) {

  let low = 0, high = Math.min(text.length, 320);
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (Buffer.byteLength(JSON.stringify(text.slice(0, mid))) <= 320) low = mid;
    else high = mid - 1;
  }
  let result = text.slice(0, low);
  if (/[\uD800-\uDBFF]$/.test(result)) result = result.slice(0, -1);
  return result;
}

function provisionDiagnostic(message) {
  const text = String(message || '');
  if (/private Discord read permissions/i.test(text)) return 'private-read-access';
  if (/ENOTEMPTY/i.test(text)) return 'temporary-cleanup-failed';
  if (/ENOENT/i.test(text)) return 'client-file-missing';
  if (/EPERM|EACCES|EBUSY|permission denied/i.test(text)) return 'client-files-locked-or-inaccessible';
  if (/certificate|ERR_CERT_|ERR_SSL_/i.test(text)) return 'secure-download-failed';
  const http = /\bHTTP\s+([1-5]\d{2})\b/i.exec(text);
  if (http) return 'download-http-' + http[1];
  if (/ECONN|ETIMEDOUT|timed out|timeout|aborted/i.test(text)) return 'download-connection-failed';
  if (/updater.*guard|bootstrap guard/i.test(text)) return 'updater-recipe-incompatible';
  if (/Discord(?:PTB|Canary)?\.exe missing/i.test(text)) return 'client-executable-missing';
  if (/modules/i.test(text)) return 'native-modules-unavailable';
  if (/asar|archive|zip|unpack/i.test(text)) return 'client-archive-invalid';
  return 'private-client-preparation-failed';
}

class SupportReports {
  constructor({ store, manager, appVersion, upload, now = Date.now }) {
    Object.assign(this, { store, manager, appVersion, upload, now });
    this.pending = new Map();
    this.sent = new Map();
    this.lastLog = new Map();
  }
  copyText(accountId, version = this.appVersion) {
    const account = this.store.getAccount(accountId);
    const entries = account && this.manager.instances.get(accountId)?.log;
    if (!entries?.length) return null;
    const auth = this.store.getAuth?.(account);
    const secrets = [auth?.token, auth?.password];
    const lines = entries.map(({ t, m }) => new Date(t).toISOString() + " " + redact(m, secrets));
    return ["Nexus Utility " + version + " (" + process.platform + ")", ...lines].join("\n");
  }

  async send(accountId, kind = 'log', message = null, requestId = crypto.randomBytes(16).toString('hex')) {
    const account = this.store.getAccount(accountId);
    let body;
    try {
      const auth = account && this.store.getAuth?.(account);
      body = buildReport({ account, snapshot: this.manager.getSnapshot(accountId),
        entries: this.manager.instances.get(accountId)?.log, appVersion: this.appVersion,
        kind, message, requestId, secrets: [auth?.token, auth?.password] });
    } catch (err) { return { ok: false, error: err.message }; }
    const key = JSON.stringify([accountId, requestId, kind, body.discordId, body.message]);
    for (const [savedKey, result] of this.sent) if (result.expiresAt <= this.now()) this.sent.delete(savedKey);
    const saved = this.sent.get(key);
    if (saved) return saved;
    if (this.pending.has(key)) return this.pending.get(key);
    if (kind === 'log' && this.lastLog.has(accountId) && this.now() - this.lastLog.get(accountId) < 30000) return { ok: false, error: 'Vui lòng đợi 30 giây trước khi gửi nhật ký khác.' };

    const task = Promise.resolve().then(async () => {
      try {
        const result = await this.upload(body);
        if (!result?.ok) return { ok: false, error: result?.error || 'Không thể tải lên hệ thống hỗ trợ. Vui lòng thử lại sau.' };
        this.sent.set(key, result);
        if (kind === 'log') this.lastLog.set(accountId, this.now());
        return result;
      } catch { return { ok: false, error: 'Không thể kết nối tới bộ phận hỗ trợ. Nhật ký của bạn vẫn có sẵn trong ứng dụng.' }; }
      finally { this.pending.delete(key); }
    });
    this.pending.set(key, task);
    return task;
  }
}

module.exports = { redact, buildReport, SupportReports, provisionDiagnostic };
