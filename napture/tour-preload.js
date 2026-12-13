// Preload for the first-run tour overlay. The page is written to userData, so it
// only receives the bridge it needs: ask for another step and hear which step
// and target to show.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('naptureTour', {
  step: (index) => ipcRenderer.send('tour:step-request', index),
  finish: () => ipcRenderer.send('tour:finish'),
  skip: () => ipcRenderer.send('tour:skip'),
  onStep: (callback) => {
    const subscription = (event, payload) => callback(payload);
    ipcRenderer.on('tour:step', subscription);
    return () => ipcRenderer.removeListener('tour:step', subscription);
  }
});
