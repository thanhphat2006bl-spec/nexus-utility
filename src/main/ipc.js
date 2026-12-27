const { app, ipcMain, shell } = require("electron");
const path = require("path");
const paths = require("./paths");
const { getFreePort } = require("./instanceManager");
const { listDiscordSessions, sessionById, resolveUser, checkToken, parseTokenId } = require("./discordSessions");
const BadgeSettings = require('./badgeSettings');
const { extractQuestMedia } = require('./quests');

function sanitize(name) {
  return String(name || "account")
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "account";
}

function reservedPorts(store, exceptId) {
  const used = new Set();
  for (const a of store.getAccounts()) {
    if (a.id !== exceptId && a.port) used.add(Number(a.port));
  }
  return used;
}

function openExternalUrl(targetUrl) {
  return shell.openExternal(targetUrl).catch(err => {
    if (process.platform === "win32") {
      const { execFile } = require("node:child_process");
      return new Promise((resolve, reject) => {
        execFile("explorer.exe", [targetUrl], { windowsHide: true }, error => (error ? reject(err) : resolve()));
      });
    }
    throw err;
  });
}

function registerIpc({ store, manager, appPaths, getClientStatus, updater, notices, developerNotice, upgradeWelcome }) {
  const profiles=require('./profileMakerIpc').registerProfileMaker({ ipcMain, store, manager });
  require('./accountToolsIpc').registerAccountTools({ ipcMain, store, manager, profileMaker: profiles.getService() });
  const communityClient = require('./community').registerCommunityIpc({
    ipcMain, store, manager, openExternal: openExternalUrl, apiUrl: require('./serviceClient').API_URL,
  });

  const DISCORD_GATE_INVITE = 'https://discord.com/invite/DWFjKmMDrG';
  const DISCORD_GATE_ERROR = `Vui lòng tham gia máy chủ Discord Nexus Utility (${DISCORD_GATE_INVITE}) để sử dụng tính năng này.`;
  async function requireDiscordMembership(id = null) {
    const check = await communityClient.checkMembership(id);
    if (check?.ok === true) return null;
    return {
      ok: false,
      discordGateRequired: true,
      invite: DISCORD_GATE_INVITE,
      guildId: check?.guildId || null,
      ready: check?.ready === true,
      error: DISCORD_GATE_ERROR,
    };
  }

  ipcMain.handle('app:noticeStatus', () => developerNotice?.getState() || null);
  ipcMain.handle('app:upgradeWelcome', () => upgradeWelcome?.claim() || null);
  ipcMain.handle("notices:list", () => notices.list());
  ipcMain.handle("notices:dismiss", (_e, id) => notices.dismiss(id));
  ipcMain.handle("app:getSettings", () => store.getSettings());
  ipcMain.handle('quests:skip', (_e, id) => store.getAccount(id) ? manager.skipCurrentQuest(id) : { ok: false, error: 'Không tìm thấy tài khoản.' });
  ipcMain.handle('instance:repair', async (_e, id) => {
    const account=store.getAccount(id);if(!account)return {ok:false,error:'Không tìm thấy tài khoản.'};
    const stopped=await manager.stop(id,{preserveQueue:true});
    if(!stopped?.ok)return {ok:false,error:'Không thể đóng ứng dụng của tài khoản này một cách an toàn.'};
    if(store.getAccount(id)!==account)return {ok:false,error:'Tài khoản đã thay đổi; đã hủy khởi động lại.'};
    return manager.launch(id);
  });
  ipcMain.handle('logs:clear', (_e, id) => {
    if (!store.getAccount(id)) throw Error('Không tìm thấy tài khoản.');
    const inst=manager.runtime(id);inst.log=[];manager.emit('instance:log',{id,log:[]});return {ok:true};
  });
  ipcMain.handle('app:diagnostics', async (_e, id) => {
    const account=id?store.getAccount(id):null,inst=account?manager.runtime(id):null;
    const resolved=paths.resolveDiscord();
    return require('./startupDiagnostics').startupDiagnostics({directory:path.dirname(store.file),executable:resolved?.exe,
      port:account?.port||await getFreePort(9000,reservedPorts(store)),attached:!!inst?.cdp?.connected,
      fetcher:(...args)=>require('electron').net.fetch(...args)});
  });
  ipcMain.handle('app:capabilities', () => ({ platform:process.platform, version:app.getVersion?.() || 'development', automaticAccountDiscovery:['win32','linux'].includes(process.platform), badgeVariety:manager.badgeVariety?.supported===true }));
  ipcMain.handle('accounts:getQuestSettings', (_e,id)=>{
    const account=store.getAccount(id);if(!account)throw new Error('Tài khoản này không còn tồn tại.');
    return store.toPublic(account);
  });
  ipcMain.handle('accounts:setQuestSettings', (_e,id,patch)=>store.toPublic(store.setAccountQuestSettings(id,patch)));
  ipcMain.handle('badges:refresh', (_e, id) => {
    if (store.getAccount(id)) {
      manager.badgeVariety.refresh(manager.runtime(id));
      manager.badgeTime.refresh(manager.runtime(id));
    }
  });
  function requireBadgeSupport() {
    if (!manager.badgeVariety?.supported) throw new Error('Tính năng cày huy hiệu chỉ khả dụng trên Windows và Linux.');
  }
  async function setBadge(id, enabled, kind) {
    requireBadgeSupport();
    if (enabled === true) {
      const gate = await requireDiscordMembership(id);
      if (gate) return gate;
    }
    const field = BadgeSettings.fields[kind];
    if (id === null && typeof enabled === 'boolean') {
      const previous = store.getSettings(), patch = { [field]: enabled };
      const next = { ...previous, ...patch };
      const changed = store.getAccounts().filter(account =>
        BadgeSettings.resolve(previous, account)[field] !== BadgeSettings.resolve(next, account)[field]);
      store.setSettings(patch);
      const failed = [];
      for (const account of changed) {
        try { await manager.badgeSettingsChanged(account.id, kind, enabled); }
        catch { failed.push(account.label || 'Tài khoản'); }
      }
      if (failed.length) throw new Error('Đã lưu mặc định. Không thể khởi động các tài khoản sau: ' + failed.join(', ') + '. Hãy kiểm tra trạng thái tài khoản.');
      return store.getSettings();
    }
    if (typeof id !== 'string' || (enabled !== null && typeof enabled !== 'boolean')) throw new Error('Cài đặt huy hiệu không hợp lệ.');
    const account = store.setAccountBadge(id, field, enabled);
    await manager.badgeSettingsChanged(id, kind, enabled === true);
    return store.toPublic(account);
  }
  ipcMain.handle('badges:setVariety', (_e, id, enabled) => setBadge(id, enabled, 'variety'));
  ipcMain.handle('badges:setTime', (_e, id, enabled) => setBadge(id, enabled, 'time'));
  ipcMain.handle('badges:setOverride', async (_e, id, enabled) => {
    requireBadgeSupport();
    if (typeof id !== 'string' || typeof enabled !== 'boolean') throw new Error('Ghi đè cài đặt huy hiệu không hợp lệ.');
    const settings = store.getSettings();
    const before = BadgeSettings.resolve(settings, store.getAccount(id));
    const account = store.setAccountBadgeOverride(id, enabled);
    const after = BadgeSettings.resolve(settings, account);
    const changes = Object.entries(BadgeSettings.fields)
      .filter(([, field]) => before[field] !== after[field]);
    const results = await Promise.allSettled(changes.map(([kind]) => manager.badgeSettingsChanged(id, kind, false)));
    const failure = results.find(result => result.status === 'rejected');
    if (failure) throw new Error('Đã lưu cài đặt huy hiệu. ' + (failure.reason?.message || 'Hãy kiểm tra trạng thái của tài khoản này.'));
    return store.toPublic(account);
  });
  ipcMain.handle("app:setSettings", (_e, patch) => {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('Cài đặt không hợp lệ.');
    if (patch.language !== undefined && !Object.hasOwn(require('../shared/languages').names, patch.language)) throw Error('Ngôn ngữ không hợp lệ.');
    if (patch.automaticErrorReports !== undefined && typeof patch.automaticErrorReports !== 'boolean') throw new Error('Cài đặt báo cáo lỗi không hợp lệ.');
    if (patch.orbOnly !== undefined && typeof patch.orbOnly !== 'boolean') throw new Error('Bộ lọc nhiệm vụ không hợp lệ.');
    if (patch.autoClaim !== undefined && typeof patch.autoClaim !== 'boolean') throw new Error('Cài đặt tự động nhận thưởng không hợp lệ.');
    if (patch.hardwareAcceleration !== undefined && typeof patch.hardwareAcceleration !== 'boolean') throw new Error('Cài đặt tăng tốc phần cứng không hợp lệ.');

    if (patch.startWithWindows !== undefined) {
      const startup = {
        openAtLogin: !!patch.startWithWindows,
        path: process.execPath,
        args: app.isPackaged ? [] : [app.getAppPath()],
      };
      if (process.platform === 'linux') require('./linuxAutostart').setAutostart(startup.openAtLogin, { executable: startup.path, args: startup.args });
      else app.setLoginItemSettings(startup);
    }
    store.setSettings(patch);
    manager.automaticReports?.settingsChanged();
    return store.getSettings();
  });

  ipcMain.handle("app:relaunch", () => {
    app.relaunch();
    app.quit();
    return { ok: true };
  });

  ipcMain.handle("app:clientStatus", () => (getClientStatus ? getClientStatus() : { ok: true }));

  const emptyUpdateState = () => ({ status: "idle", version: null, notes: null, error: null, progress: null });
  ipcMain.handle("app:updateStatus", () => (updater ? updater.getState() : emptyUpdateState()));
  ipcMain.handle("app:updateCheck", async () => (
    updater
      ? updater.checkForUpdates()
      : { ok: false, state: emptyUpdateState(), error: "Trình cập nhật không khả dụng." }
  ));
  ipcMain.handle("app:updateDownload", async () => (
    updater
      ? updater.downloadUpdate()
      : { ok: false, state: emptyUpdateState(), error: "Trình cập nhật không khả dụng." }
  ));
  ipcMain.handle("app:updateRestart", (_event, expectedVersion) => {
    const current = updater?.getState();
    if (!updater || current?.status !== "ready" || typeof expectedVersion !== "string" || !expectedVersion || current.version !== expectedVersion) {
      return { ok: false, error: "Bản cập nhật khả dụng đã thay đổi. Vui lòng chọn Khởi động lại ngay một lần nữa." };
    }
    return updater.restartAndInstall();
  });

  ipcMain.handle("accounts:list", () => store.getAccounts().map(a => store.toPublic(a)));
  ipcMain.handle('support:copyLog', (_e, id) => manager.supportReports.copyText(id, app.getVersion()));
  ipcMain.handle('support:sendLog', (_e, id) => manager.sendSupportLog(id));

  let pendingAdds = Promise.resolve();
  const addAccount = async partial => {
    let identity = partial.identity || null;
    let label = partial.label;
    let discordId = partial.discordId;

    if (partial.auth && partial.auth.type === "token") {
      const token = partial.auth.token ? String(partial.auth.token).trim() : "";
      if (!token) throw new Error("Chưa nhập token Discord.");
      const id = parseTokenId(token);
      if (!id) throw new Error("Định dạng token Discord không hợp lệ!");

      discordId = id;
      label = partial.label || ("Người dùng Discord (" + id.slice(-4) + ")");
      identity = partial.identity || {
        id,
        username: label,
        globalName: null,
        avatar: null,
      };

      try {
        const check = await checkToken(token, { maxAgeMs: 0 });
        if (check && check.invalid) {
          throw new Error("Token bạn nhập không hợp lệ hoặc đã hết hạn (Discord 401)!");
        }
        if (check && check.user) {
          discordId = check.user.id;
          label = check.user.username;
          identity = {
            id: check.user.id,
            username: check.user.username,
            globalName: check.user.globalName,
            avatar: check.user.avatar,
          };
        }
      } catch (err) {
        if (err.message && err.message.includes("401")) throw err;
      }

      partial.auth.username = label;
      partial.auth.token = token;
      partial.labelPlaceholder = false;
    }

    const port = partial.port || await getFreePort(9000, reservedPorts(store));
    if (reservedPorts(store).has(Number(port))) throw new Error("Cổng debug này đã được gán cho tài khoản khác.");
    const account = store.addAccount({ ...partial, label: label || partial.label, discordId: discordId || partial.discordId, identity: identity || partial.identity, port }, created =>
      path.join(appPaths.profilesDir, sanitize(created.label) + "-" + created.id.slice(0, 8)));

    manager.launch(account.id).catch(() => {});
    return store.toPublic(account);
  };
  const serializeAdd = action => {
    const result = pendingAdds.then(action);
    pendingAdds = result.catch(() => {});
    return result;
  };
  ipcMain.handle("accounts:add", (_e, partial) => serializeAdd(() => addAccount(partial || {})));

  const hasSession = session => store.getAccounts().some(account =>
    account.discordId === session.id || (!account.labelPlaceholder && account.label === (session.username || session.user?.username)));
  ipcMain.handle("accounts:discordSessions", async (_e, force) => {
    const sessions = await listDiscordSessions(force).catch(() => []);
    return sessions.map(session => ({
      id: session.id,
      username: session.username || session.user.username,
      globalName: session.globalName || session.user.globalName,
      avatar: session.avatar || session.user.avatar,
      avatarUrl: session.avatarUrl,
      source: session.source || "Discord",
      maskedToken: session.maskedToken,
      token: session.token,
      status: session.status || "local",
      alreadyAdded: hasSession(session)
    }));
  });
  ipcMain.handle("accounts:addFromSession", (_e, id) => serializeAdd(async () => {
    const session = sessionById(id);
    if (!session) return { error: "stale", account: null };
    if (hasSession(session)) return { error: "duplicate", account: null };
    const uname = session.username || session.user.username;
    const account = await addAccount({
      label: uname,
      discordId: session.id,
      identity: {
        id: session.id,
        username: uname,
        globalName: session.globalName || session.user.globalName,
        avatar: session.avatar || session.user.avatar,
      },
      auth: { type: "token", token: session.token, username: uname },
    });
    return { error: null, account };
  }));
  ipcMain.handle("accounts:addAllSessions", () => serializeAdd(async () => {
    const sessions = await listDiscordSessions(false).catch(() => []);
    const unadded = sessions.filter(session => !hasSession(session));
    const added = [];
    for (const session of unadded) {
      try {
        const uname = session.username || session.user.username;
        const account = await addAccount({
          label: uname,
          discordId: session.id,
          identity: {
            id: session.id,
            username: uname,
            globalName: session.globalName || session.user.globalName,
            avatar: session.avatar || session.user.avatar,
          },
          auth: { type: "token", token: session.token, username: uname },
        });
        if (account) added.push(account);
      } catch {}
    }
    return { ok: true, count: added.length };
  }));

  ipcMain.handle("accounts:verifyToken", async (_e, rawToken) => {
    const token = typeof rawToken === "string" ? rawToken.trim() : "";
    if (!token) return { ok: false, error: "Token không được để trống." };
    const id = parseTokenId(token);
    if (!id) {
      return { ok: false, error: "Định dạng token Discord không hợp lệ!" };
    }
    const defaultAvatar = `https://cdn.discordapp.com/embed/avatars/${Number((BigInt(id) >> 22n) % 6n)}.png`;

    try {
      const check = await checkToken(token, { maxAgeMs: 0 });
      if (check && check.invalid) {
        return { ok: false, error: "Token bị Discord từ chối (không hợp lệ hoặc đã hết hạn)!" };
      }
      if (check && check.user) {
        const u = check.user;
        const avatarUrl = u.avatar
          ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=128`
          : defaultAvatar;
        return {
          ok: true,
          user: {
            id: u.id,
            username: u.username,
            globalName: u.globalName,
            avatar: u.avatar,
            avatarUrl,
          }
        };
      }
    } catch {}

    let localName = null;
    let localAvatar = null;
    try {
      const sessions = await listDiscordSessions(false);
      const found = sessions.find(s => String(s.id) === String(id));
      if (found && found.user) {
        localName = found.user.username;
        localAvatar = found.user.avatar ? `https://cdn.discordapp.com/avatars/${id}/${found.user.avatar}.png?size=128` : null;
      }
    } catch {}

    return {
      ok: true,
      offline: true,
      user: {
        id,
        username: localName || ("Discord (" + id.slice(-4) + ")"),
        globalName: localName || null,
        avatar: null,
        avatarUrl: localAvatar || defaultAvatar,
      }
    };
  });

  ipcMain.handle("accounts:refreshToken", async (_e, id) => {
    const account = store.getAccount(id);
    if (!account) return { ok: false, error: "Không tìm thấy tài khoản." };
    try {
      const sessions = await listDiscordSessions(true);
      const found = sessions.find(s =>
        (account.discordId && String(s.id) === String(account.discordId)) ||
        (account.label && s.user && s.user.username && s.user.username.toLowerCase() === account.label.toLowerCase()) ||
        (account.auth && account.auth.username && s.user && s.user.username && s.user.username.toLowerCase() === account.auth.username.toLowerCase())
      );
      if (found && found.token) {
        const foundUser = found.user || found;
        const uname = foundUser.username || account.label;
        const stopped = await manager.stop(id, { preserveQueue: true });
        if (stopped?.ok === false) {
          return { ok: false, error: stopped.error || "Không thể dừng tài khoản một cách an toàn." };
        }
        store.updateAccount(id, {
          auth: {
            type: "token",
            token: found.token,
            username: uname
          },
          label: uname,
          discordId: found.id,
          identity: {
            id: found.id,
            username: uname,
            globalName: foundUser.globalName || null,
            avatar: foundUser.avatar || null,
          }
        });
        await manager.launch(id);
        return { ok: true, username: uname };
      }
      return { ok: false, error: "Không tìm thấy phiên đăng nhập nào của tài khoản này trên máy tính hoặc trình duyệt." };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle("accounts:updateToken", async (_e, id, newToken) => {
    const account = store.getAccount(id);
    if (!account) return { ok: false, error: "Không tìm thấy tài khoản." };
    const token = String(newToken || "").trim();
    if (!token) return { ok: false, error: "Token không được để trống." };
    try {
      const user = await resolveUser(token, { maxAgeMs: 0 });
      if (!user || !user.id) {
        return { ok: false, error: "Token đã nhập không hợp lệ hoặc bị Discord từ chối." };
      }
      const stopped = await manager.stop(id, { preserveQueue: true });
      if (stopped?.ok === false) {
        return { ok: false, error: stopped.error || "Không thể dừng tài khoản một cách an toàn." };
      }
      store.updateAccount(id, {
        auth: {
          type: "token",
          token,
          username: user.username || account.label
        },
        label: user.username || account.label,
        discordId: user.id,
        identity: {
          id: user.id,
          username: user.username,
          globalName: user.globalName,
          avatar: user.avatar,
        }
      });
      await manager.launch(id);
      return { ok: true, user: { id: user.id, username: user.username } };
    } catch (err) {
      return { ok: false, error: "Lỗi xác minh token: " + err.message };
    }
  });

  ipcMain.handle("accounts:update", async (_e, id, patch) => {

    const found = store.getAccount(id);
    const before = found ? { ...found } : null;
    if (before) {
      const changed =
        (patch.port !== undefined && before.port !== patch.port) ||
        (patch.profileDir !== undefined && before.profileDir !== patch.profileDir);
      if (patch.port && reservedPorts(store, id).has(Number(patch.port))) throw new Error("Cổng debug này đã được gán cho tài khoản khác.");
      if (changed) {
        const snap = manager.getSnapshot(id);
        if (snap && (snap.connected || snap.hasProc)) {
          const stopped = await manager.stop(id, { preserveQueue: true });
          if (stopped?.ok === false) throw new Error(stopped.error || 'Tài khoản phải dừng lại trước khi thay đổi cài đặt kết nối.');
        }
      }
    }
    const after = store.updateAccount(id, patch);
    return store.toPublic(after);
  });

  ipcMain.handle("accounts:reorder", (_e, ids) => store.reorderAccounts(ids).map(a => store.toPublic(a)));

  ipcMain.handle("accounts:remove", async (_e, id) => {

    const stopped = await manager.stop(id, { preserveQueue: true });
    if (stopped?.ok === false) throw new Error(stopped.error || 'Không thể dừng tài khoản. Hãy thử lại trước khi xóa.');
    store.removeAccount(id);
    return true;
  });

  ipcMain.handle("instance:launch", (_e, id) => manager.launch(id));
  ipcMain.handle("instance:stop", (_e, id) => manager.stop(id));

  ipcMain.handle("instance:login", (_e, id) => manager.showForLogin(id));
  ipcMain.handle("instance:snapshots", () => manager.getSnapshots());
  ipcMain.handle("instance:retryConnection", (_e, id) => manager.retryConnection(id));

  ipcMain.handle("instance:defaults", async (_e, label) => ({
    profileDir: path.join(appPaths.profilesDir, sanitize(label || "account") + "-" + Math.random().toString(36).slice(2, 8)),
    port: await getFreePort(9000, reservedPorts(store)),
  }));

  ipcMain.handle("instance:launchAll", () => manager.launchAll());

  ipcMain.handle("quests:queueAll", async (_e, id) => {
    const gate = await requireDiscordMembership(id);
    if (gate) return gate;
    return manager.queueAll(id);
  });
  ipcMain.handle("quests:pause", (_e, id) => manager.pauseQueue(id));
  ipcMain.handle("quests:resume", async (_e, id) => {
    const gate = await requireDiscordMembership(id);
    if (gate) return gate;
    return manager.resumeQueue(id);
  });
  ipcMain.handle("quests:clear", (_e, id) => manager.clearQueue(id));
  ipcMain.handle("quests:pauseAll", () => manager.pauseActiveQueues());
  ipcMain.handle("quests:resumeAll", async () => {
    const gate = await requireDiscordMembership();
    if (gate) return gate;
    return manager.resumeAllQueues();
  });
  ipcMain.handle("quests:clearAll", () => manager.forEachAccount(a => manager.clearQueue(a.id)));
  ipcMain.handle("accounts:setGroup", (_e, id, group) => {
    if (typeof id !== "string" || !id) return { ok: false, error: "Không tìm thấy tài khoản." };
    const clean = typeof group === "string" && group.trim() ? group.trim().slice(0, 40) : null;
    const updated = store.updateAccount(id, { group: clean });
    if (!updated) return { ok: false, error: "Không tìm thấy tài khoản." };
    return { ok: true, account: store.toPublic(updated) };
  });

  ipcMain.handle("accounts:toggleIgnoreQuest", (_e, id, questId) => {
    if (typeof id !== "string" || !id || !questId) return { ok: false, error: "Nhiệm vụ không hợp lệ." };
    const acc = store.getAccount(id);
    if (!acc) return { ok: false, error: "Không tìm thấy tài khoản." };
    const qid = String(questId);
    const list = new Set(Array.isArray(acc.ignoredQuests) ? acc.ignoredQuests.map(String) : []);
    let ignored;
    if (list.has(qid)) {
      list.delete(qid);
      ignored = false;
    } else {
      list.add(qid);
      ignored = true;
    }
    const updated = store.updateAccount(id, { ignoredQuests: [...list] });
    return { ok: true, ignored, questId: qid, account: store.toPublic(updated) };
  });

  ipcMain.handle("quests:queueAllAccounts", async () => {
    const gate = await requireDiscordMembership();
    if (gate) return gate;
    return manager.queueAllAccounts();
  });
  ipcMain.handle("quests:queueGroup", async (_e, group) => {
    const gate = await requireDiscordMembership();
    if (gate) return gate;
    return manager.queueGroup(group);
  });
  ipcMain.handle("quests:pauseGroup", (_e, group) => manager.pauseGroup(group));
  ipcMain.handle("quests:clearGroup", (_e, group) => manager.clearGroup(group));
  ipcMain.handle("quests:enqueue", async (_e, id, questId) => {
    const gate = await requireDiscordMembership(id);
    if (gate) return gate;
    return manager.enqueueQuest(id, questId);
  });
  ipcMain.handle("quests:dequeue", (_e, id, questId) => manager.dequeueQuest(id, questId));
  ipcMain.handle("quests:stopCurrent", (_e, id) => manager.stopCurrentQuest(id));
  ipcMain.handle("quests:stopAll", (_e, id) => manager.stopAllQuests(id));
  ipcMain.handle("quests:stopAllAccounts", () => manager.stopAllQuestsAllAccounts());
  ipcMain.handle("quests:claim", async (_e, id) => {
    const gate = await requireDiscordMembership(id);
    if (gate) return gate;
    return manager.claim(id);
  });
  ipcMain.handle("nitro:offers", (_e, id, force) => manager.nitroOffers(id,{preview:true,force:force===true}));
  ipcMain.handle("nitro:buy", async (_e, id, skuId, count, expectedPrice) => {
    const gate = await requireDiscordMembership(id);
    if (gate) return gate;
    return manager.buyNitro(id, skuId, count, expectedPrice);
  });
  ipcMain.handle("shop:open", async (_e, id, section) => {
    const gate = await requireDiscordMembership(id);
    if (gate) return gate;
    return manager.openShop(id, section);
  });
  ipcMain.handle("quests:show", async (_e, id) => {
    const gate = await requireDiscordMembership(id);
    if (gate) return gate;
    return manager.showQuests(id);
  });
  ipcMain.handle("quests:reload", (_e, id) => manager.reloadQuests(id));
  ipcMain.handle("app:getVpnPaths", () => {
    const fs = require("fs");
    const dataDir = app.isPackaged
      ? path.join(app.getPath("userData"), "data")
      : path.join(app.getAppPath(), "data");
    const clientDir = path.join(dataDir, "client");
    const resolved = paths.resolveDiscord();
    let discordExe = resolved ? resolved.exe : null;
    if (!discordExe && fs.existsSync(clientDir)) {
      try {
        const direct = ["DiscordCanary.exe", "DiscordPTB.exe", "Discord.exe"]
          .map(name => path.join(clientDir, name))
          .find(file => fs.existsSync(file));
        if (direct) discordExe = direct;
        else {
          const appDirs = fs.readdirSync(clientDir, { withFileTypes: true })
            .filter(entry => entry.isDirectory() && /^app-/.test(entry.name))
            .map(entry => entry.name)
            .sort()
            .reverse();
          for (const dir of appDirs) {
            const found = ["DiscordCanary.exe", "DiscordPTB.exe", "Discord.exe"]
              .map(name => path.join(clientDir, dir, name))
              .find(file => fs.existsSync(file));
            if (found) { discordExe = found; break; }
          }
        }
      } catch {}
    }
    const appExe = process.execPath;
    return {
      appExe,
      appExeExists: fs.existsSync(appExe),
      discordExe,
      discordExeExists: !!discordExe && fs.existsSync(discordExe),
      clientDir,
      appDir: path.dirname(appExe),
      userDataDir: app.getPath("userData"),
      dataDir,
    };
  });
  ipcMain.handle("app:checkVpnIp", async () => {
    const fetcher = (...args) => require("electron").net.fetch(...args);
    try {
      const res = await fetcher("https://api.country.is/", { signal: AbortSignal.timeout(7000) });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      if (data && (data.country || data.ip)) {
        return {
          ok: true,
          ip: typeof data.ip === "string" ? data.ip : null,
          country: typeof data.country === "string" ? data.country.toUpperCase() : null,
          checkedAt: Date.now(),
        };
      }
    } catch {}
    try {
      const res = await fetcher("https://ipapi.co/json/", { signal: AbortSignal.timeout(7000) });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      return {
        ok: true,
        ip: typeof data.ip === "string" ? data.ip : null,
        country: typeof data.country_code === "string" ? data.country_code.toUpperCase() : null,
        countryName: typeof data.country_name === "string" ? data.country_name : null,
        checkedAt: Date.now(),
      };
    } catch (err) {
      return { ok: false, error: "Không thể lấy thông tin IP/quốc gia. Hãy kiểm tra kết nối mạng hoặc VPN." };
    }
  });
  ipcMain.handle("app:copyText", (_e, text) => {
    if (typeof text !== "string" || !text.trim()) return { ok: false, error: "Không có nội dung để sao chép." };
    require("electron").clipboard.writeText(text);
    return { ok: true };
  });
  ipcMain.handle("app:exportSummary", async (_e, format = "json") => {
    const fs = require("fs");
    const { dialog } = require("electron");
    const isCsv = String(format).toLowerCase() === "csv";
    const snapshots = manager.getSnapshots();
    const snapMap = new Map(snapshots.map(s => [s.id, s]));
    const rows = store.getAccounts().map(acc => {
      const snap = snapMap.get(acc.id);
      const quests = snap?.lastState?.quests || [];
      const orbs = snap?.lastState?.orbs?.balance;
      return {
        label: acc.label,
        group: acc.group || "",
        orbs: Number.isFinite(orbs) ? orbs : 0,
        activeQuests: quests.filter(q => !q.expired && !q.claimedAt).length,
        completedQuests: quests.filter(q => q.completedAt || q.claimedAt).length,
        ignoredQuests: Array.isArray(acc.ignoredQuests) ? acc.ignoredQuests.length : 0,
        status: snap?.status || "offline",
      };
    });
    const totalOrbs = rows.reduce((s, r) => s + r.orbs, 0);
    const saveRes = await dialog.showSaveDialog({
      title: "Xuất tổng hợp tài khoản và nhiệm vụ",
      defaultPath: `nexus-utility-tong-hop.${isCsv ? "csv" : "json"}`,
      filters: isCsv
        ? [{ name: "CSV", extensions: ["csv"] }]
        : [{ name: "JSON", extensions: ["json"] }],
    });
    if (saveRes.canceled || !saveRes.filePath) return { ok: false, canceled: true };
    const escCsv = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const content = isCsv
      ? [
          "TaiKhoan,Nhom,Orbs,NhiemVuDangCo,DaHoanThanh,DaAn,TrangThai",
          ...rows.map(r => [r.label, r.group, r.orbs, r.activeQuests, r.completedQuests, r.ignoredQuests, r.status].map(escCsv).join(",")),
        ].join("\r\n")
      : JSON.stringify({ exportedAt: new Date().toISOString(), app: "Nexus Utility", totalOrbs, accountCount: rows.length, accounts: rows }, null, 2);
    fs.writeFileSync(saveRes.filePath, content, "utf8");
    return { ok: true, count: rows.length, totalOrbs, filePath: path.basename(saveRes.filePath) };
  });
  ipcMain.handle("app:openExternal", async (_e, targetUrl) => {
    const cleanUrl = typeof targetUrl === "string" ? targetUrl.trim() : "";
    if (!/^https:\/\/(?:(?:www\.)?youtube\.com|discord\.gg\/DWFjKmMDrG|discord\.com\/(?:invite\/DWFjKmMDrG|quests\/[0-9]+))(?:\/|$|\?)/i.test(cleanUrl)) {
      return { ok: false, error: "Liên kết không được hỗ trợ." };
    }
    try {
      await openExternalUrl(cleanUrl);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message || "Không thể mở liên kết trong trình duyệt." };
    }
  });
  let globalQuestsCache = null;
  let globalQuestsCachedAt = 0;
  const GLOBAL_QUESTS_TTL_MS = 5 * 60 * 1000;

  ipcMain.handle("globalQuests:fetch", async (_e, force = false) => {
    const now = Date.now();
    if (!force && globalQuestsCache && now - globalQuestsCachedAt < GLOBAL_QUESTS_TTL_MS) {
      return globalQuestsCache;
    }
    const fetcher = (...args) => require("electron").net.fetch(...args);
    try {
      const [questsRes, regionsRes] = await Promise.all([
        fetcher("https://api.discordquest.com/api/quests", { credentials: "omit", signal: AbortSignal.timeout(15000) }),
        fetcher("https://api.discordquest.com/api/regions", { credentials: "omit", signal: AbortSignal.timeout(15000) }),
      ]);
      if (!questsRes.ok) throw new Error("Quests API HTTP " + questsRes.status);
      if (!regionsRes.ok) throw new Error("Regions API HTTP " + regionsRes.status);
      const [rawQuests, rawRegions] = await Promise.all([questsRes.json(), regionsRes.json()]);
      const questArr = Array.isArray(rawQuests) ? rawQuests : (Array.isArray(rawQuests?.quests) ? rawQuests.quests : []);
      const regionArr = Array.isArray(rawRegions?.quests) ? rawRegions.quests : (Array.isArray(rawRegions) ? rawRegions : []);
      const regionMap = new Map();
      for (const r of regionArr) {
        if (r?.id) regionMap.set(String(r.id), r);
      }

      const allQuests = [];
      const countryStats = new Map();
      const countryAllStats = new Map();
      const taskBuckets = { mobileVideo: 0, desktopGame: 0, desktopVideo: 0, activity: 0 };
      let globalCount = 0;
      let globalAllCount = 0;
      let activeCount = 0;
      let expiredCount = 0;

      for (const item of questArr) {
        const cfg = item?.config || item || {};
        const id = String(item?.id || cfg.id || "");
        if (!id) continue;
        const expiresAt = cfg.expires_at || cfg.expiresAt || null;
        const expTs = expiresAt ? Date.parse(expiresAt) : NaN;
        const isExpired = Number.isFinite(expTs) && expTs <= now;
        if (isExpired) expiredCount++;
        else activeCount++;

        const tasks = cfg.task_config_v2?.tasks || cfg.task_config?.tasks || cfg.taskConfigV2?.tasks || cfg.taskConfig?.tasks || {};
        const taskTypes = Object.keys(tasks);
        const taskType = ['WATCH_VIDEO', 'WATCH_VIDEO_ON_MOBILE', 'PLAY_ON_DESKTOP_V2', 'PLAY_ON_DESKTOP', 'STREAM_ON_DESKTOP', 'PLAY_ACTIVITY'].find(t => taskTypes.includes(t)) || taskTypes[0] || null;
        const taskTarget = taskType && tasks[taskType] ? Number(tasks[taskType].target) || null : null;

        if (taskType === 'WATCH_VIDEO_ON_MOBILE') taskBuckets.mobileVideo++;
        else if (taskType === 'WATCH_VIDEO') taskBuckets.desktopVideo++;
        else if (taskType === 'PLAY_ACTIVITY') taskBuckets.activity++;
        else if (taskType) taskBuckets.desktopGame++;

        const rewards = cfg.rewards_config?.rewards || cfg.rewardsConfig?.rewards || [];
        const reward = rewards[0] || null;
        const orbQuantity = reward ? Number(reward.orb_quantity ?? reward.orbQuantity ?? 0) || 0 : 0;
        const orbPremium = reward ? (reward.premium_orb_quantity ?? reward.premiumOrbQuantity ?? null) : null;
        const media = extractQuestMedia({ id, ...item, config: cfg });
        const hero = media.heroAsset;
        const tile = media.gameTileAsset || media.logotypeAsset || null;
        const messages = cfg.messages || {};
        const name = messages.quest_name || messages.questName || cfg.application?.name || id;
        const gameTitle = messages.game_title || messages.gameTitle || cfg.application?.name || null;
        const publisher = messages.game_publisher || messages.gamePublisher || null;
        const appName = cfg.application?.name || null;

        const reg = regionMap.get(id);
        const isGlobal = reg ? reg.is_global === true : false;
        const include = Array.isArray(reg?.regions?.include) ? reg.regions.include.map(c => String(c).toUpperCase()) : [];
        const exclude = Array.isArray(reg?.regions?.exclude) ? reg.regions.exclude.map(c => String(c).toUpperCase()) : [];
        const showAgeGate = !!reg?.show_age_gate;

        if (isGlobal) {
          globalAllCount++;
          if (!isExpired) globalCount++;
        } else {
          for (const code of include) {
            const allCur = countryAllStats.get(code) || { code, total: 0, active: 0, orbTotal: 0 };
            allCur.total++;
            if (!isExpired) {
              allCur.active++;
              allCur.orbTotal += orbQuantity;
              const cur = countryStats.get(code) || { code, count: 0, orbTotal: 0 };
              cur.count++;
              cur.orbTotal += orbQuantity;
              countryStats.set(code, cur);
            }
            countryAllStats.set(code, allCur);
          }
        }

        allQuests.push({
          id,
          name,
          gameTitle,
          publisher,
          appName,
          startsAt: cfg.starts_at || cfg.startsAt || null,
          expiresAt,
          isExpired,
          taskTypes,
          taskType,
          taskTarget,
          rewardType: reward ? (reward.type ?? null) : null,
          rewardName: reward?.messages?.name || null,
          orbQuantity,
          orbPremium: orbPremium != null ? Number(orbPremium) : null,
          hero,
          tile,
          heroUrl: media.heroUrl,
          iconUrl: media.iconUrl,
          iconFallbackUrl: media.iconFallbackUrl,
          application: (media.appId || appName || media.rawAppIcon)
            ? { id: media.appId, name: appName || name, icon: media.rawAppIcon, iconUrl: media.appIconUrl }
            : null,
          assets: {
            banner: media.bannerAsset,
            hero: media.heroAsset,
            questBarHero: media.questBarHeroAsset,
            gameTile: media.gameTileAsset,
            gameTileDark: media.gameTileDark,
            gameTileLight: media.gameTileLight,
            logotype: media.logotypeAsset,
            iconUrl: media.iconUrl,
            iconFallbackUrl: media.iconFallbackUrl,
            heroUrl: media.heroUrl,
            bannerUrl: media.bannerUrl,
            gameTileUrl: media.gameTileUrl,
            logotypeUrl: media.logotypeUrl,
            appIconUrl: media.appIconUrl
          },
          isGlobal,
          include,
          exclude,
          showAgeGate,
          hasRegionData: !!reg,
        });
      }

      allQuests.sort((a, b) =>
        Number(a.isExpired) - Number(b.isExpired) ||
        (b.orbQuantity || 0) - (a.orbQuantity || 0) ||
        (Date.parse(b.startsAt || 0) || 0) - (Date.parse(a.startsAt || 0) || 0)
      );
      const regionsSummary = [...countryStats.values()].sort((a, b) => b.count - a.count || b.orbTotal - a.orbTotal);
      const regionsAllSummary = [...countryAllStats.values()].sort((a, b) => b.total - a.total || b.active - a.active);
      const totalAll = allQuests.length;

      globalQuestsCache = {
        ok: true,
        fetchedAt: now,
        total: activeCount,
        totalAll,
        activeCount,
        expiredCount,
        globalCount,
        globalAllCount,
        regionLockedAll: Math.max(0, totalAll - globalAllCount),
        taskBuckets,
        regionsSummary,
        regionsAllSummary,
        quests: allQuests,
      };
      globalQuestsCachedAt = now;
      return globalQuestsCache;
    } catch (err) {
      return { ok: false, error: err?.message || "Không thể tải danh sách nhiệm vụ toàn cầu." };
    }
  });

  ipcMain.handle("app:openFolder", async (_e, targetPath) => {
    try {
      if (targetPath && typeof targetPath === "string") {
        const fs = require("fs");
        const resolved = path.resolve(targetPath);
        const norm = p => path.resolve(p).toLowerCase();
        const allowedRoots = [
          path.dirname(process.execPath),
          app.getAppPath(),
          app.getPath("userData"),
          path.join(app.getPath("userData"), "data"),
          path.join(app.getAppPath(), "data"),
          process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "Discord") : null,
          process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "DiscordCanary") : null,
          process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "DiscordPTB") : null,
        ].filter(Boolean).map(norm);
        const rNorm = norm(resolved);
        const isAllowed = allowedRoots.some(root => rNorm === root || rNorm.startsWith(root + path.sep));
        if (!isAllowed) return { ok: false, error: "Không có quyền truy cập thư mục này." };
        if (fs.existsSync(resolved)) {
          if (fs.statSync(resolved).isDirectory()) {
            const error = await shell.openPath(resolved);
            return error ? { ok: false, error } : { ok: true };
          }
          shell.showItemInFolder(resolved);
          return { ok: true };
        }
        const dir = path.dirname(resolved);
        if (fs.existsSync(dir)) {
          await shell.openPath(dir);
          return { ok: true };
        }
      }
    } catch (err) {
      return { ok: false, error: err.message };
    }
    return { ok: false };
  });
}

module.exports = { registerIpc };
