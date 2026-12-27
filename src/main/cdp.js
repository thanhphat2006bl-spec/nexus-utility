const { WebSocket } = require("ws");

const REQUEST_TIMEOUT_MS = 30000;
const TARGET_TIMEOUT_MS = 5000;

class CdpConnection {
  constructor(url) {
    this.url = url;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.eventListeners = new Map();
    this.connected = false;
  }

  connect(timeoutMs = 20000) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.url, { perMessageDeflate: false });
      this.ws = ws;
      let settled = false;
      const finish = error => {
        if (settled) return;
        settled = true; clearTimeout(timer);
        if (this.cancelConnect === cancel) this.cancelConnect = null;
        if (error) reject(error); else resolve();
      };
      const cancel = () => finish(Object.assign(new Error('CDP connection closed during handshake'), { code: 'CDP_CONNECTION_CLOSED' }));
      this.cancelConnect = cancel;

      const timer = setTimeout(() => {
        if (settled) return;
        finish(Object.assign(new Error("CDP handshake timed out"), { code: 'CDP_TIMEOUT' }));
        try {
          ws.terminate();
        } catch {
          /* noop */
        }
      }, timeoutMs);
      ws.on("open", () => {
        if (settled || this.ws !== ws) { ws.terminate(); return; }
        this.connected = true;
        finish();
      });
      ws.on("message", data => {
        if (this.ws !== ws) return;
        let msg;
        try {
          msg = JSON.parse(data.toString());
        } catch {
          return;
        }
        if (msg.id != null) {
          const p = this.pending.get(msg.id);
          if (!p) return;
          this.pending.delete(msg.id);
          clearTimeout(p.timer);
          if (msg.error) {
            const message = msg.error.message || "CDP error";

            const contextLost = msg.error.code === -32000 &&
              /^(?:Execution context was destroyed\.?|Cannot find context with specified id\.?|Cannot find default execution context\.?|Inspected target navigated or closed\.?)$/i.test(message);
            const targetGone = msg.error.code === -32000 && /^(?:Target crashed|Target closed)\.?$/i.test(message);
            if (targetGone) {
              this.connected = false;
              this.rejectPending(Object.assign(new Error('Discord renderer is unavailable'), { code: 'CDP_CONNECTION_CLOSED' }));
              try { ws.terminate(); } catch { /* Already closed. */ }
            }
            p.reject(Object.assign(new Error(targetGone ? 'Discord renderer is unavailable' : message),
              { code: targetGone ? 'CDP_CONNECTION_CLOSED' : contextLost ? "CDP_CONTEXT_UNAVAILABLE" : "CDP_PROTOCOL_ERROR" }));
          }
          else p.resolve(msg.result);
        } else if (msg.method) {

          if (msg.method === 'Inspector.detached' || msg.method === 'Inspector.targetCrashed') {
            this.connected = false;
            this.rejectPending(Object.assign(new Error(msg.method === 'Inspector.targetCrashed'
              ? 'Discord renderer crashed' : 'Discord renderer connection detached'), { code: 'CDP_CONNECTION_CLOSED' }));
            try { ws.terminate(); } catch { /* Already closed. */ }
          }
          const cbs = this.eventListeners.get(msg.method) || [];
          for (const cb of cbs) {
            try {
              cb(msg.params);
            } catch {
              /* noop */
            }
          }
        }
      });
      ws.on("close", () => {
        cancel();
        if (this.ws !== ws) return;
        this.connected = false;
        this.rejectPending(Object.assign(new Error("connection closed"), { code: 'CDP_CONNECTION_CLOSED' }));
      });
      ws.on("error", err => {
        finish(err);
        if (this.ws !== ws) return;
        this.connected = false;
        this.rejectPending(Object.assign(new Error('CDP transport failed'), { code: 'CDP_CONNECTION_CLOSED' }));
      });
    });
  }

  rejectPending(error) {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(error);
    }
    this.pending.clear();
  }

  send(method, params = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
    return new Promise((resolve, reject) => {
      if (!this.connected || !this.ws) return reject(Object.assign(new Error("CDP not connected"), { code: 'CDP_NOT_CONNECTED' }));
      const id = this.nextId++;

      const timer = setTimeout(() => {
        this.pending.delete(id);
        const error = new Error(method + " timed out after " + timeoutMs + "ms");
        error.code = "CDP_TIMEOUT";
        reject(error);
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(err);
      }
    });
  }

  on(method, cb) {
    if (!this.eventListeners.has(method)) this.eventListeners.set(method, []);
    this.eventListeners.get(method).push(cb);
  }

  off(method, cb) {
    const listeners = this.eventListeners.get(method);
    if (!listeners) return;
    const remaining = listeners.filter(listener => listener !== cb);
    if (remaining.length) this.eventListeners.set(method, remaining);
    else this.eventListeners.delete(method);
  }

  async evaluate(expression, { awaitPromise = true, returnByValue = true, userGesture = true, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise,
      returnByValue,
      userGesture,
    }, timeoutMs);
    if (res.exceptionDetails) {
      const detail = res.exceptionDetails;
      const msg = detail.exception && detail.exception.description ? detail.exception.description : detail.text || "evaluation exception";
      throw Object.assign(new Error(String(msg).slice(0, 2000)), { code: "CDP_EVALUATION_EXCEPTION" });
    }
    return res.result ? res.result.value : undefined;
  }

  async reload() {
    try {
      await this.send("Page.reload", { ignoreCache: true });
    } catch {
      /* the connection may drop during reload */
    }
  }

  async startupDiagnostic() {

    let endpoint;
    try { endpoint = new URL(this.url); } catch { return null; }
    if (endpoint.protocol !== 'ws:' || !['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname) || !endpoint.port) return null;
    const [targetResult, pageResult] = await Promise.allSettled([
      listTargets(Number(endpoint.port), 1000),
      this.evaluate(`(() => { let V; try { V = window.Vencord || window.Equicord; } catch {}
        let settings = false, questify = false; try { settings = !!V?.Settings; questify = !!V?.Plugins?.plugins?.Questify; } catch {}
        return { document: ['loading','interactive','complete'].includes(document.readyState) ? document.readyState : 'unknown',
          equicord: !!V, settings, questify }; })()`, { timeoutMs: 1000, userGesture: false, awaitPromise: false }),
    ]);
    const out = { selected: 'unknown', preferred: 'unknown', targetChanged: 'unknown', document: 'unknown', equicord: 'unknown', settings: 'unknown', questify: 'unknown' };
    if (targetResult.status === 'fulfilled' && Array.isArray(targetResult.value)) {
      const targets = targetResult.value, selected = targets.find(t => t.webSocketDebuggerUrl === this.url), preferred = preferTarget(targets);
      out.selected = targetCategory(selected); out.preferred = targetCategory(preferred);
      out.targetChanged = preferred ? (preferred.webSocketDebuggerUrl === this.url ? 'no' : 'yes') : 'unknown';
    }
    if (pageResult.status === 'fulfilled') {
      const p = pageResult.value;
      if (['loading','interactive','complete'].includes(p?.document)) out.document = p.document;
      for (const key of ['equicord','settings','questify']) if (typeof p?.[key] === 'boolean') out[key] = p[key] ? 'yes' : 'no';
    }
    return out;
  }

  async close() {
    this.cancelConnect?.();
    this.connected = false;
    this.rejectPending(Object.assign(new Error("connection closed"), { code: 'CDP_CONNECTION_CLOSED' }));
    try {
      if (this.ws) this.ws.terminate();
    } catch {
      /* noop */
    }
  }
}

async function fetchJson(url, timeoutMs = TARGET_TIMEOUT_MS) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error("HTTP " + res.status);
  return res.json();
}

async function listTargets(port, timeoutMs = TARGET_TIMEOUT_MS) {
  return fetchJson(`http://127.0.0.1:${port}/json/list`, timeoutMs);
}

function targetCategory(target) {
  if (!target) return 'missing';
  if (target.type !== 'page') return 'other';
  if (/^chrome-error:\/\/chromewebdata\/?$/.test(target.url || '')) return 'error';
  try {
    const u = new URL(target.url), hosts = new Set(['discord.com','discordapp.com','ptb.discord.com','ptb.discordapp.com','canary.discord.com','canary.discordapp.com']);
    if (u.protocol === 'https:' && hosts.has(u.hostname) && !u.username && !u.password && !u.port) {
      if (/^\/popout(?:[/?#]|$)/.test(u.pathname)) return 'popout';
      return /^\/(?:channels|app|quest)(?:[/-]|$)/.test(u.pathname) ? 'main' : 'login-or-other';
    }
    if (u.protocol === 'file:') return 'local';
    if (u.href === 'about:blank') return 'blank';
  } catch {}
  return 'other';
}

function preferTarget(targets) {

  if (!Array.isArray(targets)) throw Object.assign(new Error('Invalid local debug target list'), { code: 'CDP_TARGET_INVALID' });
  const hosts = new Set(['discord.com', 'discordapp.com', 'ptb.discord.com', 'ptb.discordapp.com', 'canary.discord.com', 'canary.discordapp.com']);
  const discord = target => {
    try { const u = new URL(target.url); return u.protocol === 'https:' && hosts.has(u.hostname) && !u.username && !u.password && !u.port && !/\/popout(?:[/?#]|$)/.test(u.pathname) ? u : null; }
    catch { return null; }
  };

  const pages = targets.filter(t => t?.type === "page" && !/[\\/]splash[\\/]/i.test(t.url || ""));
  if (!pages.length) return null;

  const main = pages.find(t => /^\/(?:channels|app|quest)(?:[/-]|$)/.test(discord(t)?.pathname || ''));
  if (main) return main;
  const pref = pages.find(t => discord(t));
  if (pref) return pref;
  const errorPage = pages.find(t => /^chrome-error:\/\/chromewebdata\/?$/.test(t.url || ''));
  if (errorPage) return errorPage;
  const asar = pages.find(t => /^file:/i.test(t.url || '') && /[\\/]_?app\.asar[\\/]/i.test(t.url || ''));
  if (asar) return asar;
  return pages.find(t => t.url === 'about:blank' && /discord/i.test(t.title || '')) || null;
}

async function waitForTarget(port, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const target = preferTarget(await listTargets(port, Math.max(1, Math.min(TARGET_TIMEOUT_MS, deadline - Date.now()))));
      if (target && target.webSocketDebuggerUrl) return target;
    } catch (err) {
      lastError = err;
    }
    if (Date.now() < deadline) await new Promise(r => setTimeout(r, Math.min(1000, deadline - Date.now())));
  }
  const reason = lastError?.cause?.code === 'ECONNREFUSED' || lastError?.code === 'ECONNREFUSED' ? 'connection-refused'
    : lastError?.name === 'TimeoutError' || lastError?.name === 'AbortError' ? 'endpoint-timeout'
    : lastError?.code === 'CDP_TARGET_INVALID' || lastError instanceof SyntaxError ? 'invalid-target-list'
    : lastError ? 'endpoint-unavailable' : 'no-page-target';
  throw Object.assign(new Error("Discord instance never exposed a renderer page target (" + reason + ")"), { code: 'CDP_TARGET_TIMEOUT', reason });
}

async function connectToPort(port, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs;
  const target = await waitForTarget(port, timeoutMs);
  let endpoint;
  try { endpoint = new URL(target.webSocketDebuggerUrl); } catch { /* Rejected below. */ }
  if (!endpoint || endpoint.protocol !== 'ws:' || !['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname) ||
      Number(endpoint.port) !== Number(port) || endpoint.username || endpoint.password) {
    throw Object.assign(new Error('Discord exposed an invalid local debug connection'), { code: 'CDP_TARGET_INVALID' });
  }
  const cdp = new CdpConnection(target.webSocketDebuggerUrl);
  await cdp.connect(Math.max(1, Math.min(20000, deadline - Date.now())));

  if (Date.now() < deadline) {
    try { await cdp.send('Inspector.enable', {}, Math.max(1, Math.min(1000, deadline - Date.now()))); }
    catch { /* Optional local diagnostic domain. */ }
  }
  return cdp;
}

module.exports = { CdpConnection, connectToPort, listTargets, preferTarget };
