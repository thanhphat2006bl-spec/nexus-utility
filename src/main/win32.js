const { execFile } = require("child_process");

const TYPEDEF = `
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

[StructLayout(LayoutKind.Sequential, Pack = 4)]
public struct PropertyKey { public Guid fmtid; public uint pid; }

[ComImport, Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IPropertyStore {
  int GetCount(out uint c);
  int GetAt(uint i, out PropertyKey k);
  int GetValue(ref PropertyKey k, [In, Out] PropVariant v);
  int SetValue(ref PropertyKey k, [In] PropVariant v);
  int Commit();
}

[StructLayout(LayoutKind.Explicit)]
public class PropVariant : IDisposable {
  [FieldOffset(0)] public ushort vt;
  [FieldOffset(8)] public IntPtr p;
  public string AsString() { return (vt == 31 && p != IntPtr.Zero) ? Marshal.PtrToStringUni(p) : null; }
  public void SetString(string s) { vt = 31; p = Marshal.StringToCoTaskMemUni(s); }
  public void Dispose() { try { PropVariantClear(this); } catch {} GC.SuppressFinalize(this); }
  [DllImport("ole32.dll")] public static extern int PropVariantClear([In, Out] PropVariant pvar);
}

public class QuestWin {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int nIndex);
  [DllImport("user32.dll")] public static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool SetWindowText(IntPtr hWnd, string lpString);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int nIndex);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr LoadImage(IntPtr hInst, string name, uint type, int cx, int cy, uint load);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
  [DllImport("shell32.dll")] public static extern int SHGetPropertyStoreForWindow(IntPtr hWnd, ref Guid iid, out IPropertyStore ps);
  public struct RECT { public int Left, Top, Right, Bottom; }

  // The taskbar picks a button's icon from the AppUserModelID, not from
  // WM_SETICON: with Discord's process-wide id every window resolves back to the
  // installed Canary shortcut. Giving each window its own id (and pointing
  // RelaunchIconResource at our .ico) is the only documented way in, and it also
  // splits the accounts into separate buttons instead of one Discord group.
  public static bool SetAppId(IntPtr h, string appId, string icon, string displayName) {
    Guid iid = new Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99");
    IPropertyStore ps;
    if (SHGetPropertyStoreForWindow(h, ref iid, out ps) != 0 || ps == null) return false;
    try {
      Guid fmt = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3");
      PropertyKey k = new PropertyKey();
      k.fmtid = fmt; k.pid = 5;                        // PKEY_AppUserModel_ID
      using (PropVariant v = new PropVariant()) { v.SetString(appId); if (ps.SetValue(ref k, v) != 0) return false; }
      if (icon != null && icon.Length > 0) {
        k.pid = 3;                                     // PKEY_AppUserModel_RelaunchIconResource
        using (PropVariant v = new PropVariant()) { v.SetString(icon + ",0"); ps.SetValue(ref k, v); }
        k.pid = 4;                                     // PKEY_AppUserModel_RelaunchDisplayNameResource
        string label = (displayName != null && displayName.Length > 0) ? displayName : appId;
        using (PropVariant v = new PropVariant()) { v.SetString(label); ps.SetValue(ref k, v); }
      }
      return ps.Commit() == 0;
    } finally {
      Marshal.ReleaseComObject(ps);
    }
  }
  public static List<IntPtr> Windows = new List<IntPtr>();
  public static uint TargetPid;
  public static bool Callback(IntPtr hWnd, IntPtr lParam) {
    uint pid;
    GetWindowThreadProcessId(hWnd, out pid);
    if (pid == TargetPid) Windows.Add(hWnd);
    return true;
  }
}
'@
`;

function buildScript(pid, actions, { waitMs = 0, processMatch = "iscord", exePath = null, displayName = "" } = {}) {

  const retry = waitMs > 0;
  const lines = [
    TYPEDEF,
    `$proc = Get-Process -Id ${Number(pid)} -ErrorAction SilentlyContinue`,
    "if ($null -eq $proc) { exit 0 }",

    `if ($proc.ProcessName -notmatch '${String(processMatch).replace(/'/g, "''")}') { exit 0 }`,

    ...(exePath
      ? [
          `$want = '${String(exePath).replace(/'/g, "''")}'`,
          "if ($null -eq $proc.Path -or $proc.Path -ne $want) { exit 0 }",
        ]
      : []),
    "[QuestWin]::TargetPid = $proc.Id",

    "function Find-Best {",
    "  [QuestWin]::Windows.Clear()",
    "  $cb = { param($h,$l) [QuestWin]::Callback($h,$l); $true }",
    "  [void][QuestWin]::EnumWindows([QuestWin+EnumWindowsProc]$cb, [IntPtr]::Zero)",
    "  $best = [IntPtr]::Zero; $bestScore = -1.0",
    "  foreach ($w in [QuestWin]::Windows) {",
    "    $vis = [QuestWin]::IsWindowVisible($w)",
    "    $iconic = [QuestWin]::IsIconic($w)",
    "    $sb = New-Object System.Text.StringBuilder 256",
    "    [void][QuestWin]::GetWindowText($w, $sb, 256)",
    "    $title = $sb.ToString()",
    "    $r = New-Object QuestWin+RECT",
    "    [void][QuestWin]::GetWindowRect($w, [ref]$r)",
    "    $area = [Math]::Max(0, $r.Right - $r.Left) * [Math]::Max(0, $r.Bottom - $r.Top)",
    "    $cn = New-Object System.Text.StringBuilder 128",
    "    [void][QuestWin]::GetClassName($w, $cn, 128)",
    "    $score = 0.0",

    "    if ($cn.ToString() -eq 'Chrome_WidgetWin_1') { $score += 200 }",
    "    if ($vis) { $score += 100 }",
    "    if (-not $iconic) { $score += 10 }",
    "    if ($title -match 'discord') { $score += 50 }",
    "    if ($title.Length -gt 0) { $score += 5 }",
    "    $score += [Math]::Min($title.Length / 1000.0, 1.0)",
    "    $score += [Math]::Min($area / 100000.0, 1.0)",
    "    if ($score -gt $bestScore) { $bestScore = $score; $best = $w }",
    "  }",
    "  $script:BestScore = $bestScore",
    "  return $best",
    "}",
    ...(actions.includes("restore-and-report") ? [] : retry
      ? [
          `$deadline = (Get-Date).AddMilliseconds(${Number(waitMs)})`,
          "do {",
          "  $best = Find-Best",

          "  if ($script:BestScore -ge 200) { break }",
          "  Start-Sleep -Milliseconds 400",
          "} while ((Get-Date) -lt $deadline)",
          "if ($best -eq [IntPtr]::Zero -or $script:BestScore -lt 200) { exit 0 }",
        ]
      : [
          "$best = Find-Best",

          "if ($best -eq [IntPtr]::Zero -or $script:BestScore -lt 200) { exit 0 }",
        ]),
    ...(actions.includes("restore-and-report") ? [] : ["$h = $best"]),
  ];

  const GWL_EXSTYLE = -20;
  const WS_EX_TOOLWINDOW = 0x00000080;
  const WS_EX_APPWINDOW = 0x00040000;
  const isVisible = `([QuestWin]::IsWindowVisible($h) -and -not [QuestWin]::IsIconic($h) -and (([QuestWin]::GetWindowLong($h, ${GWL_EXSTYLE}) -band ${WS_EX_TOOLWINDOW}) -eq 0))`;

  const SWP_FLAGS = 0x0001 | 0x0002 | 0x0004 | 0x0020;
  const applyExStyle = expr => [
    `$ex = ${expr}`,
    `[void][QuestWin]::SetWindowLong($h, ${GWL_EXSTYLE}, $ex)`,
    `[void][QuestWin]::SetWindowPos($h, [IntPtr]::Zero, 0, 0, 0, 0, ${SWP_FLAGS})`,
  ];

  const hideOnce = [

    "[void][QuestWin]::ShowWindowAsync($h, 6)",
    "Start-Sleep -Milliseconds 400",
    ...applyExStyle(
      `([QuestWin]::GetWindowLong($h, ${GWL_EXSTYLE}) -bor ${WS_EX_TOOLWINDOW}) -band (-bnot ${WS_EX_APPWINDOW})`
    ),
  ];

  for (const action of actions) {
    if (action === "hide") {
      lines.push(...hideOnce);
    } else if (action.startsWith("hold:")) {

      const holdMs = Number(action.slice(5)) || 8000;
      lines.push(
        ...hideOnce,
        `$holdUntil = (Get-Date).AddMilliseconds(${holdMs})`,
        "while ((Get-Date) -lt $holdUntil) {",
        "  Start-Sleep -Milliseconds 300",

        "  $h = Find-Best",
        "  if ($h -eq [IntPtr]::Zero -or $script:BestScore -lt 200) { continue }",
        `  if (([QuestWin]::GetWindowLong($h, ${GWL_EXSTYLE}) -band ${WS_EX_TOOLWINDOW}) -eq 0 -or -not [QuestWin]::IsIconic($h)) {`,
        ...hideOnce.map(l => "    " + l),
        "  }",
        "}"
      );
    } else if (action === "restore-and-report") {

      lines.push(
        "$elapsed = [Diagnostics.Stopwatch]::StartNew()",
        "$lastRestore = [IntPtr]::Zero",
        "$nextRestore = 0",
        "do {",
        "  if ($proc.HasExited) { exit 0 }",
        "  $h = Find-Best",
        "  if ($h -ne [IntPtr]::Zero -and $script:BestScore -ge 200) {",
        `    $ex = [QuestWin]::GetWindowLong($h, ${GWL_EXSTYLE})`,
        `    if (($ex -band ${WS_EX_TOOLWINDOW}) -ne 0 -or ($ex -band ${WS_EX_APPWINDOW}) -eq 0) {`,
        ...applyExStyle(
          `($ex -band (-bnot ${WS_EX_TOOLWINDOW})) -bor ${WS_EX_APPWINDOW}`
        ).map(line => "      " + line),
        "    }",
        `    if (${isVisible}) {`,
        "      [void][QuestWin]::SetForegroundWindow($h)",
        "      Write-Output 'visible'",
        "      exit 0",
        "    }",
        "    if ($h -ne $lastRestore -or $elapsed.ElapsedMilliseconds -ge $nextRestore) {",
        "      $command = if ([QuestWin]::IsIconic($h)) { 9 } else { 5 }",
        "      [void][QuestWin]::ShowWindowAsync($h, $command)",
        "      $lastRestore = $h",
        "      $nextRestore = $elapsed.ElapsedMilliseconds + 550",
        "    }",
        "  }",
        "  Start-Sleep -Milliseconds 100",
        "} while ($elapsed.ElapsedMilliseconds -lt 1600)",
        "if ($proc.HasExited) { exit 0 }",
        "$h = Find-Best",
        "if ($h -ne [IntPtr]::Zero -and $script:BestScore -ge 200) {",
        `  if (${isVisible}) {`,
        "    [void][QuestWin]::SetForegroundWindow($h)",
        "    Write-Output 'visible'",
        "  } else { Write-Output 'hidden' }",
        "}"
      );
      lines.push("[void][QuestWin]::ShowWindowAsync($h, 9)");
    } else if (action.startsWith("modal:")) {
      const parts = action.slice(6).split(",");
      const w = Number(parts[0]) || 450;
      const h = Number(parts[1]) || 580;
      lines.push(
        ...applyExStyle(
          `([QuestWin]::GetWindowLong($h, ${GWL_EXSTYLE}) -band (-bnot ${WS_EX_TOOLWINDOW})) -bor ${WS_EX_APPWINDOW}`
        ),
        "[void][QuestWin]::ShowWindowAsync($h, 9)",
        `$sw = [QuestWin]::GetSystemMetrics(0); $sh = [QuestWin]::GetSystemMetrics(1)`,
        `$posX = [Math]::Max(0, [int](($sw - ${w}) / 2)); $posY = [Math]::Max(0, [int](($sh - ${h}) / 2))`,
        `[void][QuestWin]::SetWindowPos($h, [IntPtr]0, $posX, $posY, ${w}, ${h}, 0x0040)`,
        "[void][QuestWin]::SetForegroundWindow($h)"
      );
    } else if (action === "focus") {
      lines.push("[void][QuestWin]::SetForegroundWindow($h)");
    } else if (action.startsWith("tag:")) {

      const [appId, file, title] = action.slice(4).split("");
      const q = s => String(s).replace(/'/g, "''");
      lines.push(
        "$smW = [Math]::Max(16, [QuestWin]::GetSystemMetrics(49)); $smH = [Math]::Max(16, [QuestWin]::GetSystemMetrics(50))",
        "$lgW = [Math]::Max(32, [QuestWin]::GetSystemMetrics(11)); $lgH = [Math]::Max(32, [QuestWin]::GetSystemMetrics(12))",
        `$small = [QuestWin]::LoadImage([IntPtr]::Zero, '${q(file)}', 1, $smW, $smH, 0x00000010)`,
        `$big = [QuestWin]::LoadImage([IntPtr]::Zero, '${q(file)}', 1, $lgW, $lgH, 0x00000010)`,
        "if ($small -ne [IntPtr]::Zero) { [void][QuestWin]::SendMessage($h, 0x0080, [IntPtr]0, $small) }",
        "if ($big -ne [IntPtr]::Zero) { [void][QuestWin]::SendMessage($h, 0x0080, [IntPtr]1, $big) }",
        `$ok = [QuestWin]::SetAppId($h, '${q(appId)}', '${q(file)}', '${q(displayName || "")}')`,

        `$hidden = ([QuestWin]::GetWindowLong($h, ${GWL_EXSTYLE}) -band ${WS_EX_TOOLWINDOW}) -ne 0`,
        "if ($ok -and -not $hidden) {",
        ...applyExStyle(
          `[QuestWin]::GetWindowLong($h, ${GWL_EXSTYLE}) -bor ${WS_EX_TOOLWINDOW}`
        ).map(l => "  " + l),
        "  Start-Sleep -Milliseconds 120",
        ...applyExStyle(
          `([QuestWin]::GetWindowLong($h, ${GWL_EXSTYLE}) -band (-bnot ${WS_EX_TOOLWINDOW})) -bor ${WS_EX_APPWINDOW}`
        ).map(l => "  " + l),
        "}"
      );
      if (title) {

        lines.push(
          `$want = '${q(title)}'`,
          "for ($i = 0; $i -lt 6; $i++) {",
          "  $cur = New-Object System.Text.StringBuilder 256",
          "  [void][QuestWin]::GetWindowText($h, $cur, 256)",
          "  if ($cur.ToString() -ne $want) { [void][QuestWin]::SetWindowText($h, $want) }",
          "  Start-Sleep -Milliseconds 250",
          "}",
          "[void][QuestWin]::SetWindowText($h, $want)"
        );
      }
      lines.push("Write-Output ($small -ne [IntPtr]::Zero -and $big -ne [IntPtr]::Zero -and $ok)");
    } else if (action === "exists") {

      lines.push("Write-Output $true");
    } else if (action === "visible") {

      lines.push(`Write-Output ${isVisible}`);
    }
  }
  return lines.join("\n");
}

function runPowerShell(script, timeout = 15000) {
  return new Promise(resolve => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", script],
      { windowsHide: true, timeout, maxBuffer: 64 * 1024 },
      (err, stdout) => resolve({ err, stdout: (stdout || "").trim() })
    );
  });
}

async function findPidByPort(port) {
  const { stdout } = await runPowerShell(
    `(Get-NetTCPConnection -LocalPort ${Number(port)} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess`
  );
  const pid = parseInt(stdout, 10);
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

async function setWindowTag(pid, appId, icoPath, title, options = {}) {
  const { stdout } = await runPowerShell(buildScript(pid, [`tag:${appId}${icoPath}${title || ""}`], options));
  return stdout.trim() === "True";
}

function hideWindow(pid, options = {}) {
  return runPowerShell(buildScript(pid, ["hide"], options));
}

function hideWindowWhenReady(pid, waitMs = 60000, holdMs = 10000, options = {}) {
  return runPowerShell(buildScript(pid, ["hold:" + holdMs], { ...options, waitMs }), waitMs + holdMs + 15000);
}

function startHideHold(pid, waitMs, holdMs, options = {}) {
  const child = execFile(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-WindowStyle",
      "Hidden",
      "-Command",
      buildScript(pid, ["hold:" + holdMs], { ...options, waitMs }),
    ],
    { windowsHide: true, timeout: waitMs + holdMs + 15000, maxBuffer: 64 * 1024 },
    () => {
      /* nothing to report: this is best-effort cosmetics */
    }
  );
  return child;
}

async function showAndFocusWindow(pid, options = {}) {
  const { err, stdout } = await runPowerShell(buildScript(pid, ["restore-and-report"], options));
  if (err) return null;
  return { exists: stdout === "visible" || stdout === "hidden", visible: stdout === "visible" };
}

function showCaptchaMiniModal(pid, { width = 450, height = 580, ...options } = {}) {
  return runPowerShell(buildScript(pid, [`modal:${width},${height}`], options));
}

async function isWindowVisible(pid, options = {}) {
  const { stdout } = await runPowerShell(buildScript(pid, ["visible"], options));
  return stdout === "True";
}

async function windowExists(pid, options = {}) {
  const { stdout } = await runPowerShell(buildScript(pid, ["exists"], options));
  return stdout === "True";
}

module.exports = {
  hideWindow,
  windowExists,
  hideWindowWhenReady,
  startHideHold,
  showAndFocusWindow,
  showCaptchaMiniModal,
  isWindowVisible,
  findPidByPort,
  setWindowTag,
};
