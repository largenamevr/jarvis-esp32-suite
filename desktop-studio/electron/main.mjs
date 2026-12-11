import { app, BrowserWindow, desktopCapturer, session, shell } from 'electron';
import { startServer } from '../server/index.mjs';

const PORT = Number(process.env.ELECTRON_PORT || process.env.PORT || 4245);
let mainWindow = null;
let httpServer = null;
let ownsServer = false;

async function isServerRunning() {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/api/config`, { signal: AbortSignal.timeout(800) });
    return r.ok;
  } catch {
    return false;
  }
}

async function createWindow() {
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    if (permission === 'media' || permission === 'audioCapture' || permission === 'display-capture') {
      callback(true);
      return;
    }
    callback(false);
  });

  // Enable universal screen capture via navigator.mediaDevices.getDisplayMedia()
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'] });
      callback(sources[0] ? { video: sources[0] } : {});
    } catch {
      callback({});
    }
  });

  if (app.isPackaged && !process.env.JARVIS_CONFIG_DIR) {
    process.env.JARVIS_CONFIG_DIR = app.getPath('userData');
  }

  if (!httpServer) {
    const alreadyUp = await isServerRunning();
    if (!alreadyUp) {
      httpServer = await startServer(PORT);
      ownsServer = true;
    }
  }

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    title: 'JARVIS // ESP32 Studio',
    backgroundColor: '#051214',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  await mainWindow.loadURL(`http://127.0.0.1:${PORT}`);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (httpServer && ownsServer) {
    httpServer.close();
    httpServer = null;
    ownsServer = false;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});
