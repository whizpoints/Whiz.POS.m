import {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  dialog,
  session,
  shell,
  type MenuItemConstructorOptions,
} from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import net from 'node:net';
import { registerPrinting } from './printing';

// ---------------------------------------------------------------------------
// Runtime environment
// ---------------------------------------------------------------------------
process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = 'true';

const portableFlag = path.join(path.dirname(process.execPath), 'portable.flag');
const isPortable = fs.existsSync(portableFlag);

let dataDir: string;
if (process.env.WHIZPOS_DATA_DIR) {
  dataDir = process.env.WHIZPOS_DATA_DIR;
} else if (isPortable) {
  dataDir = path.join(path.dirname(process.execPath), 'data');
} else {
  dataDir = path.join(app.getPath('userData'), 'data');
}
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(path.join(dataDir, 'logs'), { recursive: true });
fs.mkdirSync(path.join(dataDir, 'backups'), { recursive: true });
process.env.WHIZPOS_DATA_DIR = dataDir;

let mainWindow: BrowserWindow | null = null;
let apiBaseUrl = '';
let serverStarted = false;
let quitting = false;

// ---------------------------------------------------------------------------
// Logging and crash handling
// ---------------------------------------------------------------------------
function logFile(name: string, message: unknown) {
  try {
    const file = path.join(dataDir, 'logs', name);
    const line = `[${new Date().toISOString()}] ${
      message instanceof Error ? `${message.stack || message.message}` : String(message)
    }\n`;
    fs.appendFileSync(file, line);
  } catch {}
}

process.on('uncaughtException', (error) => {
  logFile('crash.log', error);
  if (!quitting) {
    dialog.showErrorBox('WhizPoint POS - Unexpected error', String(error?.stack || error));
  }
});
process.on('unhandledRejection', (reason) => {
  logFile('crash.log', reason);
});

// ---------------------------------------------------------------------------
// Port + server lifecycle
// ---------------------------------------------------------------------------
function findFreePort(start: number): Promise<number> {
  return new Promise((resolve, reject) => {
    let port = start;
    const attempt = () => {
      const tester = net.createServer();
      tester.unref();
      tester.once('error', () => {
        port += 1;
        if (port > start + 60) reject(new Error('No free local port available'));
        else attempt();
      });
      tester.once('listening', () => {
        tester.close(() => resolve(port));
      });
      tester.listen(port, '127.0.0.1');
    };
    attempt();
  });
}

async function waitForServer(url: string, timeoutMs = 30000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1500) });
      if (response.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

async function startLocalServer() {
  if (serverStarted) return apiBaseUrl;
  const port = Number(process.env.PORT) || (await findFreePort(5055));
  process.env.PORT = String(port);
  apiBaseUrl = `http://127.0.0.1:${port}`;
  process.env.WHIZPOS_LOCAL_API = apiBaseUrl;

  const serverEntry = path.join(__dirname, '..', 'dist-server', 'index.cjs');
  if (!fs.existsSync(serverEntry)) {
    throw new Error(
      `The local server bundle is missing at ${serverEntry}. Run "npm run build" before starting WhizPoint POS.`,
    );
  }

  const mod = require(serverEntry);
  if (typeof mod.startServer !== 'function') {
    throw new Error('The local server bundle did not export startServer(). Rebuild the app.');
  }
  const result = await mod.startServer({ port, host: '127.0.0.1' });
  serverStarted = true;
  const ready = await waitForServer(result?.url || apiBaseUrl);
  if (!ready) throw new Error('The local POS server did not become ready in time.');
  logFile('app.log', `Local server ready at ${apiBaseUrl}`);
  return apiBaseUrl;
}

function shutdownServer() {
  try {
    const serverEntry = path.join(__dirname, '..', 'dist-server', 'index.cjs');
    if (fs.existsSync(serverEntry)) {
      const mod = require(serverEntry);
      if (typeof mod.stopServer === 'function') mod.stopServer();
    }
  } catch (error) {
    logFile('app.log', `Server shutdown warning: ${error}`);
  }
}

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------
function resolveAppUrl(route = '/') {
  if (process.env.VITE_DEV_SERVER_URL) {
    return `${process.env.VITE_DEV_SERVER_URL}${route}`;
  }
  return `${apiBaseUrl}${route}`;
}

function resolveWindowIcon(): string | undefined {
  const candidates = [
    // Packaged: icon.ico shipped as an extra resource next to the exe.
    path.join(process.resourcesPath || '', 'icon.ico'),
    // Dev / unpackaged: real WhizPoint asset from build/.
    path.join(__dirname, '..', 'build', 'icon.ico'),
    path.join(__dirname, '..', 'client', 'dist', 'logo.png'),
  ];
  return candidates.find((candidate) => candidate && fs.existsSync(candidate));
}

function createWindow() {
  // No native application menu bar (WhizPoint | View | Help) on the till.
  Menu.setApplicationMenu(null);

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    icon: resolveWindowIcon(),
    backgroundColor: '#F3F4F6',
    autoHideMenuBar: true,
    title: 'WhizPoint POS',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      webSecurity: true,
    },
  });

  mainWindow.setMenuBarVisibility(false);

  mainWindow.once('ready-to-show', () => {
    mainWindow?.maximize();
    mainWindow?.show();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    const allowed = process.env.VITE_DEV_SERVER_URL
      ? url.startsWith(process.env.VITE_DEV_SERVER_URL)
      : url.startsWith(apiBaseUrl);
    if (!allowed) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    }
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    logFile('crash.log', `Renderer crashed: ${JSON.stringify(details)}`);
    if (!quitting) {
      dialog
        .showMessageBox({
          type: 'error',
          title: 'WhizPoint POS',
          message: 'The POS screen stopped responding.',
          buttons: ['Reload', 'Quit'],
        })
        .then(({ response }) => {
          if (response === 0) mainWindow?.reload();
          else app.quit();
        });
    }
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(resolveAppUrl('/'));
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  } else {
    mainWindow.loadURL(resolveAppUrl('/'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function loadRoute(route: string) {
  if (!mainWindow) return;
  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(resolveAppUrl(route));
  } else {
    mainWindow.loadURL(`${apiBaseUrl}${route}`);
  }
}

ipcMain.handle('app:info', () => ({
  version: app.getVersion(),
  dataDir,
  apiBaseUrl,
  isPackaged: app.isPackaged,
  platform: process.platform,
}));
ipcMain.handle('app:open-external', (_event, url: string) => {
  if (/^https?:\/\//i.test(url)) return shell.openExternal(url);
  return false;
});
ipcMain.handle('app:show-data-folder', () => shell.openPath(dataDir));

// ---------------------------------------------------------------------------
// App lifecycle
// ---------------------------------------------------------------------------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    app.setAppUserModelId('com.whizpoint.standalone.pos');

    // Strict session: every fresh app launch starts signed out, even if a
    // previous cashier session was left in localStorage when the app closed.
    try {
      await session.defaultSession.clearStorageData({ storages: ['localstorage'] });
    } catch {}

    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
      if (permission === 'media' || permission === 'mediaKeySystem') return callback(true);
      if (permission === 'notifications') return callback(true);
      return callback(false);
    });

    registerPrinting(() => mainWindow);

    try {
      await startLocalServer();
      createWindow();
    } catch (error) {
      logFile('crash.log', error);
      dialog.showErrorBox(
        'WhizPoint POS could not start',
        `${error instanceof Error ? error.message : String(error)}\n\nData folder: ${dataDir}`,
      );
      app.quit();
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  quitting = true;
  shutdownServer();
});
