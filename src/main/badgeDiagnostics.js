'use strict';

const failures = new Set(['storage', 'interrupted', 'ack', 'refused', 'cleanup', 'unavailable', 'read', 'protection']);
const reasons = new Set([...failures, 'platform', 'running', 'stopping', 'off', 'other-profile', 'complete', 'pending',
  'connecting', 'login', 'licence', 'connection-error', 'offline', 'quests', 'time', 'variety', 'starting',
  'catalog', 'personalization', 'games', 'busy', 'analytics', 'analytics-reload', 'analytics-applying',
  'analytics-idle', 'analytics-restart', 'analytics-sync', 'call', 'reconnecting', 'lease', 'disconnected', 'session-lost']);
const number = value => Number.isFinite(value) && value >= 0 ? Math.round(value * 1000) / 1000 : 'unknown';

function recordBadgeState(manager, inst, snapshot) {
  if (!inst || !snapshot) return;
  inst.badgeDiagnosticStates ||= new Map();
  for (const kind of ['variety', 'time']) {
    const state = snapshot[kind];
    if (!state) continue;
    const reason = reasons.has(state.reason) ? state.reason : 'unavailable';
    const key = String(state.enabled === true) + ':' + reason;
    if (inst.badgeDiagnosticStates.get(kind) === key) continue;
    inst.badgeDiagnosticStates.set(kind, key);
    const text = 'Badge ' + kind + ': state=' + reason + '; enabled=' + (state.enabled === true) +
      '; registered=' + number(state.registered) + '; expected=' + number(state.pending) + '.';
    manager.log(inst, text);
    if (state.enabled && failures.has(reason)) manager.automaticReports?.capture(inst, text, 'setup');
  }
}

module.exports = { recordBadgeState };
