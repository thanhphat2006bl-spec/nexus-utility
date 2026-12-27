const crypto = require("crypto");

class DiscordIdentityResolver {
  constructor(transport = (...args) => fetch(...args), now = Date.now) {
    this.transport = transport; this.now = now;
    this.entries = new Map(); this.active = 0; this.waiting = []; this.globalUntil = 0;
  }
  async slot() {
    if (this.active < 6) { this.active++; return; }
    await new Promise(resolve => this.waiting.push(resolve));
  }
  release() {
    const next = this.waiting.shift();
    if (next) next(); else this.active--;
  }
  async resolve(token, { maxAgeMs = 0, timeoutMs = 2500 } = {}) {
    if (typeof token !== "string" || !token) return null;
    const key = crypto.createHash("sha256").update(token).digest("hex");
    const old = this.entries.get(key);
    if (old?.pending) return old.pending;
    if (old && this.now() < old.retryAt) return null;
    if (old?.invalid && maxAgeMs > 0) return null;
    if (old?.user && maxAgeMs > 0 && this.now() - old.at < Math.min(maxAgeMs, 5 * 60 * 1000)) return old.user;
    const entry = { user: null, at: 0, retryAt: 0, pending: null };
    this.entries.set(key, entry);
    entry.pending = this.read(token, entry, timeoutMs).finally(() => {
      entry.pending = null;

      if (this.entries.size > 512) for (const [candidate, value] of this.entries) {
        if (!value.pending && candidate !== key) this.entries.delete(candidate);
        if (this.entries.size <= 512) break;
      }
    });
    return entry.pending;
  }
  async read(token, entry, timeoutMs = 2500) {
    await this.slot();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      if (this.now() < this.globalUntil) { entry.retryAt = this.globalUntil; return null; }
      const response = await this.transport("https://discord.com/api/v9/users/@me", { headers: { authorization: token, "user-agent": "Mozilla/5.0" }, signal: ctrl.signal });
      if (!response.ok) {
        let delay = response.status === 401 || response.status === 403 ? 30000 : 15000;
        if (response.status === 401) entry.invalid = true;
        if (response.status === 429) {
          let body = null; try { body = await response.json(); } catch {}
          const header = response.headers?.get?.("retry-after");
          const seconds = Number(body?.retry_after), headerSeconds = Number(header);
          delay = Math.max(60000, Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0,
            Number.isFinite(headerSeconds) && headerSeconds > 0 ? headerSeconds * 1000 : 0, Date.parse(header) - this.now() || 0);
          if (body?.global) this.globalUntil = Math.max(this.globalUntil, this.now() + delay);
        }
        entry.retryAt = this.now() + delay; return null;
      }
      const user = await response.json();
      if (!user?.id) { entry.retryAt = this.now() + 15000; return null; }
      entry.user = { id: String(user.id), username: user.username || "", globalName: user.global_name || null, avatar: user.avatar || null };
      entry.at = this.now(); return entry.user;
    } catch {

      entry.networkError = true;
      entry.retryAt = this.now() + 5000; return null;
    } finally { clearTimeout(timer); this.release(); }
  }

  async inspect(token, { maxAgeMs = 0, timeoutMs = 2500 } = {}) {
    if (typeof token !== "string" || !token.trim()) return { valid: false, invalid: true, reason: "empty" };
    const id = parseTokenId(token);
    const user = await this.resolve(token, { maxAgeMs, timeoutMs });
    if (user) {
      return { valid: true, invalid: false, user };
    }
    const key = crypto.createHash("sha256").update(token).digest("hex");
    const entry = this.entries.get(key);
    if (entry?.invalid) {
      return { valid: false, invalid: true, reason: "unauthorized" };
    }
    return { valid: null, invalid: false, networkError: true, id };
  }
}

function parseTokenId(token) {
  if (typeof token !== "string") return null;
  const parts = token.trim().split(".");
  if (parts.length >= 2) {
    try {
      const decoded = Buffer.from(parts[0], "base64").toString("utf8");
      if (/^\d{17,20}$/.test(decoded)) return decoded;
    } catch {}
  }
  return null;
}

module.exports = { DiscordIdentityResolver, parseTokenId };
