const fs = require('node:fs').promises;
const path = require('node:path');
const crypto = require('node:crypto');
const { buildReport, redact } = require('./supportReports');
const DAY = 86400000;
const digest = value => crypto.createHash('sha256').update(value).digest('hex');

class AutomaticErrorReports {
  constructor({ store, manager, upload, appVersion, file, production = true, now = Date.now,
    schedule = setTimeout, cancel = clearTimeout }) {
    Object.assign(this, { store, manager, upload, appVersion, file, production, now, schedule, cancel });
    this.closed = false; this.serial = Promise.resolve(); this.jobs = new Set(); this.tasks = new Set();
  }
  enabled() { return !this.closed && this.production && !!this.file && this.store.getSettings().automaticErrorReports === true; }
  capture(inst, detail, stage = 'setup') {
    if (!this.enabled()) return;
    const lifecycle = inst?.lifecycle;
    const task = Promise.resolve().then(async () => {
      if (!this.enabled() || (inst && (inst.lifecycle !== lifecycle || this.manager.instances.get(inst.id) !== inst))) return;
      const account = inst ? this.store.getAccount(inst.id) : { id: 'application', label: 'Application' };
      if (!account) return;
      const auth = inst ? this.store.getAuth?.(account) : null;
      const secrets = [auth?.token, auth?.password];
      const clean = redact(detail, secrets).slice(0, 1000);
      const code = stage === 'provision' ? 'provision-failed' : stage === 'private-client' ? 'client-exited'
        : /timed out|timeout|not responding/i.test(clean) ? 'renderer-timeout'
        : /equicord not loaded|questify not loaded/i.test(clean) ? 'component-not-loaded' : 'technical-error';
      const normalized = clean.replace(/\.(?:provision|http-compat)-[a-z0-9_-]+/gi, '.temporary-stage')
        .replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
      const accountKey = digest(account.id);
      const key = digest(JSON.stringify([accountKey, this.appVersion, stage, code, normalized]));
      const requestId = crypto.randomBytes(16).toString('hex');
      const snapshot = inst ? this.manager.getSnapshot(inst.id) : { status: 'error' };
      const body = buildReport({ account, snapshot: { ...snapshot, status: 'error' },
        entries: [...(inst?.log || this.manager.applicationLog || []).slice(-149), { t: this.now(), m: 'Automatic error report: ' + clean }],
        appVersion: this.appVersion, kind: 'log', requestId, secrets });
      body.origin = 'automatic'; body.incident = { stage, code };
      const version = /app-(\d+(?:\.\d+){1,4})(?:-(ptb|canary))?/i.exec(inst?.exe || '');
      if (version) body.client = { version: version[1], channel: version[2] || 'stable' };
      const job = { body, key, accountKey, at: this.now(), timer: null, controller: null,
        current: () => !inst || (inst.lifecycle === lifecycle && this.store.getAccount(inst.id) === account) };
      if (!await this.lock(() => this.reserve(job))) return;
      this.jobs.add(job);
      await this.deliver(job, 0);
    }).catch(() => { /* Reporting failure must never become another app error. */ });
    this.tasks.add(task); task.finally(() => this.tasks.delete(task));
    return task;
  }
  lock(fn) { const task = this.serial.then(fn); this.serial = task.catch(() => {}); return task; }
  async state() {
    let data;
    try { data = JSON.parse(await fs.readFile(this.file, 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return { events: [], retryAfter: 0 }; throw error; }
    if (!Array.isArray(data.events) || data.events.length > 100 || !Number.isSafeInteger(data.retryAfter) ||
      data.events.some(e => !Number.isSafeInteger(e.at) || e.at < 0 || !/^[a-f0-9]{64}$/.test(e.key) || !/^[a-f0-9]{64}$/.test(e.accountKey))) throw new Error('Invalid report quota state');
    data.events = data.events.filter(e => this.now() - e.at < DAY);
    return data;
  }
  async save(data) {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const temp = this.file + '.' + crypto.randomBytes(8).toString('hex') + '.tmp';
    const handle = await fs.open(temp, 'wx', 0o600);
    try { await handle.writeFile(JSON.stringify(data)); await handle.sync(); }
    finally { await handle.close(); }
    try { await fs.rename(temp, this.file); }
    finally { await fs.unlink(temp).catch(() => {}); }
  }
  async reserve(job) {
    if (!this.enabled() || !job.current()) return false;
    const data = await this.state();
    if (data.retryAfter > this.now() || data.events.length >= 3 ||
      data.events.some(e => e.key === job.key || (e.accountKey === job.accountKey && this.now() - e.at < 600000))) return false;
    data.events.push({ at: this.now(), key: job.key, accountKey: job.accountKey });
    await this.save(data);
    return this.enabled() && job.current();
  }
  async deliver(job, attempt) {
    if (!this.enabled() || !job.current() || this.now() - job.at > 900000) { this.jobs.delete(job); return; }
    const retryAfter = await this.lock(async () => (await this.state()).retryAfter);
    if (!this.enabled() || !job.current()) { this.jobs.delete(job); return; }
    if (retryAfter > this.now()) {
      if (retryAfter - job.at <= 900000) this.arm(job, attempt, retryAfter - this.now());
      else this.jobs.delete(job);
      return;
    }
    job.controller = new AbortController();
    let result;
    try { result = await this.upload(job.body, { signal: job.controller.signal }); }
    catch { result = { ok: false, status: 0 }; }
    job.controller = null;
    if (result?.retryAt > this.now()) await this.lock(async () => {
      const data = await this.state(); data.retryAfter = Math.max(data.retryAfter, result.retryAt); await this.save(data);
    });
    const delay = Math.max(60000, (result?.retryAt || 0) - this.now());
    const retryable = !result?.ok && (!result?.status || result.status === 429 || result.status >= 500);
    if (!attempt && retryable && this.enabled() && job.current() && this.now() + delay - job.at <= 900000) {
      this.arm(job, 1, delay);
    } else this.jobs.delete(job);
  }
  arm(job, attempt, delay) {
    job.timer = this.schedule(() => {
      job.timer = null;
      const task = this.deliver(job, attempt).catch(() => { this.jobs.delete(job); });
      this.tasks.add(task); task.finally(() => this.tasks.delete(task));
    }, delay);
    job.timer?.unref?.();
  }
  settingsChanged() { if (!this.enabled()) this.cancelPending(); }
  cancelPending() {
    for (const job of this.jobs) { if (job.timer) this.cancel(job.timer); job.controller?.abort(); }
    this.jobs.clear();
  }
  close() { this.closed = true; this.cancelPending(); }
  async idle() { while (this.tasks.size) await Promise.all([...this.tasks]); }
}
module.exports = { AutomaticErrorReports };
