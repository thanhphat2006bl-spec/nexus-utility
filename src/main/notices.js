const fs = require("fs");
const path = require("path");

const validId = id => typeof id === "string" && /^[a-z0-9][a-z0-9._-]{0,79}$/.test(id);

class NoticeStore {
  constructor(file) {
    this.file = file;
    this.dismissed = new Set();
    try {
      const saved = JSON.parse(fs.readFileSync(file, "utf8"));
      if (Array.isArray(saved.dismissed)) this.dismissed = new Set(saved.dismissed.filter(validId));
    } catch { /* No notice history on a fresh/older install. */ }
  }

  list() { return [...this.dismissed]; }

  dismiss(id) {
    if (!validId(id)) return { ok: false };
    if (this.dismissed.has(id)) return { ok: true };
    const next = new Set(this.dismissed);
    next.add(id);
    const temporary = this.file + ".tmp";
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(temporary, JSON.stringify({ dismissed: [...next] }, null, 2));
      fs.renameSync(temporary, this.file);
      this.dismissed = next;
      return { ok: true };
    } catch {
      return { ok: false };
    }
  }
}

module.exports = { NoticeStore };
