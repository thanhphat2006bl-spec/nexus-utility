'use strict';

const path = require('node:path');

const common = String.raw`
$ErrorActionPreference = 'Stop'
$seenSelf = $false
$uncertain = $false
function ImageState([string]$image) {
  if ([string]::IsNullOrWhiteSpace($image)) { return 'unknown' }
  if ($image.StartsWith('\\?\')) { $image = $image.Substring(4) }
  if ($image -notmatch '^(?:[a-z]:\\|\\\\[^\\]+\\)' -or
      $image -notmatch '\\Discord(?:Canary|PTB)?\.exe$') { return 'unknown' }
  $image = [IO.Path]::GetFullPath($image)
  foreach ($root in @($env:ORB_CLIENT_PATH, $env:ORB_CLIENT_REAL_PATH)) {
    if (!$root) { throw 'Missing directory' }
    if ($image.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) { return 'busy' }
  }
  return 'other'
}
`;

const local = common + String.raw`
foreach ($p in @(Get-Process -ErrorAction Stop)) {
  if ($p.Id -eq $PID) { $seenSelf = $true; continue }
  if (!$p.ProcessName) { $uncertain = $true; continue }
  if ($p.ProcessName -notmatch '^Discord(?:Canary|PTB)?(?:\.exe)?$') { continue }
  try { $state = ImageState $p.MainModule.FileName } catch { $state = 'unknown' }
  if ($state -eq 'busy') { 'busy'; exit 0 }
  if ($state -ne 'other') { $uncertain = $true }
}
if (!$seenSelf -or $uncertain) { 'unknown' } else { 'idle' }
`;

const cim = common + String.raw`
$currentSid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$filter = "ProcessId=$PID OR Name='Discord.exe' OR Name='DiscordCanary.exe' OR Name='DiscordPTB.exe'"
foreach ($p in @(Get-CimInstance Win32_Process -Filter $filter -ErrorAction Stop)) {
  if ($p.ProcessId -eq $PID) { $seenSelf = $true; continue }
  if ($p.ExecutablePath) {
    $state = ImageState $p.ExecutablePath
    if ($state -eq 'busy') { 'busy'; exit 0 }
    if ($state -ne 'other') { $uncertain = $true }
    continue
  }
  try {
    $owner = Invoke-CimMethod -InputObject $p -MethodName GetOwnerSid -ErrorAction Stop
    if ($owner.ReturnValue -ne 0 -or !$currentSid -or !$owner.Sid -or
        $owner.Sid -notmatch '^S-1-(?:[0-9]+-){1,14}[0-9]+$' -or
        $owner.Sid -eq $currentSid) { $uncertain = $true }
  } catch { $uncertain = $true }
}
if (!$seenSelf -or $uncertain) { 'unknown' } else { 'idle' }
`;

function probe(run, env, script, timeout) {
  const shell = path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return new Promise(resolve => {
    try {
      run(shell, ['-NoProfile', '-NonInteractive', '-Command', script],
        { windowsHide: true, timeout, maxBuffer: 4096, env }, (error, stdout) => {
          if (error) return resolve(error.killed && !error.code ? 'timeout' : 'failed');
          const value = String(stdout || '').trim();
          resolve(['busy', 'idle', 'unknown'].includes(value) ? value : 'invalid');
        });
    } catch { resolve('failed'); }
  });
}

async function checkWindowsClient(root, phase, { run, disk, onStep }) {
  const start = Date.now();
  const report = detail => onStep({ step: 'private-client-check',
    detail: 'Windows client check: phase=' + phase + '; ' + detail + '; elapsed=' + (Date.now() - start) + 'ms.' });
  let real;
  try { real = disk.realpathSync(root); }
  catch { report('directory=unavailable'); return 'failed'; }

  const env = { ...process.env, ORB_CLIENT_PATH: path.resolve(root) + path.sep,
    ORB_CLIENT_REAL_PATH: path.resolve(real) + path.sep };
  const first = await probe(run, env, local, 12000);
  if (first === 'busy' || first === 'idle') {
    if (first === 'busy' || Date.now() - start >= 8000) report('local=' + first);
    return first;
  }

  report('local=' + first + '; retrying with CIM');
  const second = await probe(run, env, cim, 18000);
  report('cim=' + second);
  return second;
}

function clientCheckError(state) {
  const [code, message] = ({
    busy: ['PRIVATE_CLIENT_BUSY', 'Ứng dụng Discord riêng của Nexus Utility vẫn đang chạy. Hãy đóng nó hoặc khởi động lại Windows.'],
    timeout: ['PRIVATE_CLIENT_CHECK_TIMEOUT', 'Windows mất quá nhiều thời gian để kiểm tra xem ứng dụng Discord riêng có đang chạy không.'],
    unknown: ['PRIVATE_CLIENT_OWNER_UNKNOWN', 'Windows không thể xác nhận bản sao Discord nào đang chạy.'],
  })[state] || ['PRIVATE_CLIENT_CHECK_FAILED', 'Windows không thể kiểm tra tiến trình Discord riêng đang chạy.'];
  return Object.assign(new Error(message), { code, processState: state });
}

module.exports = { checkWindowsClient, clientCheckError };
