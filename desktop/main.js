// Docsmith desktop app: starts the bundled PDF server on a private local port and shows the UI in a window.
const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

const isDev = !app.isPackaged;
let win = null;
let server = null;
let serverUrl = null;
let serverLog = '';
let pendingFile = null; // path of a PDF to open once the UI is ready

// ------------------------------------------------------------------ single instance + "Open with"
if (!app.requestSingleInstanceLock()) {
  app.quit();
}

function pdfFromArgs(argv) {
  return argv.slice(1).find((a) => /\.pdf$/i.test(a) && fs.existsSync(a)) || null;
}

function openFile(filePath) {
  if (!filePath) return;
  if (win && serverUrl) {
    win.webContents.send('open-file', readPdf(filePath));
    if (win.isMinimized()) win.restore();
    win.focus();
  } else {
    pendingFile = filePath;
  }
}

function readPdf(filePath) {
  return { name: path.basename(filePath), data: new Uint8Array(fs.readFileSync(filePath)) };
}

app.on('second-instance', (_e, argv) => {
  const f = pdfFromArgs(argv);
  if (f) openFile(f);
  else if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
});
app.on('open-file', (e, filePath) => { e.preventDefault(); openFile(filePath); }); // macOS
pendingFile = pdfFromArgs(process.argv);

// ------------------------------------------------------------------ local server
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

function serverCommand() {
  const exe = process.platform === 'win32' ? 'docsmith-server.exe' : 'docsmith-server';
  if (!isDev) {
    return { cmd: path.join(process.resourcesPath, 'server', exe), args: [], staticDir: path.join(process.resourcesPath, 'web') };
  }
  // Development: run the Python source from backend/.venv.
  const backend = path.resolve(__dirname, '../backend');
  const py = process.platform === 'win32' ? path.join(backend, '.venv/Scripts/python.exe') : path.join(backend, '.venv/bin/python');
  return { cmd: fs.existsSync(py) ? py : 'python', args: [path.join(backend, 'server.py')], staticDir: path.resolve(__dirname, '../frontend/dist'), cwd: backend };
}

function waitForHealth(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const attempt = () => {
      if (server && server.exitCode !== null) return reject(new Error('The PDF engine stopped unexpectedly.'));
      http.get(`${url}/api/health`, (res) => {
        res.resume();
        if (res.statusCode === 200) resolve();
        else retry();
      }).on('error', retry);
    };
    const retry = () => (Date.now() > deadline ? reject(new Error('The PDF engine did not start in time.')) : setTimeout(attempt, 250));
    attempt();
  });
}

async function startServer() {
  const port = await freePort();
  const { cmd, args, staticDir, cwd } = serverCommand();
  server = spawn(cmd, [...args, '--host', '127.0.0.1', '--port', String(port), '--static', staticDir, '--parent-pid', String(process.pid)], {
    cwd: cwd || path.dirname(cmd),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      RATE_LIMIT_PER_MIN: '0',   // single local user
      QUOTAS_ENABLED: 'false',   // no plans/limits: everything runs on the user's own computer
      DATABASE_PATH: path.join(app.getPath('userData'), 'docsmith.db'),
      MAX_UPLOAD_MB: '2048',
      MAX_HEAVY_JOBS: '2',
      CORS_ORIGINS: '',          // only the app's own window talks to it
      PYTHONUNBUFFERED: '1',
    },
  });
  const keepLog = (d) => { serverLog = (serverLog + d.toString()).slice(-8000); };
  server.stdout.on('data', keepLog);
  server.stderr.on('data', keepLog);
  server.on('error', (e) => keepLog(`spawn error: ${e.message}\n`));
  serverUrl = `http://127.0.0.1:${port}`;
  await waitForHealth(serverUrl, 60_000);
  return serverUrl;
}

function stopServer() {
  if (server && server.exitCode === null) server.kill();
  server = null;
}

// ------------------------------------------------------------------ window
function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 720,
    minHeight: 500,
    title: 'Docsmith',
    backgroundColor: '#12141a',
    show: false,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, 'splash.html'));

  // Keep the app on its own origin; open everything else in the user's browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (serverUrl && url.startsWith(serverUrl)) return;
    if (url.startsWith('file:')) return;
    e.preventDefault();
    if (/^https?:/.test(url)) shell.openExternal(url);
  });
  win.on('closed', () => { win = null; });
}

async function boot() {
  createWindow();
  try {
    const url = await startServer();
    await win.loadURL(url);
  } catch (err) {
    const choice = await dialog.showMessageBox(win, {
      type: 'error',
      title: 'Docsmith could not start',
      message: err.message,
      detail: serverLog.slice(-1500) || 'No details were logged.',
      buttons: ['Quit', 'Retry'],
      defaultId: 1,
    });
    if (choice.response === 1) { stopServer(); win.destroy(); return boot(); }
    app.quit();
  }
}

// ------------------------------------------------------------------ IPC for the UI
ipcMain.on('app-info', (e) => { e.returnValue = { version: app.getVersion(), platform: process.platform }; });

ipcMain.handle('take-opened-file', () => {
  const f = pendingFile;
  pendingFile = null;
  return f ? readPdf(f) : null;
});

ipcMain.handle('save-file', async (_e, name, data) => {
  const safe = String(name).replace(/[\\/:*?"<>|]+/g, '_') || 'document.pdf';
  const ext = path.extname(safe).slice(1);
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    defaultPath: path.join(app.getPath('downloads'), safe),
    filters: ext ? [{ name: ext.toUpperCase(), extensions: [ext] }, { name: 'All files', extensions: ['*'] }] : [],
  });
  if (canceled || !filePath) return false;
  await fs.promises.writeFile(filePath, Buffer.from(data));
  return true;
});

// ------------------------------------------------------------------ menu
function buildMenu() {
  const isMac = process.platform === 'darwin';
  const go = (route) => win && serverUrl && win.loadURL(`${serverUrl}${route}`);
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        {
          label: 'Open PDF…',
          accelerator: 'CmdOrCtrl+O',
          click: async () => {
            const { canceled, filePaths } = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'PDF', extensions: ['pdf'] }] });
            if (!canceled && filePaths[0]) openFile(filePaths[0]);
          },
        },
        { label: 'All tools', accelerator: 'CmdOrCtrl+Shift+H', click: () => go('/') },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        ...(isDev ? [{ role: 'toggleDevTools' }] : []),
        { type: 'separator' },
        { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        { label: 'Settings & installed converters', click: () => go('/settings') },
        { label: `Version ${app.getVersion()}`, enabled: false },
        { label: 'Get LibreOffice (enables Office → PDF)', click: () => shell.openExternal('https://www.libreoffice.org/download/') },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ------------------------------------------------------------------ auto-update (GitHub Releases)
function setupAutoUpdate() {
  // Only packaged builds that were published with an update feed (CI adds app-update.yml) can update.
  if (isDev || !fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'))) return;
  let autoUpdater;
  try { ({ autoUpdater } = require('electron-updater')); } catch { return; }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('update-downloaded', async (info) => {
    const { response } = await dialog.showMessageBox(win, {
      type: 'info',
      title: 'Update ready',
      message: `Docsmith ${info.version} has been downloaded.`,
      detail: 'Restart now to install it, or it will be installed the next time you close Docsmith.',
      buttons: ['Restart now', 'Later'],
      defaultId: 0,
    });
    if (response === 0) { stopServer(); autoUpdater.quitAndInstall(); }
  });
  autoUpdater.on('error', (e) => { serverLog += `\nupdate check failed: ${e.message}`; });
  const check = () => autoUpdater.checkForUpdates().catch(() => undefined);
  setTimeout(check, 15_000);                 // shortly after start…
  setInterval(check, 6 * 60 * 60 * 1000);    // …and every 6 hours
}

app.whenReady().then(() => {
  buildMenu();
  boot();
  setupAutoUpdate();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length) return;
    if (server && server.exitCode === null && serverUrl) { createWindow(); win.loadURL(serverUrl); } else boot();
  });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', stopServer);
app.on('will-quit', stopServer);
