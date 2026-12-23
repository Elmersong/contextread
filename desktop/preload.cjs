const { contextBridge } = require("electron");

contextBridge.exposeInMainWorld("contextReadDesktop", {
  isDesktop: true,
});
