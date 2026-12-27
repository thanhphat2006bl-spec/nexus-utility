const { createHash, randomBytes } = require('node:crypto');
const http = require('node:http');

const INVITE = 'https://discord.com/invite/DWFjKmMDrG';
const CLIENT_ID = '1574594102010581135';
const GUILD_ID = '1439227614072934452';
const INVITE_PATH = '/invite/DWFjKmMDrG';
const accountIdPattern = /^\d{17,20}$/;
const statusMessages = {
  denied: 'Đã hủy ủy quyền Discord.',
  'wrong-account': 'Discord đã ủy quyền cho một tài khoản khác. Hãy chuyển tài khoản trên trình duyệt và thử lại.',
  unavailable: 'Discord không thể hoàn tất yêu cầu. Hãy thử lại.',
};

async function receiveDiscordReturn() {
  let expected;
  let settle;
  const returned = new Promise(resolve => { settle = resolve; });
  const server = http.createServer((req, res) => {
    const address = '127.0.0.1:' + server.address().port;
    let url;
    try { url = new URL(req.url, 'http://' + address); }
    catch { return res.writeHead(400).end(); }
    const state = url.searchParams.get('state');
    if (req.method !== 'GET' || req.headers.host !== address || url.pathname !== '/discord-return' ||
        !expected || state !== expected) return res.writeHead(404).end();
    expected = null;
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    res.end('Hãy quay lại Nexus Utility để hoàn tất kết nối tài khoản Discord của bạn.');
    settle({ state, code: url.searchParams.get('code') });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const timeout = setTimeout(() => settle(null), 10 * 60_000);
  timeout.unref();
  return {
    port: server.address().port,
    waitFor: state => { expected = state; return returned; },
    close: () => { clearTimeout(timeout); server.close(); },
  };
}

function createCommunityClient({ store, openExternal, apiUrl, request = require('./serviceClient').serviceFetch, clock = Date.now,
  native = { member: async () => null }, openReturn = receiveDiscordReturn, log = () => {} }) {
  const inMemorySessions = new Map();
  const pending = new Set();
  const invites = new Map();
  const verifiedMembers = new Map();
  let available;
  let availableUntil = -Infinity;
  let refreshing;
  let refreshRequested = false;
  const record = (id, message) => { try { log(id, message); } catch { /* Optional local diagnostic. */ } };
  const MEMBER_CHECK_TIMEOUT_MS = 2000;
  const probeMember = (accountId, discordId) => {
    let timer;
    return Promise.race([
      Promise.resolve(native.member(accountId, discordId)).catch(() => null),
      new Promise(resolve => {
        timer = setTimeout(() => resolve(null), MEMBER_CHECK_TIMEOUT_MS);
        timer.unref?.();
      }),
    ]).finally(() => clearTimeout(timer));
  };

  function identity(id) {
    const account = typeof id === 'string' && store.getAccount(id);
    if (!account || typeof account.discordId !== 'string' || !accountIdPattern.test(account.discordId)) {
      throw new Error('Vui lòng đăng nhập tài khoản này trong Nexus Utility trước.');
    }
    return account.discordId;
  }

  async function call(path, data, session) {
    const response = await request(apiUrl + '/api/community/' + path, {
      method: data ? 'POST' : 'GET',
      headers: { ...(data ? { 'Content-Type': 'application/json' } : {}), ...(session ? { Authorization: 'Bearer ' + session } : {}) },
      body: data ? JSON.stringify(data) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(data?.action === 'erase' ? 120_000 : 20_000),
    });
    if (!response.ok) {
      const message = response.status === 409 ? 'Một thao tác máy chủ đã đang chạy cho tài khoản này. Vui lòng thử lại sau giây lát.'
        : response.status === 429 ? 'Quá nhiều yêu cầu. Vui lòng đợi một lát rồi thử lại.'
          : 'Dịch vụ cài đặt máy chủ Discord không thể hoàn tất yêu cầu. Vui lòng thử lại.';
      throw Object.assign(new Error(message), { status: response.status });
    }
    return response.json();
  }

  async function isAvailable() {
    if (clock() >= availableUntil) {
      availableUntil = clock() + 30_000;
      available = call('available').then(value => value.available === true).catch(() => false);
    }
    return available;
  }

  function offered(discordId) {
    if (!store.communityEntry(discordId).offered) store.saveCommunityEntry(discordId, { offered: true });
  }

  async function state(discordId, action, options = {}) {
    const session = inMemorySessions.get(discordId) || store.communityEntry(discordId).session;
    if (!session) return { status: 'signed-out', privateProfile: true };
    try {
      const result = await call('account', { action, ...options }, session);
      if (result.status === 'ready' && result.discordId !== discordId) throw new Error('Tài khoản Discord không khớp.');
      return result;
    } catch (error) {
      if (error.status !== 401) throw error;
      inMemorySessions.delete(discordId);
      store.saveCommunityEntry(discordId, { session: null });
      return { status: 'signed-out', privateProfile: true };
    }
  }

  const client = {
    openInvite: () => openExternal(INVITE),
    async checkMembership(id, { force = false } = {}) {
      if (typeof id === 'string' && id.trim()) {
        const account = store.getAccount(id);
        const discordId = typeof account?.discordId === 'string' && accountIdPattern.test(account.discordId)
          ? account.discordId
          : null;
        if (!discordId) {
          return { ok: false, member: null, ready: false, discordId: null, invite: INVITE, guildId: GUILD_ID };
        }
        if (!force && verifiedMembers.get(discordId) === true) {
          return { ok: true, member: true, ready: true, discordId, invite: INVITE, guildId: GUILD_ID };
        }
        const member = await probeMember(id, discordId);
        if (member === true) verifiedMembers.set(discordId, true);
        else if (force) verifiedMembers.delete(discordId);
        return { ok: member === true, member, ready: member !== null, discordId, invite: INVITE, guildId: GUILD_ID };
      }

      const accounts = store.getAccounts().filter(account =>
        typeof account?.discordId === 'string' && accountIdPattern.test(account.discordId));
      if (!force) {
        const cached = accounts.find(account => verifiedMembers.get(account.discordId) === true);
        if (cached) {
          return { ok: true, member: true, ready: true, discordId: cached.discordId, invite: INVITE, guildId: GUILD_ID };
        }
      }
      const firstDiscordId = accounts[0]?.discordId || null;
      if (!accounts.length) {
        return { ok: false, member: null, ready: false, discordId: null, invite: INVITE, guildId: GUILD_ID };
      }

      return new Promise(resolve => {
        let settled = false;
        let remaining = accounts.length;
        let anyReady = false;
        for (const account of accounts) {
          probeMember(account.id, account.discordId).then(member => {
            if (member === true) {
              verifiedMembers.set(account.discordId, true);
              if (!settled) {
                settled = true;
                resolve({ ok: true, member: true, ready: true, discordId: account.discordId, invite: INVITE, guildId: GUILD_ID });
              }
              return;
            }
            if (force) verifiedMembers.delete(account.discordId);
            if (member !== null) anyReady = true;
            if (--remaining === 0 && !settled) {
              settled = true;
              resolve({
                ok: false,
                member: anyReady ? false : null,
                ready: anyReady,
                discordId: firstDiscordId,
                invite: INVITE,
                guildId: GUILD_ID,
              });
            }
          });
        }
      });
    },
    async nextOffer(excluded = new Set()) {
      const accounts = store.getAccounts().filter(account =>
        typeof account.discordId === 'string' && accountIdPattern.test(account.discordId) &&
        !excluded.has(account.id) && !store.communityEntry(account.discordId).offered);
      for (const account of accounts) {
        const member = await native.member(account.id, account.discordId);
        if (store.getAccount(account.id)?.discordId !== account.discordId) continue;
        if (member === true) {
          verifiedMembers.set(account.discordId, true);
          offered(account.discordId);
        }
        if (member === false) return { id: account.id, label: account.label };
      }
      return null;
    },
    dismiss: id => offered(identity(id)),
    async openDiscordInvite(id) {
      let targetAccount = typeof id === 'string' && id.trim() ? store.getAccount(id) : null;
      let targetMember = null;

      if (targetAccount) {
        const discordId = typeof targetAccount.discordId === 'string' && accountIdPattern.test(targetAccount.discordId)
          ? targetAccount.discordId
          : null;
        if (discordId) {
          targetMember = await probeMember(targetAccount.id, discordId);
        }
      } else if (!(typeof id === 'string' && id.trim())) {
        const accounts = store.getAccounts().filter(account =>
          typeof account?.discordId === 'string' && accountIdPattern.test(account.discordId));
        if (accounts.length) {
          const probes = await Promise.all(accounts.map(async account => ({
            account,
            member: await probeMember(account.id, account.discordId),
          })));
          const already = probes.find(p => p.member === true);
          if (already) {
            verifiedMembers.set(already.account.discordId, true);
            return { ok: true, member: true, opened: false, method: 'already-member', invite: INVITE };
          }
          const readyNonMember = probes.find(p => p.member === false);
          if (readyNonMember) {
            targetAccount = readyNonMember.account;
            targetMember = false;
          } else {
            targetAccount = accounts[0];
          }
        }
      }

      const discordId = typeof targetAccount?.discordId === 'string' && accountIdPattern.test(targetAccount.discordId)
        ? targetAccount.discordId
        : null;

      if (discordId && targetMember === true) {
        verifiedMembers.set(discordId, true);
        return { ok: true, member: true, opened: false, method: 'already-member', invite: INVITE };
      }

      if (targetAccount && discordId && targetMember === false) {
        try {
          const result = await native.open(targetAccount.id, discordId, () => true);
          if (result?.member === true) {
            verifiedMembers.set(discordId, true);
            return {
              ok: true,
              member: true,
              opened: true,
              joined: Boolean(result.joined),
              method: 'discord-client',
              invite: INVITE,
            };
          }
          if (result?.reason === 'verification-required' || result?.opened === true) {
            return {
              ok: false,
              member: false,
              opened: true,
              reason: result.reason || 'pending-join',
              method: 'discord-client',
              invite: INVITE,
            };
          }
        } catch {
          /* Fall through to external browser/Discord invite URL. */
        }
      }

      try {
        await openExternal(INVITE);
        return { ok: false, member: null, opened: true, method: 'external', invite: INVITE };
      } catch (err) {
        return {
          ok: false,
          member: null,
          opened: false,
          method: 'external',
          invite: INVITE,
          error: err?.message || 'Không thể mở liên kết mời Discord.',
        };
      }
    },
    async openNativeInvite(id) {
      const discordId = identity(id);
      if (invites.has(discordId)) return invites.get(discordId);

      if (store.communityEntry(discordId).offered) {
        return { member: null, opened: false, joined: false, reason: 'already-attempted' };
      }
      const operation = Promise.resolve().then(async () => {
        const result = await native.open(id, discordId, () => {
          if (identity(id) !== discordId) throw new Error('Tài khoản Discord không khớp.');
          if (store.communityEntry(discordId).offered) return false;

          offered(discordId);
          record(id, 'Máy chủ Discord: đã bắt đầu thử tham gia một lần.');
          return true;
        });
        if (result?.member === true) {
          verifiedMembers.set(discordId, true);
          offered(discordId);
        }
        if (store.communityEntry(discordId).offered) {
          record(id, result?.member === true ? '✅ Máy chủ Discord: đã xác nhận tư cách thành viên.'
            : '⚠ Máy chủ Discord: chưa xác nhận tham gia (' + (result?.reason || 'unconfirmed') + '). Sẽ không tự động thử lại.');
        }
        return result;
      }).finally(() => invites.delete(discordId));
      invites.set(discordId, operation);
      return operation;
    },
    refreshOffers() {
      if (refreshing) { refreshRequested = true; return refreshing; }
      refreshing = Promise.resolve().then(async () => {
        do {
          refreshRequested = false;
          const seen = new Set();
          let next;
          while ((next = await client.nextOffer(seen))) {
            seen.add(next.id);
            try { await client.openNativeInvite(next.id); }
            catch {

              record(next.id, '⚠ Máy chủ Discord: không thể chuẩn bị lời mời. Chưa xác nhận tham gia.');
            }
          }
        } while (refreshRequested);
      }).finally(() => { refreshing = undefined; });
      return refreshing;
    },
    async status(id) {
      const discordId = identity(id);
      const [member, available] = await Promise.all([native.member(id, discordId), isAvailable()]);
      if (member === true) verifiedMembers.set(discordId, true);
      if (!available) return { status: 'offline', member, privateProfile: true };
      const result = await state(discordId, 'status');
      const resolvedMember = result.member ?? member;
      if (resolvedMember === true) verifiedMembers.set(discordId, true);
      return { ...result, member: resolvedMember };
    },
    async authorize(id) {
      const discordId = identity(id);
      if (pending.has(discordId)) throw new Error('Tài khoản này đang chờ ủy quyền.');
      pending.add(discordId);
      let callback;
      try {
        const session = randomBytes(32).toString('hex');
        const verifier = createHash('sha256').update(session).digest('hex');
        callback = await openReturn();
        const { url } = await call('authorize', { discordId, verifier, port: callback.port });
        const target = new URL(url);
        const state = target.searchParams.get('state');
        if (target.origin !== 'https://discord.com' || target.pathname !== '/oauth2/authorize' ||
            target.username || target.password || target.searchParams.get('client_id') !== CLIENT_ID ||
            target.searchParams.get('response_type') !== 'code' || target.searchParams.get('scope') !== 'identify' ||
            target.searchParams.get('redirect_uri') !== apiUrl + '/api/community/callback' ||
            !/^[a-f0-9]{64}$/.test(state || '')) {
          throw new Error('Không thể xác minh liên kết ủy quyền Discord.');
        }
        const returned = callback.waitFor(state);
        await openExternal(target.href);
        const proof = await returned;
        if (!proof) throw new Error('Ủy quyền Discord đã hết hạn. Vui lòng thử lại.');
        const result = await call('complete', proof, session);
        if (result.status !== 'ready') {
          throw new Error(statusMessages[result.status] || 'Ủy quyền Discord đã hết hạn. Vui lòng thử lại.');
        }
        if (result.discordId !== discordId || identity(id) !== discordId) throw new Error('Tài khoản Discord không khớp.');
        inMemorySessions.set(discordId, session);

        try { store.saveCommunityEntry(discordId, { session }); } catch {}
        return result;
      } finally {
        callback?.close();
        pending.delete(discordId);
      }
    },
    async action(id, action, privateProfile) {
      if (!['privacy', 'leave', 'erase'].includes(action)) throw new Error('Thao tác Discord không hợp lệ.');
      if (action === 'privacy' && typeof privateProfile !== 'boolean') throw new Error('Cài đặt quyền riêng tư Discord không hợp lệ.');
      const discordId = identity(id);
      const result = await state(discordId, action, action === 'privacy' ? { privateProfile } : {});
      if (result.status !== 'ready') throw new Error('Hãy kết nối lại tài khoản Discord này để quản lý cài đặt máy chủ.');
      if (action === 'leave') verifiedMembers.delete(discordId);
      return result;
    },
  };
  return client;
}

function nativeCommunitySession(manager, store, snippet = require('./quests').communityInviteSnippet,
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)), clock = Date.now) {
  async function inspect(id, discordId) {
    const instance = manager.instances.get(id);
    const cdp = instance?.cdp;
    const lifecycle = instance?.lifecycle;
    const same = () => manager.instances.get(id) === instance && instance?.cdp === cdp &&
      instance?.lifecycle === lifecycle && store.getAccount(id)?.discordId === discordId && cdp?.connected;
    const held = () => instance.waitingForClaim || instance.trafficHold || instance.reconnecting ||
      clock() < (instance.rateLimitedUntil || 0);
    if (!same() || instance.status !== 'ready') return null;
    const value = await cdp.evaluate(snippet(discordId, GUILD_ID, INVITE_PATH, false), { timeoutMs: 5000, userGesture: false });
    return same() && typeof value?.member === 'boolean' ? { instance, cdp, same, held, value } : null;
  }

  return {
    async member(id, discordId) {
      const result = await inspect(id, discordId).catch(() => null);
      return result?.value.member ?? null;
    },
    async open(id, discordId, begin = () => true) {
      const current = manager.instances.get(id);

      if (current?.waitingForClaim || current?.trafficHold || current?.reconnecting ||
          clock() < (current?.rateLimitedUntil || 0)) {
        throw new Error('Hãy hoàn tất xác minh Discord hiện tại hoặc đợi hết thời gian chờ trước khi mở lời mời.');
      }
      const result = await inspect(id, discordId);
      if (!result) throw new Error('Hãy mở tài khoản này trong Nexus Utility và đợi Discord kết nối xong.');
      const { instance, cdp, same, held, value } = result;
      if (value.member) return { member: true, opened: false };
      if (instance.status !== 'ready' || held() || instance.shownPage || value.navigationReady === false) {
        return { member: false, opened: false, joined: false, reason: 'not-ready' };
      }
      if (!begin()) return { member: false, opened: false, joined: false, reason: 'already-attempted' };
      if (!same() || held() || instance.status !== 'ready' || instance.shownPage) {
        return { member: false, opened: false, joined: false, reason: 'cancelled' };
      }
      instance.shownPage = 'community';
      instance.pageWindowSeen = false;
      let attempted = false;
      let opened = false;
      let shown = false;
      const deadline = clock() + 30000;
      const navigationDeadline = clock() + 10000;
      const active = () => same() && instance.status === 'ready' && instance.shownPage === 'community' && !held();
      const incomplete = reason => ({ member: false, opened, joined: false, reason });
      try {

        let evidence = await cdp.evaluate(snippet(discordId, GUILD_ID, INVITE_PATH, true), {
          timeoutMs: 5000, userGesture: false,
        }).catch(() => null);
        for (let i = 0; i < 60 && clock() < deadline; i++) {
          if (!active()) return incomplete('cancelled');
          if (evidence?.member === true) return { member: true, opened, joined: true };
          if (evidence?.reason === 'verification-required') return incomplete('verification-required');
          if (evidence?.reason === 'cancelled') return incomplete(attempted ? 'outcome-unknown' : 'cancelled');
          if (opened && evidence?.opened === false && !attempted) return incomplete('cancelled');
          opened ||= evidence?.opened === true;
          if (!opened && clock() >= navigationDeadline) return incomplete('navigation-unavailable');
          if (opened && !shown) {
            if (await manager.showWindow(instance) !== true) return incomplete('window-unavailable');
            shown = true;
            if (!active()) return incomplete('cancelled');
          }
          await wait(500);
          if (!active()) return incomplete('cancelled');
          if (shown && typeof manager.pageWindowVisible === 'function') {
            const visible = await manager.pageWindowVisible(instance).catch(() => null);
            if (!active() || visible === false) return incomplete(attempted ? 'outcome-unknown' : 'cancelled');
            if (visible !== true) return incomplete('window-unavailable');
          }
          if (clock() >= deadline) break;
          const accept = opened && shown && !attempted;
          evidence = await cdp.evaluate(snippet(discordId, GUILD_ID, INVITE_PATH, false, accept), {
            timeoutMs: Math.min(5000, deadline - clock()), userGesture: accept,
          }).catch(() => null);
          if (!active()) return incomplete('cancelled');

          if (accept) attempted ||= evidence?.clicked !== false;
          if (evidence?.member === true) return { member: true, opened, joined: true };
        }
        return incomplete(attempted ? 'outcome-unknown' : opened ? 'join-control-unavailable' : 'navigation-unavailable');
      } finally {
        if (same() && instance.shownPage === 'community') instance.shownPage = null;
      }
    },
  };
}

function registerCommunityIpc({ ipcMain, store, manager, openExternal, apiUrl }) {
  const client = createCommunityClient({ store, openExternal, apiUrl, native: nativeCommunitySession(manager, store),
    log: (id, message) => {
      const instance = manager.instances.get(id);
      if (instance) manager.log(instance, message);
    } });
  ipcMain.handle('community:invite', () => client.openInvite());
  ipcMain.handle('community:openDiscordInvite', (_event, id) => client.openDiscordInvite(id));
  ipcMain.handle('community:checkMembership', (_event, id, opts) => client.checkMembership(id, opts));
  ipcMain.handle('community:refresh', () => client.refreshOffers());
  ipcMain.handle('community:nextOffer', () => client.nextOffer());
  ipcMain.handle('community:dismiss', (_event, id) => client.dismiss(id));
  ipcMain.handle('community:openNativeInvite', (_event, id) => client.openNativeInvite(id));
  ipcMain.handle('community:status', (_event, id) => client.status(id));
  ipcMain.handle('community:authorize', (_event, id) => client.authorize(id));
  ipcMain.handle('community:action', (_event, id, action, value) => client.action(id, action, value));
  return client;
}

module.exports = { createCommunityClient, nativeCommunitySession, receiveDiscordReturn, registerCommunityIpc };
