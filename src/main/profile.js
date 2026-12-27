const fs = require("fs");
const path = require("path");
const { randomUUID } = require("crypto");

function readSettingsFile(file) {
  const entry = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!entry) return null;
  if (!entry.isFile()) throw new Error("Tệp cài đặt Discord riêng phải là tệp thông thường.");
  return fs.readFileSync(file);
}

function writeNewFile(file, contents) {
  const fd = fs.openSync(file, "wx", 0o600);
  try {
    try {
      fs.writeFileSync(fd, contents);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  } catch (error) {
    try { fs.unlinkSync(file); } catch { /* Retain any file we cannot safely remove. */ }
    throw error;
  }
}

function saveSettings(file, settings, original, damaged) {
  const suffix = randomUUID();
  const temporary = file + "." + suffix + ".tmp";
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  if (damaged !== null) {
    try {
      writeNewFile(file + ".corrupt-" + suffix + ".bak", damaged);
    } catch (error) {
      throw new Error("Không thể sao lưu cài đặt Discord riêng bị hỏng. Hãy kiểm tra dung lượng đĩa trống và quyền thư mục, rồi khởi động lại tài khoản này.", { cause: error });
    }
  }

  let staged = false;
  try {
    writeNewFile(temporary, JSON.stringify(settings, null, 2));
    staged = true;

    const current = readSettingsFile(file);
    const unchanged = original === null ? current === null : current !== null && original.equals(current);
    if (!unchanged) throw new Error("Cài đặt Discord riêng đã thay đổi trong lúc khởi động. Hãy khởi động lại tài khoản này để thử lại.");
    fs.renameSync(temporary, file);
    staged = false;
  } catch (error) {
    if (!error.code) throw error;
    throw new Error("Không thể lưu cài đặt Discord riêng. Hãy kiểm tra dung lượng đĩa trống và quyền thư mục, rồi khởi động lại tài khoản này.", { cause: error });
  } finally {
    if (staged) try { fs.unlinkSync(temporary); } catch { /* An unused temporary file is safe to leave. */ }
  }
}

const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);

function prepareEquicordProfile(profileDir, { onRepair } = {}) {
  const root = path.join(profileDir, "EquicordData");
  const directory = path.join(root, "settings");
  const file = path.join(directory, "settings.json");
  const shared = path.join(profileDir, "..", "EquicordData", "settings", "settings.json");
  for (const folder of [root, directory]) {
    const entry = fs.lstatSync(folder, { throwIfNoEntry: false });
    if (entry && !entry.isDirectory()) throw new Error("Thư mục cài đặt Discord riêng phải là thư mục cục bộ nằm trong hồ sơ này.");
  }
  const original = readSettingsFile(file);

  const raw = original ?? (fs.existsSync(path.join(profileDir, "discord")) ? readSettingsFile(shared) : null);
  let settings = {};
  let damaged = null;
  if (raw !== null) {
    try {
      settings = JSON.parse(raw.toString("utf8").replace(/^\uFEFF/, ""));
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      damaged = raw;
    }
  }
  if (!isObject(settings)) {
    throw new Error("Cài đặt Equicord không hợp lệ trong hồ sơ này.");
  }
  settings.plugins ||= {};
  settings.plugins.Questify ||= {};
  settings.plugins.NewPluginsManager ||= {};
  if (![settings.plugins, settings.plugins.Questify, settings.plugins.NewPluginsManager].every(isObject)) {
    throw new Error("Cài đặt tiện ích Equicord không hợp lệ trong hồ sơ này.");
  }

  settings.plugins.Questify.enabled = false;
  settings.plugins.Questify.resumeInterruptedQuests = false;

  settings.plugins.NewPluginsManager.enabled = false;

  settings.autoUpdate = false;
  settings.autoUpdateNotification = false;
  if (!settings.notifications || typeof settings.notifications !== 'object' || Array.isArray(settings.notifications)) settings.notifications = {};
  settings.notifications.useNative = 'never';
  settings.notifications.missed = false;
  saveSettings(file, settings, original, damaged);
  if (damaged !== null) onRepair?.();
  return root;
}

module.exports = { prepareEquicordProfile };
