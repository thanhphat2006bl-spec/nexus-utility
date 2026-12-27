'use strict';
const fs = require('node:fs');
const path = require('node:path');
function sameUser(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 1) return false;
  try { return fs.statSync('/proc/' + pid).uid === process.getuid(); } catch { return false; }
}

function readProcess(pid) {
  if (!sameUser(pid)) return null;
  try {
    const base = '/proc/' + pid;
    return { ProcessId: pid, ExecutablePath: fs.readlinkSync(base + '/exe'),
      Argv: fs.readFileSync(base + '/cmdline').toString('utf8').split('\0').filter(Boolean),
      startTime: fs.readFileSync(base + '/stat', 'utf8').split(') ').at(-1).split(' ')[19] };
  } catch { return null; }
}
function matchesLinuxProcess(info, { pid, exe, profileDir, port, startTime }) {
  if (!info || info.ProcessId !== pid || !path.posix.isAbsolute(exe || '') || !path.posix.isAbsolute(profileDir || '') ||
      info.ExecutablePath !== exe || (startTime && info.startTime !== startTime) || !Number.isInteger(port) || port < 1024 || port > 65535 || !Array.isArray(info.Argv)) return false;
  const args = info.Argv;

  if (args.length === 1) {
    if ([exe, profileDir].some(s => /[\r\n\0]|\s--[a-z]/i.test(s))) return false;
    const expected = [exe, '--multi-instance', '--user-data-dir=' + profileDir,
      '--remote-debugging-port=' + port, '--ozone-platform=x11', '--mute-audio', '--disable-notifications'];
    return args[0] === expected.join(' ');
  }
  if (args.some(a => /^--type(?:=|$)/.test(a))) return false;
  const profiles = args.filter(a => /^--user-data-dir(?:=|$)/.test(a));
  const ports = args.filter(a => /^--remote-debugging-port(?:=|$)/.test(a));
  return profiles.length === 1 && profiles[0] === '--user-data-dir=' + profileDir && ports.length === 1 && ports[0] === '--remote-debugging-port=' + port;
}
function inspectListener(port) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return { status: 'invalid', pid: null };
  const inodes = new Set();
  let tables = 0;
  for (const name of ['tcp', 'tcp6']) {
    try {
      const text = fs.readFileSync('/proc/net/' + name, 'utf8');
      tables++;
      for (const line of text.split('\n').slice(1)) {
        const fields = line.trim().split(/\s+/);
        if (fields[3] === '0A' && parseInt(fields[1]?.split(':')[1], 16) === port) inodes.add(fields[9]);
      }
    } catch (error) {

      if (error.code !== 'ENOENT') return { status: 'unavailable', pid: null };
    }
  }
  if (!tables) return { status: 'unavailable', pid: null };
  if (!inodes.size) return { status: 'missing', pid: null };
  const owners = new Set();
  let processes;
  try { processes = fs.readdirSync('/proc'); } catch { return { status: 'unavailable', pid: null }; }
  for (const dir of processes.filter(n => /^\d+$/.test(n))) {
    const pid = Number(dir);
    if (!sameUser(pid)) continue;
    try {
      for (const fd of fs.readdirSync('/proc/' + pid + '/fd')) {
        try {
          const link = fs.readlinkSync('/proc/' + pid + '/fd/' + fd);
          const inode = /^socket:\[(\d+)\]$/.exec(link)?.[1];
          if (inodes.has(inode)) owners.add(pid);
        } catch { /* An fd may close while inspected. */ }
      }
    } catch { /* A process may end. */ }
  }
  return owners.size === 1 ? { status: 'owned', pid: [...owners][0] } : { status: 'ambiguous', pid: null };
}
function findPidByPortSync(port) { return inspectListener(port).pid; }
function readPrivateProcess(expected) {
  const info = readProcess(expected.pid);
  const matched = matchesLinuxProcess(info, expected);
  return { matched, reason: matched ? 'verified' : info ? 'identity-mismatch' : 'process-missing', creationTime: matched ? info.startTime : null };
}
function terminateOwned(pid, expected, signal = 'SIGTERM') {
  const before = readProcess(pid);
  if (!matchesLinuxProcess(before, { ...expected, pid })) return false;
  const after = readProcess(pid);
  if (!after || after.startTime !== before.startTime || !matchesLinuxProcess(after, { ...expected, pid })) return false;
  try { process.kill(pid, signal); return true; } catch (error) { return error.code === 'ESRCH'; }
}

function stopOwnedSync(pid, expected) {
  const before = readProcess(pid);
  const originalExited = () => {
    try {
      if (fs.statSync('/proc/' + pid).uid !== process.getuid()) return false;
      const stat = fs.readFileSync('/proc/' + pid + '/stat', 'utf8').split(') ').at(-1).split(' ');
      return stat[19] !== before.startTime || stat[0] === 'Z';
    } catch (error) { return error.code === 'ENOENT' || error.code === 'ESRCH'; }
  };
  if (!before || !matchesLinuxProcess(before, { ...expected, pid })) return false;
  expected = { ...expected, startTime: before.startTime };
  if (!terminateOwned(pid, expected)) return false;
  const sleep = new Int32Array(new SharedArrayBuffer(4));
  const wait = ms => {
    const until = Date.now() + ms;
    do {
      if (originalExited()) return true;
      Atomics.wait(sleep, 0, 0, 25);
    } while (Date.now() < until);
    return originalExited();
  };
  if (wait(3000)) return true;

  if (!terminateOwned(pid, expected, 'SIGKILL')) return originalExited();
  return wait(1000);
}
function hasRunningPrivateClient(root) {
  if (process.platform !== 'linux') return false;
  const prefix = fs.realpathSync(root) + path.sep;
  for (const name of fs.readdirSync('/proc').filter(n => /^\d+$/.test(n))) {
    if (!sameUser(Number(name))) continue;
    let executable;
    try { executable = fs.readlinkSync('/proc/' + name + '/exe'); } catch { continue; }

    if (executable.startsWith(prefix) && /^Discord(?: \(deleted\))?$/.test(path.basename(executable))) return true;
  }
  return false;
}
async function stopOwned(pid, expected) {
  const before = readProcess(pid);
  const gone = () => { try { process.kill(pid, 0); return false; } catch (error) { return error.code === 'ESRCH'; } };
  if (!before) return gone();
  if (expected.startTime && before.startTime !== expected.startTime) return false;
  expected = { ...expected, startTime: expected.startTime || before.startTime };
  if (!terminateOwned(pid, expected)) return false;

  const originalExited = () => {
    try {
      if (fs.statSync('/proc/' + pid).uid !== process.getuid()) return false;
      const stat = fs.readFileSync('/proc/' + pid + '/stat', 'utf8').split(') ').at(-1).split(' ');
      return /^\d+$/.test(stat[19] || '') && (stat[19] !== before.startTime || stat[0] === 'Z');
    } catch (error) { return error.code === 'ENOENT' || error.code === 'ESRCH'; }
  };
  for (let attempt = 0; attempt < 30; attempt++) {
    if (originalExited()) return true;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (!terminateOwned(pid, expected, 'SIGKILL')) return originalExited();
  for (let attempt = 0; attempt < 10; attempt++) {
    if (originalExited()) return true;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  return originalExited();
}
module.exports = { readProcess, readPrivateProcess, matchesLinuxProcess, inspectListener, findPidByPortSync, terminateOwned, stopOwned, stopOwnedSync, hasRunningPrivateClient };
