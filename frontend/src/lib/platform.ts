/**
 * Runtime platform layer: the same frontend runs as
 *  - web app      (served by the API server),
 *  - desktop app  (Electron; served by a bundled local API server, exposes window.docsmithDesktop),
 *  - mobile app   (Capacitor; files live in the app, server tools call a remote API).
 */

interface CapacitorPlugin { [method: string]: (...args: any[]) => Promise<any> } // eslint-disable-line @typescript-eslint/no-explicit-any
interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins: Record<string, CapacitorPlugin | undefined>;
}

/** A page to open in the desktop app, with the files to load into it. */
export interface DesktopOpenRequest {
  route: string;
  files: { name: string; type: string; data: Uint8Array }[];
}

export interface DesktopBridge {
  platform: string;
  version: string;
  /** Files the app was launched with (double-click, "Open with…", Explorer right-click menu, jump list), if any. */
  takeOpenedFiles: () => Promise<DesktopOpenRequest | null>;
  onOpenFiles: (cb: (req: DesktopOpenRequest) => void) => void;
  saveFile: (name: string, data: Uint8Array) => Promise<boolean>;
  /** AI tools: whether an Anthropic API key is saved (encrypted by the OS) and whether one can be. */
  aiKeyStatus?: () => Promise<{ configured: boolean; canStore: boolean }>;
  /** Save (or with '' remove) the key; the app restarts its engine and reloads Settings. */
  setAiKey?: (key: string) => Promise<{ ok: boolean; error?: string }>;
}

declare global {
  interface Window { Capacitor?: CapacitorGlobal; docsmithDesktop?: DesktopBridge }
}

export const isNative = () => Boolean(window.Capacitor?.isNativePlatform?.());
export const isDesktop = () => Boolean(window.docsmithDesktop);
export const platformName = () => (isDesktop() ? 'desktop' : isNative() ? window.Capacitor!.getPlatform!() : 'web');

// ------------------------------------------------------------------ server URL
const SERVER_KEY = 'docsmith.server';
const BUILD_SERVER = ((import.meta.env.VITE_API_URL as string | undefined) ?? '').replace(/\/$/, '');

function readStored() {
  try { return localStorage.getItem(SERVER_KEY) ?? ''; } catch { return ''; }
}

/** Base URL for /api calls. '' means "same origin" (web app and desktop app). */
export function apiBase(): string {
  if (!isNative()) return BUILD_SERVER;
  return (readStored() || BUILD_SERVER).replace(/\/$/, '');
}

/** Only the mobile apps need a separately configured server. */
export const needsServerSetting = () => isNative();

export function setServer(url: string) {
  try {
    if (url.trim()) localStorage.setItem(SERVER_KEY, url.trim().replace(/\/$/, ''));
    else localStorage.removeItem(SERVER_KEY);
  } catch { /* storage unavailable */ }
}
export const storedServer = readStored;
export const defaultServer = () => BUILD_SERVER;

// ------------------------------------------------------------------ saving files
function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

function browserDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/**
 * Save a result file the way each platform expects:
 * web → browser download, desktop → native "Save as" dialog, mobile → write to the app's files + share sheet.
 */
export async function saveFile(blob: Blob, filename: string): Promise<void> {
  if (isDesktop()) {
    await window.docsmithDesktop!.saveFile(filename, new Uint8Array(await blob.arrayBuffer()));
    return;
  }
  if (isNative()) {
    const { Filesystem, Share } = window.Capacitor!.Plugins;
    if (!Filesystem) throw new Error('File access is not available in this app build.');
    const data = await blobToBase64(blob);
    // Documents is visible to the user (Files app on iOS, Documents folder on Android).
    let uri: string;
    try {
      const res = await Filesystem.writeFile({ path: `Docsmith/${filename}`, data, directory: 'DOCUMENTS', recursive: true });
      uri = res.uri;
    } catch {
      const res = await Filesystem.writeFile({ path: filename, data, directory: 'CACHE', recursive: true });
      uri = res.uri;
    }
    if (Share) {
      try { await Share.share({ title: filename, files: [uri], dialogTitle: 'Save or share' }); } catch { /* user dismissed */ }
    }
    return;
  }
  browserDownload(blob, filename);
}

export const canPrint = () => !isNative();

// ------------------------------------------------------------------ PDFs opened from other apps (mobile)

function nameFromUrl(url: string) {
  try {
    const last = decodeURIComponent(url.split(/[?#]/)[0].split('/').pop() || '');
    if (/\.pdf$/i.test(last)) return last;
  } catch { /* fall through */ }
  return 'document.pdf';
}

async function readNativeFile(url: string): Promise<File | null> {
  const { Filesystem } = window.Capacitor!.Plugins;
  if (!Filesystem) return null;
  const res = await Filesystem.readFile({ path: url });
  const data = typeof res.data === 'string' ? Uint8Array.from(atob(res.data), (c) => c.charCodeAt(0)) : new Uint8Array(await (res.data as Blob).arrayBuffer());
  return new File([data], nameFromUrl(url), { type: 'application/pdf' });
}

/**
 * Mobile: call `onFile` when the app is opened with a PDF ("Open with Docsmith", "Share → Docsmith", Files app).
 * Covers both a cold start (launch URL) and the app already running (appUrlOpen).
 */
export function listenForOpenedFiles(onFile: (f: File) => void, onError: (msg: string) => void) {
  const App = window.Capacitor?.Plugins.App;
  if (!isNative() || !App) return;
  const handle = async (url?: string) => {
    if (!url || !/^(content|file):/i.test(url)) return;
    try {
      const f = await readNativeFile(url);
      if (f) onFile(f);
    } catch (e) {
      onError(`Could not open the file: ${(e as Error).message}`);
    }
  };
  App.getLaunchUrl().then((r: { url?: string } | undefined) => handle(r?.url)).catch(() => undefined);
  App.addListener('appUrlOpen', (e: { url: string }) => handle(e.url));
}
