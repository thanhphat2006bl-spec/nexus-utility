'use strict';
const { setTimeout: delay } = require('node:timers/promises');

function progressValue(value, type) {
  const raw = typeof value === 'object' && value !== null ? value[type]?.value ?? value[type] ?? value.value : value;
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : null;
}

async function runVerifiedQuest({ target, read, step, onProgress = () => {}, current = () => true,
  stopReason = () => null, wait = delay, now = Date.now, intervalMs = 5000,
  stepIntervalMs = 20000, stallMs = 180000, maxErrors = 3, requestTimeoutMs = 15000 }) {
  if (!Number.isFinite(target) || target <= 0) return { ok: false, reason: 'invalid-target', progress: 0 };
  const started = now();
  const hardLimit = Math.max(600000, target * 3000 + 180000);
  let confirmed = 0, lastProgress = started, lastStep = -Infinity, errors = 0, terminalSent = false;
  const request = async operation => {
    let timer;
    try { return await Promise.race([Promise.resolve().then(operation), new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(Error('Request timed out'), { code: 'TIMEOUT' })), requestTimeoutMs);
    })]); } finally { clearTimeout(timer); }
  };
  const result = (reason, extra = {}) => ({ ok: reason === 'completed', completed: reason === 'completed', reason, progress: confirmed, ...extra });
  const publish = (completed = false) => onProgress({ confirmed: true, completed, elapsedSeconds: confirmed,
    targetSeconds: target, remainingSeconds: Math.max(0, target - confirmed),
    progressPct: completed ? 100 : Math.min(99, Math.floor(confirmed / target * 100)) });
  while (current()) {
    const stop = stopReason();
    if (stop) { publish(); return result(stop); }
    if (now() - started >= hardLimit) { publish(); return result('timeout'); }
    try {
      const state = await request(read);
      if (!current()) return result('changed');
      if (stopReason()) { publish(); return result(stopReason()); }
      if (!state?.ok) {
        if (['identity-changed', 'cancelled', 'request-expired', 'cooldown', 'verification-required', 'voice-required', 'not-enrolled', 'quest-gone'].includes(state?.reason)) {
          publish(); return result(state.reason, { retryAt: state.retryAt });
        }
        throw Error(state?.error || 'Unconfirmed quest response');
      }
      errors = 0;
      const recorded = progressValue(state.progress);
      if (recorded !== null && recorded > confirmed) { confirmed = Math.min(target, recorded); lastProgress = now(); }
      if (state.completed === true) { confirmed = target; publish(true); return result('completed', { claimed: state.claimed === true }); }
      publish();
      if (now() - lastProgress >= stallMs) return result('stalled');
      if ((confirmed >= target && !terminalSent) || (now() - lastStep >= stepIntervalMs && confirmed < target)) {
        if (!current() || stopReason()) continue;
        lastStep = now();
        let response;
        if (confirmed >= target) terminalSent = true;
        try { response = await request(() => step({ elapsedSeconds: (now() - started) / 1000, confirmed, terminal: confirmed >= target })); }
        catch { return result('request-unconfirmed'); }
        if (!current()) return result('changed');
        if (!response?.ok) return result(response?.reason || 'request-unconfirmed', { retryAt: response?.retryAt });
      }
    } catch (error) {
      if (!current()) return result('changed');
      if (++errors >= maxErrors) { publish(); return result('connection-error'); }
    }
    await wait(intervalMs);
  }
  return result('changed');
}
module.exports = { runVerifiedQuest, progressValue };
