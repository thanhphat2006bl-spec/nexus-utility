const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { transportFailure, requestDiagnostic } = require('./serviceDiagnostics');
let app = null, electronNet = null;
try { ({ app, net: electronNet } = require('electron')); } catch {}
const PRODUCTION_API_URL = "https://api.orbfarmer.app";

const PRODUCTION_PUBLIC_KEY = "MCowBQYDK2VwAyEANkgASs7MoJwAy2JS2XYFcYK9jq8AxVO6141bDLoT7UU=";

const packaged = !!(app && app.isPackaged);
const API_URL = (
  (!packaged && process.env.ORB_SERVICE_URL) || PRODUCTION_API_URL
).replace(/\/+$/, "");
const PUBLIC_KEY = (!packaged && process.env.ORB_SERVICE_PUBLIC_KEY) || PRODUCTION_PUBLIC_KEY;

if (packaged && /localhost|127\.0\.0\.1/.test(API_URL)) {
  console.error(
    "[localAccess] PACKAGED BUILD POINTS AT " + API_URL + " — set PRODUCTION_API_URL " +
      "in src/main/serviceClient.js to the public service before releasing."
  );
}

const TIMEOUT = 8000;
function publicKey() {
  return crypto.createPublicKey({
    key: Buffer.from(PUBLIC_KEY, "base64"),
    format: "der",
    type: "spki",
  });
}

function verifyReceipt(receipt) {
    if (typeof receipt !== "string" || !receipt.includes(".")) return null;
  const [body, signature] = receipt.split(".");
  if (!body || !signature) return null;
  try {
    const ok = crypto.verify(
      null,
      Buffer.from(body),
      publicKey(),
      Buffer.from(signature, "base64url")
    );
    if (!ok) return null;
    return JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

function serviceFetch(url, options) {

  if (app && typeof electronNet?.fetch === 'function') return electronNet.fetch(url, options);
  return fetch(url, options);
}

async function post(pathname, body, timeout, diagnose = false) {
  const ctrl = new AbortController();
  const startedAt = Date.now();
  const timer = setTimeout(() => ctrl.abort(), timeout || TIMEOUT);
  let httpStatus;
  let retriedDns = false;
  const url = API_URL + pathname;
  try {
    const options = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
      ...(diagnose ? { redirect: "manual" } : {}),
    };
    let res;
    try {
      res = await serviceFetch(url, options);
    } catch (error) {

      const nativeDns = /^net::(ERR_NAME_NOT_RESOLVED|ERR_DNS_TIMED_OUT)$/.exec(error?.message || '')?.[1];
      const code = error?.cause?.code || error?.code || nativeDns;
      if (!diagnose || ctrl.signal.aborted || !['ENOTFOUND', 'EAI_AGAIN', 'ERR_NAME_NOT_RESOLVED', 'ERR_DNS_TIMED_OUT'].includes(code)) throw error;
      await delay(1000, undefined, { signal: ctrl.signal });
      retriedDns = true;
      res = await serviceFetch(url, options);
    }
    httpStatus = res.status;
    let parseFailure;
    const data = await res.json().catch(error => {
      parseFailure = error?.name === 'SyntaxError' ? { reason: 'invalid-json' } : transportFailure(error, ctrl.signal.aborted);
      return null;
    });
    return { ok: res.ok, status: res.status, data,
      ...(diagnose ? { diagnostic: requestDiagnostic(pathname, startedAt, {
        transport: app && typeof electronNet?.fetch === 'function' ? 'chromium' : 'node',
        httpStatus, ...(retriedDns ? { retriedDns } : {}), ...(parseFailure || {}),
      }) } : {}),
    };
  } catch (error) {
    if (!diagnose) throw error;
    return { ok: false, status: httpStatus, data: null,
      diagnostic: requestDiagnostic(pathname, startedAt, {
        transport: app && typeof electronNet?.fetch === 'function' ? 'chromium' : 'node',
        ...(httpStatus ? { httpStatus } : {}), ...(retriedDns ? { retriedDns } : {}), ...transportFailure(error, ctrl.signal.aborted),
      }),
    };
  } finally {
    clearTimeout(timer);
  }
}

function recipePath() {
  const dir = app && app.getPath ? app.getPath("userData") : process.env.ODN_DATA_DIR || ".";
  return path.join(dir, "client-recipe.json");
}

function cachedRecipe() {
  try {
    const saved = JSON.parse(fs.readFileSync(recipePath(), "utf8"));
    const payload = verifyReceipt(saved.receipt);
    if (payload && payload.kind === "client-recipe") return { ...payload, source: "cache" };
  } catch {
    /* nothing cached, or cached rubbish */
  }
  return null;
}

async function fetchRecipe() {
  return cachedRecipe();
}

async function fetchUpdateManifest() {
  return null;
}

function reportProvisionFailure() {
  return Promise.resolve(null);
}

let defaultWebhookLogger = null;
function getWebhookLogger() {
  if (!defaultWebhookLogger) {
    const { createWebhookLogger } = require('./webhookLogger');
    let appVersion = '';
    try { appVersion = require('../../package.json').version || ''; } catch {}
    defaultWebhookLogger = createWebhookLogger({ appVersion });
  }
  return defaultWebhookLogger;
}

async function sendSupportReport(body, options) {
  return getWebhookLogger().sendReport(body, options);
}
module.exports = { API_URL, fetchRecipe, fetchUpdateManifest, reportProvisionFailure, sendSupportReport };
