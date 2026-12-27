const fs = require("fs");
const path = require("path");

const READ_RETRY_INTERVAL = 20_000;
const READ_ERRORS = new Map([
  ['EACCES', 'không có quyền truy cập'], ['EPERM', 'không có quyền truy cập'],
  ['EBUSY', 'tệp đang bận'], ['ENOENT', 'thiếu tệp'], ['EISDIR', 'đường dẫn tệp là thư mục'],
  ['MISSING_RECOVERY', 'thiếu bản sao khôi phục đã lưu'],
  ['LEGACY_HISTORY_CHANGED', 'lịch sử đã bị thay đổi bên ngoài phiên bản này'],
]);

function readHistory(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }

  const data = JSON.parse(text);
  if (data?.version !== 1 || !Array.isArray(data.entries)) throw new Error('Invalid retry history');
  if (data.checkpoint !== undefined && !['primary', 'pending', 'active'].includes(data.checkpoint)) throw new Error('Invalid checkpoint');
  const deadlines = data.enrollments === undefined ? [] : data.enrollments;
  if (!Array.isArray(deadlines)) throw new Error('Invalid enrollment history');
  const entries = Object.create(null), enrollments = Object.create(null);
  for (const [key, entry] of data.entries) {
    if (typeof key !== 'string' || !entry || !Number.isInteger(entry.attempts) || entry.attempts < 0 ||
        !Number.isFinite(entry.progress) || (entry.lastAttemptAt !== undefined && (!Number.isFinite(entry.lastAttemptAt) || entry.lastAttemptAt < 0)) ||
        (entry.enrolledAt !== undefined && (!Number.isFinite(entry.enrolledAt) || entry.enrolledAt <= 0))) throw new Error('Invalid retry history');
    entries[key] = entry;
  }
  for (const [account, until] of deadlines) {
    if (typeof account !== 'string' || !Number.isFinite(until) || until < 0) throw new Error('Invalid enrollment history');
    enrollments[account] = until;
  }
  return { data, entries, enrollments };
}

function writeHistory(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(data), { flush: true });
  fs.renameSync(file + '.tmp', file);
}

class QuestRetryBudget {
  constructor(file = null, now = () => Date.now(), options = {}) {
    this.now = now;
    this.file = file;
    this.maxEnrollmentIntervalMs = Number.isFinite(options?.maxEnrollmentIntervalMs) && options.maxEnrollmentIntervalMs > 0
      ? options.maxEnrollmentIntervalMs
      : null;
    this.entries = Object.create(null);
    this.enrollments = Object.create(null);
    this.readFailed = false;
    this.readError = null;
    this.nextReadAt = 0;
    this.recoveryActive = false;
    if (file) this.loadHistory(true);
  }
  get recoveryFile() { return this.file + '.recovery'; }

  initializeRecovery(data) {
    writeHistory(this.recoveryFile, { ...data, checkpoint: 'pending' });
    this.activateRecovery(data);
  }

  activateRecovery(data) {

    writeHistory(this.file, { ...data, checkpoint: 'primary' });
    writeHistory(this.recoveryFile, { ...data, checkpoint: 'active' });
    this.recoveryActive = true;
  }

  loadHistory(allowMissing) {
    try {
      const recovery = readHistory(this.recoveryFile);
      let primary = null;
      if (recovery?.data.checkpoint === 'active') {

        try { primary = readHistory(this.file); } catch { /* Recover from the checkpoint. */ }
        if (primary && primary.data.checkpoint !== 'primary') throw Object.assign(new Error('Legacy history changed'), { code: 'LEGACY_HISTORY_CHANGED' });
        this.recoveryActive = true;
      } else {
        primary = readHistory(this.file);
        if (recovery) {
          if (recovery.data.checkpoint !== 'pending') throw new Error('Invalid recovery history');
          if (primary && (JSON.stringify(primary.entries) !== JSON.stringify(recovery.entries) ||
              JSON.stringify(primary.enrollments) !== JSON.stringify(recovery.enrollments))) {
            throw new Error('Incomplete recovery migration');
          }
          this.activateRecovery(recovery.data);
        } else if (primary?.data.checkpoint) {
          throw Object.assign(new Error('Missing recovery history'), { code: 'MISSING_RECOVERY' });
        } else if (primary) {
          this.initializeRecovery(primary.data);
        }
      }
      const history = recovery || primary;
      if (!history && !allowMissing) throw Object.assign(new Error('Missing retry history'), { code: 'ENOENT' });
      if (history) {
        this.entries = history.entries;
        this.enrollments = history.enrollments;
      }
      this.readFailed = false;
      this.readError = null;
      this.nextReadAt = 0;
    } catch (error) {
      this.readFailed = true;
      this.readError = error.code ? READ_ERRORS.get(error.code) || 'lỗi đọc tệp' : 'tệp không hợp lệ';
      this.nextReadAt = this.now() + READ_RETRY_INTERVAL;
    }
  }
  retryRead(immediate = false) {

    if (this.readFailed && this.file && (immediate || this.now() >= this.nextReadAt)) this.loadHistory(false);
    return !this.readFailed;
  }
  key(account, quest) { return JSON.stringify([account, quest]); }
  save() {
    if (!this.file) return true;
    const data = { version: 1, entries: Object.entries(this.entries), enrollments: Object.entries(this.enrollments) };
    try {
      if (!this.recoveryActive) {

        if (readHistory(this.file) || readHistory(this.recoveryFile)) {
          throw Object.assign(new Error('History appeared after startup'), { code: 'LEGACY_HISTORY_CHANGED' });
        }
        this.initializeRecovery({ version: 1, entries: [], enrollments: [] });
      }
      writeHistory(this.recoveryFile, { ...data, checkpoint: 'active' });
    } catch (error) {
      if (!this.recoveryActive) {
        this.readFailed = true;
        this.readError = READ_ERRORS.get(error.code) || 'bộ nhớ khôi phục không khả dụng';
        this.nextReadAt = this.now() + READ_RETRY_INTERVAL;
      }
      return false;
    }

    try {
      const primary = readHistory(this.file);
      if (!primary || primary.data.checkpoint === 'primary') writeHistory(this.file, { ...data, checkpoint: 'primary' });
    } catch { /* The current checkpoint remains authoritative. */ }
    return true;
  }
  enrollmentUntil(account, interval = this.maxEnrollmentIntervalMs) {
    const until = this.enrollments[account] || 0;
    if (Number.isFinite(interval) && interval > 0) {
      const maxUntil = this.now() + interval;
      if (until > maxUntil) {
        if (!this.readFailed) {
          this.enrollments[account] = maxUntil;
          if (!this.save()) this.enrollments[account] = until;
        }
        return maxUntil;
      }
    }
    return until;
  }
  reserveEnrollment(account, interval) {
    if (this.readFailed) return { ok: false, error: "Không thể đọc lịch sử thử lại nhiệm vụ. Hàng đợi vẫn được giữ nguyên." };
    const previous = this.enrollmentUntil(account, interval);
    const now = this.now();
    if (now < previous) return { ok: false, waiting: true, until: previous };
    const until = now + interval;
    this.enrollments[account] = until;
    if (this.save()) return { ok: true, until, previous };
    this.enrollments[account] = previous;
    return { ok: false, error: "Không thể lưu lịch sử đăng ký nhiệm vụ. Hàng đợi vẫn được giữ nguyên." };
  }
  settleEnrollment(account, reservation, interval, dispatched) {
    if (this.enrollmentUntil(account) !== reservation.until) return null;
    const until = dispatched ? Math.max(reservation.until, this.now() + interval) : reservation.previous;
    if (until === reservation.until) return until;
    this.enrollments[account] = until;
    if (this.save()) return until;
    this.enrollments[account] = reservation.until;
    return null;
  }
  take(account, quest, progress = 0, enrolledAt = null) {
    if (this.readFailed) return { ok: false, error: "Không thể đọc lịch sử thử lại nhiệm vụ. Hàng đợi vẫn được giữ nguyên." };
    const key = this.key(account, quest), old = this.entries[key];
    const observed = Number.isFinite(progress) ? progress : 0;
    const entry = old ? { ...old } : { attempts: 0, progress: observed };
    if (Number.isFinite(enrolledAt) && enrolledAt > 0) {

      if (enrolledAt > (entry.enrolledAt || entry.lastAttemptAt || Infinity)) {
        entry.attempts = 0;
        entry.progress = observed;
      }
      entry.enrolledAt = Math.max(entry.enrolledAt || 0, enrolledAt);
    }
    if (observed > entry.progress) { entry.attempts = 0; entry.progress = observed; }
    const now = this.now();
    if (entry.attempts >= 3 && entry.lastAttemptAt && (now - entry.lastAttemptAt > 6 * 3600 * 1000)) {
      entry.attempts = 0;
      entry.progress = observed;
    }
    const until = (entry.lastAttemptAt || 0) + 60000;

    if (entry.lastAttemptAt && now < until) return { ok: false, waiting: true, until };
    if (entry.attempts >= 3) return { ok: false, exhausted: true };
    entry.lastAttemptAt = now;
    entry.attempts++; this.entries[key] = entry;
    if (!this.save()) {
      if (old) this.entries[key] = old; else delete this.entries[key];
      return { ok: false, error: "Không thể lưu lịch sử thử lại nhiệm vụ. Hàng đợi vẫn được giữ nguyên." };
    }
    return { ok: true, attempt: entry.attempts, entry, previous: old };
  }
  releaseWorker(account, quest, reservation) {
    const key = this.key(account, quest);
    if (this.entries[key] !== reservation.entry) return false;
    if (reservation.previous) this.entries[key] = reservation.previous;
    else delete this.entries[key];
    if (this.save()) return true;
    this.entries[key] = reservation.entry;
    return false;
  }
  reset(account, quests) {
    if (this.readFailed) return false;
    const previous = { ...this.entries };
    for (const quest of quests) delete this.entries[this.key(account, quest)];
    if (this.save()) return true;
    this.entries = previous; return false;
  }
}
module.exports = { QuestRetryBudget };
