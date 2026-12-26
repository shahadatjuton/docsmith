/**
 * Draw text in any supported script with pdf-lib.
 * Latin text that fits the standard PDF fonts is drawn with them (tiny files). Anything else is split into
 * script runs and drawn with embedded Noto fonts; fontkit shapes Bengali / Devanagari conjuncts and Arabic joining.
 */
// @pdf-lib/fontkit is compiled with Babel's async transform and expects this global helper.
import 'regenerator-runtime/runtime';
import fontkit from '@pdf-lib/fontkit';
import { degrees, type Color, type PDFDocument, type PDFFont, type PDFPage } from 'pdf-lib';

type Script = 'latin' | 'bengali' | 'devanagari' | 'arabic';

const FILES: Record<Script, [string, string]> = {
  latin: ['NotoSans-Regular.ttf', 'NotoSans-Bold.ttf'],
  bengali: ['NotoSansBengali-Regular.ttf', 'NotoSansBengali-Bold.ttf'],
  devanagari: ['NotoSansDevanagari-Regular.ttf', 'NotoSansDevanagari-Bold.ttf'],
  arabic: ['NotoSansArabic-Regular.ttf', 'NotoSansArabic-Bold.ttf'],
};

const fileCache = new Map<string, Promise<ArrayBuffer>>();
function fetchFont(file: string) {
  if (!fileCache.has(file)) {
    const url = `${import.meta.env.BASE_URL}fonts/${file}`;
    fileCache.set(file, fetch(url).then((r) => {
      if (!r.ok) throw new Error(`Font ${file} could not be loaded.`);
      return r.arrayBuffer();
    }));
  }
  return fileCache.get(file)!;
}

function scriptOf(cp: number): Script | null {
  if (cp >= 0x0980 && cp <= 0x09ff) return 'bengali';
  if (cp === 0x0964 || cp === 0x0965) return null; // dandas are shared by Indic scripts
  if ((cp >= 0x0900 && cp <= 0x097f) || (cp >= 0xa8e0 && cp <= 0xa8ff)) return 'devanagari';
  if ((cp >= 0x0600 && cp <= 0x06ff) || (cp >= 0x0750 && cp <= 0x077f) || (cp >= 0x08a0 && cp <= 0x08ff) ||
      (cp >= 0xfb50 && cp <= 0xfdff) || (cp >= 0xfe70 && cp <= 0xfeff)) return 'arabic';
  // Neutral characters join the surrounding run: spaces, digits, punctuation, joiners.
  if (cp === 0x200c || cp === 0x200d || cp < 0x41 || (cp >= 0x5b && cp <= 0x60) || (cp >= 0x7b && cp <= 0xbf) ||
      (cp >= 0x2000 && cp <= 0x206f)) return null;
  return 'latin';
}

export function splitRuns(text: string): { script: Script; text: string }[] {
  const runs: { script: Script; text: string }[] = [];
  let pendingNeutral = '';
  for (const ch of text) {
    const s = scriptOf(ch.codePointAt(0)!);
    if (s === null) {
      if (runs.length) runs[runs.length - 1].text += ch; else pendingNeutral += ch;
      continue;
    }
    const last = runs[runs.length - 1];
    if (last && last.script === s) last.text += ch;
    else runs.push({ script: s, text: (runs.length ? '' : pendingNeutral) + ch });
    if (runs.length === 1) pendingNeutral = '';
  }
  if (!runs.length && pendingNeutral) runs.push({ script: 'latin', text: pendingNeutral });
  // Trailing neutrals of an Arabic run (e.g. a space before Latin) belong between runs: keep them on the Latin side.
  return runs;
}

/** True when the text can't be written with the standard (WinAnsi) PDF fonts. */
export function needsUnicode(text: string, standard: PDFFont) {
  try { standard.encodeText(text); return false; } catch { return true; }
}

export class UnicodeFonts {
  private cache = new Map<string, Promise<PDFFont>>();
  private registered = false;
  constructor(private pdf: PDFDocument) {}

  font(script: Script, bold: boolean): Promise<PDFFont> {
    const file = FILES[script][bold ? 1 : 0];
    if (!this.cache.has(file)) {
      if (!this.registered) { this.pdf.registerFontkit(fontkit); this.registered = true; }
      // Subset: only the glyphs actually used are embedded (keeps files small).
      this.cache.set(file, fetchFont(file).then((bytes) => this.pdf.embedFont(bytes, { subset: true })));
    }
    return this.cache.get(file)!;
  }

  async width(text: string, size: number, bold: boolean) {
    let w = 0;
    for (const r of splitRuns(text)) w += (await this.font(r.script, bold)).widthOfTextAtSize(r.text, size);
    return w;
  }

  /** Draw one line starting at the baseline origin (x, y), along a baseline rotated by `rotate` degrees. */
  async drawLine(page: PDFPage, text: string, o: { x: number; y: number; size: number; bold: boolean; color: Color; opacity: number; rotate: number }) {
    let runs = splitRuns(text);
    const firstStrong = runs[0]?.script;
    if (firstStrong === 'arabic') runs = [...runs].reverse(); // right-to-left paragraph: visual run order
    const rad = (o.rotate * Math.PI) / 180;
    let { x, y } = o;
    for (const r of runs) {
      const font = await this.font(r.script, o.bold);
      page.drawText(r.text, { x, y, size: o.size, font, color: o.color, opacity: o.opacity, rotate: degrees(o.rotate) });
      const w = font.widthOfTextAtSize(r.text, o.size);
      x += w * Math.cos(rad);
      y += w * Math.sin(rad);
    }
  }
}

// ------------------------------------------------------------------ complex scripts (browser shaping)

/** Scripts whose shaping (reordering, conjuncts, joining) needs a full shaping engine. */
export function isComplex(text: string) {
  return splitRuns(text).some((r) => r.script !== 'latin');
}

const CANVAS_FONT = '"Docsmith Script", Helvetica, Arial, sans-serif';
const RASTER_SCALE = 5; // pixels per PDF point (~360 dpi): sharp on screen and in print

export interface RasterLine { png: Uint8Array; width: number; height: number; ascent: number }

/**
 * Shape and render one line with the browser's text engine (correct Bengali / Devanagari / Arabic),
 * returning a transparent PNG and its size in PDF points.
 */
export async function rasterLine(text: string, size: number, bold: boolean, color: string): Promise<RasterLine> {
  const font = `${bold ? 700 : 400} ${size * RASTER_SCALE}px ${CANVAS_FONT}`;
  await document.fonts.load(font, text).catch(() => undefined);
  const measure = document.createElement('canvas').getContext('2d')!;
  measure.font = font;
  const rtl = splitRuns(text)[0]?.script === 'arabic';
  measure.direction = rtl ? 'rtl' : 'ltr';
  const m = measure.measureText(text);
  const ascent = Math.ceil(Math.max(m.actualBoundingBoxAscent, m.fontBoundingBoxAscent ?? 0, size * RASTER_SCALE * 0.9));
  const descent = Math.ceil(Math.max(m.actualBoundingBoxDescent, m.fontBoundingBoxDescent ?? 0, size * RASTER_SCALE * 0.3));
  const pad = Math.ceil(size * RASTER_SCALE * 0.05);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(m.width) + pad * 2);
  canvas.height = ascent + descent;
  const ctx = canvas.getContext('2d')!;
  ctx.font = font;
  ctx.direction = rtl ? 'rtl' : 'ltr';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = color;
  ctx.fillText(text, pad, ascent);
  const blob: Blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Could not render text.'))), 'image/png'));
  return {
    png: new Uint8Array(await blob.arrayBuffer()),
    width: canvas.width / RASTER_SCALE,
    height: canvas.height / RASTER_SCALE,
    ascent: ascent / RASTER_SCALE,
  };
}
