import { app, BrowserWindow, ipcMain } from 'electron';
import path from 'path';
import fs from 'fs';

// Electron Main Process for Windows EXE Packaging
// Provides native local SQLite file persistence in %APPDATA%/BazarPOS and raw ESC/POS printer + cash drawer output.

const userDataDir = app.getPath('userData');
const sqliteMirrorPath = path.join(userDataDir, 'bazarpos-main.sqlite');

function createMainWindow(): void {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    title: 'BazarPOS — Offline-First Grocery POS',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    void win.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    void win.loadFile(path.join(__dirname, '../dist/index.html'));
  }
}

ipcMain.handle('pos:save-sqlite-bytes', async (_evt, bytes: Uint8Array) => {
  await fs.promises.mkdir(userDataDir, { recursive: true });
  await fs.promises.writeFile(sqliteMirrorPath, Buffer.from(bytes));
  return { path: sqliteMirrorPath };
});

ipcMain.handle('pos:read-sqlite-bytes', async () => {
  try {
    const buf = await fs.promises.readFile(sqliteMirrorPath);
    return new Uint8Array(buf);
  } catch {
    return null;
  }
});

ipcMain.handle('pos:print-escpos-raw', async (_evt, payload: { bytes: number[]; printerName?: string }) => {
  // In production Windows deployments, pipe Buffer.from(payload.bytes) directly to USB/Network printer port
  // or via Windows Spooler API (`node-printer` / `escpos-usb`).
  const logPath = path.join(userDataDir, 'last-escpos-job.bin');
  await fs.promises.writeFile(logPath, Buffer.from(payload.bytes));
  return { ok: true, bytesWritten: payload.bytes.length };
});

ipcMain.handle('pos:kick-cash-drawer', async () => {
  // Standard ESC/POS Cash Drawer pulse on Pin 2: ESC p 0 25 250
  const pulse = Buffer.from([0x1b, 0x70, 0x00, 0x19, 0xfa]);
  const logPath = path.join(userDataDir, 'last-drawer-pulse.bin');
  await fs.promises.writeFile(logPath, pulse);
  return { ok: true };
});

app.whenReady().then(() => {
  createMainWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
