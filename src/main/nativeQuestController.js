'use strict';
const { runVerifiedQuest } = require('./verifiedQuestRunner');
const { randomUUID } = require('node:crypto');
const { evaluateQuestRegion, serializeRegionMap } = require('./questRegionFilter');

function claimPlatformForQuest(quest, options = {}) {
  if (Number.isInteger(options.platform)) return options.platform;
  const types = Array.isArray(quest?.taskTypes) ? quest.taskTypes : quest?.taskType ? [quest.taskType] : [];
  if (types.includes('PLAY_ON_PLAYSTATION')) return 3;
  if (types.includes('PLAY_ON_XBOX')) return 2;
  return 0;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function resolveDailyEnrollLimit(settings, account) {
  const accountRaw = account?.questSettings?.enabled ? account.questSettings.dailyEnrollLimit : account?.dailyEnrollLimit;
  for (const raw of [accountRaw, settings?.dailyEnrollLimit]) {
    if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0) {
      return raw === 0 ? 0 : raw;
    }
  }
  return 0;
}

function installNativeQuestController(Manager, { snippets: S, sleep, enrollmentIntervalMs = 120000 }) {
  const hasQuest403 = (inst, questId) => !!(inst.quest403Streak?.has?.(questId) || inst.enroll403Streak?.has?.(questId));
  const clearQuest403 = inst => {
    inst.quest403Streak?.clear?.();
    if (inst.enroll403Streak && inst.enroll403Streak !== inst.quest403Streak) inst.enroll403Streak.clear?.();
  };
  const cancelRenderer = inst => { const run=inst.nativeRun;if(run?.token&&inst.cdp?.connected)inst.cdp.evaluate(S.nativeRunStateSnippet(run.token,false),{timeoutMs:3000}).catch(()=>{}); };
  for(const name of ['pauseQueue','stopCurrentQuest','stop']){
    const original=Manager.prototype[name];if(typeof original!=='function')continue;
    Manager.prototype[name]=function(id,...args){cancelRenderer(this.runtime(id));return original.call(this,id,...args);};
  }
  Manager.prototype.runNativeQuest = async function(inst, quest, options = {}) {
    const account = this.store.getAccount(inst.id), cdp = inst.cdp, lifecycle = inst.lifecycle;
    const expectedUserId = account?.discordId;
    if (!account || !expectedUserId || !cdp?.connected || inst.sessionUserId !== expectedUserId) return { ok: false, reason: 'identity-changed' };
    const type = String(options.type || quest.taskType || quest.taskTypes?.[0] || '');
    if (!type) return { ok: false, reason: 'unsupported' };
    const target = Number(quest.taskTarget || options.target);
    const run = { id: quest.id, skip: false, token: randomUUID() };
    const current = () => inst.nativeRun === run && this.store.getAccount(inst.id) === account && account.discordId === expectedUserId &&
      inst.sessionUserId === expectedUserId && inst.lifecycle === lifecycle && inst.cdp === cdp && cdp.connected && !inst.reconnecting;
    const stopReason = () => run.skip ? 'skipped' : inst.drip?.paused ? 'paused' : inst.trafficHold || inst.requestNote || Date.now() < (inst.rateLimitedUntil || 0) ? 'cooldown'
      : !inst.drip?.queue.includes(quest.id) ? 'cancelled' : null;
    inst.nativeRun = run;
    inst.currentRunningQuest = { id: quest.id, name: quest.name, targetSeconds: target, confirmed: true };
    let result;
    const invoke = (operation, payload) => cdp.evaluate(S.verifiedQuestSnippet(quest.id, type, operation, payload || {}, expectedUserId, run.token), { timeoutMs: 15000 });
    const publish = progress => {
      if (!current()) return;
      inst.confirmedQuestProgress ||= {};
      inst.confirmedQuestProgress[quest.id] = progress;
      this.emit('quests:progress', { id: inst.id, questId: quest.id, running: !progress.completed, ...progress });
    };
    try {
      await cdp.evaluate(S.nativeRunStateSnippet(run.token, true), { timeoutMs: 3000 });
      if (!current() || stopReason()) return { ok: false, reason: 'cancelled' };
      const appId = quest.application?.id || quest.config?.application?.id || options.applicationId || null;
      const fakePid = options.pid || (Math.floor(Math.random() * 30000) + 1000);
      if (type === 'STREAM_ON_DESKTOP' && appId) {
        const streamSetup = await invoke('setup-stream', { application_id: appId, pid: fakePid });
        if (!current() || stopReason()) return { ok: false, reason: 'cancelled' };
        if (streamSetup?.ok) this.log(inst, 'Đã chuẩn bị phiên nhiệm vụ phát trực tiếp: ' + quest.name);
      } else if ((type === 'PLAY_ON_DESKTOP' || type === 'PLAY_ON_DESKTOP_V2') && appId) {
        const gameSetup = await invoke('setup-game', {
          application_id: appId,
          pid: fakePid,
          name: quest.application?.name || quest.name,
          exeName: options.exeName || undefined,
        });
        if (!current() || stopReason()) return { ok: false, reason: 'cancelled' };
        if (gameSetup?.ok) this.log(inst, 'Đã chuẩn bị phiên nhiệm vụ chơi game trên máy tính: ' + quest.name);
        else this.log(inst, 'Cảnh báo: Không thể cài hook RunningGameStore; sẽ thử gửi tiến độ trực tiếp tới máy chủ: ' + quest.name);
      }
      this.log(inst, 'Đã bắt đầu nhiệm vụ; tiến độ sẽ được xác minh qua Discord: ' + quest.name);
      const initial = await invoke('read');
      const baseline = Number(initial?.progress) || 0;
      const isConsoleType = type === 'PLAY_ON_PLAYSTATION' || type === 'PLAY_ON_XBOX' || type === 'PLAY_ON_CONSOLE';
      result = await runVerifiedQuest({ target, current, stopReason, wait: sleep,
        read: () => invoke('read'), onProgress: publish, stepIntervalMs: type.includes('VIDEO') ? 20000 : 35000,
        step: tick => invoke(type.includes('VIDEO') ? 'video' : type === 'PLAY_ACTIVITY' ? 'activity' : 'heartbeat',
          type.includes('VIDEO') ? { timestamp: Math.min(target, baseline + tick.elapsedSeconds) }
            : {
              ...(!isConsoleType || appId ? { application_id: appId } : {}),
              terminal: tick.terminal,
              ...(options.platform ? { platform: options.platform } : {}),
            }),
      });
      if (current() && !stopReason() && result.completed && !result.claimed) {
        const settings = require('../shared/questSettings').resolveAccount(this.store.getSettings(), account);
        const allowClaim = options.autoClaim !== undefined ? options.autoClaim : settings.autoClaim !== false;
        if (!allowClaim) {
          result.manualClaim = true;
          this.log(inst, '✅ Hoàn thành nhiệm vụ; tự động nhận thưởng đang tắt nên bạn có thể nhận trực tiếp trên Discord: ' + quest.name);
        } else {
          const claimPlatform = claimPlatformForQuest(quest, options);
          const claim = await invoke('claim', { location: 11, platform: claimPlatform });
          if (!current()) return { ok: false, reason: 'changed' };
          const observed = await invoke('read');
          result.claimed = claim?.claimed === true || observed?.claimed === true;
          result.manualClaim = !result.claimed;
          if (claim?.reason === 'cooldown' && Number.isFinite(claim.retryAt)) {
            inst.rateLimitedUntil = Math.max(inst.rateLimitedUntil || 0, claim.retryAt);
            this.emit('instance:rate-limit', { id: inst.id, until: inst.rateLimitedUntil });
          }
          this.log(inst, result.claimed ? '✅ Đã xác nhận nhận phần thưởng thành công: ' + quest.name : claim?.reason === 'verification-required' ? '⚠ Cần xác minh Discord (captcha) để nhận phần thưởng: ' + quest.name : '✅ Hoàn thành nhiệm vụ; hãy kiểm tra phần thưởng trên Discord: ' + quest.name);
        }
      }
      return result;
    } finally {

      if(cdp.connected)cdp.evaluate(S.nativeRunStateSnippet(run.token,false),{timeoutMs:3000}).catch(()=>{});
      if (inst.nativeRun === run) {
        inst.nativeRun = null;
        if (inst.lifecycle === lifecycle && inst.cdp === cdp) {
          inst.currentRunningQuest = null;
          const progress = inst.confirmedQuestProgress?.[quest.id] || { confirmed: true, elapsedSeconds: 0, remainingSeconds: target, targetSeconds: target, progressPct: 0 };
          this.emit('quests:progress', { id: inst.id, questId: quest.id, ...progress, running: false, reason: result?.reason });
        }
      }
    }
  };
  Manager.prototype.runVideoQuest = function(inst, quest, target) { return this.runNativeQuest(inst, quest, { type: quest.taskTypes?.find(t => t.includes('VIDEO')) || 'WATCH_VIDEO', target }); };
  Manager.prototype.runConsoleQuest = function(inst, quest, target, platform) { return this.runNativeQuest(inst, quest, { type: quest.taskTypes?.[0], target, platform }); };
  Manager.prototype.runGameQuest = function(inst, quest, target) {
    const type = quest?.taskTypes?.find(t => t === 'PLAY_ON_DESKTOP_V2' || t === 'PLAY_ON_DESKTOP') || 'PLAY_ON_DESKTOP';
    return this.runNativeQuest(inst, quest, { type, target });
  };
  Manager.prototype.runStreamQuest = function(inst, quest, target) {
    return this.runNativeQuest(inst, quest, { type: 'STREAM_ON_DESKTOP', target });
  };
  Manager.prototype.runActivityQuest = function(inst, quest) { return this.runNativeQuest(inst, quest, { type: 'PLAY_ACTIVITY' }); };
  Manager.prototype.skipCurrentQuest = function(id) {
    const inst = this.runtime(id), run = inst.nativeRun;
    if (!run) return { ok: false, error: 'Không có nhiệm vụ nào đang chạy để bỏ qua.' };
    run.skip = true;
    cancelRenderer(inst);
    inst.questRunSummary ||= { completed: 0, manual: 0, skipped: 0 };
    inst.questRunSummary.skipped++;
    this.skipQueuedQuest(inst, { id: run.id, name: this.questName(inst, run.id) }, 'theo yêu cầu người dùng', 'skipped');
    return { ok: true };
  };
  Manager.prototype.dripTick = async function(inst) {
    const drip = inst.drip;
    if (!drip || drip.busy || drip.paused || inst.reconnecting || !inst.cdp?.connected || this.requireAccountReady(inst.id) || inst.trafficHold || inst.requestNote) return;
    const account = this.store.getAccount(inst.id), cdp = inst.cdp, lifecycle = inst.lifecycle;
    if (!account || !drip.queue.length) return;
    const current = () => this.store.getAccount(inst.id) === account && inst.cdp === cdp && cdp.connected && inst.lifecycle === lifecycle && !inst.reconnecting;
    drip.busy = true;
    try {
      const globalSettings = this.store?.getSettings?.() || {};
      const settings = require('../shared/questSettings').resolveAccount(globalSettings, account);
      const dailyLimit = resolveDailyEnrollLimit(globalSettings, account);
      const regionCtx = (await this.getRegionContext?.().catch(() => null)) || { currentCountry: null, regionMap: null };
      const serializedRegions = serializeRegionMap(regionCtx.regionMap);
      const list = await cdp.evaluate(S.listCandidatesSnippet(settings.orbOnly, settings.queueOrder, {
        currentCountry: regionCtx.currentCountry,
        regionMap: serializedRegions,
        includeConsoleIds: Array.isArray(drip.queue) ? drip.queue : [],
      }));
      if (!current() || !list?.ok || drip.paused) return;
      if (settings.autoClaim === true && Array.isArray(list.claimable) && list.claimable.length && account.discordId) {
        inst.autoClaimAttempted ||= new Set();
        const pendingClaim = list.claimable.find(q => q?.id && !inst.autoClaimAttempted.has(q.id));
        if (pendingClaim) {
          inst.autoClaimAttempted.add(pendingClaim.id);
          const claimType = pendingClaim.taskType || pendingClaim.taskTypes?.[0] || 'WATCH_VIDEO';
          const claimPlatform = claimPlatformForQuest(pendingClaim);
          const claimRes = await cdp.evaluate(S.verifiedQuestSnippet(pendingClaim.id, claimType, 'claim', { location: 11, platform: claimPlatform }, account.discordId), { timeoutMs: 15000 }).catch(() => null);
          if (!current()) return;
          if (claimRes?.claimed === true) {
            this.log(inst, '✅ Đã tự động nhận phần thưởng đang chờ: ' + pendingClaim.name);
            this.emit('quests:finished', { id: inst.id, questId: pendingClaim.id, name: pendingClaim.name, manualClaim: false });
          } else if (claimRes?.reason === 'cooldown' && Number.isFinite(claimRes.retryAt)) {
            inst.rateLimitedUntil = Math.max(inst.rateLimitedUntil || 0, claimRes.retryAt);
            drip.paused = true;
            this.emit('instance:rate-limit', { id: inst.id, until: inst.rateLimitedUntil });
            this.log(inst, '⚠ Discord yêu cầu chờ khi nhận phần thưởng; đã tạm dừng hàng đợi.');
            return;
          } else if (claimRes?.reason === 'verification-required') {
            drip.paused = true;
            this.log(inst, '⚠ Cần xác minh Discord (captcha) để nhận phần thưởng; đã tạm dừng hàng đợi: ' + pendingClaim.name);
            return;
          }
        }
      }
      const byId = new Map();
      for (const q of (list.candidates || [])) {
        if (!q?.id) continue;
        if (q.consoleOnly && !drip.queue.includes(q.id)) continue;
        const regEval = q.outOfRegion
          ? { outOfRegion: true }
          : evaluateQuestRegion(q, regionCtx.regionMap, regionCtx.currentCountry);
        if (!regEval.outOfRegion) byId.set(q.id, q);
      }
      drip.queue = drip.queue.filter(id => byId.has(id) && !this.questExcluded(inst, id));
      drip.pending = [...drip.queue];
      drip.retryState ||= new Map();
      const quest = drip.queue.map(id => byId.get(id)).find(q => Date.now() >= (drip.retryState.get(q.id)?.retryAt || 0));
      if (!quest) return;
      inst.questRunSummary ||= { completed: 0, manual: 0, skipped: 0 };
      const types = quest.taskTypes || [];
      if (types.includes('ACHIEVEMENT_IN_ACTIVITY')) { inst.questRunSummary.skipped++;this.skipQueuedQuest(inst, quest, 'yêu cầu thành tích thủ công', 'unsupported'); return; }
      if (!quest.enrolled) {
        if (this.enrollCooldown(inst) > 0) return;
        const now = Date.now();
        inst.dailyEnrollTimestamps = (inst.dailyEnrollTimestamps || []).filter(ts => now - ts < DAY_MS);
        if (dailyLimit > 0 && inst.dailyEnrollTimestamps.length >= dailyLimit) {
          drip.paused = true;
          this.emit('instance:drip', {
            id: inst.id,
            queued: drip.queue.length,
            pending: drip.pending,
            paused: true,
            nextEnrollAt: drip.nextEnrollAt || 0,
            enrollIntervalMs: enrollmentIntervalMs,
            dailyEnrollCount: inst.dailyEnrollTimestamps.length,
            dailyEnrollLimit: dailyLimit,
          });
          this.log(inst, '⚠ Đã đạt giới hạn nhận nhiệm vụ an toàn hàng ngày (' + dailyLimit + '/24 giờ). Hàng đợi đã tạm dừng để tránh spam nhiệm vụ.');
          return;
        }
        const reservation = this.questRetryBudget?.reserveEnrollment(inst.id, enrollmentIntervalMs);
        if (reservation && !reservation.ok) return;
        drip.nextEnrollAt = reservation?.until || now + enrollmentIntervalMs;
        const enrolled = await cdp.evaluate(S.enrollOneSnippet(quest.id, {
          currentCountry: regionCtx.currentCountry,
          regionMap: serializedRegions,
        }));
        if (!current()) return;
        if (!enrolled?.ok || !enrolled.enrolled) {
          if (reservation?.ok) this.questRetryBudget?.settleEnrollment?.(inst.id, reservation, enrollmentIntervalMs, false);
          drip.nextEnrollAt = reservation?.previous || 0;
          const reason = String(enrolled?.reason || '');
          const isPerQuest403 = !inst.trafficHold && !inst.requestNote && (
            enrolled?.status === 403 ||
            hasQuest403(inst, quest.id) ||
            /403|ineligible|not-eligible/i.test(reason) ||
            (reason === 'enroll-unknown_error' && !(Date.now() < (inst.rateLimitedUntil || 0)) && (!enrolled?.status || enrolled.status < 500))
          );
          if (isPerQuest403) {
            if (!this.questExcluded?.(inst, quest.id)) {
              inst.questRunSummary.skipped++;
              if (typeof this.skipQueuedQuest === 'function') {
                this.skipQueuedQuest(inst, quest, 'do không đủ điều kiện hoặc bị từ chối đăng ký (' + (reason || 'HTTP 403') + ')', reason || 'enroll-403');
              } else {
                drip.queue = drip.queue.filter(id => id !== quest.id);
                drip.pending = [...drip.queue];
                this.forgetQueueQuests?.(inst, [quest.id]);
              }
            }
            return;
          }
          if (!inst.trafficHold && !inst.requestNote) {
            this.log(inst, '⚠ Không thể xác minh đăng ký nhiệm vụ; sẽ kiểm tra lại: ' + quest.name);
          }
          return;
        }
        clearQuest403(inst);
        inst.dailyEnrollTimestamps.push(now);
        const settledUntil = reservation?.ok ? this.questRetryBudget?.settleEnrollment?.(inst.id, reservation, enrollmentIntervalMs, true) : null;
        if (Number.isFinite(settledUntil) && settledUntil > 0) drip.nextEnrollAt = settledUntil;
        quest.enrolled = true;
        quest.enrolledAt = enrolled.enrolledAt || now;
        this.emit('instance:drip', {
          id: inst.id,
          queued: drip.queue.length,
          pending: drip.pending,
          paused: drip.paused,
          nextEnrollAt: drip.nextEnrollAt,
          enrollIntervalMs: enrollmentIntervalMs,
          dailyEnrollCount: inst.dailyEnrollTimestamps.length,
          dailyEnrollLimit: dailyLimit,
        });
      }
      const budget = this.questRetryBudget?.take(inst.id, quest.id, Math.max(quest.progress || 0,inst.confirmedQuestProgress?.[quest.id]?.elapsedSeconds||0), quest.enrolledAt);
      if (budget?.waiting) { drip.queue = [...drip.queue.filter(id => id !== quest.id), quest.id]; return; }
      if (budget && !budget.ok) { await this.handleQuestRetryFailure(inst, quest, budget); return; }
      drip.currentQuestId = quest.id;
      let result;
      if (types.includes('PLAY_ACTIVITY')) result = await this.runActivityQuest(inst, quest);
      else if (types.some(t => t.includes('VIDEO'))) result = await this.runVideoQuest(inst, quest, quest.taskTarget);
      else if (types.includes('PLAY_ON_DESKTOP_V2') || types.includes('PLAY_ON_DESKTOP')) result = await this.runGameQuest(inst, quest, quest.taskTarget);
      else if (types.includes('STREAM_ON_DESKTOP')) result = await this.runStreamQuest(inst, quest, quest.taskTarget);
      else if (quest.consoleOnly) result = await this.runConsoleQuest(inst, quest, quest.taskTarget, types.includes('PLAY_ON_PLAYSTATION') ? 3 : 2);
      else result = { ok: false, reason: 'unsupported' };
      if (!current()) return;
      const quest403CooldownOnly = result?.reason === 'cooldown' && !Number.isFinite(result.retryAt) && !(Date.now() < (inst.rateLimitedUntil || 0)) && hasQuest403(inst, quest.id);
      const isQuest403 = !inst.trafficHold && !inst.requestNote && (
        result?.reason === 'quest-forbidden' ||
        quest403CooldownOnly ||
        (hasQuest403(inst, quest.id) && !result?.completed && !['paused', 'changed', 'cooldown', 'identity-changed'].includes(result?.reason))
      );
      if (!isQuest403 && result?.reason === 'cooldown' && Number.isFinite(result.retryAt)) {
        inst.rateLimitedUntil = Math.max(inst.rateLimitedUntil || 0, result.retryAt);
        drip.paused = true;
        this.emit('instance:rate-limit', { id: inst.id, until: inst.rateLimitedUntil });
        this.log(inst, '⚠ Discord yêu cầu chờ giới hạn tốc độ; hàng đợi đã tạm dừng và được giữ nguyên: ' + quest.name);
      } else if (result?.reason === 'verification-required') {
        drip.paused = true;
        this.log(inst, '⚠ Cần xác minh Discord (captcha); đã tạm dừng hàng đợi: ' + quest.name);
      }
      if (result?.completed) {
        inst.questRunSummary ||= { completed: 0, manual: 0, skipped: 0 };
        inst.questRunSummary.completed++;
        if (result.manualClaim) inst.questRunSummary.manual++;
        drip.retryState.delete(quest.id);
        this.forgetQueueQuests(inst, [quest.id]);
        drip.queue = drip.queue.filter(id => id !== quest.id);
        this.emit('quests:finished', { id: inst.id, questId: quest.id, name: quest.name, manualClaim: !!result.manualClaim });
      } else if (isQuest403) {
        drip.retryState?.delete?.(quest.id);
        if (!this.questExcluded?.(inst, quest.id)) {
          inst.questRunSummary ||= { completed: 0, manual: 0, skipped: 0 };
          inst.questRunSummary.skipped++;
          if (typeof this.skipQueuedQuest === 'function') {
            this.skipQueuedQuest(inst, quest, 'do Discord từ chối tiến độ (HTTP 403)', 'quest-403');
          } else {
            drip.queue = drip.queue.filter(id => id !== quest.id);
            drip.pending = [...drip.queue];
            this.forgetQueueQuests?.(inst, [quest.id]);
          }
        }
      } else if (!inst.trafficHold && !inst.requestNote && !['paused', 'cancelled', 'changed', 'cooldown', 'skipped', 'quest-forbidden'].includes(result?.reason)) {
        const previous = drip.retryState.get(quest.id);
        const attempts = (previous && Number(result?.progress)>previous.progress ? 0 : previous?.attempts || 0) + 1;
        if (['voice-required', 'verification-required', 'unsupported', 'unsupported-game-quest', 'identity-changed'].includes(result?.reason) || attempts >= 2) {
          inst.questRunSummary ||= { completed: 0, manual: 0, skipped: 0 };
          inst.questRunSummary.skipped++;
          const humanReason = ({
            'voice-required': 'cần tham gia một kênh thoại trước',
            'verification-required': 'cần xác minh Discord (captcha)',
            'unsupported-game-quest': 'nhiệm vụ chơi game máy tính không được hỗ trợ trong bản dựng này',
            'identity-changed': 'phiên tài khoản đã thay đổi',
            stalled: 'không có tiến độ mới trong 3 phút',
            'request-unconfirmed': 'không thể xác minh yêu cầu với Discord',
            'connection-error': 'lỗi kết nối',
          })[result?.reason] || (result?.reason || 'lỗi kết nối');
          this.skipQueuedQuest(inst, quest, 'không thể hoàn thành: ' + humanReason, result?.reason || 'no-progress');
        } else {
          const backoffMs = Math.min(600000, 120000 * (2 ** Math.max(0, attempts - 1)));
          drip.retryState.set(quest.id, { attempts, progress:Number(result?.progress)||0, retryAt: Date.now() + backoffMs });
          drip.queue = [...drip.queue.filter(id => id !== quest.id), quest.id];
          this.log(inst, '⚠ Nhiệm vụ đã được chuyển sang chế độ chờ (' + Math.round(backoffMs / 60000) + ' phút); các nhiệm vụ khác sẽ tiếp tục: ' + quest.name);
        }
      }
      drip.pending = [...drip.queue];
      drip.currentQuestId = null;
      const now = Date.now();
      inst.dailyEnrollTimestamps = (inst.dailyEnrollTimestamps || []).filter(ts => now - ts < DAY_MS);
      this.emit('instance:drip', {
        id: inst.id,
        queued: drip.queue.length,
        pending: drip.pending,
        paused: drip.paused,
        nextEnrollAt: drip.nextEnrollAt || 0,
        enrollIntervalMs: enrollmentIntervalMs,
        dailyEnrollCount: inst.dailyEnrollTimestamps.length,
        dailyEnrollLimit: dailyLimit,
      });
      if (!drip.queue.length && inst.questRunSummary) {
        this.emit('quests:run-summary', { id: inst.id, ...inst.questRunSummary });
        inst.questRunSummary = null;
      }
    } catch (error) {
      if (current()) this.log(inst, '⚠ Không thể xác minh phản hồi nhiệm vụ; hàng đợi vẫn được giữ nguyên. ' + (error?.code || 'CONNECTION'));
    } finally {
      drip.busy = false;
      if(current()&&!drip.queue.length&&inst.questRunSummary){this.emit('quests:run-summary',{id:inst.id,...inst.questRunSummary});inst.questRunSummary=null;}
    }
  };
}
module.exports = { installNativeQuestController, resolveDailyEnrollLimit };
