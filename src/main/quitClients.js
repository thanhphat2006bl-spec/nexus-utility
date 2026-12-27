'use strict';

function installQuitHandler(app, { getManager, stopServices, installUpdateOnQuit, platform = process.platform }) {
  let pending = false, finished = false;
  app.on('before-quit', event => {
    const manager = getManager();
    if (platform !== 'win32' || !manager) {
      stopServices(); manager?.dispose(); return;
    }
    if (finished) return;
    event.preventDefault();
    if (pending) return;
    pending = true;
    manager.disposing = true;
    stopServices();
    (async () => {
      let stopped = true;
      try {
        for (const inst of manager.instances.values()) {

          if (!inst.proc || inst.proc.adopted) continue;
          try {
            const result = await manager.stop(inst.id, { preserveQueue: true });
            if (!result?.ok) {
              stopped = false;
              manager.log(inst, 'Private client shutdown was not confirmed.');
            }
          } catch {
            stopped = false;
            manager.log(inst, 'Private client shutdown could not finish.');
          }
        }
        if (stopped) await installUpdateOnQuit?.();
      } finally {

        manager.dispose({ clientsAlreadyStopped: true });
        finished = true;
        app.quit();
      }
    })();
  });
}
module.exports = { installQuitHandler };
