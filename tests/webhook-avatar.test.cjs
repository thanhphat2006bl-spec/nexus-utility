'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DEFAULT_WEBHOOK_AVATAR_URL,
  createWebhookLogger,
} = require('../src/main/webhookLogger');
const { SupportReports } = require('../src/main/supportReports');

const STUB_LOG_WEBHOOK = 'https://discord.com/api/webhooks/0/test';
const STUB_QUEST_WEBHOOK = 'https://discord.com/api/webhooks/0/test-quest';

function createMockFetch({ responses = [] } = {}) {
  const calls = [];
  let idx = 0;
  const fetchFn = async (url, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : null;
    calls.push({ url: String(url), method: options.method || 'GET', body });
    const next = responses[idx] || { ok: true, status: 200, data: { id: `msg-${idx + 1}` } };
    idx++;
    return {
      ok: next.ok !== undefined ? next.ok : true,
      status: next.status !== undefined ? next.status : 200,
      headers: { get: () => null },
      json: async () => next.data ?? { id: `msg-${idx}` },
    };
  };
  return { fetchFn, calls };
}

test('DEFAULT_WEBHOOK_AVATAR_URL matches the Nexus Utility icon asset URL and is used by default', () => {
  assert.equal(
    DEFAULT_WEBHOOK_AVATAR_URL,
    'https://raw.githubusercontent.com/thanhphat2006bl-spec/nexus-utility/main/src/renderer/assets/icon.png'
  );
  const logger = createWebhookLogger({
    webhookUrl: STUB_LOG_WEBHOOK,
    questWebhookUrl: STUB_QUEST_WEBHOOK,
  });
  assert.equal(logger.avatarUrl, DEFAULT_WEBHOOK_AVATAR_URL);
});

test('flush activity logs sends avatar_url equal to DEFAULT_WEBHOOK_AVATAR_URL on POST', async () => {
  const { fetchFn, calls } = createMockFetch();
  const logger = createWebhookLogger({
    appVersion: '1.0.6',
    fetchFn,
    webhookUrl: STUB_LOG_WEBHOOK,
    questWebhookUrl: STUB_QUEST_WEBHOOK,
    flushIntervalMs: 60_000,
  });

  logger.enqueue({ accountId: 'acc-1', accountLabel: 'Main', message: 'Started session' });
  const res = await logger.flush();
  await logger.close();

  assert.equal(res.ok, true);
  assert.equal(res.sent, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, STUB_LOG_WEBHOOK);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].body.username, 'Nexus Utility Logs');
  assert.equal(calls[0].body.avatar_url, DEFAULT_WEBHOOK_AVATAR_URL);
  assert.equal(calls[0].body.embeds[0].footer.icon_url, DEFAULT_WEBHOOK_AVATAR_URL);
});

test('syncQuestEmbed sends avatar_url on initial POST and omits avatar_url on PATCH updates', async () => {
  const { fetchFn, calls } = createMockFetch({
    responses: [
      { ok: true, status: 200, data: { id: 'quest-msg-1' } },
      { ok: true, status: 200, data: { id: 'quest-msg-1' } },
      { ok: false, status: 404, data: {} },
      { ok: true, status: 200, data: { id: 'quest-msg-2' } },
    ],
  });
  let tick = 10_000;
  const logger = createWebhookLogger({
    appVersion: '1.0.6',
    fetchFn,
    geoFn: async () => ({ country: 'VN', ip: '198.51.100.10' }),
    webhookUrl: STUB_LOG_WEBHOOK,
    questWebhookUrl: STUB_QUEST_WEBHOOK,
    embedThrottleMs: 0,
    now: () => tick,
  });

  const first = await logger.syncQuestEmbed({
    accountId: 'acc-1',
    username: 'tester',
    quests: [{ id: 'q1', name: 'Quest One', orbQuantity: 700, status: 'running' }],
  });
  assert.equal(first.ok, true);
  assert.equal(first.messageId, 'quest-msg-1');

  tick += 5000;
  const second = await logger.syncQuestEmbed({
    accountId: 'acc-1',
    username: 'tester',
    quests: [{ id: 'q1', name: 'Quest One', orbQuantity: 700, status: 'completed' }],
  });
  assert.equal(second.ok, true);

  tick += 5000;
  const third = await logger.syncQuestEmbed({
    accountId: 'acc-1',
    username: 'tester',
    quests: [{ id: 'q1', name: 'Quest Two', orbQuantity: 1000, status: 'running' }],
  });
  assert.equal(third.ok, true);
  assert.equal(third.messageId, 'quest-msg-2');
  await logger.close();

  assert.equal(calls.length, 4);

  // Initial POST creation includes avatar_url and ?wait=true
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url, `${STUB_QUEST_WEBHOOK}?wait=true`);
  assert.equal(calls[0].body.avatar_url, DEFAULT_WEBHOOK_AVATAR_URL);
  assert.equal(calls[0].body.embeds[0].footer.icon_url, DEFAULT_WEBHOOK_AVATAR_URL);

  // Subsequent PATCH omits avatar_url
  assert.equal(calls[1].method, 'PATCH');
  assert.equal(calls[1].url, `${STUB_QUEST_WEBHOOK}/messages/quest-msg-1`);
  assert.equal(Object.prototype.hasOwnProperty.call(calls[1].body, 'avatar_url'), false);
  assert.equal(calls[1].body.embeds[0].footer.icon_url, DEFAULT_WEBHOOK_AVATAR_URL);

  // 404 PATCH omits avatar_url, fallback POST re-includes avatar_url
  assert.equal(calls[2].method, 'PATCH');
  assert.equal(Object.prototype.hasOwnProperty.call(calls[2].body, 'avatar_url'), false);
  assert.equal(calls[3].method, 'POST');
  assert.equal(calls[3].url, `${STUB_QUEST_WEBHOOK}?wait=true`);
  assert.equal(calls[3].body.avatar_url, DEFAULT_WEBHOOK_AVATAR_URL);
});

test('sendReport and SupportReports upload include avatar_url on POST payloads', async () => {
  const { fetchFn, calls } = createMockFetch();
  const logger = createWebhookLogger({
    appVersion: '1.0.6',
    fetchFn,
    webhookUrl: STUB_LOG_WEBHOOK,
    questWebhookUrl: STUB_QUEST_WEBHOOK,
  });

  const store = {
    getAccount: id => (id === 'acc-1' ? { id: 'acc-1', label: 'Alpha', discordId: '123456789012345678' } : null),
    getAuth: () => null,
  };
  const manager = {
    instances: new Map([['acc-1', { log: [{ t: 1_700_000_000_000, m: 'Diagnostic line' }] }]]),
    getSnapshot: () => ({ status: 'running', user: { id: '123456789012345678', username: 'Alpha' } }),
  };
  const reports = new SupportReports({
    store,
    manager,
    appVersion: '1.0.6',
    upload: body => logger.sendReport(body),
  });

  const res = await reports.send('acc-1', 'log');
  await logger.close();

  assert.equal(res.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url, STUB_LOG_WEBHOOK);
  assert.equal(calls[0].body.avatar_url, DEFAULT_WEBHOOK_AVATAR_URL);
  assert.equal(calls[0].body.embeds[0].footer.icon_url, DEFAULT_WEBHOOK_AVATAR_URL);
});

test('custom avatarUrl overrides DEFAULT_WEBHOOK_AVATAR_URL across POST paths while keeping PATCH clean', async () => {
  const customAvatar = 'https://example.com/custom-nexus-avatar.png';
  const { fetchFn, calls } = createMockFetch({
    responses: [
      { ok: true, status: 200, data: { id: 'log-1' } },
      { ok: true, status: 200, data: { id: 'quest-1' } },
      { ok: true, status: 200, data: { id: 'quest-1' } },
      { ok: true, status: 200, data: { id: 'report-1' } },
    ],
  });
  const logger = createWebhookLogger({
    appVersion: '1.0.6',
    fetchFn,
    geoFn: async () => ({ country: 'US', ip: '203.0.113.5' }),
    webhookUrl: STUB_LOG_WEBHOOK,
    questWebhookUrl: STUB_QUEST_WEBHOOK,
    avatarUrl: customAvatar,
    embedThrottleMs: 0,
  });

  assert.equal(logger.avatarUrl, customAvatar);

  logger.enqueue({ accountId: 'acc-1', accountLabel: 'Main', message: 'Custom avatar flush' });
  await logger.flush();

  await logger.syncQuestEmbed({
    accountId: 'acc-1',
    username: 'tester',
    quests: [{ id: 'q1', name: 'Quest One', orbQuantity: 500, status: 'running' }],
  });
  await logger.syncQuestEmbed({
    accountId: 'acc-1',
    username: 'tester',
    quests: [{ id: 'q1', name: 'Quest One', orbQuantity: 500, status: 'completed' }],
  });

  await logger.sendReport({
    requestId: 'a'.repeat(32),
    accountName: 'tester',
    status: 'running',
    log: [{ t: 1_700_000_000_000, m: 'Report entry' }],
  });
  await logger.close();

  assert.equal(calls.length, 4);
  // flush POST
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].body.avatar_url, customAvatar);
  assert.equal(calls[0].body.embeds[0].footer.icon_url, customAvatar);
  // syncQuestEmbed POST
  assert.equal(calls[1].method, 'POST');
  assert.equal(calls[1].body.avatar_url, customAvatar);
  assert.equal(calls[1].body.embeds[0].footer.icon_url, customAvatar);
  // syncQuestEmbed PATCH
  assert.equal(calls[2].method, 'PATCH');
  assert.equal(Object.prototype.hasOwnProperty.call(calls[2].body, 'avatar_url'), false);
  assert.equal(calls[2].body.embeds[0].footer.icon_url, customAvatar);
  // sendReport POST
  assert.equal(calls[3].method, 'POST');
  assert.equal(calls[3].body.avatar_url, customAvatar);
  assert.equal(calls[3].body.embeds[0].footer.icon_url, customAvatar);
});

test('null or empty avatarUrl omits avatar_url and footer.icon_url', async () => {
  const { fetchFn, calls } = createMockFetch();
  const logger = createWebhookLogger({
    appVersion: '1.0.6',
    fetchFn,
    webhookUrl: STUB_LOG_WEBHOOK,
    questWebhookUrl: STUB_QUEST_WEBHOOK,
    avatarUrl: '',
  });

  assert.equal(logger.avatarUrl, null);
  logger.enqueue({ accountId: 'acc-1', accountLabel: 'Main', message: 'No avatar test' });
  await logger.flush();
  await logger.close();

  assert.equal(calls.length, 1);
  assert.equal(Object.prototype.hasOwnProperty.call(calls[0].body, 'avatar_url'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(calls[0].body.embeds[0].footer, 'icon_url'), false);
});
