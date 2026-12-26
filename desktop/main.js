// Docsmith desktop app: starts the bundled PDF server on a private local port and shows the UI in a window.
const { app, BrowserWindow, Menu, dialog, ipcMain, nativeTheme, safeStorage, screen, shell } = require('electron');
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
let pendingOpen = null; // { route, paths } to open once the UI is ready

// ------------------------------------------------------------------ single instance + "Open with"
if (!app.requestSingleInstanceLock()) {
  app.quit();
}

// Launch arguments: file paths, optionally with --tool=<id> (Explorer right-click menu, taskbar jump list).
const OPENABLE = /\.(pdf|jpe?g|jfif|png|webp|heic|heif|avif|gif|bmp|tiff?|ico|docx?|odt|rtf|txt|xlsx?|ods|csv|pptx?|odp|html?|epub|mobi|fb2|xps|oxps|cbz|svg)$/i;
const IMAGE = /\.(jpe?g|jfif|png|webp|heic|heif|avif|gif|bmp|tiff?|ico)$/i;
const OFFICE = /\.(docx?|odt|rtf|txt|xlsx?|ods|csv|pptx?|odp|html?)$/i;
const MIME = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };

function parseArgs(argv) {
  const toolArg = argv.find((a) => a.startsWith('--tool='));
  const tool = toolArg ? toolArg.slice(7).replace(/[^\w-]/g, '') : null;
  const paths = argv.slice(1).filter((a) => !a.startsWith('-') && OPENABLE.test(a) && fs.existsSync(a));
  return { tool, paths };
}

/** Which page should open for these files. */
function routeFor(tool, paths) {
  if (tool) return ['view', 'edit', 'sign', 'organize'].includes(tool) ? `/${tool}` : `/tool/${tool}`;
  if (!paths.length) return null;
  if (paths.every((f) => /\.pdf$/i.test(f))) return paths.length > 1 ? '/tool/merge' : '/view';
  if (paths.every((f) => IMAGE.test(f))) return '/tool/image-converter';
  if (paths.every((f) => OFFICE.test(f))) return '/tool/word-to-pdf';
  return '/tool/merge';
}

// Explorer starts one process per selected file; collect them briefly so "Merge PDFs" gets all of them.
let batch = null;
function queueOpen(tool, paths) {
  if (!tool && !paths.length) return false;
  if (batch && batch.tool === tool) batch.paths.push(...paths);
  else { flushOpen(); batch = { tool, paths: [...paths] }; }
  clearTimeout(queueOpen.timer);
  queueOpen.timer = setTimeout(flushOpen, 350);
  return true;
}

function flushOpen() {
  if (!batch) return;
  const { tool, paths } = batch;
  batch = null;
  const route = routeFor(tool, paths);
  if (!route) return;
  paths.forEach((f) => app.addRecentDocument(f)); // shows up in the taskbar jump list
  if (win && serverUrl) {
    win.webContents.send('open-files', readFiles(route, paths));
    if (win.isMinimized()) win.restore();
    win.focus();
  } else {
    pendingOpen = { route, paths };
  }
}

function readFiles(route, paths) {
  return {
    route,
    files: [...new Set(paths)].map((f) => {
      const ext = path.extname(f).slice(1).toLowerCase();
      return { name: path.basename(f), type: MIME[ext] || '', data: new Uint8Array(fs.readFileSync(f)) };
    }),
  };
}

app.on('second-instance', (_e, argv) => {
  const { tool, paths } = parseArgs(argv);
  if (!queueOpen(tool, paths) && win) { if (win.isMinimized()) win.restore(); win.focus(); }
});
app.on('open-file', (e, filePath) => { e.preventDefault(); queueOpen(null, [filePath]); }); // macOS
{
  const { tool, paths } = parseArgs(process.argv);
  const route = routeFor(tool, paths);
  if (route) pendingOpen = { route, paths };
}

// ------------------------------------------------------------------ settings (AI key, encrypted with the OS keystore)
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
function readSettings() {
  try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); } catch { return {}; }
}
function writeSettings(settings) {
  fs.writeFileSync(settingsFile(), JSON.stringify(settings));
}
/** The user's Anthropic API key for the AI tools, or '' when none is saved. Never written to disk unencrypted. */
function aiKey() {
  const { aiKey: stored } = readSettings();
  if (!stored || !safeStorage.isEncryptionAvailable()) return '';
  try { return safeStorage.decryptString(Buffer.from(stored, 'base64')); } catch { return ''; }
}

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
      ANTHROPIC_API_KEY: aiKey(), // AI tools: the key the user saved in Settings ('' = AI off)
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
// Remember the window's size, position and maximized state between runs, like other Windows apps.
const stateFile = () => path.join(app.getPath('userData'), 'window-state.json');

function loadWindowState() {
  try {
    const st = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
    const area = screen.getDisplayMatching(st).workArea;   // ignore positions on a monitor that's gone
    const visible = st.x < area.x + area.width - 100 && st.x + st.width > area.x + 100 && st.y >= area.y - 10 && st.y < area.y + area.height - 100;
    return visible ? st : { width: st.width, height: st.height, maximized: st.maximized };
  } catch {
    return { width: 1280, height: 860 };
  }
}

function saveWindowState() {
  if (!win || win.isDestroyed()) return;
  try {
    fs.writeFileSync(stateFile(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }));
  } catch { /* not important */ }
}

function createWindow() {
  const st = loadWindowState();
  win = new BrowserWindow({
    x: st.x,
    y: st.y,
    width: st.width,
    height: st.height,
    minWidth: 720,
    minHeight: 500,
    title: 'Docsmith',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#111317' : '#f6f7f9', // matches the app's light/dark theme
    show: false,
    icon: path.join(__dirname, 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.once('ready-to-show', () => { if (st.maximized) win.maximize(); win.show(); });
  win.on('close', saveWindowState);
  win.loadFile(path.join(__dirname, 'splash.html'));

  // Keep the app on its own origin; open everything else in the user's browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (serverUrl && url.startsWith(serverUrl)) return;
    if (url.startsWith('file:') && url.endsWith('splash.html')) return;
    e.preventDefault();
    if (url.startsWith('file:')) {
      // A file was dropped onto the window outside a drop area: open it instead of leaving the app.
      const dropped = decodeURIComponent(new URL(url).pathname).replace(/^\/([A-Za-z]:)/, '$1');
      if (fs.existsSync(dropped)) queueOpen(null, [dropped]);
      return;
    }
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

ipcMain.handle('take-opened-files', () => {
  const p = pendingOpen;
  pendingOpen = null;
  if (!p) return null;
  for (const f of p.paths) app.addRecentDocument(f);
  return readFiles(p.route, p.paths);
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

ipcMain.handle('ai-key-status', () => ({ configured: Boolean(aiKey()), canStore: safeStorage.isEncryptionAvailable() }));

ipcMain.handle('set-ai-key', async (_e, key) => {
  const value = typeof key === 'string' ? key.trim() : '';
  if (value && (value.length < 20 || value.length > 400 || /\s/.test(value))) return { ok: false, error: 'That doesn’t look like an API key.' };
  if (value && !safeStorage.isEncryptionAvailable()) return { ok: false, error: 'This computer can’t store the key securely (no system keyring).' };
  const settings = readSettings();
  if (value) settings.aiKey = safeStorage.encryptString(value).toString('base64');
  else delete settings.aiKey;
  writeSettings(settings);
  // Restart the engine so it picks up the change, then reopen Settings on its new address.
  stopServer();
  try {
    await startServer();
    setTimeout(() => win && win.loadURL(`${serverUrl}/settings`), 50);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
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
          label: 'Open…',
          accelerator: 'CmdOrCtrl+O',
          click: async () => {
            const { canceled, filePaths } = await dialog.showOpenDialog(win, {
              properties: ['openFile', 'multiSelections'],
              filters: [
                { name: 'PDF', extensions: ['pdf'] },
                { name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp', 'heic', 'avif', 'gif', 'bmp', 'tif', 'tiff'] },
                { name: 'Office documents', extensions: ['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf', 'txt', 'csv'] },
                { name: 'All supported files', extensions: ['*'] },
              ],
            });
            if (!canceled && filePaths.length) queueOpen(null, filePaths);
          },
        },
        { role: 'recentDocuments', submenu: [{ role: 'clearRecentDocuments' }] },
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

// Taskbar right-click menu (jump list): shortcuts to popular tools, plus recently opened files.
function setupJumpList() {
  if (process.platform !== 'win32') return;
  const task = (tool, title, description) => ({
    program: process.execPath, arguments: `--tool=${tool}`, title, description,
    iconPath: process.execPath, iconIndex: 0,
  });
  app.setUserTasks([
    task('view', 'Open a PDF', 'Read a PDF'),
    task('merge', 'Merge PDFs', 'Combine files into one PDF'),
    task('compress', 'Compress PDF', 'Make a PDF smaller'),
    task('pdf-to-word', 'PDF to Word', 'Convert a PDF to an editable Word file'),
    task('image-converter', 'Convert images', 'Change image format, e.g. PNG to JPG'),
    task('compress-image', 'Compress images', 'Make photos smaller'),
  ]);
}

if (process.platform === 'win32') app.setAppUserModelId('app.docsmith.desktop'); // matches the installer's shortcuts

app.whenReady().then(() => {
  buildMenu();
  setupJumpList();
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
