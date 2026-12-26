/**
 * On-device versions of the server tools (pdf-lib + pdf.js). Used by the mobile apps so these tools work
 * offline and files never leave the phone. Same option names as the server API.
 */
import { degrees, PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib';
import { zipSync } from 'fflate';
import { fileToAsset } from '../components/SignatureModal';
import type { ToolResult } from './api';
import { baseName } from './format';
import { openPdf } from './pdfjs';
import { isComplex, needsUnicode, rasterLine, UnicodeFonts } from './unicodeText';

type Opts = Record<string, string | boolean | number>;
type LocalTool = (files: File[], opts: Opts) => Promise<ToolResult>;

class ToolError extends Error {}

const MM = 72 / 25.4;
const num = (v: unknown, d: number, lo = -Infinity, hi = Infinity) => {
  const n = Number(v);
  return Math.min(hi, Math.max(lo, Number.isFinite(n) && v !== '' ? n : d));
};
const bool = (v: unknown) => v === true || v === 'true' || v === 'on' || v === '1';
const isPdf = (f: File) => /\.pdf$/i.test(f.name);
const stem = (f: File) => baseName(f.name).replace(/[^\w\-. ]+/g, '_').slice(0, 80) || 'file';

async function load(file: File) {
  try {
    return await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false });
  } catch (e) {
    if (String(e).toLowerCase().includes('encrypt')) throw new ToolError(`'${file.name}' is password protected. Unlock it first.`);
    throw new ToolError(`'${file.name}' is not a valid PDF file.`);
  }
}

const pdfResult = async (doc: PDFDocument, name: string, originalSize: number): Promise<ToolResult> => ({
  blob: new Blob([await doc.save()], { type: 'application/pdf' }), filename: name, originalSize,
});

function zipResult(entries: { name: string; data: Uint8Array }[], zipName: string, originalSize: number): ToolResult {
  if (entries.length === 1) {
    const type = entries[0].name.endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream';
    return { blob: new Blob([entries[0].data], { type }), filename: entries[0].name, originalSize };
  }
  const files: Record<string, Uint8Array> = {};
  entries.forEach((e) => { files[e.name] = e.data; });
  return { blob: new Blob([zipSync(files, { level: 0 })], { type: 'application/zip' }), filename: zipName, originalSize };
}

/** '1-3, 5, 8-' → groups of 0-based page indices (same rules as the server). */
export function parseRanges(spec: string, count: number): number[][] {
  const groups: number[][] = [];
  for (const part of spec.split(/[,;\s]+/).filter(Boolean)) {
    const m = /^(\d*)\s*-\s*(\d*)$|^(\d+)$/.exec(part);
    if (!m) throw new ToolError(`Invalid page range '${part}'. Use a format like 1-3,5,8-10.`);
    const start = m[3] ? +m[3] : m[1] ? +m[1] : 1;
    const end = m[3] ? +m[3] : m[2] ? +m[2] : count;
    if (start < 1 || end < 1 || start > count || end > count) throw new ToolError(`Page range '${part}' is outside the document (1-${count}).`);
    const step = end >= start ? 1 : -1;
    const g: number[] = [];
    for (let p = start; p !== end + step; p += step) g.push(p - 1);
    groups.push(g);
  }
  if (!groups.length) throw new ToolError('No pages selected.');
  return groups;
}

function parsePages(spec: unknown, count: number, defaultAll = true): number[] {
  const s = String(spec ?? '').trim().toLowerCase();
  if (!s || s === 'all') {
    if (defaultAll) return Array.from({ length: count }, (_, i) => i);
    throw new ToolError('Please enter which pages to use, e.g. 1-3,5.');
  }
  return [...new Set(parseRanges(s, count).flat())].sort((a, b) => a - b);
}

function hex(c: unknown, d = '#000000') {
  const h = String(c || d).replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((x) => x + x).join('') : h, 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

// ------------------------------------------------------------------ text placement in *visible* page coordinates

interface View { w: number; h: number; toUser: (vx: number, vy: number) => { x: number; y: number }; rot: number }

/** Map top-left-origin coordinates of the page as displayed (rotation applied) to PDF user space. */
function view(page: PDFPage): View {
  const b = page.getCropBox();
  const rot = ((page.getRotation().angle % 360) + 360) % 360;
  const swap = rot === 90 || rot === 270;
  const toUser = (vx: number, vy: number) => {
    switch (rot) {
      case 90: return { x: b.x + vy, y: b.y + vx };
      case 180: return { x: b.x + b.width - vx, y: b.y + vy };
      case 270: return { x: b.x + b.width - vy, y: b.y + b.height - vx };
      default: return { x: b.x + vx, y: b.y + b.height - vy };
    }
  };
  return { w: swap ? b.height : b.width, h: swap ? b.width : b.height, toUser, rot };
}

class TextWriter {
  private helv?: PDFFont;
  private unicode: UnicodeFonts;
  constructor(private pdf: PDFDocument) { this.unicode = new UnicodeFonts(pdf); }

  private async std() { this.helv ??= await this.pdf.embedFont(StandardFonts.Helvetica); return this.helv; }

  async width(text: string, size: number) {
    const f = await this.std();
    if (!needsUnicode(text, f)) return f.widthOfTextAtSize(text, size);
    if (isComplex(text)) return (await rasterLine(text, size, false, '#000')).width;
    return this.unicode.width(text, size, false);
  }

  /** Draw text whose baseline starts at visible point (vx, vy), rotated `angle`° counter-clockwise as seen. */
  async draw(page: PDFPage, text: string, vx: number, vy: number, o: { size: number; color: string; opacity: number; angle?: number }) {
    const v = view(page);
    const angle = o.angle ?? 0;
    const color = hex(o.color);
    const f = await this.std();
    const rotate = v.rot + angle;
    if (isComplex(text)) {
      const r = await rasterLine(text, o.size, false, o.color);
      const img = await this.pdf.embedPng(r.png);
      // Image origin = bottom-left of the text box (below the baseline by the descent), rotated with the text.
      const a = (angle * Math.PI) / 180;
      const descent = r.height - r.ascent;
      const ox = vx + descent * Math.sin(a);
      const oy = vy + descent * Math.cos(a);
      page.drawImage(img, { ...v.toUser(ox, oy), width: r.width, height: r.height, rotate: degrees(rotate), opacity: o.opacity });
      return;
    }
    const origin = v.toUser(vx, vy);
    if (needsUnicode(text, f)) {
      await this.unicode.drawLine(page, text, { ...origin, size: o.size, bold: false, color, opacity: o.opacity, rotate });
    } else {
      page.drawText(text, { ...origin, size: o.size, font: f, color, opacity: o.opacity, rotate: degrees(rotate) });
    }
  }
}

function anchor(v: View, position: string, width: number, size: number, margin: number) {
  const [vert, horiz] = position.split('-');
  const x = horiz === 'left' ? margin : horiz === 'right' ? v.w - margin - width : (v.w - width) / 2;
  const y = vert === 'top' ? margin + size : vert === 'middle' ? v.h / 2 + size / 3 : v.h - margin;
  return { x, y };
}

const fill = (tpl: string, n: number, total: number, file: string) => tpl
  .replaceAll('{n}', String(n)).replaceAll('{total}', String(total))
  .replaceAll('{date}', new Date().toISOString().slice(0, 10)).replaceAll('{filename}', file);

// ------------------------------------------------------------------ tools

const total = (files: File[]) => files.reduce((s, f) => s + f.size, 0);

async function addImagePage(out: PDFDocument, file: File, size?: [number, number], margin = 0, orientation = 'auto') {
  const a = await fileToAsset(file);
  const bytes = Uint8Array.from(atob(a.src.split(',')[1]), (c) => c.charCodeAt(0));
  const img = a.mime === 'image/png' ? await out.embedPng(bytes) : await out.embedJpg(bytes);
  let pw: number; let ph: number;
  if (!size) { pw = a.w * 0.75 + 2 * margin; ph = a.h * 0.75 + 2 * margin; }
  else {
    const landscape = orientation === 'landscape' || (orientation === 'auto' && a.w > a.h);
    [pw, ph] = landscape ? [size[1], size[0]] : size;
  }
  const page = out.addPage([pw, ph]);
  const k = Math.min((pw - 2 * margin) / a.w, (ph - 2 * margin) / a.h);
  const w = a.w * k; const h = a.h * k;
  page.drawImage(img, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
}

const SIZES: Record<string, [number, number]> = { a4: [595.28, 841.89], letter: [612, 792], legal: [612, 1008], a3: [841.89, 1190.55] };

const naturalKey = (name: string) => name.toLowerCase().split(/(\d+)/).map((t) => (/^\d+$/.test(t) ? t.padStart(12, '0') : t)).join('');

const merge: LocalTool = async (input, o) => {
  const files = o.order === 'name' ? [...input].sort((a, b) => naturalKey(a.name).localeCompare(naturalKey(b.name))) : input;
  // Load every file as its own PDF first, so pages can be interleaved.
  const parts: PDFDocument[] = [];
  for (const f of files) {
    if (isPdf(f)) parts.push(await load(f));
    else { const d = await PDFDocument.create(); await addImagePage(d, f); parts.push(d); }
  }
  const out = await PDFDocument.create();
  if (o.order === 'interleave') {
    const pages = await Promise.all(parts.map((d) => out.copyPages(d, d.getPageIndices())));
    if (bool(o.reverse_last)) pages[pages.length - 1].reverse();
    const longest = Math.max(...pages.map((p) => p.length));
    for (let i = 0; i < longest; i++) pages.forEach((p) => { if (i < p.length) out.addPage(p[i]); });
  } else {
    for (const [n, d] of parts.entries()) {
      (await out.copyPages(d, d.getPageIndices())).forEach((p) => out.addPage(p));
      if (bool(o.blank_between) && n < parts.length - 1) {
        const { width, height } = out.getPage(out.getPageCount() - 1).getSize();
        out.addPage([width, height]);
      }
    }
  }
  return pdfResult(out, 'merged.pdf', total(files));
};

const split: LocalTool = async ([file], o) => {
  const src = await load(file);
  const n = src.getPageCount();
  let groups: number[][];
  if (o.mode === 'every') {
    const size = Math.round(num(o.every, 1, 1, n));
    groups = Array.from({ length: Math.ceil(n / size) }, (_, i) => Array.from({ length: Math.min(size, n - i * size) }, (_, j) => i * size + j));
  } else if (o.mode === 'all') groups = Array.from({ length: n }, (_, i) => [i]);
  else groups = parseRanges(String(o.ranges ?? ''), n);

  if (bool(o.merge_output) && groups.length > 1) {
    const out = await PDFDocument.create();
    (await out.copyPages(src, groups.flat())).forEach((p) => out.addPage(p));
    return pdfResult(out, `${stem(file)}_split.pdf`, file.size);
  }
  const entries = [];
  for (const g of groups) {
    const part = await PDFDocument.create();
    (await part.copyPages(src, g)).forEach((p) => part.addPage(p));
    const label = g.length === 1 ? `${g[0] + 1}` : `${g[0] + 1}-${g[g.length - 1] + 1}`;
    entries.push({ name: `${stem(file)}_pages_${label}.pdf`, data: await part.save() });
  }
  return zipResult(entries, `${stem(file)}_split.zip`, file.size);
};

const removePages: LocalTool = async ([file], o) => {
  const doc = await load(file);
  const pages = parsePages(o.pages, doc.getPageCount(), false);
  if (pages.length >= doc.getPageCount()) throw new ToolError("You can't remove every page of the document.");
  pages.reverse().forEach((i) => doc.removePage(i));
  return pdfResult(doc, `${stem(file)}_removed.pdf`, file.size);
};

const extractPages: LocalTool = async ([file], o) => {
  const src = await load(file);
  const order = parseRanges(String(o.pages ?? ''), src.getPageCount()).flat();
  const out = await PDFDocument.create();
  (await out.copyPages(src, order)).forEach((p) => out.addPage(p));
  return pdfResult(out, `${stem(file)}_extracted.pdf`, file.size);
};

const rotate: LocalTool = async (files, o) => {
  const angle = Math.round(num(o.angle, 90));
  const entries = [];
  for (const f of files) {
    const doc = await load(f);
    for (const i of parsePages(o.pages, doc.getPageCount())) {
      const p = doc.getPage(i);
      p.setRotation(degrees((p.getRotation().angle + angle + 360) % 360));
    }
    entries.push({ name: `${stem(f)}_rotated.pdf`, data: await doc.save() });
  }
  return zipResult(entries, 'rotated.zip', total(files));
};

const crop: LocalTool = async ([file], o) => {
  const doc = await load(file);
  const [t, r, b, l] = ['top', 'right', 'bottom', 'left'].map((k) => num(o[k], 0, 0) * MM);
  for (const i of parsePages(o.pages, doc.getPageCount())) {
    const p = doc.getPage(i);
    const box = p.getCropBox();
    const w = box.width - l - r; const h = box.height - t - b;
    if (w < 20 || h < 20) throw new ToolError(`The margins are too large for page ${i + 1}.`);
    p.setCropBox(box.x + l, box.y + b, w, h);
  }
  return pdfResult(doc, `${stem(file)}_cropped.pdf`, file.size);
};

const imagesToPdf: LocalTool = async (files, o) => {
  const out = await PDFDocument.create();
  const sizeKey = String(o.page_size ?? 'a4').toLowerCase();
  for (const f of files) {
    await addImagePage(out, f, sizeKey === 'fit' ? undefined : SIZES[sizeKey] ?? SIZES.a4, num(o.margin, 0, 0, 100) * MM, String(o.orientation ?? 'auto'));
  }
  return pdfResult(out, files.length > 1 ? 'images.pdf' : `${stem(files[0])}.pdf`, total(files));
};

const pageNumbers: LocalTool = async ([file], o) => {
  const doc = await load(file);
  const writer = new TextWriter(doc);
  const size = num(o.font_size, 11, 5, 72);
  const margin = num(o.margin, 10, 0, 100) * MM;
  const start = Math.round(num(o.start, 1));
  const pages = parsePages(o.pages, doc.getPageCount());
  for (const [i, pno] of pages.entries()) {
    const page = doc.getPage(pno);
    const text = fill(String(o.template || '{n}'), i + start, pages.length + start - 1, baseName(file.name));
    const pt = anchor(view(page), String(o.position || 'bottom-center'), await writer.width(text, size), size, margin);
    await writer.draw(page, text, pt.x, pt.y, { size, color: String(o.color || '#000000'), opacity: 1 });
  }
  return pdfResult(doc, `${stem(file)}_numbered.pdf`, file.size);
};

const headerFooter: LocalTool = async ([file], o) => {
  const header = String(o.header ?? ''); const footer = String(o.footer ?? '');
  if (!header.trim() && !footer.trim()) throw new ToolError('Enter a header and/or footer text.');
  const doc = await load(file);
  const writer = new TextWriter(doc);
  const size = num(o.font_size, 10, 5, 72);
  const margin = num(o.margin, 10, 0, 100) * MM;
  const pages = parsePages(o.pages, doc.getPageCount());
  for (const [i, pno] of pages.entries()) {
    const page = doc.getPage(pno);
    for (const [tpl, v] of [[header, 'top'], [footer, 'bottom']] as const) {
      if (!tpl.trim()) continue;
      const text = fill(tpl, i + 1, pages.length, baseName(file.name));
      const pt = anchor(view(page), `${v}-${o.align || 'center'}`, await writer.width(text, size), size, margin);
      await writer.draw(page, text, pt.x, pt.y, { size, color: String(o.color || '#333333'), opacity: 1 });
    }
  }
  return pdfResult(doc, `${stem(file)}_header_footer.pdf`, file.size);
};

const watermark: LocalTool = async (files, o) => {
  const pdfs = files.filter(isPdf); const images = files.filter((f) => !isPdf(f));
  if (pdfs.length !== 1) throw new ToolError('Upload exactly one PDF (plus an optional image to use as watermark).');
  const doc = await load(pdfs[0]);
  const opacity = num(o.opacity, 0.3, 0.02, 1);
  const angle = num(o.rotation, 45, -180, 180);
  const position = String(o.position || 'middle-center');
  const pages = parsePages(o.pages, doc.getPageCount());

  if (images.length) {
    const a = await fileToAsset(images[0]);
    const bytes = Uint8Array.from(atob(a.src.split(',')[1]), (c) => c.charCodeAt(0));
    const img = a.mime === 'image/png' ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
    const scale = num(o.image_scale, 50, 5, 100) / 100;
    for (const pno of pages) {
      const page = doc.getPage(pno); const v = view(page);
      let w = v.w * scale; let h = (w * a.h) / a.w;
      if (h > v.h * scale) { h = v.h * scale; w = (h * a.w) / a.h; }
      const pt = anchor(v, position === 'tiled' ? 'middle-center' : position, w, h, 24);
      const top = position.startsWith('middle') || position === 'tiled' ? (v.h - h) / 2 : pt.y - h;
      page.drawImage(img, { ...v.toUser(pt.x, top + h), width: w, height: h, rotate: degrees(v.rot), opacity });
    }
    return pdfResult(doc, `${stem(pdfs[0])}_watermarked.pdf`, total(files));
  }

  const text = String(o.text ?? '').trim();
  if (!text) throw new ToolError('Enter the watermark text (or add an image).');
  const size = num(o.font_size, 48, 6, 300);
  const color = String(o.color || '#d32f2f');
  const writer = new TextWriter(doc);
  const width = await writer.width(text, size);
  const a = (angle * Math.PI) / 180;
  for (const pno of pages) {
    const page = doc.getPage(pno); const v = view(page);
    const spots: { x: number; y: number }[] = [];
    if (position === 'tiled') {
      for (let y = size; y < v.h + size * 6; y += size * 6) for (let x = -width / 2; x < v.w; x += width + size * 3) spots.push({ x, y });
    } else spots.push(anchor(v, position, width, size, 36));
    for (const s of spots) {
      // Rotate around the middle of the text, like the server does.
      const cx = s.x + width / 2; const cy = s.y - size / 3;
      const dx = -width / 2; const dy = size / 3;
      const x = cx + dx * Math.cos(a) + dy * Math.sin(a);
      const y = cy - dx * Math.sin(a) + dy * Math.cos(a);
      await writer.draw(page, text, x, y, { size, color, opacity, angle });
    }
  }
  return pdfResult(doc, `${stem(pdfs[0])}_watermarked.pdf`, total(files));
};

const metadata: LocalTool = async ([file], o) => {
  const doc = await load(file);
  if (o.mode === 'strip') {
    doc.setTitle(''); doc.setAuthor(''); doc.setSubject(''); doc.setKeywords([]); doc.setCreator(''); doc.setProducer('');
  } else {
    if (o.title !== undefined) doc.setTitle(String(o.title));
    if (o.author !== undefined) doc.setAuthor(String(o.author));
    if (o.subject !== undefined) doc.setSubject(String(o.subject));
    if (o.keywords !== undefined) doc.setKeywords(String(o.keywords).split(',').map((k) => k.trim()).filter(Boolean));
  }
  return pdfResult(doc, `${stem(file)}.pdf`, file.size);
};

const pdfToText: LocalTool = async ([file], o) => {
  const doc = await openPdf(new Uint8Array(await file.arrayBuffer()));
  const parts: string[] = [];
  for (const i of parsePages(o.pages, doc.numPages)) {
    const page = await doc.getPage(i + 1);
    const content = await page.getTextContent();
    let text = '';
    for (const item of content.items) {
      if ('str' in item) text += item.str + (item.hasEOL ? '\n' : '');
    }
    parts.push(`===== Page ${i + 1} =====\n${text}`);
  }
  return { blob: new Blob([parts.join('\n\n')], { type: 'text/plain' }), filename: `${stem(file)}.txt`, originalSize: file.size };
};

const pdfToImage: LocalTool = async ([file], o) => {
  const doc = await openPdf(new Uint8Array(await file.arrayBuffer()));
  const fmt = String(o.format || 'jpg');
  const dpi = num(o.dpi, 150, 36, 300);
  const quality = num(o.quality, 85, 10, 100) / 100;
  const mime = fmt === 'png' ? 'image/png' : fmt === 'webp' ? 'image/webp' : 'image/jpeg';
  const entries = [];
  for (const i of parsePages(o.pages, doc.numPages)) {
    const page = await doc.getPage(i + 1);
    const vp = page.getViewport({ scale: dpi / 72 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    const blob: Blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Rendering failed'))), mime, quality));
    entries.push({ name: `${stem(file)}_page${i + 1}.${fmt}`, data: new Uint8Array(await blob.arrayBuffer()) });
    page.cleanup();
  }
  const r = zipResult(entries, `${stem(file)}_images.zip`, file.size);
  if (entries.length === 1) r.blob = new Blob([entries[0].data], { type: mime });
  return r;
};

export const LOCAL_TOOLS: Record<string, LocalTool> = {
  merge, split, remove_pages: removePages, extract_pages: extractPages, rotate, crop,
  images_to_pdf: imagesToPdf, page_numbers: pageNumbers, header_footer: headerFooter, watermark, metadata,
  pdf_to_text: pdfToText, pdf_to_image: pdfToImage,
};

export const hasLocal = (api?: string) => Boolean(api && LOCAL_TOOLS[api]);

/** Images the phone's browser engine can decode; others (HEIC, AVIF, TIFF…) go to the server. */
const LOCAL_IMAGE = /\.(jpe?g|png|gif|bmp|webp)$/i;

/** Whether this particular request can run offline; if not, it's sent to the server instead. */
export function localSupports(api: string | undefined, files: File[], opts: Opts): boolean {
  if (!hasLocal(api)) return false;
  if (api === 'merge' || api === 'images_to_pdf' || api === 'watermark') {
    if (!files.every((f) => isPdf(f) || LOCAL_IMAGE.test(f.name))) return false;
  }
  if (api === 'split' && (opts.mode === 'size' || opts.mode === 'bookmarks')) return false;
  return true;
}

export async function runLocalTool(api: string, files: File[], opts: Opts): Promise<ToolResult> {
  try {
    return await LOCAL_TOOLS[api](files, opts);
  } catch (e) {
    if (e instanceof ToolError) throw new Error(e.message);
    throw new Error(`Processing failed: ${(e as Error).message}`);
  }
}
