import path from 'node:path';
import { BrowserWindow, session } from 'electron';
import { getPlatformInfo } from '../platform/platformInfo';
import { rootLogger } from '../services/logging/logger';

const logger = rootLogger.child('window');

let cspInstalled = false;

function buildContentSecurityPolicy(isDev: boolean): string {
  if (isDev) {
    return [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      "font-src 'self' data:",
      "connect-src 'self' http://localhost:* ws://localhost:*",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'none'",
      "frame-ancestors 'none'",
    ].join('; ');
  }

  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self' data:",
    "connect-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export function installContentSecurityPolicy(isDev: boolean): void {
  if (cspInstalled) {
    return;
  }
  cspInstalled = true;

  const policy = buildContentSecurityPolicy(isDev);
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [policy],
      },
    });
  });
}

export function createMainWindow(): BrowserWindow {
  const isDev = Boolean(MAIN_WINDOW_VITE_DEV_SERVER_URL);
  installContentSecurityPolicy(isDev);

  const mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#0b0d10',
    title: 'AgentMultiplexer',
    titleBarStyle: getPlatformInfo().titleBarStyle,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });

  // Block unexpected navigations and popups inside the desktop shell.
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (MAIN_WINDOW_VITE_DEV_SERVER_URL && targetUrl.startsWith(MAIN_WINDOW_VITE_DEV_SERVER_URL)) {
      return;
    }
    logger.warn('Blocked unexpected navigation attempt', { targetUrl });
    event.preventDefault();
  });

  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    void mainWindow.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
  } else {
    void mainWindow.loadFile(
      path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`),
    );
  }

  return mainWindow;
}
