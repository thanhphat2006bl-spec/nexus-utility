'use strict';

const crypto = require('node:crypto');
const { BadgeVariety } = require('./badgeVariety');
const HOUR = 3600000;
const READ_INTERVAL = 15 * 60 * 1000;

class BadgeTime extends BadgeVariety {
  constructor(options) {
    super({ ...options, kind: 'time' });
  }

  ownedElsewhere(inst, userId) {
    return [...this.active].some(([id, session]) => id !== inst.id && session.userId === userId);
  }

  snapshot(inst) {
    const context = this.context(inst), entry = this.entry(context.userId);
    let reason = this.waiting.get(inst.id)?.reason || 'starting';
    if (!this.supported) reason = 'platform';
    else if (this.storageFailed) reason = 'storage';
    else if (this.active.has(inst.id)) reason = context.enabled ? 'running' : 'stopping';
    else if (!context.enabled) reason = 'off';
    else if (this.ownedElsewhere(inst, context.userId)) reason = 'other-profile';
    else if (entry.hold || entry.inFlight) reason = entry.hold || this.waiting.get(inst.id)?.reason || (/^[a-f\d]{32}$/.test(entry.sessionKey || '') ? 'reconnecting' : 'interrupted');
    else if (!context.ready) reason = context.unreadyReason || 'offline';
    else if (context.questBusy) reason = 'quests';
    else if (context.otherBusy) reason = 'variety';
    else if (entry.registered >= 5000) reason = 'complete';
    return { time: { available: this.supported, enabled: context.enabled,
      registered: entry.registered, pending: (entry.expectedMs || 0) / HOUR, reason } };
  }

  settingsChanged(inst, resetHold) {
    const { userId } = this.context(inst), entry = this.entry(userId);
    if (resetHold && userId && entry.inFlight && !this.active.has(inst.id)) {
      const recoverable = /^[a-f\d]{32}$/.test(entry.sessionKey || '');
      this.save(userId, { ...entry, inFlight: recoverable, sessionMs: recoverable ? entry.sessionMs : 0, hold: null });
    }
    super.settingsChanged(inst, resetHold);
  }

  async advance(inst, context) {
    const { cdp, userId, ready, enabled, questBusy, otherBusy } = context;
    const active = this.active.get(inst.id), lifecycle = inst.lifecycle;
    if (active) {
      const stop = active.cancel || !ready || !enabled || questBusy || otherBusy || this.storageFailed ||
        cdp !== active.cdp || userId !== active.userId || lifecycle !== active.lifecycle;
      const status = await this.call(active.cdp, active.userId, stop ? 'stop' : 'renew', active.key).catch(() => null);
      this.checkpoint(active, status);
      if (!status?.active) this.finish(inst, active, status);
      return;
    }
    if (!ready || this.storageFailed || this.ownedElsewhere(inst, userId)) return;
    const same = () => {
      const current = this.context(inst);
      return current.cdp === cdp && current.userId === userId && current.ready && inst.lifecycle === lifecycle;
    };
    let entry = this.entry(userId);

    if (entry.inFlight && !entry.hold && enabled && /^[a-f\d]{32}$/.test(entry.sessionKey || '')) {
      if (this.waiting.get(inst.id)?.until > this.now()) return;
      const previous = { userId, key: entry.sessionKey };
      const result = await this.call(cdp, userId, 'stop', previous.key).catch(() => null);
      if (!same()) return;
      this.checkpoint(previous, result);
      entry = this.entry(userId);
      if (!result || typeof result.active !== 'boolean') { this.deferRecovery(inst, userId, entry); return; }
      const settled = result?.active === false && ['stopped', 'complete', 'session-lost', 'lease', 'disconnected', 'quests', 'games', 'protection', 'personalization', 'analytics', 'analytics-reload', 'call', 'busy', 'unavailable'].includes(result.reason);
      if (!settled) {
        this.save(userId, { ...entry, hold: result?.reason || 'interrupted' });
        return;
      }
      entry = { ...entry, inFlight: false, sessionKey: null, sessionMs: 0, hold: null };
      if (!this.save(userId, entry)) return;
      this.waiting.delete(inst.id);
    }
    const now = this.now(), wantsRead = this.requested.delete(inst.id);
    if (entry.nextReadAt <= now && (wantsRead || enabled)) {
      if (!this.save(userId, { ...entry, nextReadAt: now + READ_INTERVAL })) return;
      const result = await this.call(cdp, userId, 'counter', 'time').catch(() => null);
      if (!same()) return;
      entry = this.entry(userId);
      if (!result?.ok || !Number.isFinite(result.count) || result.count < 0) {
        this.save(userId, { ...entry, nextReadAt: Math.max(entry.nextReadAt, result?.retryAt || 0) });
        this.waiting.set(inst.id, { until: this.entry(userId).nextReadAt, reason: 'read' });
        return;
      }
      const creditedMs = entry.registered === null ? 0 : Math.max(0, result.count - entry.registered) * HOUR;
      entry = { ...entry, registered: result.count, observedAt: now,
        expectedMs: Math.max(0, Math.round((entry.expectedMs || 0) - creditedMs)) };
      if (!this.save(userId, entry)) return;
      this.waiting.delete(inst.id);
    }
    const eligible = () => same() && this.context(inst).enabled && !this.context(inst).questBusy &&
      !this.context(inst).otherBusy && !this.ownedElsewhere(inst, userId);
    if (!enabled || !eligible() || entry.hold || entry.inFlight || entry.registered === null || entry.registered >= 5000 ||
        this.waiting.get(inst.id)?.until > this.now()) return;
    const available = await this.call(cdp, userId, 'available', [], 1).catch(() => null);
    if (!eligible() || this.entry(userId) !== entry) return;
    if (!available?.ok || available.ids?.length !== 1 || !/^\d{5,22}$/.test(available.ids[0])) {
      let reason = available?.reason || 'catalog';
      if (this.prepareAnalytics && ['analytics', 'analytics-reload'].includes(reason)) {
        this.waiting.set(inst.id, { until: 0, reason: 'analytics-applying' });
        this.update(inst);
        const preparation = await this.prepareAnalytics(inst, { cdp, userId, lifecycle });
        if (preparation?.ok) { this.waiting.delete(inst.id); return; }
        reason = preparation?.reason || reason;
      }
      this.waiting.set(inst.id, { until: Math.max(now + 30000, available?.retryAt || 0), reason });
      return;
    }
    const session = { key: crypto.randomBytes(16).toString('hex'), cdp, userId, lifecycle };
    if (!this.save(userId, { ...entry, inFlight: true, sessionKey: session.key, sessionMs: 0 })) return;
    this.active.set(inst.id, session);
    this.waiting.delete(inst.id);
    const status = await this.call(cdp, userId, 'start', session.key, available.ids, 'time').catch(() => null);
    if (!status?.active) this.finish(inst, session, status);
    else if (!eligible()) session.cancel = true;
  }

  checkpoint(session, status) {
    if (!Number.isFinite(status?.playedMs) || status.playedMs < 0 || status.playedMs > 600000) return;
    const entry = this.entry(session.userId);
    const observed = Math.floor(status.playedMs), delta = Math.max(0, observed - (entry.sessionMs || 0));
    if (delta) this.save(session.userId, { ...entry, sessionMs: observed, expectedMs: (entry.expectedMs || 0) + delta });
  }

  finish(inst, session, status) {
    this.checkpoint(session, status);
    this.active.delete(inst.id);
    const entry = this.entry(session.userId);
    if (!status || typeof status.active !== 'boolean') {

      this.deferRecovery(inst, session.userId, { ...entry, inFlight: true, sessionKey: session.key });
      return;
    }
    const transient = ['lease', 'disconnected', 'session-lost', 'protection', 'personalization', 'analytics', 'analytics-reload', 'call', 'busy', 'unavailable'].includes(status?.reason);
    const ended = transient || ['complete', 'quests', 'games', 'stopped'].includes(status?.reason);
    if (transient) this.waiting.set(inst.id, { until: this.now() + 30000, reason: ['lease', 'disconnected', 'session-lost'].includes(status.reason) ? 'reconnecting' : status.reason });
    this.save(session.userId, { ...entry, inFlight: false, sessionKey: null, sessionMs: 0,
      hold: ended ? null : status?.reason || 'interrupted' });
  }
}

module.exports = { BadgeTime };
