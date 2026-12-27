(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.UpdateAudio = api;
})(typeof window === 'object' ? window : globalThis, function () {
  'use strict';

  const targetVersion = '0.6.7';
  const source = 'assets/audio/six-seven.mp3';
  function playBeforeRestart(version, { createAudio = path => new Audio(path),
    setTimer = setTimeout, clearTimer = clearTimeout, timeoutMs = 8000 } = {}) {
    if (version !== targetVersion) return Promise.resolve({ played: false, reason: 'different-version' });
    return new Promise(resolve => {
      let audio, timer, settled = false;
      const finish = (played, reason) => {
        if (settled) return;
        settled = true;
        if (timer !== undefined) clearTimer(timer);
        audio?.removeEventListener?.('ended', ended);
        audio?.removeEventListener?.('error', failed);
        try { audio?.pause?.(); } catch { /* Updates must remain available. */ }
        resolve({ played, reason });
      };
      const ended = () => finish(true, 'ended');
      const failed = () => finish(false, 'unavailable');
      try {
        audio = createAudio(source);
        audio.preload = 'auto';
        audio.addEventListener('ended', ended);
        audio.addEventListener('error', failed);
        timer = setTimer(() => finish(false, 'timeout'), Math.max(100, Math.min(8000, timeoutMs)));
        Promise.resolve(audio.play()).catch(failed);
      } catch { failed(); }
    });
  }
  return { targetVersion, source, playBeforeRestart };
});
