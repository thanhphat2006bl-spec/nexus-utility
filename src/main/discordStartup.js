const ERROR_PAGE = /^chrome-error:\/\/chromewebdata\/?$/;
const TRANSIENT_ERRORS = new Set([
  'ERR_NETWORK_CHANGED', 'ERR_INTERNET_DISCONNECTED', 'ERR_NAME_NOT_RESOLVED',
  'ERR_DNS_TIMED_OUT', 'ERR_CONNECTION_TIMED_OUT', 'ERR_TIMED_OUT',
  'ERR_CONNECTION_RESET', 'ERR_CONNECTION_CLOSED', 'ERR_CONNECTION_ABORTED',
  'ERR_CONNECTION_REFUSED', 'ERR_CONNECTION_FAILED', 'ERR_EMPTY_RESPONSE',
]);
const DISCORD_HOSTS = new Set(['discord.com', 'discordapp.com',
  'ptb.discord.com', 'ptb.discordapp.com', 'canary.discord.com', 'canary.discordapp.com']);
const START_PATH = /^\/(?:app\/?|channels\/@me\/?)?$/;
const LOGIN_PATH = /^\/login\/?$/;
const CACHE_BUSTER = /^\?_=[0-9]{10,16}$/;

function ordinaryPage(url) {
  return !url.username && !url.password && !url.hash &&
    (START_PATH.test(url.pathname) && (!url.search || CACHE_BUSTER.test(url.search)) ||
    LOGIN_PATH.test(url.pathname) && !url.search);
}

function manualLoginSurface(repair = null) {
  return `(() => {
    const location = window.location;
    if (${ERROR_PAGE}.test(location.href)) return 'connection-error';
    if (location.href === 'about:blank') return 'empty-document';
    if (location.protocol !== 'https:' || location.port || location.username || location.password ||
        !${JSON.stringify([...DISCORD_HOSTS])}.includes(location.hostname)) return 'other-route';
    const login = ${LOGIN_PATH}.test(location.pathname);
    const visible = element => {
      if (typeof element.checkVisibility === 'function' &&
          !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
      return Array.from(element.getClientRects()).some(rect => rect.width > 0 && rect.height > 0);
    };
    const has = selector => Array.from(document.querySelectorAll(selector)).some(visible);
    if (has('input[type="email"], input[name="email"], input[autocomplete~="username"]') &&
        has('input[type="password"]')) return 'form';
    // Discord's native QR sign-in can remain usable while the credential
    // fields are absent. Native clients currently use SVG; accept the rendered
    // code in its QR container, never the separate Discord-logo overlay.
    // A generic canvas, old click or hidden form proves nothing.
    if (login && Array.from(document.querySelectorAll('[class*="qrCodeContainer_"] svg, [class*="qrCodeContainer_"] canvas, [class*="qrCodeContainer_"] img, [class*="qrCode_"] svg, [class*="qrCode_"] canvas, [class*="qrCode_"] img'))
        .some(element => visible(element) && !element.closest?.('[class*="qrCodeOverlay_"]'))) return 'verification';
    const controls = has('input:not([type="hidden"]), button:not([disabled]), [role="button"], iframe, a[href]');
    if ((login && has('input:not([type="hidden"]), iframe')) ||
        (controls && /^\\/(?:mfa|verify|auth|register)(?:[/-]|$)/.test(location.pathname))) return 'verification';
    const ordinary = !location.hash &&
      (${START_PATH}.test(location.pathname) && (!location.search || ${CACHE_BUSTER}.test(location.search)) ||
       login && !location.search);
    if (!ordinary) return 'protected-route';
    // A hidden form or verification frame may be mounting. Preserve it even
    // when the only visible element is a progress indicator.
    if (controls || window.navigator?.userActivation?.hasBeenActive ||
        document.querySelectorAll('form, iframe, input:not([type="hidden"])').length) return 'interactive-partial';
    if (document.readyState !== 'complete' || !document.body) return 'loading';
    const hasProgress = has('progress, [role="progressbar"]');
    if (!hasProgress && (has('canvas, img, video') || document.body.innerText.trim())) return 'partial';
    const state = (hasProgress ? 'loading-' : 'blank-') + (login ? 'login' : 'start');
    if (state !== ${JSON.stringify(repair)}) return state;
    if (login) location.reload();
    else location.replace(location.origin + '/login');
    return 'reopened';
  })()`;
}

function isDiscordErrorPage(probe) {
  return ERROR_PAGE.test(probe?.url || '') && !probe.vencord && !probe.webpack;
}

async function readDiscordLoadFailure(cdp, probe) {
  if (!isDiscordErrorPage(probe)) return null;
  const code = typeof probe.loadErrorCode === 'string' && /^ERR_[A-Z0-9_]{1,80}$/.test(probe.loadErrorCode)
    ? probe.loadErrorCode : null;
  let origin = null, ordinaryStartPage = false, frameId = null;
  try {
    const frame = (await cdp.send('Page.getFrameTree', {}, 3000))?.frameTree?.frame;
    frameId = typeof frame?.id === 'string' ? frame.id : null;
    const url = new URL(frame?.unreachableUrl || frame?.url);
    if (url.protocol === 'https:' && DISCORD_HOSTS.has(url.hostname) &&
        !url.username && !url.password && !url.port) {
      origin = url.origin;
      ordinaryStartPage = !!frame.unreachableUrl && ordinaryPage(url);
    }
  } catch { /* An unavailable diagnostic must not bypass the startup gate. */ }

  return { code, origin, frameId, retryable: ordinaryStartPage && (!code || TRANSIENT_ERRORS.has(code)) };
}

async function watchDiscordStartFailure(cdp, failure) {
  const requests = new Set();
  let code = null, active = true;
  const requested = event => {
    if (!active || event.type !== 'Document' || !failure.frameId || event.frameId !== failure.frameId || event.request?.method !== 'GET') return;
    try {
      const url = new URL(event.request.url);
      if (url.origin === failure.origin && ordinaryPage(url)) requests.add(event.requestId);
    } catch { /* No guessing a failed destination. */ }
  };
  const failed = event => {
    if (!active || !requests.has(event.requestId) || event.type !== 'Document') return;
    code = typeof event.errorText === 'string' ? event.errorText.match(/\bERR_[A-Z0-9_]{1,80}\b/)?.[0] || null : null;
  };
  const close = () => {
    active = false; requests.clear();
    cdp.off('Network.requestWillBeSent', requested);
    cdp.off('Network.loadingFailed', failed);
  };
  cdp.on('Network.requestWillBeSent', requested);
  cdp.on('Network.loadingFailed', failed);
  try { await cdp.send('Network.enable', {}, 3000); }
  catch (error) { close(); throw error; }
  return { get code() { return code; }, close };
}

function loadFailureMessage(failure) {
  if (/^ERR_CERT_|^ERR_SSL_/.test(failure?.code || '')) {
    return "Kết nối bảo mật tới Discord thất bại. Hãy kiểm tra ngày giờ trên máy tính, rồi khởi động lại Nexus Utility.";
  }
  return "Không thể tải trang Discord. Hãy khởi động lại Nexus Utility để thử lại. Nếu lỗi vẫn tiếp diễn, hãy gửi nhật ký hoạt động cho bộ phận hỗ trợ.";
}

module.exports = { isDiscordErrorPage, readDiscordLoadFailure, watchDiscordStartFailure, loadFailureMessage, manualLoginSurface };
