
const TASKS = new Set(['PLAY_ON_DESKTOP', 'PLAY_ON_XBOX', 'PLAY_ON_PLAYSTATION',
  'PLAY_ACTIVITY', 'WATCH_VIDEO', 'WATCH_VIDEO_ON_MOBILE', 'ACHIEVEMENT_IN_ACTIVITY']);
const FAILURES = new Set(['transport-error', 'worker-start-failed', 'TypeError',
  'ReferenceError', 'RangeError', 'AbortError', 'TimeoutError', 'Error',
  'worker-unavailable', 'worker-http-missing', 'worker-http-pending', 'worker-http-invalid',
  'worker-http-unresolved', 'worker-http-unguarded', 'canceled', 'identity-changed', 'queue-failed', 'enrollment-changed',
  'enroll-timeout', 'enroll-no-userstatus', 'enroll-failed', 'captcha', 'no-enroll-module']);
const number = value => typeof value === 'number' && Number.isFinite(value)
  ? Math.max(0, Math.min(10000000, Math.round(value))) : null;

class QuestDiagnostics {
  constructor(log, now = () => Date.now()) {
    this.log = log;
    this.now = now;
    this.sequence = 0;
    this.current = null;
  }
  start(quest, savedAttempt) {
    const previous = this.current;
    this.current = { id: quest.id, ref: previous?.id === quest.id ? previous.ref : ++this.sequence,
      attempt: savedAttempt ?? (previous?.id === quest.id ? previous.attempt + 1 : 1),
      type: (quest.taskTypes || []).find(type => TASKS.has(type)) || 'unknown',
      target: number(quest.taskTarget), progress: number(quest.progress), worker: 'unobserved',
      startedAt: this.now(), progressAt: this.now(), events: new Set(), count: 0 };
    this.event('start-requested');
  }
  event(event, failure = null) {
    const c = this.current;
    if (!c || c.count >= 12 || c.events.has(event)) return;
    c.events.add(event); c.count++;
    const safeFailure = FAILURES.has(failure) ? failure : 'unknown';
    this.log(`Quest diagnostic q${c.ref} attempt=${c.attempt}: ${event}; task=${c.type}; ` +
      `store=${c.progress ?? '?'}/${c.target ?? '?'}; worker=${c.worker}; ` +
      `age=${Math.max(0, Math.min(86400, Math.floor((this.now() - c.startedAt) / 1000)))}s` +
      (failure == null ? '.' : `; cause=${safeFailure}.`));
  }
  result(result) {
    if (!this.current) return;
    if (result?.queued) this.event('start-accepted');
    else this.event('start-not-confirmed', result?.failure || result?.reason ||
      (result?.workerUnavailable ? 'worker-unavailable' : 'unknown'));
  }
  observe(state, { paused = false } = {}) {
    const c = this.current;
    if (!c || c.done) return;
    if (!state?.questsLoaded) {
      this.event('snapshot-unavailable'); return;
    }
    const quest = state.quests?.find(q => q.id === c.id);
    if (!quest) { this.event('quest-not-in-store'); return; }
    const raw = quest.progress?.[c.type];
    const progress = number(raw && typeof raw === 'object' ? raw.value : raw);
    const increased = progress != null && (c.progress == null || progress > c.progress);
    if (progress != null) c.progress = progress;
    if (quest.completedAt || quest.claimedAt) {
      this.event('completion-confirmed'); c.done = true; return;
    }
    if (quest.expired) { this.event('quest-expired'); c.done = true; return; }
    if (increased) { c.progressAt = this.now(); this.event('store-progress-confirmed'); }
    if (paused) return;
    if (!state.questify?.present || !Array.isArray(state.questify.active)) {
      this.event('worker-snapshot-unavailable'); return;
    }
    const entry = state.questify.active.find(e => e.id === c.id);
    const worker = !entry ? 'absent' : ['running', 'queued'].includes(entry.status) ? entry.status : 'other';
    const previous = c.worker;
    c.worker = worker;
    if (worker !== previous) {
      if (worker !== 'absent') this.event('worker-' + worker);
      else if (previous === 'running' || previous === 'queued') this.event('worker-disappeared', 'unknown');
    }
    if (worker === 'absent' && this.now() - c.startedAt >= 15000) this.event('worker-not-observed', 'unknown');
    if (this.now() - c.progressAt >= 90000) this.event('no-store-progress-90s', 'unknown');
  }
}

module.exports = { QuestDiagnostics };
