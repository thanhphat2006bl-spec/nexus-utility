'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { badgeVarietySnippet } = require('./badgeVarietyNative');

const MAX_GAMES = 100;
const BATCH_SIZE = 5;
const READ_COOLDOWN = 15 * 60 * 1000;
const CONTROL_ACTIONS = new Set(['start', 'renew', 'stop', 'counter', 'available']);
const COUNTER_ERRORS = new Set(['PROTECTION', 'RATE_LIMITED', 'HTTP_401', 'HTTP_403', 'HTTP_4XX', 'HTTP_5XX', 'READ_FAILED', 'INVALID_COUNTER']);
const REFUSAL_PHASES = new Set(['starting', 'opening', 'playing', 'closing', 'next']);
const REFUSAL_SCOPES = new Set(['current', 'other', 'unknown']);
const gameId = value => typeof value === 'string' && /^\d{5,22}$/.test(value);
const count = value => Number.isSafeInteger(value) && value >= 0;
const empty = () => ({ registered: null, observedAt: 0, nextReadAt: 0, used: [], submitted: [], expected: 0, retryAt: 0, batch: null, hold: null });

function pending(entry) {
  return entry.expected || 0;
}

class BadgeVariety {
  constructor({ file, supported, context, notify, prepareAnalytics, onControlFailure, kind = 'variety', now = Date.now }) {
    Object.assign(this, { file, supported, context, notify, prepareAnalytics, onControlFailure, kind, now });
    this.controlFailures = new WeakMap();
    this.history = new Map();
    this.active = new Map();
    this.busy = new Set();
    this.requested = new Set();
    this.waiting = new Map();
    this.lastSnapshot = new Map();
    this.storageFailed = false;
    if (!file) return;
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (![1, ...(kind === 'variety' ? [2] : [])].includes(data.version) || !Array.isArray(data.accounts)) throw new Error('Invalid badge history');
      for (const [id, entry] of data.accounts) {
        if (!gameId(id) || !entry || !(entry.registered === null || (Number.isFinite(entry.registered) && entry.registered >= 0 && (kind === 'time' || count(entry.registered)))) ||
            !count(entry.observedAt) || !count(entry.nextReadAt) || !Array.isArray(entry.used) || !entry.used.every(gameId) ||
            (entry.batch && (!count(entry.batch.at) || !count(entry.batch.baseline) || !Array.isArray(entry.batch.ids) ||
              !entry.batch.ids.length || entry.batch.ids.length > BATCH_SIZE || !entry.batch.ids.every(id => entry.used.includes(id)) ||
              !(entry.batch.accepted === null || (count(entry.batch.accepted) && entry.batch.accepted <= entry.batch.ids.length)))) ||
            (kind === 'time' && (!count(entry.expectedMs || 0) || !count(entry.sessionMs || 0)))) {
          throw new Error('Invalid badge history');
        }
        if (kind === 'variety') {
          if (data.version === 1) {

            const batch = entry.batch, accepted = batch?.accepted;
            entry.submitted = Number.isInteger(accepted) ? batch.ids.slice(0, accepted) : [];
            entry.expected = Number.isInteger(accepted) ? Math.max(0, accepted - Math.max(0, (entry.registered || 0) - batch.baseline)) : 0;
            entry.retryAt = 0;
            if (Number.isInteger(accepted)) entry.batch = null;
            else if (batch) entry.hold = 'interrupted';
            if (entry.hold === 'uncredited') entry.hold = null;
          }
          if (!Array.isArray(entry.submitted) || new Set(entry.submitted).size !== entry.submitted.length ||
              !entry.submitted.every(id => entry.used.includes(id)) || !count(entry.expected) || !count(entry.retryAt) ||
              (entry.batch?.key && !/^[a-f\d]{32}$/.test(entry.batch.key))) throw new Error('Invalid variety history');

          if (entry.hold === 'interrupted' && entry.batch?.key && entry.batch.accepted === null) entry.hold = null;
        }
        if (['lease', 'disconnected', 'protection', 'personalization', 'analytics', 'analytics-reload', 'call', 'busy', 'unavailable'].includes(entry.hold) && !entry.batch && !entry.inFlight) entry.hold = null;
        if (kind === 'time' && entry.hold === 'interrupted' && entry.inFlight && /^[a-f\d]{32}$/.test(entry.sessionKey || '')) entry.hold = null;
        this.history.set(id, entry);
      }
    } catch (error) { if (error.code !== 'ENOENT') this.storageFailed = true; }
  }

  entry(userId) { return this.history.get(userId) || empty(); }

  ownedElsewhere(inst, userId) {
    return [...this.active].some(([id, session]) => id !== inst.id && session.userId === userId);
  }

  save(userId, entry) {
    if (this.storageFailed) return false;
    const updated = new Map(this.history).set(userId, entry);
    if (this.file) {
      const temp = this.file + '.' + crypto.randomUUID() + '.tmp';
      try {
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
        fs.writeFileSync(temp, JSON.stringify({ version: this.kind === 'variety' ? 2 : 1, accounts: [...updated] }), { mode: 0o600, flag: 'wx', flush: true });
        fs.renameSync(temp, this.file);
      } catch {
        try { fs.unlinkSync(temp); } catch { /* no temporary file left */ }
        this.storageFailed = true;
        return false;
      }
    }
    this.history = updated;
    return true;
  }

  snapshot(inst) {
    const { userId, enabled, ready, questBusy } = this.context(inst);
    const entry = this.entry(userId);
    let reason = null;
    if (!this.supported) reason = 'platform';
    else if (this.storageFailed) reason = 'storage';
    else if (this.active.has(inst.id)) reason = enabled ? 'running' : 'stopping';
    else if (!enabled) reason = 'off';
    else if (this.ownedElsewhere(inst, userId)) reason = 'other-profile';
    else if (entry.hold) reason = entry.hold;
    else if (entry.batch) reason = entry.batch.key ? 'reconnecting' : 'interrupted';
    else if (entry.registered >= MAX_GAMES) reason = 'complete';
    else if (entry.submitted.length >= MAX_GAMES) reason = 'pending';
    else if (enabled && !ready) reason = this.context(inst).unreadyReason || 'offline';
    else if (enabled && questBusy) reason = 'quests';
    else if (this.context(inst).otherBusy) reason = 'time';
    else reason = this.waiting.get(inst.id)?.reason || 'starting';
    return { variety: { available: this.supported, enabled, registered: entry.registered, pending: pending(entry), reason } };
  }

  wantsRun(inst, userId) {
    const entry = this.entry(userId);
    return this.supported && !this.storageFailed && !entry.hold && !entry.batch &&
      (entry.registered === null || entry.registered < MAX_GAMES) && entry.submitted.length < MAX_GAMES &&
      !(entry.retryAt > this.now()) && !(this.waiting.get(inst.id)?.until > this.now());
  }

  update(inst) {
    const snapshot = this.snapshot(inst), key = JSON.stringify(snapshot);
    if (key === this.lastSnapshot.get(inst.id)) return;
    this.lastSnapshot.set(inst.id, key);
    this.notify(inst.id, snapshot);
  }

  refresh(inst) {
    if (this.supported) this.requested.add(inst.id);
    this.tick(inst);
  }

  settingsChanged(inst, resetHold) {
    const { userId } = this.context(inst), entry = this.entry(userId);
    if (resetHold && userId && entry.hold) {

      this.save(userId, { ...entry, hold: null, batch: entry.batch && !entry.batch.key ? null : entry.batch });
    }
    this.waiting.delete(inst.id);
    this.update(inst);
    this.tick(inst);
  }

  cancel(inst) {
    const session = this.active.get(inst.id);
    if (!session) return;
    session.cancel = true;
    this.tick(inst);
  }

  deferRecovery(inst, userId, entry) {

    const attempts = Math.min(5, (this.waiting.get(inst.id)?.reconcileAttempts || 0) + 1);
    this.save(userId, { ...entry, hold: null });
    this.waiting.set(inst.id, { until: this.now() + Math.min(300000, 30000 * 2 ** (attempts - 1)), reason: 'reconnecting', reconcileAttempts: attempts });
  }

  reportControlFailure(cdp, userId, action, code, at) {
    if (!cdp || typeof cdp !== 'object' || !CONTROL_ACTIONS.has(action)) return;
    let failures = this.controlFailures.get(cdp);
    if (!failures) this.controlFailures.set(cdp, failures = new Map());
    if (failures.get(action) === code) return;
    failures.set(action, code);
    try { this.onControlFailure?.({ cdp, userId, kind: this.kind, action, code, elapsedMs: Math.max(0, Math.round(this.now() - at)) }); }
    catch { /* Diagnostics cannot change recovery. */ }
  }

  async call(cdp, userId, action, ...args) {
    const at = this.now();
    try {
      const result = await cdp.evaluate(badgeVarietySnippet(userId, action, ...args), {
        timeoutMs: action === 'available' ? 32000 : action === 'counter' ? 16000 : 4000, userGesture: false,
      });
      let code;
      if (result?.active === false && result.reason === 'refused') {
        const phase = REFUSAL_PHASES.has(result.refusal?.phase) ? result.refusal.phase : 'unknown';
        const scope = REFUSAL_SCOPES.has(result.refusal?.scope) ? result.refusal.scope : 'unknown';
        code = ('ACTIVITY_REFUSED_' + phase + '_' + scope).toUpperCase();
      } else if (action === 'counter' && result?.ok === false) {
        code = COUNTER_ERRORS.has(result.readCode) ? result.readCode : result.reason === 'protection' ? 'PROTECTION' : 'READ_FAILED';
      }
      if (code) this.reportControlFailure(cdp, userId, action, code, at);
      else this.controlFailures.get(cdp)?.delete(action);
      return result;
    } catch (error) {
      const code = ['CDP_TIMEOUT', 'CDP_NOT_CONNECTED', 'CDP_CONNECTION_CLOSED', 'CDP_EVALUATION_EXCEPTION'].includes(error?.code) ? error.code : 'CONTROL_ERROR';
      this.reportControlFailure(cdp, userId, action, code, at);
      throw error;
    }
  }

  tick(inst) {
    if (!this.supported || this.busy.has(inst.id)) return;
    const context = this.context(inst);
    if (!this.active.has(inst.id) && !context.enabled && !this.requested.has(inst.id)) return;
    this.busy.add(inst.id);
    this.update(inst);
    return this.advance(inst, context).catch(() => {
      this.waiting.set(inst.id, { until: this.now() + READ_COOLDOWN, reason: 'unavailable' });
    }).finally(() => {
      this.busy.delete(inst.id);
      this.update(inst);
      if (this.active.get(inst.id)?.cancel && context.cdp === this.context(inst).cdp) this.tick(inst);
    });
  }

  async advance(inst, initial) {
    const { cdp, userId, ready, enabled, questBusy } = initial;
    const lifecycle = inst.lifecycle;
    const active = this.active.get(inst.id);
    if (active) {
      const same = cdp === active.cdp && userId === active.userId && inst.lifecycle === active.lifecycle;
      const shouldStop = active.cancel || !same || !ready || !enabled || questBusy || this.storageFailed;
      const status = await this.call(active.cdp, active.userId, shouldStop ? 'stop' : 'renew', active.key).catch(() => null);
      if (!status?.active) this.finish(inst, active, status);
      return;
    }
    if (!ready || this.storageFailed || this.ownedElsewhere(inst, userId)) return;
    const same = () => {
      const current = this.context(inst);
      return current.cdp === cdp && current.userId === userId && current.ready && inst.lifecycle === lifecycle;
    };
    let entry = this.entry(userId);
    if (entry.batch && !entry.hold && enabled) {

      if (!entry.batch.key) { this.save(userId, { ...entry, hold: 'interrupted' }); return; }
      if (this.waiting.get(inst.id)?.until > this.now()) return;
      const status = await this.call(cdp, userId, 'stop', entry.batch.key).catch(() => null);
      if (!same()) return;
      if (status?.active === false && status.reason === 'session-lost') {
        this.save(userId, { ...entry, batch: null });
        this.waiting.delete(inst.id);
      } else this.finish(inst, { userId }, status);
      return;
    }
    const now = this.now(), wantsRead = this.requested.delete(inst.id);
    const belowGoal = entry.registered === null || entry.registered < MAX_GAMES;
    const automaticRead = enabled && !entry.hold && belowGoal && now - entry.observedAt >= READ_COOLDOWN;
    if (entry.nextReadAt <= now && (wantsRead || automaticRead)) {
      const nextReadAt = now + READ_COOLDOWN;
      if (!this.save(userId, { ...entry, nextReadAt })) return;
      const result = await this.call(cdp, userId, 'counter').catch(() => null);
      if (!same()) return;
      entry = this.entry(userId);
      if (!result?.ok || !count(result.count)) {
        const retryAt = Math.max(entry.nextReadAt, result?.retryAt || 0);
        this.save(userId, { ...entry, nextReadAt: retryAt, retryAt });
        this.waiting.set(inst.id, { until: retryAt, reason: result?.reason || 'read' });
        return;
      }
      this.waiting.delete(inst.id);
      const credited = Math.max(0, result.count - (entry.registered ?? result.count));
      entry = { ...entry, registered: result.count, observedAt: now, retryAt: 0,
        expected: Math.max(0, entry.expected - credited), nextReadAt };
      if (!this.save(userId, entry)) return;
    }
    if (!same() || !enabled || !this.context(inst).enabled || questBusy || this.context(inst).questBusy || this.context(inst).otherBusy ||
        entry.hold || entry.batch || entry.registered === null || entry.registered >= MAX_GAMES ||
        entry.submitted.length >= MAX_GAMES || entry.retryAt > this.now() || this.waiting.get(inst.id)?.until > this.now()) return;

    const limit = Math.min(BATCH_SIZE, MAX_GAMES - entry.submitted.length);
    const available = await this.call(cdp, userId, 'available', entry.used, limit).catch(() => null);
    if (!same() || this.entry(userId) !== entry || !this.context(inst).enabled || this.context(inst).questBusy || this.context(inst).otherBusy) return;
    const ids = available?.ids;
    if (!available?.ok || !Array.isArray(ids) || !ids.length || ids.length > limit ||
        new Set(ids).size !== ids.length || !ids.every(id => gameId(id) && !entry.used.includes(id))) {
      let reason = available?.ok ? 'catalog' : available?.reason || 'unavailable';
      if (this.prepareAnalytics && (reason === 'analytics' || reason === 'analytics-reload')) {
        this.waiting.set(inst.id, { until: 0, reason: 'analytics-applying' });
        this.update(inst);
        const preparation = await this.prepareAnalytics(inst, { cdp, userId, lifecycle });
        if (preparation?.ok) {
          this.waiting.delete(inst.id);
          return;
        }
        reason = preparation?.reason || 'analytics';
      }
      this.waiting.set(inst.id, { until: Math.max(now + 30000, available?.retryAt || 0), reason });
      if (available?.retryAt > now) this.save(userId, { ...entry, retryAt: available.retryAt });
      return;
    }
    const at = this.now(), key = crypto.randomBytes(16).toString('hex');
    const batch = { key, ids, at, baseline: entry.registered, accepted: null };
    if (!this.save(userId, { ...entry, used: [...entry.used, ...ids], batch })) return;
    this.waiting.delete(inst.id);
    const session = { key, cdp, userId, lifecycle };
    this.active.set(inst.id, session);
    const status = await this.call(cdp, userId, 'start', key, ids).catch(() => null);
    if (!status?.active) this.finish(inst, session, status);
    else if (!same() || !this.context(inst).enabled) session.cancel = true;
  }

  finish(inst, session, status) {
    this.active.delete(inst.id);
    const entry = this.entry(session.userId), batch = entry.batch;
    if (!batch) return;
    const accepted = count(status?.accepted) && status.accepted <= batch.ids.length ? status.accepted : null;
    const completed = status?.reason === 'complete' && accepted === batch.ids.length;
    const yielded = ['quests', 'games', 'stopped'].includes(status?.reason);
    if ((!status || typeof status.active !== 'boolean') && batch.key) {

      this.deferRecovery(inst, session.userId, entry);
      return;
    }
    if (status?.active === false && status.reason === 'session-lost' && batch.key) {
      this.save(session.userId, { ...entry, batch: null, hold: null });
      this.waiting.set(inst.id, { until: this.now() + 30000, reason: 'reconnecting' });
      return;
    }
    if (accepted === null || status?.active !== false || status?.reason === 'session-lost') {
      this.save(session.userId, { ...entry, hold: 'interrupted' });
      return;
    }

    const transient = ['lease', 'disconnected', 'protection', 'personalization', 'analytics', 'analytics-reload', 'call', 'busy', 'unavailable'].includes(status?.reason);
    const hold = completed || yielded || transient ? null : status?.reason || 'unavailable';
    this.waiting.delete(inst.id);
    if (transient) this.waiting.set(inst.id, { until: this.now() + 30000, reason: ['lease', 'disconnected'].includes(status.reason) ? 'reconnecting' : status.reason });
    const submitted = [...new Set([...entry.submitted, ...batch.ids.slice(0, accepted)])];
    this.save(session.userId, { ...entry, batch: null, submitted,
      expected: entry.expected + submitted.length - entry.submitted.length, hold });
  }
}

module.exports = { BadgeVariety };
