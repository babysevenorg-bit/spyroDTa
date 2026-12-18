"use strict";
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("electronAPI", {
  checkResources: () => ipcRenderer.invoke("check-resources"),
  installResource: (resourceId, onProgress) => {
    // Listen for progress updates
    const progressHandler = (_event, progress) => {
      if (onProgress) onProgress(progress);
    };
    ipcRenderer.on("install-progress", progressHandler);
    return ipcRenderer.invoke("install-resource", resourceId).finally(() => {
      ipcRenderer.removeListener("install-progress", progressHandler);
    });
  },
  completeSetup: () => ipcRenderer.invoke("complete-setup"),
});