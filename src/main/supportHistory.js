const fs = require('node:fs');
const { safeStorage } = require('electron');

class SupportHistory {
  constructor(file = null) {
    this.file = file;
    this.entries = Object.create(null);
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (saved.version === 1 && saved.entries && typeof saved.entries === 'object') this.entries = saved.entries;
    } catch { /* Existing versions have no message history. */ }
  }
  get(userId) {
    const entry = this.entries[userId];
    if (!entry) return null;
    let message = null;
    try {
      message = entry.encrypted
        ? safeStorage.decryptString(Buffer.from(entry.text, 'base64'))
        : Buffer.from(entry.text, 'base64').toString('utf8');
    } catch { /* A different Windows user cannot decrypt a saved note. */ }
    return { message: typeof message === 'string' && message.length <= 120 ? message : null, updatedAt: Number(entry.updatedAt) || 0, lastReplacementAt: Number(entry.lastReplacementAt) || 0 };
  }
  set(userId, message, replacement = false) {
    if (!/^\d+$/.test(userId) || typeof message !== 'string' || message.length > 120) return false;
    let encrypted = false, text;
    try {
      encrypted = !!safeStorage?.isEncryptionAvailable?.();
      text = encrypted ? safeStorage.encryptString(message).toString('base64') : Buffer.from(message).toString('base64');
      const next = { ...this.entries, [userId]: { encrypted, text, updatedAt: Date.now(), lastReplacementAt: replacement ? Date.now() : this.entries[userId]?.lastReplacementAt || 0 } };
      if (this.file) {
        fs.writeFileSync(this.file + '.tmp', JSON.stringify({ version: 1, entries: next }));
        fs.renameSync(this.file + '.tmp', this.file);
      }
      this.entries = next;
      return true;
    } catch { return false; }
  }
}
module.exports = { SupportHistory };
