const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('grinchDesktop', {
  isDesktop: true,
  platform: process.platform,
});
