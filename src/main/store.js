const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { safeStorage } = require("electron");
const QuestSettings = require('../shared/questSettings');
const BadgeSettings = require('./badgeSettings');

const DEFAULTS = {
  accounts: [],
  settings: {
    pollInterval: 15000,
    autoHide: true,
    automaticErrorReports: false,
    orbOnly: true,
    badgeVariety: false,
    badgeTime: false,
    startWithWindows: false,
    startMinimized: false,
    notifications: true,
    questCheckInterval: "manual",
    queueAllOnLaunch: false,

    autoQueueNew: false,
    autoClaim: false,
    hardwareAcceleration: true,
    dailyEnrollLimit: 0,

    queueOrder: ["reward", "speed", "date"],
  },
};

const DAILY_ENROLL_LIMIT_MAX = 1000;

function isValidDailyEnrollLimit(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= DAILY_ENROLL_LIMIT_MAX;
}

function normalizeDailyEnrollLimit(value, fallback = 0) {
  if (!isValidDailyEnrollLimit(value)) return fallback;
  return value === 0 ? 0 : value;
}

const credentialStorageError = message => Object.assign(new Error(message), { code: 'CREDENTIAL_STORAGE_UNAVAILABLE' });

function enc(value) {
  if (!value) return null;
  if (process.platform === 'linux' && (!safeStorage?.isEncryptionAvailable() ||
      !['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6'].includes(safeStorage.getSelectedStorageBackend?.()))) {
    throw credentialStorageError('Hãy mở khóa keyring trên máy tính để lưu thông tin đăng nhập Discord, hoặc dùng cửa sổ đăng nhập Discord riêng.');
  }
  try {
    if (safeStorage && safeStorage.isEncryptionAvailable()) {
      return "enc:" + safeStorage.encryptString(String(value)).toString("base64");
    }
  } catch {
    if (process.platform === 'linux') throw credentialStorageError('Keyring trên máy tính không thể mã hóa thông tin đăng nhập Discord.');
  }
  throw credentialStorageError('Hệ điều hành không thể lưu thông tin đăng nhập một cách an toàn. Hãy thử lại hoặc dùng cửa sổ đăng nhập Discord riêng.');
}

function dec(value) {
  if (!value || typeof value !== "string") return null;
  try {
    if (value.startsWith("enc:")) {
      return safeStorage.decryptString(Buffer.from(value.slice(4), "base64"));
    }
    if (value.startsWith("raw:")) {
      return Buffer.from(value.slice(4), "base64").toString("utf8");
    }
  } catch {
    return null;
  }
  return null;
}

function encryptAuth(auth) {
  if (!auth || !auth.type) return null;
  const out = { type: auth.type, username: auth.username || null };
  if (auth.type === "token") {
    if (auth.token) out.encToken = enc(auth.token);
  } else if (auth.type === "credentials") {
    if (auth.password) out.encPassword = enc(auth.password);
  }
  return out;
}

class Store {
  constructor(file) {
    this.file = file;
    this.data = JSON.parse(JSON.stringify(DEFAULTS));
    this.load();
  }

  load() {
    let text;
    try {
      text = fs.readFileSync(this.file, "utf8");
    } catch (error) {
      if (error.code === 'ENOENT') return;
      throw new Error('Không thể đọc danh sách tài khoản đã lưu. Hãy kiểm tra quyền truy cập accounts.json và mở lại Nexus Utility. Tệp của bạn vẫn được giữ nguyên.');
    }
    try {
      const raw = JSON.parse(text);
      if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
          (Object.hasOwn(raw, 'accounts') && (!Array.isArray(raw.accounts) ||
            raw.accounts.some(a => !a || typeof a !== 'object' || Array.isArray(a)))) ||
          (raw.settings != null && (typeof raw.settings !== 'object' || Array.isArray(raw.settings)))) throw new Error();
      const defaults = JSON.parse(JSON.stringify(DEFAULTS));
      this.data = { ...defaults, ...raw, settings: { ...defaults.settings, ...raw.settings } };
      this.data.settings.dailyEnrollLimit = normalizeDailyEnrollLimit(this.data.settings.dailyEnrollLimit, 0);
    } catch {
      throw new Error('Không thể mở danh sách tài khoản đã lưu. Hãy khôi phục accounts.json từ bản sao lưu và mở lại Nexus Utility. Tệp của bạn vẫn được giữ nguyên.');
    }

    try {
      let changed = false;
      const accounts = this.data.accounts.map(account => {
        const auth = { ...account?.auth };
        let migrated = false;
        for (const key of ['encToken', 'encPassword']) {
          if (typeof auth[key] === 'string' && auth[key].startsWith('raw:') && auth[key].length > 4) {
            const plain = dec(auth[key]);
            if (!plain || Buffer.from(plain, 'utf8').toString('base64') !== auth[key].slice(4)) {
              throw new Error('Invalid legacy credential');
            }
            auth[key] = enc(plain);
            migrated = changed = true;
          }
        }
        return migrated ? { ...account, auth } : account;
      });
      if (changed) this.replaceAccounts(accounts);
    } catch { /* A later launch can retry once the key store or disk is available. */ }
  }

  replaceAccounts(accounts) {
    if (!this.save({ ...this.data, accounts })) throw new Error('Không thể lưu danh sách tài khoản (Could not save). Hãy kiểm tra dung lượng đĩa trống và quyền thư mục, rồi thử lại.');
    this.data.accounts = accounts;
  }

  save(data = this.data) {
    const directory = path.dirname(this.file);
    const temp = this.file + '.' + crypto.randomUUID() + '.tmp';
    let fd, created = false;
    try {
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      if (process.platform === 'linux') fs.chmodSync(directory, 0o700);
      fd = fs.openSync(temp, 'wx', 0o600);
      created = true;
      fs.writeFileSync(fd, JSON.stringify(data, null, 2));
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = undefined;
      fs.renameSync(temp, this.file);
      return true;
    } catch {
      return false;
    } finally {
      if (fd !== undefined) try { fs.closeSync(fd); } catch {}
      if (created) try { fs.unlinkSync(temp); } catch {}
    }
  }

  getAccounts() {
    return this.data.accounts;
  }

  getAccount(id) {
    return this.data.accounts.find(a => a.id === id) || null;
  }

  communityEntry(discordId) {
    const entry = this.data.community?.[discordId];
    return { offered: entry?.offered === true, session: dec(entry?.encryptedSession) };
  }

  saveCommunityEntry(discordId, patch) {
    const old = this.data.community?.[discordId] || {};
    const entry = { ...old, offered: old.offered === true || patch.offered === true };
    if (Object.hasOwn(patch, 'session')) entry.encryptedSession = enc(patch.session);
    const community = { ...this.data.community, [discordId]: entry };
    if (!this.save({ ...this.data, community })) throw new Error('Không thể lưu cài đặt máy chủ Discord trên máy tính này (Could not save).');
    this.data.community = community;
  }

  addAccount(partial, defaultProfileDir) {
    const auth = encryptAuth(partial.auth);
    const label =
      partial.label ||
      (auth && auth.type === "credentials" && auth.username
        ? auth.username
        : "Tài khoản " + (this.data.accounts.length + 1));
    const account = {
      id: crypto.randomUUID(),
      label,

      labelPlaceholder: !partial.label,
      discordId: partial.discordId || null,
      identity: partial.identity || null,
      auth,
      profileDir: partial.profileDir || "",
      port: partial.port || null,
      autoHide: partial.autoHide !== undefined ? partial.autoHide : this.data.settings.autoHide,
      orbOnly: partial.orbOnly !== undefined ? partial.orbOnly : this.data.settings.orbOnly,
      group: typeof partial.group === "string" && partial.group.trim() ? partial.group.trim().slice(0, 40) : null,
      ignoredQuests: Array.isArray(partial.ignoredQuests) ? [...new Set(partial.ignoredQuests.map(String))] : [],
      questSettings: QuestSettings.preferences(this.data.settings,{enabled:typeof partial.orbOnly==='boolean',...(typeof partial.orbOnly==='boolean'?{orbOnly:partial.orbOnly}:{})}),
    };
    if (!account.profileDir && defaultProfileDir) account.profileDir = defaultProfileDir(account);
    this.replaceAccounts([...this.data.accounts, account]);
    return account;
  }

  updateAccount(id, patch) {
    const account = this.getAccount(id);
    if (!account) return null;
    const next = { ...account };

    for (const key of ["label", "profileDir", "port", "autoHide", "orbOnly", "discordId", "identity"]) {
      if (patch[key] !== undefined) next[key] = patch[key];
    }
    if (patch.group !== undefined) {
      next.group = typeof patch.group === "string" && patch.group.trim() ? patch.group.trim().slice(0, 40) : null;
    }
    if (patch.ignoredQuests !== undefined) {
      next.ignoredQuests = Array.isArray(patch.ignoredQuests) ? [...new Set(patch.ignoredQuests.map(String).filter(Boolean))] : [];
    }

    if (patch.label !== undefined) next.labelPlaceholder = false;
    if (patch.auth !== undefined) {
      const auth = encryptAuth(patch.auth);
      if (auth) next.auth = auth;
      else delete next.auth;
    }
    return this.saveAccountUpdate(account, next, 'Không thể lưu thay đổi tài khoản (Could not save). Hãy kiểm tra dung lượng đĩa trống và quyền thư mục, rồi thử lại.');
  }

  saveAccountUpdate(account, next, errorMessage) {

    const accounts = this.data.accounts.map(a => a === account ? next : a);
    if (!this.save({ ...this.data, accounts })) throw Object.assign(new Error(errorMessage), { code: 'ACCOUNT_SAVE_FAILED' });
    for (const key of Object.keys(account)) {
      if (!Object.hasOwn(next, key)) delete account[key];
    }
    Object.assign(account, next);
    return account;
  }

  adoptLabel(id, username) {
    const account = this.getAccount(id);
    if (!account || !account.labelPlaceholder || !username) return null;
    if (account.label === username) return null;
    this.updateAccount(id, { label: username });
    return username;
  }

  reorderAccounts(ids) {
    const byId = new Map(this.data.accounts.map(a => [a.id, a]));
    const ordered = [];
    for (const id of ids) {
      const account = byId.get(id);
      if (account && !ordered.includes(account)) ordered.push(account);
    }
    for (const account of this.data.accounts) {
      if (!ordered.includes(account)) ordered.push(account);
    }
    this.replaceAccounts(ordered);
    return this.data.accounts;
  }

  removeAccount(id) {
    this.replaceAccounts(this.data.accounts.filter(a => a.id !== id));
  }

  getAuth(account) {
    if (!account || !account.auth) return null;
    const a = account.auth;
    const out = { type: a.type, username: a.username || null, password: null, token: null };
    if (a.encToken) out.token = dec(a.encToken);
    if (a.encPassword) out.password = dec(a.encPassword);
    return out;
  }

  toPublic(account) {
    if (!account) return null;
    const a = account.auth;
    return {
      id: account.id,
      label: account.label,
      labelPlaceholder: !!account.labelPlaceholder,
      discordId: account.discordId || null,
      identity: account.identity || null,
      auth: a ? { type: a.type, username: a.username || null } : null,
      profileDir: account.profileDir || "",
      port: account.port || null,
      autoHide: account.autoHide,
      group: typeof account.group === "string" && account.group.trim() ? account.group.trim() : null,
      ignoredQuests: Array.isArray(account.ignoredQuests) ? account.ignoredQuests.map(String) : [],
      orbOnly: QuestSettings.resolveAccount(this.data.settings,account).orbOnly,
      questSettings: QuestSettings.accountPreferences(this.data.settings,account),
      badgeVariety: typeof account.badgeVariety === 'boolean' ? account.badgeVariety : null,
      badgeTime: typeof account.badgeTime === 'boolean' ? account.badgeTime : null,
    };
  }

  getSettings() {
    return this.data.settings;
  }

  setAccountQuestSettings(id, patch) {
    const account=this.getAccount(id);
    if(!account)throw new Error('Tài khoản này không còn tồn tại.');
    const existed=Object.hasOwn(account,'questSettings'),before=account.questSettings;
    account.questSettings=QuestSettings.update(this.data.settings,QuestSettings.accountPreferences(this.data.settings,account),patch);
    if(!this.save()){
      if(existed)account.questSettings=before;else delete account.questSettings;
      throw new Error('Không thể lưu cài đặt nhiệm vụ của hồ sơ này (Could not save). Vui lòng thử lại.');
    }
    return account;
  }

  setAccountBadgeVariety(id, enabled) {
    return this.setAccountBadge(id, 'badgeVariety', enabled);
  }

  setAccountBadge(id, field, enabled) {
    if (!Object.values(BadgeSettings.fields).includes(field) || (enabled !== null && typeof enabled !== 'boolean')) throw new Error('Cài đặt huy hiệu không hợp lệ.');
    const account = this.getAccount(id);
    if (!account) throw new Error('Tài khoản này không còn tồn tại.');

    const next = { ...account };
    if (enabled === null) delete next[field];
    else next[field] = enabled;
    return this.saveAccountUpdate(account, next, 'Không thể lưu cài đặt huy hiệu (Could not save). Vui lòng thử lại.');
  }

  setAccountBadgeOverride(id, enabled) {
    if (typeof enabled !== 'boolean') throw new Error('Ghi đè cài đặt huy hiệu không hợp lệ.');
    const account = this.getAccount(id);
    if (!account) throw new Error('Tài khoản này không còn tồn tại.');
    const active = BadgeSettings.overrides(account);
    if (enabled === (Object.keys(active).length > 0)) return account;
    const saved = BadgeSettings.overrides(account.savedBadgeSettings);
    if (!enabled) return this.saveAccountBadges(account, {}, { ...saved, ...active });
    return this.saveAccountBadges(account, Object.keys(saved).length ? saved : BadgeSettings.resolve(this.data.settings, account));
  }

  saveAccountBadges(account, overrides, savedBadgeSettings) {
    const next = { ...account, ...overrides };

    for (const field of Object.values(BadgeSettings.fields)) {
      if (!Object.hasOwn(overrides, field)) delete next[field];
    }
    if (savedBadgeSettings) next.savedBadgeSettings = savedBadgeSettings;
    else delete next.savedBadgeSettings;
    return this.saveAccountUpdate(account, next, 'Không thể lưu cài đặt huy hiệu (Could not save). Vui lòng thử lại.');
  }

  setSettings(patch) {
    const before=this.data.settings;
    const nextPatch = { ...patch };
    if (Object.hasOwn(nextPatch, 'dailyEnrollLimit')) {
      if (nextPatch.dailyEnrollLimit === undefined) delete nextPatch.dailyEnrollLimit;
      else if (!isValidDailyEnrollLimit(nextPatch.dailyEnrollLimit)) {
        throw new Error('Giới hạn nhận nhiệm vụ hàng ngày không hợp lệ.');
      } else {
        nextPatch.dailyEnrollLimit = nextPatch.dailyEnrollLimit === 0 ? 0 : nextPatch.dailyEnrollLimit;
      }
    }
    this.data.settings={...before,...nextPatch};
    if(!this.save()){this.data.settings=before;throw new Error('Không thể lưu cài đặt mặc định (Could not save). Vui lòng thử lại.');}
  }
}

module.exports = { Store };
