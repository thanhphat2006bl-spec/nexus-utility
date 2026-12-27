const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("api", {
  invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
  onIpc: cb => {
    const listener = (_event, data) => cb(data);
    ipcRenderer.on("ipc", listener);
    return () => ipcRenderer.removeListener("ipc", listener);
  },
});
