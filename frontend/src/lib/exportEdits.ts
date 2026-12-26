import { BlendMode, degrees, LineCapStyle, PDFDocument, rgb, StandardFonts, type PDFFont, type PDFImage } from 'pdf-lib';
import type { PageViewport } from './pdfjs';
import { isComplex, needsUnicode, rasterLine, UnicodeFonts } from './unicodeText';

export type ElType = 'text' | 'image' | 'whiteout' | 'highlight' | 'rect' | 'ellipse' | 'draw';
export type FontKey = 'helv' | 'times' | 'courier';

/** An overlay object. Coordinates are in display units of the page at zoom 1 (top-left origin). */
export interface El {
  id: string;
  page: number;
  type: ElType;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  opacity: number;
  strokeWidth: number;
  filled?: boolean;
  text?: string;
  fontSize?: number;
  font?: FontKey;
  bold?: boolean;
  src?: string;
  mime?: 'image/png' | 'image/jpeg';
  points?: [number, number][];
}

export const FONT_CSS: Record<FontKey, string> = {
  helv: '"Docsmith Script", Helvetica, Arial, sans-serif',
  times: '"Docsmith Script", "Times New Roman", Times, serif',
  courier: '"Docsmith Script", "Courier New", Courier, monospace',
};
/** Distance from the top of a line box (line-height 1.2) to the baseline, as a fraction of the font size. */
const BASELINE: Record<FontKey, number> = { helv: 0.947, times: 0.937, courier: 0.866 };
export const LINE_HEIGHT = 1.2;

const STD: Record<FontKey, [StandardFonts, StandardFonts]> = {
  helv: [StandardFonts.Helvetica, StandardFonts.HelveticaBold],
  times: [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold],
  courier: [StandardFonts.Courier, StandardFonts.CourierBold],
};

function hexColor(hex: string) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

function dataUrlBytes(url: string) {
  const b64 = url.slice(url.indexOf(',') + 1);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}


export async function exportEdits(original: Uint8Array, elements: El[], viewports: PageViewport[]): Promise<Uint8Array> {
  let pdf: PDFDocument;
  try {
    pdf = await PDFDocument.load(original, { updateMetadata: false });
  } catch (e) {
    if (String(e).includes('encrypted')) throw new Error('This PDF is encrypted. Unlock it first with the “Unlock PDF” tool.');
    throw e;
  }
  const pages = pdf.getPages();
  const fonts = new Map<string, PDFFont>();
  const images = new Map<string, PDFImage>();
  const unicode = new UnicodeFonts(pdf);

  const font = async (key: FontKey, bold: boolean) => {
    const name = STD[key][bold ? 1 : 0];
    if (!fonts.has(name)) fonts.set(name, await pdf.embedFont(name));
    return fonts.get(name)!;
  };
  const image = async (src: string, mime: string) => {
    if (!images.has(src)) {
      const bytes = dataUrlBytes(src);
      images.set(src, mime === 'image/png' ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes));
    }
    return images.get(src)!;
  };

  for (const el of elements) {
    const page = pages[el.page];
    const vp = viewports[el.page];
    if (!page || !vp) continue;
    const rot = degrees(vp.rotation % 360);
    const pt = (x: number, y: number) => {
      const [px, py] = vp.convertToPdfPoint(x, y) as [number, number];
      return { x: px, y: py };
    };
    const box = () => {
      const a = pt(el.x, el.y);
      const b = pt(el.x + el.w, el.y + el.h);
      return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) };
    };
    const color = hexColor(el.color);

    switch (el.type) {
      case 'whiteout':
        page.drawRectangle({ ...box(), color, opacity: el.opacity });
        break;
      case 'highlight':
        page.drawRectangle({ ...box(), color, opacity: el.opacity, blendMode: BlendMode.Multiply });
        break;
      case 'rect':
        page.drawRectangle({
          ...box(),
          borderColor: color, borderWidth: el.strokeWidth, borderOpacity: el.opacity,
          ...(el.filled ? { color, opacity: el.opacity } : {}),
        });
        break;
      case 'ellipse': {
        const b = box();
        page.drawEllipse({
          x: b.x + b.width / 2, y: b.y + b.height / 2, xScale: b.width / 2, yScale: b.height / 2,
          borderColor: color, borderWidth: el.strokeWidth, borderOpacity: el.opacity,
          ...(el.filled ? { color, opacity: el.opacity } : {}),
        });
        break;
      }
      case 'draw': {
        const pts = el.points ?? [];
        for (let i = 1; i < pts.length; i++) {
          page.drawLine({
            start: pt(...pts[i - 1]), end: pt(...pts[i]),
            thickness: el.strokeWidth, color, opacity: el.opacity, lineCap: LineCapStyle.Round,
          });
        }
        if (pts.length === 1) page.drawCircle({ ...pt(...pts[0]), size: el.strokeWidth / 2, color, opacity: el.opacity });
        break;
      }
      case 'image': {
        if (!el.src) break;
        const img = await image(el.src, el.mime ?? 'image/png');
        page.drawImage(img, { ...pt(el.x, el.y + el.h), width: el.w, height: el.h, rotate: rot, opacity: el.opacity });
        break;
      }
      case 'text': {
        const key = el.font ?? 'helv';
        const size = el.fontSize ?? 14;
        const f = await font(key, Boolean(el.bold));
        const lines = (el.text ?? '').replace(/\r/g, '').split('\n');
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          if (!line) continue;
          const origin = pt(el.x, el.y + i * size * LINE_HEIGHT + size * BASELINE[key]);
          if (isComplex(line)) {
            // Bengali / Hindi / Arabic: the browser shapes the text perfectly; embed it as a sharp image…
            const r = await rasterLine(line, size, Boolean(el.bold), el.color);
            const img = await pdf.embedPng(r.png);
            const top = el.y + i * size * LINE_HEIGHT + size * BASELINE[key] - r.ascent;
            page.drawImage(img, { ...pt(el.x, top + r.height), width: r.width, height: r.height, rotate: rot, opacity: el.opacity });
            // …plus invisible real text underneath so the PDF stays searchable and copyable.
            await unicode.drawLine(page, line, { ...origin, size, bold: Boolean(el.bold), color, opacity: 0, rotate: vp.rotation % 360 });
          } else if (needsUnicode(line, f)) {
            // Cyrillic, Greek, accented Latin…: real vector text with an embedded Noto font.
            await unicode.drawLine(page, line, { ...origin, size, bold: Boolean(el.bold), color, opacity: el.opacity, rotate: vp.rotation % 360 });
          } else {
            page.drawText(line, { ...origin, size, font: f, color, opacity: el.opacity, rotate: rot });
          }
        }
        break;
      }
    }
  }
  return pdf.save();
}
