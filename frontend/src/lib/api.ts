import { ApiError, authHeader, refreshUser } from './auth';
import { apiBase, needsServerSetting } from './platform';

export interface ToolResult {
  blob: Blob;
  filename: string;
  originalSize: number;
  /** A hint from the server, e.g. "this PDF looks scanned — run OCR first". */
  warning?: string;
}

export interface Capabilities {
  tools: string[];
  office: boolean;
  ghostscript: boolean;
  ocr: boolean;
  /** AI tools (Claude) are configured on the server. */
  ai?: boolean;
  max_upload_mb: number;
  accounts?: boolean;
  plans?: Record<'anonymous' | 'free' | 'pro', { daily_tasks: number; max_mb: number }> | null;
  billing?: { enabled: boolean; prices: Partial<Record<'month' | 'year', string>> };
}

let capsPromise: Promise<Capabilities | null> | null = null;
export function getCapabilities(refresh = false) {
  if (refresh) capsPromise = null;
  if (needsServerSetting() && !apiBase()) return Promise.resolve(null);
  capsPromise ??= fetch(`${apiBase()}/api/capabilities`)
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  return capsPromise;
}

/** Check that a server URL hosts the Docsmith API. */
export async function testServer(url: string): Promise<Capabilities> {
  const r = await fetch(`${url.replace(/\/$/, '')}/api/capabilities`);
  if (!r.ok) throw new Error(`Server answered with status ${r.status}.`);
  const body = await r.json();
  if (!Array.isArray(body?.tools)) throw new Error('This address is not a Docsmith server.');
  return body;
}

function filenameFrom(header: string | null, fallback: string) {
  if (!header) return fallback;
  const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (star) return decodeURIComponent(star[1]);
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain ? plain[1] : fallback;
}

/**
 * Upload files to a server tool. Uses XHR so we can report upload progress.
 * onProgress receives 0..1 while uploading, then null while the server processes.
 */
export function runTool(
  tool: string,
  files: File[],
  options: Record<string, string | boolean | number>,
  onProgress?: (p: number | null) => void,
  signal?: AbortSignal,
): Promise<ToolResult> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    files.forEach((f) => form.append('files', f, f.name));
    Object.entries(options).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') form.append(k, String(v));
    });

    const xhr = new XMLHttpRequest();
    if (needsServerSetting() && !apiBase()) {
      reject(new Error('This tool runs on a server. Set your server address in Settings first.'));
      return;
    }
    xhr.open('POST', `${apiBase()}/api/tools/${tool}`);
    xhr.responseType = 'blob';
    Object.entries(authHeader()).forEach(([k, v]) => xhr.setRequestHeader(k, v));
    xhr.upload.onprogress = (e) => {
      if (!onProgress) return;
      if (e.lengthComputable) onProgress(e.loaded / e.total);
      if (e.loaded === e.total) onProgress(null);
    };
    xhr.upload.onload = () => onProgress?.(null);
    xhr.onload = async () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        if (authHeader().Authorization) refreshUser(); // update today's usage
        resolve({
          blob: xhr.response,
          filename: filenameFrom(xhr.getResponseHeader('Content-Disposition'), 'result'),
          originalSize: Number(xhr.getResponseHeader('X-Original-Size')) || files.reduce((s, f) => s + f.size, 0),
          warning: decodeURIComponent(xhr.getResponseHeader('X-Docsmith-Warning') ?? '') || undefined,
        });
        return;
      }
      let message = `Request failed (${xhr.status}).`;
      let code: string | undefined;
      try {
        const body = JSON.parse(await (xhr.response as Blob).text());
        if (body?.detail) message = typeof body.detail === 'string' ? body.detail : message;
        code = body?.code;
      } catch {
        if (xhr.status === 413) message = 'The file is too large for this server.';
      }
      reject(new ApiError(message, xhr.status, code ?? (xhr.status === 413 ? 'file_too_large' : undefined)));
    };
    xhr.onerror = () => reject(new Error('Could not reach the server. Check your connection and try again.'));
    xhr.onabort = () => reject(new DOMException('Aborted', 'AbortError'));
    signal?.addEventListener('abort', () => xhr.abort());
    xhr.send(form);
  });
}
