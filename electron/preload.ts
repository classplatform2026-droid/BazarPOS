import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('electronPOS', {
  saveBackupBytes: (bytes: Uint8Array) => ipcRenderer.invoke('pos:save-sqlite-bytes', bytes),
  readBackupBytes: () => ipcRenderer.invoke('pos:read-sqlite-bytes'),
  printEscPosRaw: (bytes: number[], printerName?: string) =>
    ipcRenderer.invoke('pos:print-escpos-raw', { bytes, printerName }),
  kickCashDrawer: () => ipcRenderer.invoke('pos:kick-cash-drawer'),
});
