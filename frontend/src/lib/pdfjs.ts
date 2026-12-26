import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;
// pdf_viewer.mjs reads the core library from this global.
(globalThis as unknown as { pdfjsLib: typeof pdfjsLib }).pdfjsLib = pdfjsLib;

export { pdfjsLib };
export type PDFDocumentProxy = pdfjsLib.PDFDocumentProxy;
export type PageViewport = pdfjsLib.PageViewport;

export function loadViewerModule() {
  return import('pdfjs-dist/web/pdf_viewer.mjs');
}

export async function openPdf(data: ArrayBuffer | Uint8Array, password?: string) {
  // pdf.js transfers the buffer to its worker; give it a copy so callers keep theirs.
  const copy = data instanceof Uint8Array ? data.slice() : new Uint8Array(data.slice(0));
  return pdfjsLib.getDocument({ data: copy, password }).promise;
}

export function isPasswordError(e: unknown) {
  return (e as { name?: string })?.name === 'PasswordException';
}

/** Render one page into a data URL thumbnail. */
export async function renderThumb(doc: PDFDocumentProxy, pageNo: number, width = 160): Promise<string> {
  const page = await doc.getPage(pageNo);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: width / base.width });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  await page.render({ canvasContext: canvas.getContext('2d')!, viewport }).promise;
  const url = canvas.toDataURL('image/jpeg', 0.8);
  page.cleanup();
  return url;
}
