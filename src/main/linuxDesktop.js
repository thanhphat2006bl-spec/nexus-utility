'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { EventEmitter } = require('node:events');
const { readProcess, findPidByPortSync } = require('./linuxProcess');
const run = (file, args) => new Promise(resolve => execFile(file, args, { timeout: 4000, maxBuffer: 128 * 1024 }, (err, stdout) => resolve({ err, stdout: String(stdout || '').trim() })));
function owned(pid, options) {
  const info = readProcess(pid);
  if (!info || !options.exePath || (options.startTime && info.startTime !== options.startTime)) return false;
  try { return info.ExecutablePath === fs.realpathSync(options.exePath); } catch { return false; }
}
async function windows(pid, options) {
  if (!owned(pid, options)) return [];
  const result = await run('xdotool', ['search', '--all', '--pid', String(pid), '--class', '.']);
  return result.err ? [] : result.stdout.split(/\s+/).filter(s => /^\d+$/.test(s));
}
async function act(pid, options, action) {
  const ids = await windows(pid, options);
  let operated = false;
  for (const id of ids) {
    if (options.isCancelled?.() || !owned(pid, options)) return false;
    const owner = await run('xdotool', ['getwindowpid', id]);
    if (Number(owner.stdout) !== pid) continue;
    if (options.isCancelled?.() || !owned(pid, options)) return false;
    const result = await run('xdotool', [...action, id]);
    if (!result.err) operated = true;
  }
  return operated;
}
const hideWindow = (pid, options = {}) => act(pid, options, ['windowunmap']);
async function showAndFocusWindow(pid, options = {}) {
  await act(pid, options, ['windowmap']);
  return act(pid, options, ['windowactivate', '--sync']);
}
async function windowExists(pid, options = {}) { return (await windows(pid, options)).length > 0; }
async function isWindowVisible(pid, options = {}) {
  if (!owned(pid, options)) return false;
  const result = await run('xdotool', ['search', '--all', '--onlyvisible', '--pid', String(pid), '--class', '.']);
  return !result.err && /^\d/m.test(result.stdout);
}
function startHideHold(pid, waitMs = 60000, holdMs = 10000, options = {}) {
  const handle = new EventEmitter();
  let cancelled = false, busy = false, foundAt = 0;
  options = { ...options, startTime: readProcess(pid)?.startTime, isCancelled: () => cancelled };
  const started = Date.now();
  const stop = () => { if (!cancelled) { cancelled = true; clearInterval(timer); handle.emit('exit', 0); } };
  const timer = setInterval(async () => {
    if (busy || cancelled) return;
    if (!owned(pid, options) || Date.now() - started > waitMs + holdMs || (foundAt && Date.now() - foundAt >= holdMs)) return stop();
    busy = true;
    try { if (await hideWindow(pid, options)) foundAt ||= Date.now(); } finally { busy = false; }
  }, 300);
  timer.unref();
  handle.kill = stop;
  return handle;
}
function hideWindowWhenReady(pid, waitMs, holdMs, options) {
  return new Promise(resolve => startHideHold(pid, waitMs, holdMs, options).once('exit', resolve));
}
async function setWindowTag(pid, appId, icon, title, options = {}) {
  options = { ...options, startTime: options.startTime || readProcess(pid)?.startTime };
  if (!options.startTime || !owned(pid, options)) return false;
  const wmClass = appId === 'Nexus Utility' ? 'nexus-utility' : 'nexus-utility-' + crypto.createHash('sha256').update(String(appId)).digest('hex').slice(0, 12);
  let pixels = null;
  try {
    const image = require('electron').nativeImage.createFromPath(icon);
    if (!image.isEmpty()) {
      const bitmap = image.resize({ width: 64, height: 64 }).toBitmap();
      if (bitmap.length === 64 * 64 * 4) {
        const values = [64, 64];
        for (let p = 0; p < bitmap.length; p += 4) values.push(bitmap.readUInt32LE(p));
        pixels = values.join(',');
      }
    }
  } catch { /* Title/class still work if an optional icon cannot be decoded. */ }
  let tagged = false;
  for (const id of await windows(pid, options)) {
    const actions = [ ['xdotool', ['set_window', '--name', title || 'Nexus Utility', '--class', wmClass, '--classname', wmClass, id]],
      ...(pixels ? [['xprop', ['-id', id, '-f', '_NET_WM_ICON', '32c', '-set', '_NET_WM_ICON', pixels]]] : []) ];
    for (const [file, args] of actions) {
      if (options.isCancelled?.() || !owned(pid, options)) return false;
      if (Number((await run('xdotool', ['getwindowpid', id])).stdout) !== pid) break;
      if (options.isCancelled?.() || !owned(pid, options)) return false;
      if (!(await run(file, args)).err) tagged = true;
    }
  }
  return tagged;
}
module.exports = { hideWindow, hideWindowWhenReady, startHideHold, showAndFocusWindow, windowExists, isWindowVisible,
  setWindowTag, findPidByPort: async port => findPidByPortSync(port) };
