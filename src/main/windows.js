'use strict';
// Opens the app's windows, all locked down the same way.
const path = require('node:path');
const { BrowserWindow, screen } = require('electron');

const UI = path.join(__dirname, '..', 'ui');
const KINDS = {
  home: { width: 480, height: 700, minWidth: 400, minHeight: 480 },
  viewer: { width: 1280, height: 800, minWidth: 640, minHeight: 400, backgroundColor: '#0d0f13' },
  ask: { width: 460, height: 390, frame: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false },
  bar: { width: 520, height: 44, frame: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false, focusable: false, skipTaskbar: true },
};

function openWindow(kind, { title, onTop = false, at } = {}) {
  const win = new BrowserWindow({
    ...KINDS[kind],
    title,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(UI, 'preload.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: false,
      backgroundThrottling: false,
      devTools: false,
    },
  });
  win.kind = kind;
  if (onTop) {
    win.setAlwaysOnTop(true, 'screen-saver');
    const { workArea } = at || screen.getPrimaryDisplay();
    const [w, h] = win.getSize();
    const y = kind === 'bar' ? workArea.y : workArea.y + Math.round((workArea.height - h) / 3);
    win.setPosition(workArea.x + Math.round((workArea.width - w) / 2), y);
  }
  // These pages only ever show our own files.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  // Windows on top must not steal the keyboard from whatever the person is doing.
  win.once('ready-to-show', () => (onTop ? win.showInactive() : win.show()));
  win.loadFile(path.join(UI, `${kind}.html`));
  return win;
}

module.exports = { openWindow, UI };
