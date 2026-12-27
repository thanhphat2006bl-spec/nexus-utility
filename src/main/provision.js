

let fs;
try {
  fs = require("original-fs");
} catch {
  fs = require("fs");
}
const path = require("path");
const https = require("https");
const crypto = require("crypto");
const { execFile } = require("child_process");
const { repairEquicordHttp } = require('./equicordCompat');
const { removeStagingDirectory } = require('./privateFiles');
const { checkWindowsClient, clientCheckError } = require('./windowsClientCheck');
const Runtime = require('./discordRuntime');
const Distribution = require('./discordDistribution');
const Selection = require('./runtimeSelection');

const CHANNELS = [
  { channel: "stable", directory: "Discord", executable: "Discord.exe" },
  { channel: "ptb", directory: "DiscordPTB", executable: "DiscordPTB.exe" },
  { channel: "canary", directory: "DiscordCanary", executable: "DiscordCanary.exe" },
];
const VERSION = /^\d+(?:\.\d+)*$/;
const ACTIVE_CLIENT = "active-client.json";

function privateAppName(version, channel) {
  return "app-" + version + (channel === "stable" ? "" : "-" + channel);
}

function isFile(file) {
  try { return fs.statSync(file).isFile(); } catch { return false; }
}

function desktopCoreDirectory(modules) {
  try {
    const complete = fs.readdirSync(modules).filter(name => /^discord_desktop_core(?:-\d+)?$/.test(name) &&
      isFile(path.join(modules, name, "discord_desktop_core", "index.js")) &&
      isFile(path.join(modules, name, "discord_desktop_core", "core.asar")));
    const revision = name => Number(/-(\d+)$/.exec(name)?.[1] ?? -1);
    complete.sort((a, b) => revision(b) - revision(a));
    return complete[0] || null;
  } catch { return null; }
}

function hasDesktopCore(modules) {
  return desktopCoreDirectory(modules) !== null;
}

function hasClientResources(appDir) {
  try {
    const resources = path.join(appDir, 'resources');
    const info = JSON.parse(fs.readFileSync(path.join(resources, 'build_info.json'), 'utf8'));
    return info && typeof info === 'object' && isFile(archivePath(resources));
  } catch { return false; }
}

const BUILT_IN_RECIPE = {
  version: 0,
  discordInstaller:
    "https://discord.com/api/downloads/distributions/app/installers/latest?channel=stable&platform=win&arch=x64",

  equicordAsar: "https://github.com/Equicord/Equicord/releases/download/latest/desktop.asar",

  updaterGuard:
    'disableUpdater:"development"===buildInfo.releaseChannel&&' +
    "(buildInfo.standaloneModules||null!=buildInfo.localModulesRoot)",

  updaterHonoursBuildInfo: "disableUpdater:buildInfo.disableUpdater||",
};

let recipe = { ...BUILT_IN_RECIPE };

function setRecipe(next) {

  return false;
}

function currentRecipe() {
  return recipe;
}

function run(file, args, timeout = 15 * 60 * 1000) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, timeout, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const message = (stderr || err.message || "").trim().slice(0, 400);
        const extract = /^ORB_UNPACK_(ACCESS_DENIED|SHARING_VIOLATION|LOCK_VIOLATION)$/.exec(message);
        if (extract) {
          reject(Object.assign(new Error("Windows không thể ghi tệp Discord riêng (" + extract[1] +
            "). Hãy kiểm tra quyền ghi và lịch sử bảo vệ cho thư mục ứng dụng."), { code: 'UNPACK_' + extract[1] }));
        } else reject(Object.assign(new Error(message, { cause: err }), { code: err.killed ? 'ETIMEDOUT' : err.code }));
      }
      else resolve((stdout || "").trim());
    });
  });
}

const powershell = script =>
  run("powershell.exe", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", script]);

function nativeDownloadError(error) {
  const nativeCode = /^net::(ERR_[A-Z0-9_]+)$/.exec(error?.message || '')?.[1];
  const code = error?.code || nativeCode || 'PRIVATE_CLIENT_DOWNLOAD_NETWORK';
  const mapped = { ERR_CONNECTION_RESET: 'ECONNRESET', ERR_TIMED_OUT: 'ETIMEDOUT', ERR_CONNECTION_TIMED_OUT: 'ETIMEDOUT', ERR_DNS_TIMED_OUT: 'EAI_AGAIN' }[code] || code;
  return Object.assign(new Error('Tải xuống an toàn cho ứng dụng riêng thất bại (' + (/^[A-Z0-9_]{1,64}$/.test(mapped) ? mapped : 'network') + ').'), { code: mapped });
}
function nativeDownloadTransport() {
  let native;
  try { const electron = require('electron'); if (electron.app && typeof electron.net?.request === 'function') native = electron.net; } catch { /* Node-only operator tools. */ }
  if (!native) return null;
  const { EventEmitter } = require('node:events'), { Readable } = require('node:stream');
  return (url, options, receive) => {
    const request = new EventEmitter();
    let transaction, response, redirected = false, idleTimer, idleMs, onIdle;
    const resetIdle = () => { clearTimeout(idleTimer); if (idleMs) { idleTimer = setTimeout(onIdle, idleMs); idleTimer.unref?.(); } };
    request.setTimeout = (ms, callback) => { idleMs = ms; onIdle = callback; resetIdle(); return request; };
    request.destroy = () => { request.destroyed = true; clearTimeout(idleTimer); transaction?.abort(); response?.destroy(); };
    const fail = error => {
      if (request.destroyed || redirected) return;
      clearTimeout(idleTimer);
      if (response) response.destroy(nativeDownloadError(error));
      else request.emit('error', nativeDownloadError(error));
    };

    Promise.resolve().then(() => {
      if (request.destroyed) return;
      transaction = native.request({ url, method: 'GET', redirect: 'manual', credentials: 'omit', useSessionCookies: false, headers: options.headers });
      transaction.on('error', fail);
      transaction.on('redirect', (statusCode, _method, redirectUrl, responseHeaders) => {
        if (request.destroyed || redirected) return;
        redirected = true; clearTimeout(idleTimer);
        response = Readable.from([]);
        response.statusCode = statusCode;
        response.headers = Object.fromEntries(Object.entries(responseHeaders || {}).map(([name, value]) => [name.toLowerCase(), Array.isArray(value) ? value[0] : value]));
        response.headers.location = redirectUrl;
        receive(response);
        transaction.abort();
      });
      transaction.on('response', incoming => {
        if (request.destroyed || redirected) { transaction.abort(); return; }
        response = new Readable({ read() {} });
        response.statusCode = incoming.statusCode; response.headers = incoming.headers;

        incoming.once('end', () => { clearTimeout(idleTimer); response.push(null); });
        incoming.once('aborted', () => { if (!request.destroyed) response.emit('aborted'); });
        incoming.on('error', fail);
        receive(response);
        incoming.on('data', chunk => { if (!request.destroyed && !response.destroyed) { resetIdle(); response.push(chunk); } });
      });
      transaction.end();
    }).catch(fail);
    return request;
  };
}
const GITHUB_DOWNLOAD_HOSTS = new Set(['api.github.com','github.com','release-assets.githubusercontent.com','objects.githubusercontent.com']);

function download(url, dest, onProgress, redirects = 0, headers = {}, deadline = Date.now() + 15 * 60 * 1000, limits = {}) {
  return new Promise((resolve, reject) => {
    if (redirects > 6) return reject(new Error("Quá nhiều lần chuyển hướng khi tải ứng dụng riêng."));
    let parsed;
    try { parsed = new URL(url); } catch { return reject(Object.assign(new Error('URL tải ứng dụng riêng không hợp lệ.'), {code:'PRIVATE_CLIENT_DOWNLOAD_REDIRECT'})); }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || (limits.githubOnly && (!GITHUB_DOWNLOAD_HOSTS.has(parsed.hostname) || (parsed.port && parsed.port !== '443'))))
      return reject(Object.assign(new Error('Chuyển hướng tải ứng dụng riêng không thuộc nguồn an toàn được phê duyệt.'), {code:'PRIVATE_CLIENT_DOWNLOAD_REDIRECT'}));
    let settled = false, request, output;
    const finish = (error, result) => {
      if (settled) return;
      settled = true; clearTimeout(timer); clearTimeout(responseTimer);
      if (error) {
        request?.destroy?.();

        if (output && !output.closed) {
          output.once('close', () => reject(error));
          output.destroy();
        } else reject(error);
      }
      else resolve(result);
    };
    const timer = setTimeout(() => finish(Object.assign(new Error('Tải xuống ứng dụng riêng đã quá thời gian chờ (timeout)'), { code: 'ETIMEDOUT' })), Math.max(1, deadline - Date.now()));
    timer.unref?.();

    const responseTimer = setTimeout(() => finish(Object.assign(new Error('Tải xuống ứng dụng riêng không nhận được phản hồi (timeout)'),
      { code: 'ETIMEDOUT' })), 30000);
    responseTimer.unref?.();
    const get = nativeDownloadTransport() || https.get;
    try { request = get(url, { headers: { "user-agent": "orb-farmer", ...headers } }, res => {
        clearTimeout(responseTimer);
        res.on('error', error => finish(error));
        res.on('aborted', () => finish(Object.assign(new Error('Tải xuống ứng dụng riêng đã bị gián đoạn (aborted)'), { code: 'ECONNRESET' })));
        if (settled) { res.resume(); return; }
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          let target;
          try { target = new URL(res.headers.location, url).href; }
          catch { return finish(Object.assign(new Error('Chuyển hướng tải ứng dụng riêng không hợp lệ.'), {code:'PRIVATE_CLIENT_DOWNLOAD_REDIRECT'})); }
          return finish(null, download(target, dest, onProgress, redirects + 1, headers, deadline, limits));
        }

        if (res.statusCode === 304) {
          res.resume();
          return finish(null, { unchanged: true });
        }
        if (res.statusCode !== 200) {
          res.resume();
          return finish(new Error("Tải ứng dụng riêng trả về HTTP " + res.statusCode + "."));
        }
        const tag = { etag: res.headers.etag || null, lastModified: res.headers["last-modified"] || null };
        const total = Number(res.headers["content-length"]) || 0;
        if (limits.expectedBytes && total && total !== limits.expectedBytes) { res.resume(); return finish(Object.assign(new Error('Tải ứng dụng riêng không hoàn chỉnh (sai kích thước).'), {code:'PRIVATE_DISTRIBUTION_INTEGRITY'})); }
        let done = 0;
        let lastReported = 0;
        const out = output = fs.createWriteStream(dest);
        res.on("data", chunk => {
          done += chunk.length;
          if (limits.expectedBytes && done > limits.expectedBytes) {
            res.pause(); return finish(Object.assign(new Error('Tải ứng dụng riêng vượt quá kích thước dự kiến.'), {code:'PRIVATE_DISTRIBUTION_INTEGRITY'}));
          }

          if (onProgress && total) {
            const pct = Math.floor((done / total) * 100);
            if (pct > lastReported) {
              lastReported = pct;
              onProgress(pct);
            }
          }
        });
        res.pipe(out);
        out.on("finish", () => out.close(error => {
          if (error) return finish(error);
          if ((total && done !== total) || (limits.expectedBytes && done !== limits.expectedBytes)) return finish(Object.assign(new Error('Tải ứng dụng riêng không hoàn chỉnh.'), {code:'PRIVATE_DISTRIBUTION_INTEGRITY'}));
          finish(null, { unchanged: false, dest, ...tag });
        }));
        out.on("error", error => finish(error));
      });
    request.on('error', error => finish(error));
    request.setTimeout?.(30000, () => finish(Object.assign(new Error('Tải ứng dụng riêng ngừng phản hồi (timeout)'), { code: 'ETIMEDOUT' })));
    } catch (error) { finish(error); }
  });
}

async function downloadWithRetry(url, destination, onProgress, headers, limits) {
  const deadline = Date.now() + 15 * 60 * 1000;
  try { return await download(url, destination, onProgress, 0, headers, deadline, limits); }
  catch (error) {
    if (!['ETIMEDOUT', 'ECONNRESET', 'EAI_AGAIN'].includes(error.code) || deadline - Date.now() <= 1000) throw error;
    await new Promise(resolve => setTimeout(resolve, 1000));
    if (Date.now() >= deadline) throw error;
    onProgress(0);
    return download(url, destination, onProgress, 0, headers, deadline, limits);
  }
}

async function extractEntry(zipPath, entryName, destPath) {
  const q = s => String(s).replace(/'/g, "''");
  await powershell(
    "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem;" +
      `$zip = [System.IO.Compression.ZipFile]::OpenRead('${q(zipPath)}');` +
      "try {" +
      `  $e = $zip.Entries | Where-Object { $_.FullName -eq '${q(entryName)}' } | Select-Object -First 1;` +
      `  if ($null -eq $e) { throw 'entry not found: ${q(entryName)}' }` +
      `  [System.IO.Compression.ZipFileExtensions]::ExtractToFile($e, '${q(destPath)}', $true)` +
      "} finally { $zip.Dispose() }"
  );
  return destPath;
}

async function extractTree(zipPath, prefix, destDir) {
  const q = s => String(s).replace(/'/g, "''");
  await powershell(
    "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem;" +
      `$zip = [System.IO.Compression.ZipFile]::OpenRead('${q(zipPath)}');` +
      "try {" +
      `  $prefix = '${q(prefix)}';` +
      `  $dest = '${q(destDir)}';` +
      "  foreach ($e in $zip.Entries) {" +
      "    if (-not $e.FullName.StartsWith($prefix)) { continue }" +
      "    $rel = $e.FullName.Substring($prefix.Length);" +
      "    if ([string]::IsNullOrEmpty($rel)) { continue }" +
      "    $target = [IO.Path]::GetFullPath([IO.Path]::Combine($dest,$rel));" +
      "    if (!$target.StartsWith(([IO.Path]::GetFullPath($dest) + [IO.Path]::DirectorySeparatorChar),[StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid package entry' }" +

      "    if ($e.Name -eq '') { New-Item -ItemType Directory -Force -Path $target | Out-Null; continue }" +
      "    New-Item -ItemType Directory -Force -Path (Split-Path $target -Parent) | Out-Null;" +
      "    for ($attempt=0; ; $attempt++) {" +
      "      try { [System.IO.Compression.ZipFileExtensions]::ExtractToFile($e,$target,$true); break } catch {" +
      "        $cause=$_.Exception.GetBaseException(); $code=$cause.HResult -band 65535;" +
      "        if ($code -notin 5,32,33) { throw }" +
      "        if ($attempt -ge 3) {" +
      "          $reason=@{5='ACCESS_DENIED';32='SHARING_VIOLATION';33='LOCK_VIOLATION'}[$code];" +
      "          [Console]::Error.WriteLine('ORB_UNPACK_'+$reason); exit 1" +
      "        }; Start-Sleep -Milliseconds (250 * [Math]::Pow(2,$attempt))" +
      "      }" +
      "    }" +
      "  }" +
      "} finally { $zip.Dispose() }"
  );
}

function carveZip(exeFile, zipFile) {
  const buf = fs.readFileSync(exeFile);
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error("no zip archive inside " + path.basename(exeFile));
  const centralSize = buf.readUInt32LE(eocd + 12);

  const centralOffset = buf.readUInt32LE(eocd + 16);
  const start = eocd - centralSize - centralOffset;
  if (start < 0 || start >= buf.length) throw new Error("could not locate the archive inside " + path.basename(exeFile));
  fs.writeFileSync(zipFile, buf.subarray(start));
  return zipFile;
}

async function listEntries(zipPath, pattern) {
  const q = s => String(s).replace(/'/g, "''");
  const out = await powershell(
    "Add-Type -AssemblyName System.IO.Compression.FileSystem;" +
      `$zip = [System.IO.Compression.ZipFile]::OpenRead('${q(zipPath)}');` +
      `try { $zip.Entries | Where-Object { $_.FullName -like '${q(pattern)}' } | ForEach-Object { $_.FullName } }` +
      "finally { $zip.Dispose() }"
  );
  return out.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
}

function archivePath(resourcesDir) {
  const stashed = path.join(resourcesDir, "_app.asar");
  if (fs.existsSync(stashed) && fs.statSync(stashed).isFile()) return stashed;
  return path.join(resourcesDir, "app.asar");
}

function disableUpdater(appDir) {
  const file = path.join(appDir, "resources", "build_info.json");
  const info = JSON.parse(fs.readFileSync(file, "utf8"));
  info.disableUpdater = true;
  fs.writeFileSync(file, JSON.stringify(info, null, 2));

  const asarPath = archivePath(path.join(appDir, "resources"));
  const buf = fs.readFileSync(asarPath);
  if (buf.indexOf(recipe.updaterHonoursBuildInfo, 0, "utf8") >= 0) {
    return { method: "build_info" };
  }
  return { method: "asar", ...patchUpdater(asarPath) };
}

function disableUpdaterBootstrap(appDir) {
  const file = path.join(appDir, "local_modules", "discord_desktop_core", "core.asar");
  const marker = "exports.canBootstrapNewUpdater=!electron.ipcRenderer.sendSync(NATIVE_MODULES_GET_HAS_NEW_UPDATER)";
  const replacement = "exports.canBootstrapNewUpdater=!1".padEnd(marker.length, " ");
  const buf = fs.readFileSync(file);
  const alreadyPatched = buf.indexOf(replacement, 0, 'utf8');
  const at = buf.indexOf(marker, 0, "utf8");
  if (alreadyPatched >= 0 && at < 0 && buf.indexOf(replacement, alreadyPatched + 1, 'utf8') < 0) return { changed: false };
  if (at < 0 && alreadyPatched < 0 && removedUpdaterBootstrap(file, buf)) return { changed: false, reason: 'bootstrap-removed-upstream' };
  if (at < 0 || alreadyPatched >= 0 || buf.indexOf(marker, at + 1, 'utf8') >= 0) throw new Error("Discord updater-bootstrap guard changed; private client needs a compatible recipe");
  buf.write(replacement, at, "utf8");
  fs.writeFileSync(file, buf);
  return { changed: true };
}

function removedUpdaterBootstrap(file, bytes) {
  if (bytes.includes(Buffer.from('canBootstrapNewUpdater')) || bytes.includes(Buffer.from('discord_updater_bootstrap'))) return false;
  const asar = require('@electron/asar');
  try {
    asar.uncache(file);
    const preload = asar.extractFile(file, 'mainScreenPreload.js').toString('utf8');
    const flag = 'exports.hasUpdater=electron.ipcRenderer.sendSync(NATIVE_MODULES_GET_HAS_NEW_UPDATER)';
    if (preload.split(flag).length !== 2 ||
        !preload.includes('exports.hasUpdater=void 0,exports.ensureModule=ensureModule,exports.requireModule=function(name){') ||
        !preload.includes('exports.getModulePath=function(name){return electron.ipcRenderer.sendSync(NATIVE_MODULES_GET_MODULE_PATH,name)}')) return false;
    new (require('node:vm').Script)(preload);
    return true;
  } catch { return false; }
  finally { asar.uncache(file); }
}

function patchUpdater(asarPath) {
  const buf = fs.readFileSync(asarPath);
  const at = buf.indexOf(recipe.updaterGuard, 0, "utf8");
  if (at < 0) {

    throw Object.assign(new Error(
      "could not find Discord's updater guard in app.asar -- Discord's code changed, see docs/isolated-discord.md"
    ), { code: 'PRIVATE_CLIENT_UPDATER_LAYOUT' });
  }
  buf.write("disableUpdater:!0".padEnd(recipe.updaterGuard.length, " "), at, "utf8");
  fs.writeFileSync(asarPath, buf);
  return { patchedAt: at };
}

function injectEquicord(resourcesDir, equicordAsarPath) {

  equicordAsarPath = path.resolve(equicordAsarPath);

  const bytes = fs.readFileSync(equicordAsarPath);
  const hash = crypto.createHash('sha256').update(bytes).digest('hex');
  const runtimeDir = path.join(resourcesDir, 'equicord-runtimes');
  if (fs.existsSync(runtimeDir) && fs.lstatSync(runtimeDir).isSymbolicLink()) throw new Error('Private Equicord runtime directory is not safe');
  fs.mkdirSync(runtimeDir, { recursive: true });
  const snapshot = path.join(runtimeDir, hash + '.asar');
  if (!fs.existsSync(snapshot)) {
    try { fs.writeFileSync(snapshot, bytes, { flag: 'wx', mode: 0o600, flush: true }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }

  if (fs.lstatSync(snapshot).isSymbolicLink() || !fs.readFileSync(snapshot).equals(bytes)) throw new Error('Private Equicord runtime snapshot failed verification');
  equicordAsarPath = snapshot;
  const real = path.join(resourcesDir, "app.asar");
  const stashed = path.join(resourcesDir, "_app.asar");
  if (!fs.existsSync(stashed)) fs.renameSync(real, stashed);
  else if (fs.existsSync(real) && fs.statSync(real).isFile()) fs.rmSync(real);

  fs.mkdirSync(real, { recursive: true });

  const rel = path.relative(real, equicordAsarPath).split(path.sep);
  const target =
    rel[0] === ".." || rel.length === 1
      ? 'require("path").join(__dirname, ' + rel.map(s => JSON.stringify(s)).join(", ") + ")"
      : JSON.stringify(equicordAsarPath);
  fs.writeFileSync(path.join(real, "index.js"), "require(" + target + ");\n");
  fs.writeFileSync(path.join(real, "package.json"), JSON.stringify({ name: "discord", main: "index.js" }));
}

function findInstalledDiscord({ channel, version } = {}) {
  const local = process.env.LOCALAPPDATA;
  if (!local) return null;
  let fallback = null;
  for (const source of CHANNELS) {
    if (channel && channel !== source.channel) continue;
    const base = path.join(local, source.directory);
    if (!fs.existsSync(base)) continue;
    let apps;
    try {
      apps = fs.readdirSync(base).filter(n => /^app-\d+(?:\.\d+)*$/.test(n)).sort(compareAppDirs).reverse();
    } catch {
      continue;
    }
    for (const appDir of apps) {
      if (version && appDir !== "app-" + version) continue;
      const full = path.join(base, appDir);
      const exe = path.join(full, source.executable);
      if (!isFile(exe) || !hasClientResources(full) || !Runtime.inspect(full).supported) continue;
      const hit = { base, appDir: full, version: appDir.slice(4), channel: source.channel,
        executable: source.executable, exe, hasModules: hasDesktopCore(path.join(full, "modules")) };

      if (hit.hasModules) return hit;
      if (!fallback) fallback = hit;
    }
  }
  return fallback;
}

function compareAppDirs(a, b) {
  const pa = a.slice(4).split(".").map(Number);
  const pb = b.slice(4).split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

function installModules(appDir, modulesDir) {
  const flat = path.join(appDir, "local_modules");
  fs.rmSync(flat, { recursive: true, force: true });
  fs.mkdirSync(flat, { recursive: true });

  const desktopCore = desktopCoreDirectory(modulesDir);
  let copied = 0;
  for (const entry of fs.readdirSync(modulesDir)) {
    const name = entry.replace(/-\d+$/, "");
    if (name === 'discord_desktop_core' && entry !== desktopCore) continue;
    const inner = path.join(modulesDir, entry, name);
    if (!fs.existsSync(inner)) continue;
    fs.cpSync(inner, path.join(flat, name), { recursive: true });
    copied++;
  }
  if (!fs.existsSync(path.join(flat, "discord_desktop_core"))) {
    throw Object.assign(new Error("discord_desktop_core is missing from " + modulesDir), { code: 'ENOENT' });
  }
  repairNativeModuleScripts(appDir, modulesDir);
  return { flat, copied };
}

function blankBadgeIcons(appDir) {
  const dir = path.join(appDir, "local_modules", "discord_desktop_core", "app", "images", "badges");
  if (!fs.existsSync(dir)) return { blanked: 0 };
  const blank = transparentIco();
  let blanked = 0;
  for (const name of fs.readdirSync(dir)) {
    if (!/^badge-\d+\.ico$/i.test(name)) continue;
    fs.writeFileSync(path.join(dir, name), blank);
    blanked++;
  }
  return { blanked };
}

function transparentIco() {
  const W = 16;
  const H = 16;
  const xor = W * H * 4;
  const and = (W / 8) * H * 4;
  const header = Buffer.alloc(6 + 16);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  header.writeUInt8(W, 6);
  header.writeUInt8(H, 7);
  header.writeUInt8(0, 8);
  header.writeUInt8(0, 9);
  header.writeUInt16LE(1, 10);
  header.writeUInt16LE(32, 12);
  header.writeUInt32LE(40 + xor + and, 14);
  header.writeUInt32LE(22, 18);

  const dib = Buffer.alloc(40);
  dib.writeUInt32LE(40, 0);
  dib.writeInt32LE(W, 4);
  dib.writeInt32LE(H * 2, 8);
  dib.writeUInt16LE(1, 12);
  dib.writeUInt16LE(32, 14);
  dib.writeUInt32LE(0, 16);
  dib.writeUInt32LE(xor + and, 20);

  return Buffer.concat([header, dib, Buffer.alloc(xor), Buffer.alloc(and, 0xff)]);
}

function setLocalModulesRoot(appDir) {
  const file = path.join(appDir, "resources", "build_info.json");
  const info = JSON.parse(fs.readFileSync(file, "utf8"));

  info.localModulesRoot = path.resolve(appDir, "local_modules");
  fs.writeFileSync(file, JSON.stringify(info, null, 2));
}

function privateCandidate(root) {
  if (!fs.existsSync(root)) return null;
  const marker = path.join(root, ACTIVE_CLIENT);
  if (fs.existsSync(marker)) {
    try {
      const saved = JSON.parse(fs.readFileSync(marker, "utf8"));
      const source = CHANNELS.find(c => c.channel === saved.channel);
      if (saved.format !== 1 || !source || typeof saved.version !== "string" || !VERSION.test(saved.version)) return null;
      const appDir = path.join(root, privateAppName(saved.version, source.channel));
      const exe = path.join(appDir, source.executable);
      return isFile(exe) ? { exe, appDir, channel: source.channel, version: saved.version } : null;
    } catch { return null; }
  }

  const apps = fs.readdirSync(root).filter(n => /^app-\d+(?:\.\d+)*$/.test(n)).sort(compareAppDirs).reverse();
  let fallback = null;
  for (const source of CHANNELS) {
    for (const name of apps) {
      const appDir = path.join(root, name), exe = path.join(appDir, source.executable);
      if (!isFile(exe)) continue;
      const candidate = { exe, appDir, channel: source.channel, version: name.slice(4) };
      if (candidateStatus(root, candidate).ready) return candidate;
      if (!fallback) fallback = candidate;
    }
  }
  return fallback;
}

function exePath(root) {
  return privateCandidate(root)?.exe || null;
}

function status(root) {
  const candidate = privateCandidate(root);
  return candidate ? candidateStatus(root, candidate) : { ready: false, exe: null, reason: "no client" };
}

function candidateStatus(root, candidate) {
  const { exe, appDir } = candidate;
  const resources = path.join(path.dirname(exe), "resources");
  const loader = path.join(resources, "app.asar", "index.js");
  if (!isFile(path.join(resources, "_app.asar")) || !isFile(loader)) {
    return { ready: false, exe, reason: "equicord not injected" };
  }
  if (!isFile(path.join(root, "equicord.asar"))) {
    return { ready: false, exe, reason: "equicord missing" };
  }

  if (!isFile(path.join(appDir, "local_modules", "discord_desktop_core", 'index.js')) ||
      !isFile(path.join(appDir, "local_modules", "discord_desktop_core", 'core.asar'))) {
    return { ready: false, exe, reason: "modules missing" };
  }
  try {
    const info = JSON.parse(fs.readFileSync(path.join(resources, "build_info.json"), "utf8"));
    if (info.localModulesRoot !== path.resolve(appDir, 'local_modules') ||
        info.version !== candidate.version || info.releaseChannel !== candidate.channel || info.disableUpdater !== true)
      return { ready: false, ...candidate, reason: 'Private module path, host metadata or updater state is invalid.', code: 'PRIVATE_CLIENT_METADATA' };
  } catch {
    return { ready: false, exe, reason: "build_info unreadable" };
  }
  if (!Selection.inspectNativeScripts(appDir).ok) return { ready: false, ...candidate, reason: 'Private Discord scripts need repair.', code: 'PRIVATE_CLIENT_NATIVE_SCRIPTS' };
  const runtime = Runtime.inspect(appDir, { modules: true });
  if (!runtime.supported) return { ready: false, ...candidate, reason: runtime.reason, code: 'PRIVATE_CLIENT_RUNTIME_UNSUPPORTED' };
  return { ready: true, ...candidate, runtime: runtime.adapter, reason: null };
}

async function verifyWindowsSignature(exe) {
  const literal = exe.replace(/'/g, "''");
  const script = "$ErrorActionPreference='Stop'; Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Security/Microsoft.PowerShell.Security.psd1'); $s=Get-AuthenticodeSignature -LiteralPath '" + literal + "'; if($s.Status -ne 'Valid' -or $null -eq $s.SignerCertificate -or $s.SignerCertificate.GetNameInfo([System.Security.Cryptography.X509Certificates.X509NameType]::SimpleName,$false) -ne 'Discord Inc.'){exit 1}";
  try { await powershell(script); }
  catch { throw Object.assign(new Error('Tệp thực thi Discord chính thức không vượt qua xác minh chữ ký.'), { code: 'PRIVATE_DISTRIBUTION_SIGNATURE' }); }
}

async function fetchEquicord(root, onProgress = () => {}, force = false, { cacheRoot = path.join(root, '.distribution-cache') } = {}) {
  const set = Selection.selected(), entry = set.equicord;
  const file = path.join(root, 'equicord.asar'), tagFile = path.join(root, 'equicord.json');
  const staging = file + '.' + crypto.randomUUID() + '.new';
  const cache = path.join(cacheRoot, 'equicord-' + entry.sha256 + '.asar');
  const verified = target => {
    try { const stat = fs.lstatSync(target); return stat.isFile() && !stat.isSymbolicLink() && stat.size === entry.bytes &&
      crypto.createHash('sha256').update(fs.readFileSync(target)).digest('hex') === entry.sha256; }
    catch { return false; }
  };
  try {
    const bundled = await Selection.bundledArtifact(entry, set.platform, 'equicord');
    if (bundled) fs.copyFileSync(bundled, staging);
    else if (verified(cache)) fs.copyFileSync(cache, staging);
    else await downloadWithRetry(entry.apiUrl, staging, onProgress, { Accept: 'application/octet-stream' }, { expectedBytes: entry.bytes, githubOnly: true });
    if (!verified(staging)) throw Object.assign(new Error('Thành phần Equicord đã chọn không vượt qua xác minh; bản ứng dụng hiện có được giữ nguyên.'), { code: 'PRIVATE_DISTRIBUTION_INTEGRITY' });
    const asar = require('@electron/asar');
    try {
      const metadata = JSON.parse(asar.extractFile(staging, 'package.json').toString('utf8'));
      if (typeof metadata.main !== 'string' || !metadata.main || metadata.main.includes('..') || path.isAbsolute(metadata.main)) throw new Error('Invalid client entry point');
      for (const name of [metadata.main, 'renderer.js']) {
        const member = path.normalize(name), stat = asar.statFile(staging, member);
        if (!stat || stat.files || stat.link || stat.unpacked || !asar.extractFile(staging, member).length) throw new Error('Missing client component');
      }
    } finally { asar.uncache(staging); }
    try {
      fs.mkdirSync(cacheRoot, { recursive: true, mode: 0o700 });
      if (!fs.lstatSync(cacheRoot).isDirectory() || fs.lstatSync(cacheRoot).isSymbolicLink()) throw new Error('Unsafe cache');
      if (!verified(cache)) {
        const temporary = cache + '.' + crypto.randomUUID() + '.tmp';
        try { fs.copyFileSync(staging, temporary); fs.renameSync(temporary, cache); }
        finally { try { fs.unlinkSync(temporary); } catch {} }
      }
    } catch { /* Optional cache failure never invalidates verified prepared bytes. */ }
    fs.renameSync(staging, file);
    fs.writeFileSync(tagFile, JSON.stringify({ setId: set.id, assetId: entry.assetId, sha256: entry.sha256, at: Date.now() }));
    return { updated: true, setId: set.id };
  } catch (error) {
    try { fs.rmSync(staging, { force: true }); } catch { /* Never the active archive. */ }
    throw error;
  }
}

function clientIsStale(root) {
  const current = privateCandidate(root), set = Selection.selected('win');
  if (!current) return { stale: false, reason: null };
  const decision = Selection.decision(root, status(root), set);
  return { stale: decision.prepare, reason: decision.prepare ? 'Đang chuẩn bị ứng dụng Discord đã chọn cho bản cập nhật Nexus Utility này.' : null,
    version: set.distribution.version, selectionReason: decision.reason };
}

async function ensurePrivateClientReadAccess(root, appDir) {
  if (process.platform !== "win32") return false;
  if (!path.isAbsolute(root) || !path.isAbsolute(appDir)) throw new Error("Private client permission paths must be absolute");
  root = path.resolve(root);
  appDir = path.resolve(appDir);
  if (path.dirname(appDir) !== root || !/^app-\d+(?:\.\d+)*(?:-(?:ptb|canary))?$/.test(path.basename(appDir)) ||
      fs.lstatSync(root).isSymbolicLink() || fs.lstatSync(appDir).isSymbolicLink() ||
      path.dirname(fs.realpathSync(appDir)).toLowerCase() !== fs.realpathSync(root).toLowerCase() ||
      !CHANNELS.some(channel => isFile(path.join(appDir, channel.executable)))) {
    throw new Error("Refusing permissions outside a private client application folder");
  }
  const icacls = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "icacls.exe");
  await new Promise((resolve, reject) => {

    execFile(icacls, [appDir, "/grant", "*S-1-15-2-1:(OI)(CI)(RX)"],
      { windowsHide: true, timeout: 45000 }, error => {
        if (error) {
          const reason = error.killed ? 'permission-command-timeout'
            : typeof error.code === 'number' ? 'permission-command-exit-' + error.code
            : /^[A-Z0-9_]{1,40}$/.test(error.code || '') ? error.code : 'permission-command-failed';
          reject(Object.assign(new Error("Could not prepare private Discord read permissions (" + reason + "); check access to its application folder"),
            { code: 'PRIVATE_CLIENT_READ_ACCESS' }));
        }
        else resolve();
      });
  });
  return true;
}

async function privateProcessState(root, phase, onStep) {
  if (process.platform !== 'win32') return 'idle';
  return checkWindowsClient(root, phase, { run: execFile, disk: fs, onStep });
}

async function requireIdleClient(root, phase, onStep) {
  const state = await privateProcessState(root, phase, onStep);
  if (state !== 'idle') throw clientCheckError(state);
}

async function refresh(root, onStep = () => {}) {
  const out = { equicord: false, client: false };
  const state = await privateProcessState(root, 'maintenance', onStep);
  if (state !== 'idle') {
    onStep({ step: 'client-maintenance-deferred', detail: state === 'busy'
      ? 'Giữ nguyên ứng dụng Discord riêng đang chạy. Hãy dừng các tài khoản và khởi động lại Nexus Utility để kiểm tra cập nhật ứng dụng.'
      : 'Windows không thể xác minh ứng dụng Discord riêng đã đóng. Đã giữ lại bản hiện có và hoãn bảo trì.' });
    return { ...out, deferred: true, processState: state };
  }

  const choice = Selection.decision(root, { ...privateCandidate(root), ...status(root) }, Selection.selected('win'));
  if (choice.reason === 'preserve-newer-profile' || choice.reason === 'preserve-existing-channel') {
    onStep({ step: 'private-runtime-preserved', detail: choice.reason === 'preserve-existing-channel'
      ? 'Giữ nguyên kênh Discord riêng của bạn để các hồ sơ đã đăng nhập tiếp tục khả dụng.'
      : 'Giữ nguyên phiên bản Discord riêng mới hơn. Ứng dụng sẽ không hạ cấp tệp.' });
    return { ...out, preserved: true };
  }

  if (choice.prepare) {
    onStep({ step: "refresh-client", percent: 0, detail: 'Đang chuẩn bị ứng dụng Discord đã chọn cho bản cập nhật Nexus Utility này.' });
    await provision(root, onStep);
    out.client = true;
    return out;
  }

  const current = privateCandidate(root);
  const exe = current?.exe;
  if (exe) {
    if (await ensurePrivateClientReadAccess(root, path.dirname(exe))) {
      onStep({ step: "prepare-client-read-access", percent: 100 });
    }
    const bootstrap = disableUpdaterBootstrap(path.dirname(exe));
    if (bootstrap.changed) onStep({ step: "disable-updater-bootstrap", percent: 100 });
    try {
      blankBadgeIcons(path.dirname(exe));
    } catch {
      /* cosmetic */
    }

    try {
      const appDir = path.dirname(exe);
      const info = JSON.parse(fs.readFileSync(path.join(appDir, "resources", "build_info.json"), "utf8"));

      const want = path.resolve(appDir, "local_modules");
      if (info.localModulesRoot !== want) {
        setLocalModulesRoot(appDir);
        onStep({ step: "repair-module-path", percent: 100, detail: want });
      }
    } catch {
      /* provisioning will rebuild it if it is really broken */
    }
  }

  const compatibility = await repairEquicordHttp(root, { onCleanupWarning: detail => onStep({ step: 'cleanup-pending', detail }) });
  if (compatibility.changed) onStep({ step: 'repair-equicord-http', percent: 100 });

  if (exe) injectEquicord(path.join(path.dirname(exe), "resources"), path.join(root, "equicord.asar"));
  return out;
}

async function provision(root, onStep = () => {}) {
  root = path.resolve(root);
  fs.mkdirSync(root, { recursive: true });
  await requireIdleClient(root, 'prepare', onStep);
  const existing = privateCandidate(root);
  if (existing && existing.channel !== 'stable') {

    const choice = Selection.decision(root, { ...existing, ...status(root) }, Selection.selected('win'));
    if (choice.reason === 'preserve-existing-channel') {
      onStep({ step: 'private-runtime-preserved', detail: 'Giữ nguyên kênh Discord riêng của bạn để các hồ sơ đã đăng nhập tiếp tục khả dụng.' });
      return { ...existing, preserved: true };
    }
  }

  const staging = fs.mkdtempSync(path.join(root, ".provision-"));
  const recovery = { keepStaging: false };
  try {
    return await buildPrivateClient(root, staging, onStep, recovery);
  } finally {
    if (!recovery.keepStaging && !await removeStagingDirectory(fs, staging, root, '.provision-')) {
      onStep({ step: 'cleanup-pending', detail: 'Không thể xóa tệp ứng dụng tạm thời; bản ứng dụng đang hoạt động vẫn được giữ nguyên.' });
    }
  }
}

function pathMissing(file) {
  return !fs.lstatSync(file, { throwIfNoEntry: false });
}

function directoryIdentity(dir) {
  try {
    const stat = fs.lstatSync(dir, { bigint: true });
    if (stat.isDirectory() && !stat.isSymbolicLink() && stat.ino > 0n) return `${stat.dev}:${stat.ino}`;
  } catch { /* A path that cannot be verified is ineligible for a retry. */ }
  return null;
}

function installedCopyReadProbe(error, source) {
  if (error.syscall !== 'copyfile' || typeof error.path !== 'string') return 'unknown';
  const relative = path.relative(source, error.path);
  if (relative && (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))) return 'unknown';
  try {
    fs.closeSync(fs.openSync(error.path, 'r'));
    return 'readable';
  } catch (probeError) {
    if (['EPERM', 'EACCES', 'EBUSY'].includes(probeError.code)) return 'denied';
    if (probeError.code === 'ENOENT') return 'missing';
    return 'unknown';
  }
}

async function copyInstalledClient(source, destination, onStep) {
  fs.mkdirSync(destination);
  const delays = [250, 750, 1500, 3000];
  const sourceIdentity = directoryIdentity(source), destinationIdentity = directoryIdentity(destination);
  const sameDirectories = () => sourceIdentity && destinationIdentity &&
    directoryIdentity(source) === sourceIdentity && directoryIdentity(destination) === destinationIdentity;
  for (const name of fs.readdirSync(source)) {
    if (name.toLowerCase() === 'modules') continue;
    const entry = path.join(source, name);
    for (let attempt = 0; ; attempt++) {
      try { fs.cpSync(entry, path.join(destination, name), { recursive: true }); break; }
      catch (error) {
        if (error.code === 'ENOENT') {
          error.privateSourceRead = true;
          throw error;
        }
        if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
        if (attempt >= delays.length || !sameDirectories()) {
          const probe = installedCopyReadProbe(error, entry);
          throw Object.assign(new Error('Windows không thể sao chép các tệp Discord đã cài đặt (' + error.code +
            '; source-read=' + probe + '). Hãy kiểm tra quyền truy cập thư mục Discord và Nexus Utility, rồi khởi động lại Nexus Utility.', { cause: error }),
          { code: error.code });
        }
        onStep({ step: 'retry-source-copy', detail: 'Windows đang trì hoãn sao chép tệp Discord riêng. Đang thử lại phần bị ảnh hưởng (' +
          (attempt + 2) + '/' + (delays.length + 1) + ').' });
        await new Promise(resolve => setTimeout(resolve, delays[attempt]));
        if (!sameDirectories()) throw Object.assign(new Error('Các tệp Discord đã thay đổi trong lúc sao chép riêng.'), { code: 'ENOENT', privateSourceRead: true });
      }
    }
    if (sourceIdentity && destinationIdentity && !sameDirectories()) {
      throw Object.assign(new Error('Các tệp Discord đã thay đổi trong lúc sao chép riêng.'), { code: 'ENOENT', privateSourceRead: true });
    }
  }
}

async function movePreparedClient(appDir, destination, onStep) {
  const delays = process.platform === 'win32' ? [150, 350, 750] : [];
  const directories = [appDir, path.dirname(appDir), path.dirname(destination)];
  const identities = delays.length ? directories.map(directoryIdentity) : [];
  if (!pathMissing(destination)) throw Object.assign(new Error('Thư mục đích của ứng dụng riêng đang được sử dụng.'), { code: 'EEXIST' });
  for (let attempt = 0; ; attempt++) {
    try { fs.renameSync(appDir, destination); return; }
    catch (error) {
      if (attempt >= delays.length || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || identities.includes(null)) throw error;
      onStep({ step: 'activate-private-client', detail: `Windows đang trì hoãn di chuyển tệp Discord đã chuẩn bị. Đang kiểm tra lại (${attempt + 2}/${delays.length + 1}).` });
      await new Promise(resolve => setTimeout(resolve, delays[attempt]));

      if (!pathMissing(destination) || directories.some((dir, index) => directoryIdentity(dir) !== identities[index])) throw error;
    }
  }
}

async function buildPrivateClient(root, staging, onStep, recovery) {

  let version, appDir, channel = 'stable', executable = 'Discord.exe';
  const previous = privateCandidate(root), set = Selection.selected('win');
  const acquired = await Distribution.prepare(staging, { platform: 'win', cacheRoot: path.join(root, '.distribution-cache'),
    minimumVersion: previous?.version || null, onStep, verifyWindowsSignature,
    selectedManifest: set.distribution, bundledArtifact: Selection.bundledArtifact });
  version = acquired.version; executable = acquired.executable;
  appDir = path.join(staging, privateAppName(version, channel));
  await movePreparedClient(acquired.appDir, appDir, onStep);

  Runtime.assertSupported(appDir);

  if (!isFile(path.join(appDir, executable))) throw Object.assign(new Error(executable + " missing after unpacking"), { code: 'ENOENT' });

  onStep({ step: "patch-discord", percent: 0, detail: `Đang chuẩn bị Discord ${version} (${channel}).` });

  let how;
  how = disableUpdater(appDir);
  onStep({ step: "patch-discord", percent: 100, detail: how.method });

  onStep({ step: "install-modules", percent: 0 });
  Runtime.assertSupported(appDir, { modules: true });
  disableUpdaterBootstrap(appDir);
  setLocalModulesRoot(appDir);
  blankBadgeIcons(appDir);

  const equicord = path.join(staging, "equicord.asar");
  onStep({ step: "download-equicord", percent: 0 });
  await fetchEquicord(staging, pct => onStep({ step: "download-equicord", percent: pct }), true, { cacheRoot: path.join(root, ".distribution-cache") });
  await repairEquicordHttp(staging, { onCleanupWarning: detail => onStep({ step: 'cleanup-pending', detail }) });

  onStep({ step: "inject-equicord", percent: 0 });
  injectEquicord(path.join(appDir, "resources"), equicord);

  if (await ensurePrivateClientReadAccess(staging, appDir)) {
    onStep({ step: "prepare-client-read-access", percent: 100 });
  }

  const staged = candidateStatus(staging, { exe: path.join(appDir, executable), appDir, channel, version });
  if (!staged.ready) throw new Error("provisioning finished but the client is not usable: " + staged.reason);

  Selection.writeStamp(staging, version, set);
  await requireIdleClient(root, 'activation', onStep);
  const destination = path.join(root, privateAppName(version, channel));
  const previousApp = path.join(staging, "previous-client");
  const assets = ["equicord.asar", "equicord.json", "runtime-set.json"].map(name => ({ name,
    target: path.join(root, name), backup: path.join(staging, "previous-" + name),
    existed: fs.existsSync(path.join(root, name)) }));

  for (const asset of assets) if (asset.existed) fs.copyFileSync(asset.target, asset.backup);
  let movedOld = false, movedNew = false, assetsTouched = false;
  let state;
  onStep({ step: 'activate-private-client', percent: 0 });
  try {
    if (fs.existsSync(destination)) { fs.renameSync(destination, previousApp); movedOld = true; }
    await movePreparedClient(appDir, destination, onStep);
    movedNew = true;
    setLocalModulesRoot(destination);
    assetsTouched = true;
    for (const asset of assets) fs.copyFileSync(path.join(staging, asset.name), asset.target);
    state = candidateStatus(root, { exe: path.join(destination, executable), appDir: destination, channel, version });
    if (!state.ready) throw new Error("private client activation failed: " + state.reason);
    const marker = path.join(staging, ACTIVE_CLIENT);
    fs.writeFileSync(marker, JSON.stringify({ format: 1, channel, version }));
    fs.renameSync(marker, path.join(root, ACTIVE_CLIENT));
  } catch (error) {
    try {
      if (assetsTouched) for (const asset of assets) {
        if (asset.existed) fs.copyFileSync(asset.backup, asset.target);
        else fs.rmSync(asset.target, { force: true });
      }
      if (movedNew) fs.rmSync(destination, { recursive: true, force: true });
      if (movedOld) {
        if (!pathMissing(destination)) throw new Error('Private client rollback destination changed.');
        fs.renameSync(previousApp, destination);
      }
    } catch {
      recovery.keepStaging = true;
      throw new Error("Private client activation failed; recovery files kept in " + path.basename(staging));
    }
    throw error;
  }
  onStep({ step: "done", percent: 100, exe: state.exe, version, channel });
  return { exe: state.exe, version, channel };
}

module.exports = {
  usesReviewedRuntime: true,
  canContinue: root => Selection.continuationAllowed(root, Selection.selected('win')),
  runtimeDiagnostic: root => Selection.diagnostic(root, status(root), Selection.selected('win')),
  provision,
  setRecipe,
  currentRecipe,
  status,
  exePath,
  patchUpdater,
  disableUpdater,
  disableUpdaterBootstrap,
  archivePath,
  injectEquicord,
  findInstalledDiscord,
  installModules,
  setLocalModulesRoot,
  refresh,
  clientIsStale,
  fetchEquicord,
  blankBadgeIcons,
  ensurePrivateClientReadAccess,
  extractTree,
  download,
};
if (process.platform === 'linux') Object.assign(module.exports, require('./linuxProvision').create(module.exports));
