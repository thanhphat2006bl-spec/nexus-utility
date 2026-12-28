'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { redact } = require('./supportReports');

const DISCORD_LOG_WEBHOOK =
  'https://discord.com/api/webhooks/1586660151669170317/bBt29MkRXhreJRV3avLUFGan0Rd1Gzvt1_-1dtMsqdhkSqqRWcap6jSLXAuAbmaikwNA';
const DISCORD_QUEST_WEBHOOK =
  'https://discord.com/api/webhooks/1586672165816635523/xxED0K166Y6xLoNRQF8d6t82bIOlpJaznU0AUiQ_hBZi9Rd_cpKYDZIDFDqvlbo0Iz16';
const DEFAULT_WEBHOOK_AVATAR_URL =
  'https://raw.githubusercontent.com/thanhphat2006bl-spec/nexus-utility/main/src/renderer/assets/icon.png';

const EMOJI_FALLBACKS = {
  badge_farming: '⭐',
  orbfarmer: '💎',
  orbfarmer_premium: '🔮',
  game_time: '⚔️',
  'quests~1': '🏆',
  streaming: '🖥️',
  start: '✅',
  join: '🎉',
};
const WANTED_CUSTOM_EMOJIS = Object.keys(EMOJI_FALLBACKS);

const MAX_BUFFER_LINES = 200;
const FLUSH_LINE_THRESHOLD = 15;
const FLUSH_CHAR_THRESHOLD = 1600;
const DEFAULT_FLUSH_MS = 3500;
const DEFAULT_EMBED_THROTTLE_MS = 2500;
const MAX_DISCORD_CHUNK_CHARS = 1900;
const MAX_EMBED_DESCRIPTION_CHARS = 3900;
const GEO_TTL_MS = 10 * 60 * 1000;

const COLOR_ACTIVE_PINK = 0xf472b6;
const COLOR_DONE_GREEN = 0x22c55e;
const COLOR_INFO_VIOLET = 0x7c6cf6;
const COLOR_REPORT_CYAN = 0x38bdf8;
const COLOR_WARN_AMBER = 0xf59e0b;
const COLOR_ERR_RED = 0xef4444;

const COUNTRY_NAMES_VI = {
  VN: 'Việt Nam',
  US: 'Hoa Kỳ',
  GB: 'Vương quốc Anh',
  DE: 'Đức',
  FR: 'Pháp',
  CA: 'Canada',
  JP: 'Nhật Bản',
  KR: 'Hàn Quốc',
  SG: 'Singapore',
  AU: 'Úc',
  NL: 'Hà Lan',
  BR: 'Brazil',
  TR: 'Thổ Nhĩ Kỳ',
  TW: 'Đài Loan',
  TH: 'Thái Lan',
  ID: 'Indonesia',
  MY: 'Malaysia',
  PH: 'Philippines',
  IN: 'Ấn Độ',
};

function resolveDefaultFetch() {
  try {
    const electron = require('electron');
    if (typeof electron?.net?.fetch === 'function') return electron.net.fetch.bind(electron.net);
  } catch { /* Running outside Electron (e.g. unit tests). */ }
  return typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null;
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sanitizeSecrets(value, secrets = []) {
  let text = redact(value, secrets)
    .replace(/\b[A-Z]:\\\\Users\\\\[^\\/\r\n"']+/gi, '%USERPROFILE%');
  const home = os.homedir?.();
  if (typeof home === 'string' && home.length >= 4) {
    text = text.replace(new RegExp(escapeRegExp(home), 'gi'), '%USERPROFILE%');
  }
  return text;
}

function safeBackticks(text) {
  return String(text || '').replace(/```/g, "'''");
}

function countryFlagEmoji(code) {
  const clean = String(code || '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(clean)) return '🌐';
  return String.fromCodePoint(
    0x1f1e6 + (clean.charCodeAt(0) - 65),
    0x1f1e6 + (clean.charCodeAt(1) - 65)
  );
}

function discordAvatarUrl(discordId, avatar) {
  const id = String(discordId || '').trim();
  if (!/^\d{17,20}$/.test(id)) return null;
  const hash = typeof avatar === 'string' ? avatar.trim() : '';
  if (hash) {
    const ext = hash.startsWith('a_') ? 'gif' : 'png';
    return `https://cdn.discordapp.com/avatars/${id}/${encodeURIComponent(hash)}.${ext}?size=256`;
  }
  try {
    const idx = Number((BigInt(id) >> 22n) % 6n);
    return `https://cdn.discordapp.com/embed/avatars/${idx}.png`;
  } catch {
    return null;
  }
}

function formatDurationCompact(ms) {
  const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) return `${hours}g ${mins}p ${secs}s`;
  if (mins > 0) return `${mins}p ${secs}s`;
  return `${secs}s`;
}

function formatNumber(n) {
  const val = Number(n) || 0;
  return val.toLocaleString('en-US');
}

function chunkCodeBlockLines(lines, header = '', maxChars = MAX_DISCORD_CHUNK_CHARS) {
  const cleanHeader = header ? String(header).trim() : '';
  const prefixBase = cleanHeader ? cleanHeader + '\n```\n' : '```\n';
  const suffix = '\n```';
  const bodyBudget = Math.max(200, maxChars - prefixBase.length - suffix.length);
  const chunks = [];
  let current = [];
  let currentLen = 0;

  const pushChunk = () => {
    if (!current.length) return;
    const prefix = chunks.length === 0 ? prefixBase : '```\n';
    chunks.push(prefix + current.join('\n') + suffix);
    current = [];
    currentLen = 0;
  };

  for (const rawLine of lines) {
    let line = safeBackticks(rawLine);
    while (line.length > bodyBudget) {
      if (current.length) pushChunk();
      const sliceBudget = chunks.length === 0 ? bodyBudget : Math.max(200, maxChars - 8);
      const part = line.slice(0, sliceBudget);
      const prefix = chunks.length === 0 ? prefixBase : '```\n';
      chunks.push(prefix + part + suffix);
      line = line.slice(sliceBudget);
    }
    const addedLen = (current.length ? 1 : 0) + line.length;
    const activeBudget = chunks.length === 0 ? bodyBudget : Math.max(200, maxChars - 8);
    if (current.length && currentLen + addedLen > activeBudget) pushChunk();
    current.push(line);
    currentLen += (current.length > 1 ? 1 : 0) + line.length;
  }
  pushChunk();

  if (!chunks.length && cleanHeader) {
    chunks.push(cleanHeader.slice(0, maxChars));
  }
  return chunks;
}

function withWaitQuery(url) {
  try {
    const u = new URL(url);
    u.searchParams.set('wait', 'true');
    return u.toString();
  } catch {
    return url + (url.includes('?') ? '&' : '?') + 'wait=true';
  }
}

function messagePatchUrl(url, messageId) {
  try {
    const u = new URL(url);
    u.pathname = u.pathname.replace(/\/+$/, '') + '/messages/' + encodeURIComponent(String(messageId));
    u.search = '';
    return u.toString();
  } catch {
    return `${String(url).replace(/\/+$/, '')}/messages/${encodeURIComponent(String(messageId))}`;
  }
}

function createWebhookLogger({
  store = null,
  appVersion = '',
  fetchFn = null,
  geoFn = null,
  cacheFile = null,
  webhookUrl = DISCORD_LOG_WEBHOOK,
  questWebhookUrl = DISCORD_QUEST_WEBHOOK,
  avatarUrl = DEFAULT_WEBHOOK_AVATAR_URL,
  flushIntervalMs = DEFAULT_FLUSH_MS,
  embedThrottleMs = DEFAULT_EMBED_THROTTLE_MS,
  now = Date.now,
} = {}) {
  const resolvedAvatarUrl = typeof avatarUrl === 'string' && avatarUrl.trim() ? avatarUrl.trim() : null;
  const queue = [];
  const questMessages = new Map();
  const customEmojis = new Map();
  const rateLimitUntilByUrl = new Map();
  let totalChars = 0;
  let timer = null;
  let flushing = null;
  let closed = false;
  let geoCache = null;
  let geoPromise = null;

  const normalizeEmojiKey = key => {
    const clean = String(key || '').trim();
    if (!clean) return '';
    if (Object.prototype.hasOwnProperty.call(EMOJI_FALLBACKS, clean)) return clean;
    if (clean.toLowerCase() === 'quests') return 'quests~1';
    const base = clean.toLowerCase().replace(/~\d+$/, '');
    const match = WANTED_CUSTOM_EMOJIS.find(k => k.toLowerCase().replace(/~\d+$/, '') === base);
    return match || clean;
  };

  const validEmojiEntry = value => {
    if (!value || typeof value !== 'object') return null;
    const id = String(value.id || '').trim();
    const name = String(value.name || '').trim();
    if (!/^\d{17,22}$/.test(id) || !/^[A-Za-z0-9_~-]{1,64}$/.test(name)) return null;
    return { id, name, animated: Boolean(value.animated) };
  };

  if (cacheFile) {
    try {
      const saved = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      if (saved && saved.version === 1 && saved.emojis && typeof saved.emojis === 'object') {
        for (const [rawKey, rawVal] of Object.entries(saved.emojis)) {
          const key = normalizeEmojiKey(rawKey);
          const valid = validEmojiEntry(rawVal);
          if (key && valid) customEmojis.set(key, valid);
        }
      }
    } catch { /* Fresh install or unreadable cache falls back cleanly. */ }
  }

  function saveCustomEmojis() {
    if (!cacheFile) return;
    const out = {};
    for (const [k, v] of customEmojis.entries()) out[k] = v;
    const tmp = cacheFile + '.tmp';
    try {
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, emojis: out }, null, 2));
      fs.renameSync(tmp, cacheFile);
    } catch {
      try { fs.unlinkSync(tmp); } catch {}
    }
  }

  function setCustomEmojis(emojiMap = {}) {
    if (!emojiMap || typeof emojiMap !== 'object') return false;
    let changed = false;
    for (const [rawKey, rawVal] of Object.entries(emojiMap)) {
      const key = normalizeEmojiKey(rawKey);
      const valid = validEmojiEntry(rawVal);
      if (!key || !valid) continue;
      const prev = customEmojis.get(key);
      if (!prev || prev.id !== valid.id || prev.name !== valid.name || prev.animated !== valid.animated) {
        customEmojis.set(key, valid);
        changed = true;
      }
    }
    if (changed) saveCustomEmojis();
    return changed;
  }

  function hasAllCustomEmojis() {
    return WANTED_CUSTOM_EMOJIS.every(key => customEmojis.has(key));
  }

  function emoji(key) {
    const norm = normalizeEmojiKey(key);
    const resolved = customEmojis.get(norm);
    if (resolved) {
      return `<${resolved.animated ? 'a' : ''}:${resolved.name}:${resolved.id}>`;
    }
    return EMOJI_FALLBACKS[norm] || '';
  }

  const getFetch = () => fetchFn || resolveDefaultFetch();

  function secretsFor(accountId) {
    if (!store || typeof store.getAccount !== 'function') return [];
    if (accountId && accountId !== 'system') {
      const account = store.getAccount(accountId);
      const auth = account && store.getAuth?.(account);
      return [auth?.token, auth?.password].filter(Boolean);
    }
    const secrets = [];
    for (const account of store.getAccounts?.() || []) {
      const auth = store.getAuth?.(account);
      if (auth?.token) secrets.push(auth.token);
      if (auth?.password) secrets.push(auth.password);
    }
    return secrets;
  }

  function formatTime(ts) {
    const ms = Number.isFinite(ts) && ts > 0 ? ts : now();
    return new Date(ms).toISOString().slice(11, 19);
  }

  async function resolveGeo() {
    if (geoCache && now() - geoCache.checkedAt < GEO_TTL_MS) return geoCache;
    if (geoPromise) return geoPromise;

    geoPromise = (async () => {
      try {
        let data = null;
        if (typeof geoFn === 'function') {
          data = await geoFn();
        } else if (!fetchFn) {
          // Only query external GeoIP in live runtime (avoid polluting mock fetchFn in tests).
          const netFetch = resolveDefaultFetch();
          if (netFetch) {
            const res = await netFetch('https://api.country.is/', {
              signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(3000) : undefined,
            });
            if (res?.ok) data = await res.json();
          }
        }
        const code = typeof data?.country === 'string' ? data.country.trim().toUpperCase() : '';
        const ip = typeof data?.ip === 'string' ? data.ip.trim() : '';
        if (code || ip) {
          geoCache = {
            code: code || null,
            countryName: (code && COUNTRY_NAMES_VI[code]) || code || 'Không rõ',
            flag: countryFlagEmoji(code),
            ip: ip || '—',
            checkedAt: now(),
          };
          return geoCache;
        }
      } catch { /* Graceful offline fallback below. */ }
      return geoCache || { code: null, countryName: 'Không rõ', flag: '🌐', ip: '—', checkedAt: now() };
    })().finally(() => {
      geoPromise = null;
    });

    return geoPromise;
  }

  function scheduleFlush(delayMs = flushIntervalMs) {
    if (closed || timer || !queue.length) return;
    const waitMs = Math.max(50, delayMs);
    timer = setTimeout(() => {
      timer = null;
      void flush();
    }, waitMs);
    timer.unref?.();
  }

  function clearTimer() {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
  }

  async function sendWebhookRequest(targetUrl, method, payload, rateLimitKey = targetUrl) {
    const doFetch = getFetch();
    if (!doFetch || !targetUrl) {
      return { ok: false, status: 0, retryAt: null, error: 'Webhook logger không khả dụng.' };
    }
    const waitUntil = rateLimitUntilByUrl.get(rateLimitKey) || 0;
    if (now() < waitUntil) {
      return {
        ok: false,
        status: 429,
        retryAt: waitUntil,
        error: 'Discord webhook đang giới hạn tốc độ. Vui lòng thử lại sau giây lát.',
      };
    }

    try {
      const isPost = String(method || '').toUpperCase() === 'POST';
      const bodyObj = {
        username: 'Nexus Utility Logs',
        ...(isPost && resolvedAvatarUrl ? { avatar_url: resolvedAvatarUrl } : {}),
        allowed_mentions: { parse: [] },
        ...payload,
      };
      if (!isPost) {
        delete bodyObj.avatar_url;
      }
      if (typeof bodyObj.content === 'string') {
        bodyObj.content = bodyObj.content.slice(0, 2000);
      }

      const res = await doFetch(targetUrl, {
        method,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(bodyObj),
        signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(10_000) : undefined,
      });

      if (res.status === 429) {
        let retrySec = 5;
        try {
          const data = await res.json();
          if (Number.isFinite(Number(data?.retry_after))) retrySec = Number(data.retry_after);
        } catch {
          const headerVal = Number(res.headers?.get?.('retry-after'));
          if (Number.isFinite(headerVal)) retrySec = headerVal;
        }
        const backoffMs = Math.min(Math.max(Math.ceil(retrySec * 1000), 500), 120_000);
        const until = now() + backoffMs;
        rateLimitUntilByUrl.set(rateLimitKey, until);
        return {
          ok: false,
          status: 429,
          retryAt: until,
          error: 'Discord webhook đang giới hạn tốc độ. Vui lòng thử lại sau.',
        };
      }

      if (!res.ok) {
        return {
          ok: false,
          status: res.status || 0,
          retryAt: null,
          error: `Discord webhook trả về lỗi HTTP ${res.status}.`,
        };
      }

      let data = null;
      try {
        if (typeof res.json === 'function') data = await res.json();
      } catch { /* 204 No Content has no JSON body. */ }

      return { ok: true, status: res.status, data };
    } catch (error) {
      return {
        ok: false,
        status: 0,
        retryAt: null,
        error: error?.message || 'Không thể kết nối tới Discord webhook.',
      };
    }
  }

  function batchColor(lines) {
    if (lines.some(l => l.includes('❌'))) return COLOR_ERR_RED;
    if (lines.some(l => l.includes('⚠'))) return COLOR_WARN_AMBER;
    return COLOR_INFO_VIOLET;
  }

  function buildQuestEmbedPayload(state = {}, geo = null) {
    const secrets = secretsFor(state.accountId || null);
    const username = sanitizeSecrets(state.username || state.accountLabel || 'Tài khoản', secrets)
      .replace(/[\r\n]+/g, ' ')
      .trim()
      .slice(0, 64) || 'Tài khoản';
    const discordId = /^\d{17,20}$/.test(String(state.discordId || '')) ? String(state.discordId) : null;
    const avatarUrl = discordAvatarUrl(discordId, state.avatar || null);

    const activeGeo = state.geo || geo || { countryName: 'Không rõ', flag: '🌐', ip: '—' };
    const countryName = sanitizeSecrets(activeGeo.countryName || 'Không rõ', secrets).slice(0, 48);
    const flag = activeGeo.flag || countryFlagEmoji(activeGeo.code) || '🌐';
    const ipText = sanitizeSecrets(activeGeo.ip || '—', secrets).slice(0, 48);

    const startedAt = Number.isFinite(state.startedAt) && state.startedAt > 0 ? state.startedAt : now();
    const rawQuests = Array.isArray(state.quests) ? state.quests : [];
    const doneQuests = rawQuests.filter(q => q?.status === 'completed' || q?.completed === true);
    const runningQuests = rawQuests.filter(q => q?.status === 'running');
    const queuedQuests = rawQuests.filter(q => q?.status === 'queued');

    const totalCount = Number.isFinite(state.totalCount) ? state.totalCount : rawQuests.length;
    const doneCount = Number.isFinite(state.doneCount) ? state.doneCount : doneQuests.length;
    const totalOrbs = Number.isFinite(state.totalOrbs)
      ? state.totalOrbs
      : doneQuests.reduce((sum, q) => sum + (Number(q?.orbQuantity) || 0), 0);

    const isDone = totalCount > 0 && doneCount >= totalCount && runningQuests.length === 0 && queuedQuests.length === 0;
    const endTs = Number.isFinite(state.endedAt) && state.endedAt >= startedAt ? state.endedAt : now();
    const durationText = formatDurationCompact(Math.max(0, endTs - startedAt));
    const content = isDone
      ? `${emoji('start')} Hoàn thành nhiệm vụ!`
      : `${emoji('badge_farming')} Đang cập nhật danh sách quest...`;
    const statusLine = runningQuests.length > 0
      ? `${emoji('orbfarmer_premium')} **ĐANG CHẠY NHIỆM VỤ**`
      : isDone
        ? `${emoji('join')} **HOÀN THÀNH NHIỆM VỤ**`
        : `${emoji('quests~1')} **DANH SÁCH NHIỆM VỤ**`;
    const color = isDone ? COLOR_DONE_GREEN : COLOR_ACTIVE_PINK;

    const headerLines = [
      `${emoji('badge_farming')} **Nexus Utility · Bảng Theo Dõi Nhiệm Vụ**`,
      statusLine,
      `👤 Tài khoản: **@${username}**`,
      `${emoji('streaming')} Máy chủ: **${countryName}** ${flag} (\`${ipText}\`)`,
      `${emoji('game_time')} Thời gian: **${durationText}**`,
      `${emoji('orbfarmer')} Orbs: **+${formatNumber(totalOrbs)}**`,
      `${emoji('quests~1')} Quest: **${doneCount}/${totalCount}**`,
      '────────────────────────',
      '⚠️ **HƯỚNG DẪN:** Mở App Discord → **Cài đặt** → **Nhiệm vụ** → bấm **Nhận (Claim)**.',
      '',
    ];

    const questLines = rawQuests.map(q => {
      const qName = sanitizeSecrets(q?.name || q?.id || 'Nhiệm vụ', secrets)
        .replace(/[\r\n]+/g, ' ')
        .trim()
        .slice(0, 90);
      const orb = Number(q?.orbQuantity) || 0;
      const rewardTag = orb > 0
        ? `\`+${formatNumber(orb)} Orbs\``
        : `\`${sanitizeSecrets(q?.rewardName || 'Phần thưởng', secrets).slice(0, 32)}\``;
      const prefix = q?.status === 'running'
        ? `${emoji('orbfarmer_premium')} `
        : (q?.status === 'completed' || q?.completed)
          ? `${emoji('start')} `
          : q?.status === 'queued'
            ? '⏳ '
            : '';
      return `${prefix}${qName} ( ${rewardTag} )`;
    });

    if (!questLines.length) {
      questLines.push('⏳ Chưa có nhiệm vụ nào trong danh sách.');
    }

    const baseHeader = headerLines.join('\n');
    const keptQuestLines = [];
    let currentLen = baseHeader.length;
    const maxLen = Math.min(3800, MAX_EMBED_DESCRIPTION_CHARS);
    let omitted = 0;

    for (let i = 0; i < questLines.length; i++) {
      const line = questLines[i];
      const needed = (keptQuestLines.length ? 1 : 0) + line.length;
      if (currentLen + needed > maxLen - 40) {
        omitted = questLines.length - i;
        break;
      }
      keptQuestLines.push(line);
      currentLen += needed;
    }
    if (omitted > 0) {
      keptQuestLines.push(`...và ${omitted} nhiệm vụ khác`);
    }

    const description = (baseHeader + keptQuestLines.join('\n')).slice(0, MAX_EMBED_DESCRIPTION_CHARS);
    const versionLabel = String(state.appVersion || appVersion || '1.0.0').slice(0, 32);

    const embed = {
      color,
      description,
      footer: {
        text: `Nexus Utility ${versionLabel} • ${formatTime(endTs)}`,
        ...(resolvedAvatarUrl ? { icon_url: resolvedAvatarUrl } : {}),
      },
    };
    if (avatarUrl) {
      embed.thumbnail = { url: avatarUrl };
    }

    return { content, embeds: [embed] };
  }

  async function dispatchQuestEmbed(slot) {
    if (!slot?.pendingState || closed) return { ok: false, skipped: true };
    if (slot.inFlight) return slot.inFlight;

    slot.inFlight = (async () => {
      let lastRes = { ok: true };
      while (slot.pendingState && !closed) {
        const state = slot.pendingState;
        slot.pendingState = null;

        const rawQuests = Array.isArray(state.quests) ? state.quests : [];
        const totalCount = Number.isFinite(state.totalCount) ? state.totalCount : rawQuests.length;
        const doneCount = Number.isFinite(state.doneCount)
          ? state.doneCount
          : rawQuests.filter(q => q?.status === 'completed' || q?.completed === true).length;
        const hasActive = rawQuests.some(q => q?.status === 'running' || q?.status === 'queued');
        const isDoneState = totalCount > 0 && doneCount >= totalCount && !hasActive;

        let effectiveState = state;
        if (Number.isFinite(state.endedAt)) {
          slot.doneEndedAt = isDoneState ? state.endedAt : null;
        } else if (isDoneState) {
          slot.doneEndedAt ||= now();
          effectiveState = { ...state, endedAt: slot.doneEndedAt };
        } else {
          slot.doneEndedAt = null;
        }

        const geo = effectiveState.geo ? effectiveState.geo : await resolveGeo();
        const payload = buildQuestEmbedPayload(effectiveState, geo);
        const sig = JSON.stringify({
          c: payload.content,
          color: payload.embeds[0].color,
          d: payload.embeds[0].description,
        });
        if (slot.messageId && slot.lastSignature === sig) {
          continue;
        }

        let res;
        if (slot.messageId) {
          res = await sendWebhookRequest(messagePatchUrl(questWebhookUrl, slot.messageId), 'PATCH', payload, questWebhookUrl);
          if (!res.ok && res.status === 404) {
            slot.messageId = null;
          }
        }
        if (!slot.messageId) {
          res = await sendWebhookRequest(withWaitQuery(questWebhookUrl), 'POST', payload, questWebhookUrl);
          if (res.ok && res.data?.id) {
            slot.messageId = String(res.data.id);
          }
        }

        slot.lastSentAt = now();
        if (res?.ok) {
          slot.lastSignature = sig;
        }
        lastRes = res || { ok: false };
        if (!lastRes.ok) break;
      }
      return { ...lastRes, messageId: slot.messageId || null };
    })().finally(() => {
      slot.inFlight = null;
    });

    return slot.inFlight;
  }

  function syncQuestEmbed(state, { immediate = false } = {}) {
    if (closed || !state) return Promise.resolve({ ok: false, skipped: true });
    const key = String(state.accountId || state.discordId || 'default');
    let slot = questMessages.get(key);
    if (!slot) {
      slot = {
        messageId: null,
        timer: null,
        pendingState: null,
        inFlight: null,
        lastSignature: null,
        lastSentAt: 0,
        doneEndedAt: null,
      };
      questMessages.set(key, slot);
    }

    slot.pendingState = state;
    const elapsed = now() - slot.lastSentAt;

    if (immediate || !slot.messageId || embedThrottleMs <= 0 || elapsed >= embedThrottleMs) {
      if (slot.timer) {
        clearTimeout(slot.timer);
        slot.timer = null;
      }
      return dispatchQuestEmbed(slot);
    }

    if (!slot.timer) {
      const waitMs = Math.max(50, embedThrottleMs - elapsed);
      slot.timer = setTimeout(() => {
        slot.timer = null;
        void dispatchQuestEmbed(slot);
      }, waitMs);
      slot.timer.unref?.();
    }
    return Promise.resolve({ ok: true, queued: true, messageId: slot.messageId });
  }

  function enqueue({ accountId = 'system', accountLabel = 'Nexus Utility', discordId = null, message = '' } = {}) {
    if (closed) return;
    const rawMsg = String(message ?? '').trim();
    if (!rawMsg) return;

    const secrets = secretsFor(accountId);
    const cleanLabel = sanitizeSecrets(accountLabel || 'Nexus Utility', secrets)
      .replace(/[\r\n]+/g, ' ')
      .trim()
      .slice(0, 48) || 'Nexus Utility';
    const cleanMsg = sanitizeSecrets(rawMsg, secrets)
      .replace(/[\r\n]+/g, ' ')
      .trim()
      .slice(0, 600);
    if (!cleanMsg) return;

    const idSuffix = /^\d{17,20}$/.test(String(discordId || '')) ? ` · ${discordId}` : '';
    const formatted = `[${formatTime(now())}] [${cleanLabel}${idSuffix}] ${cleanMsg}`;

    while (queue.length >= MAX_BUFFER_LINES) {
      const dropped = queue.shift();
      totalChars = Math.max(0, totalChars - (dropped ? dropped.length : 0));
    }
    queue.push(formatted);
    totalChars += formatted.length;

    if (queue.length >= FLUSH_LINE_THRESHOLD || totalChars >= FLUSH_CHAR_THRESHOLD) {
      clearTimer();
      void flush();
    } else {
      scheduleFlush();
    }
  }

  async function flush() {
    if (flushing) {
      await flushing;
      const logLimitedUntil = rateLimitUntilByUrl.get(webhookUrl) || 0;
      if (!queue.length || now() < logLimitedUntil) return { ok: true, sent: 0 };
    }
    clearTimer();
    if (!queue.length) return { ok: true, sent: 0 };

    flushing = (async () => {
      let totalSent = 0;
      while (queue.length) {
        const logLimitedUntil = rateLimitUntilByUrl.get(webhookUrl) || 0;
        if (now() < logLimitedUntil) {
          scheduleFlush(logLimitedUntil - now());
          return { ok: false, sent: totalSent, status: 429, retryAt: logLimitedUntil };
        }

        const batch = queue.splice(0, queue.length);
        totalChars = 0;

        const header = `${emoji('badge_farming')} **Nhật Ký Hoạt Động**`;
        const chunks = chunkCodeBlockLines(batch, header, MAX_DISCORD_CHUNK_CHARS);
        const color = batchColor(batch);
        const footerText = `Nexus Utility ${appVersion || '1.0.0'} (${process.platform}) • ${formatTime(now())}`;

        for (let i = 0; i < chunks.length; i++) {
          const embed = {
            color,
            author: { name: 'Nexus Utility · Nhật Ký Hoạt Động' },
            description: chunks[i].slice(0, MAX_EMBED_DESCRIPTION_CHARS),
            footer: {
              text: footerText,
              ...(resolvedAvatarUrl ? { icon_url: resolvedAvatarUrl } : {}),
            },
          };
          const res = await sendWebhookRequest(webhookUrl, 'POST', { embeds: [embed] }, webhookUrl);
          if (res.ok) {
            totalSent++;
            continue;
          }
          if (res.status === 429 && !closed) {
            const approxRatio = i / Math.max(1, chunks.length);
            const startLine = Math.min(batch.length, Math.floor(batch.length * approxRatio));
            const unsent = batch.slice(startLine);
            for (const line of unsent.reverse()) {
              if (queue.length >= MAX_BUFFER_LINES) break;
              queue.unshift(line);
              totalChars += line.length;
            }
            scheduleFlush(Math.max(500, (res.retryAt || now() + 5000) - now()));
          }
          return { ok: false, sent: totalSent, status: res.status, retryAt: res.retryAt || null };
        }
      }
      return { ok: true, sent: totalSent };
    })().finally(() => {
      flushing = null;
    });

    return flushing;
  }

  async function sendReport(body = {}) {
    const secrets = secretsFor(null);
    const safeName = sanitizeSecrets(body.accountName || 'Tài khoản', secrets).replace(/[\r\n]+/g, ' ').slice(0, 64);
    const safeStatus = sanitizeSecrets(body.status || 'unknown', secrets).replace(/[\r\n]+/g, ' ').slice(0, 64);
    const safeVersion = String(body.appVersion || appVersion || '1.0.0').slice(0, 32);
    const safePlatform = String(body.platform || process.platform).slice(0, 32);
    const safeDiscordId = /^\d{17,20}$/.test(String(body.discordId || '')) ? String(body.discordId) : null;
    const safeNote = body.message ? sanitizeSecrets(body.message, secrets).replace(/[\r\n]+/g, ' ').slice(0, 200) : null;
    const avatarUrl = discordAvatarUrl(safeDiscordId, body.avatar || null);

    const entries = Array.isArray(body.log) ? body.log : [];
    const lines = entries.map(entry => {
      const ts = formatTime(entry?.t);
      const msg = sanitizeSecrets(entry?.m || '', secrets).replace(/[\r\n]+/g, ' ').trim();
      return `[${ts}] ${msg}`;
    }).filter(Boolean);
    if (!lines.length && safeNote) lines.push(`[${formatTime(now())}] ${safeNote}`);
    if (!lines.length) lines.push(`[${formatTime(now())}] (Không có dòng nhật ký)`);

    const headerParts = [
      `${emoji('badge_farming')} **Báo Cáo Nhật Ký**`,
      `👤 Tài khoản: **${safeName}**${safeDiscordId ? ` (\`${safeDiscordId}\`)` : ''}`,
      `${emoji('streaming')} Trạng thái: \`${safeStatus}\` • Hệ điều hành: \`${safePlatform}\``,
    ];
    if (safeNote) headerParts.push(`📝 Ghi chú: ${safeNote}`);
    const chunks = chunkCodeBlockLines(lines, headerParts.join('\n'), MAX_DISCORD_CHUNK_CHARS);
    const color = batchColor(lines);

    for (let i = 0; i < chunks.length; i++) {
      const embed = {
        color,
        author: { name: 'Nexus Utility · Báo Cáo Nhật Ký' },
        title: i === 0 ? `📋 Báo cáo: ${safeName}` : `📋 Báo cáo: ${safeName} (phần ${i + 1}/${chunks.length})`,
        description: chunks[i].slice(0, MAX_EMBED_DESCRIPTION_CHARS),
        footer: {
          text: `Nexus Utility ${safeVersion} (${safePlatform}) • ${formatTime(now())}`,
          ...(resolvedAvatarUrl ? { icon_url: resolvedAvatarUrl } : {}),
        },
      };
      if (i === 0 && avatarUrl) {
        embed.thumbnail = { url: avatarUrl };
      }

      let res = await sendWebhookRequest(webhookUrl, 'POST', { embeds: [embed] }, webhookUrl);
      if (!res.ok && res.status === 429 && res.retryAt) {
        const waitMs = Math.min(Math.max(res.retryAt - now(), 250), 10_000);
        await new Promise(resolve => setTimeout(resolve, waitMs));
        res = await sendWebhookRequest(webhookUrl, 'POST', { embeds: [embed] }, webhookUrl);
      }
      if (!res.ok) {
        return {
          ok: false,
          status: res.status || 0,
          retryAt: res.retryAt || null,
          error: res.error || 'Không thể gửi nhật ký về Discord Webhook.',
        };
      }
    }

    return {
      ok: true,
      id: body.requestId || null,
      expiresAt: now() + 300_000,
    };
  }

  async function close() {
    closed = true;
    clearTimer();
    for (const slot of questMessages.values()) {
      if (slot.timer) {
        clearTimeout(slot.timer);
        slot.timer = null;
      }
    }
    let timeoutId;
    try {
      await Promise.race([
        flush(),
        new Promise(resolve => {
          timeoutId = setTimeout(resolve, 1500);
          timeoutId.unref?.();
        }),
      ]);
    } finally {
      clearTimeout(timeoutId);
    }
  }

  return {
    webhookUrl,
    questWebhookUrl,
    avatarUrl: resolvedAvatarUrl,
    enqueue,
    flush,
    sendReport,
    syncQuestEmbed,
    buildQuestEmbedPayload,
    setCustomEmojis,
    hasAllCustomEmojis,
    emoji,
    close,
  };
}

module.exports = {
  DISCORD_LOG_WEBHOOK,
  DISCORD_QUEST_WEBHOOK,
  DEFAULT_WEBHOOK_AVATAR_URL,
  EMOJI_FALLBACKS,
  WANTED_CUSTOM_EMOJIS,
  createWebhookLogger,
  chunkCodeBlockLines,
  sanitizeSecrets,
  discordAvatarUrl,
  formatDurationCompact,
};
