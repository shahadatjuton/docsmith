import type { LucideIcon } from 'lucide-react';
import {
  BookOpen, Combine, Scissors, FileMinus, FileOutput, RotateCw, Minimize2, Wrench, Crop, Images,
  FileText, Sheet, Presentation, FileImage, FileType, Code, Archive, FileInput, ScanText, Stamp,
  ListOrdered, PanelTop, EyeOff, Layers, Info, Contrast, Lock, Unlock, PenLine, Signature, LayoutGrid,
  Image, ImageMinus, Scaling, FileDiff, Grid3x3, Eraser, ShieldCheck, BookText, FileCode2, Maximize2, MessageSquareOff,
  ScanLine, WandSparkles, TextSelect, FileKey, FileCheck2, Bookmark, BookCopy, Droplets,
  MessagesSquare, NotebookText, Languages, FileDown, Workflow,
} from 'lucide-react';

export type Category = 'View & edit' | 'AI assistant' | 'Organize' | 'Optimize' | 'Convert from PDF' | 'Convert to PDF' | 'Edit content' | 'Security' | 'Image tools';

export const CATEGORIES: Category[] = [
  'View & edit', 'AI assistant', 'Organize', 'Optimize', 'Convert from PDF', 'Convert to PDF', 'Edit content', 'Security', 'Image tools',
];

type Values = Record<string, string | boolean>;

export interface Option {
  name: string;
  label: string;
  type: 'select' | 'text' | 'password' | 'number' | 'checkbox' | 'color' | 'textarea' | 'range';
  default?: string | boolean;
  options?: { value: string; label: string }[];
  placeholder?: string;
  help?: string;
  min?: number;
  max?: number;
  step?: number;
  required?: boolean;
  showIf?: (v: Values) => boolean;
}

export interface ToolDef {
  id: string; // URL slug
  title: string;
  description: string;
  category: Category;
  icon: LucideIcon;
  color: string;
  /** Server tool name; absent for tools that run fully in the browser. */
  api?: string;
  /** Route for browser-based tools. */
  route?: string;
  accept: string; // for <input accept>
  multiple?: boolean;
  minFiles?: number;
  reorder?: boolean;
  options?: Option[];
  defaults?: Record<string, string>; // fixed options sent to the API
  needs?: 'office' | 'ghostscript' | 'ocr' | 'ai';
  /** Offer a "Take photo" button (phone camera) next to the file picker. */
  camera?: boolean;
  actionLabel: string;
}

const PDF = '.pdf,application/pdf';
const IMG = '.jpg,.jpeg,.jfif,.png,.bmp,.gif,.tif,.tiff,.webp,.avif,.heic,.heif';
const IMG_ANY = `${IMG},.ico,image/*`;
const OFFICE = '.doc,.docx,.odt,.rtf,.txt,.xls,.xlsx,.ods,.csv,.ppt,.pptx,.odp,.html,.htm';
const EBOOK = '.epub,.mobi,.fb2,.xps,.oxps,.cbz,.svg';

const imageFormats = [
  { value: 'jpg', label: 'JPG' }, { value: 'png', label: 'PNG' }, { value: 'webp', label: 'WebP' }, { value: 'avif', label: 'AVIF (smallest)' },
  { value: 'heic', label: 'HEIC' }, { value: 'gif', label: 'GIF' }, { value: 'bmp', label: 'BMP' }, { value: 'tiff', label: 'TIFF' },
  { value: 'ico', label: 'ICO (icon)' }, { value: 'pdf', label: 'PDF' },
];
const AI_LANGS = [
  { value: 'en', label: 'English' }, { value: 'bn', label: 'Bengali (বাংলা)' }, { value: 'hi', label: 'Hindi' }, { value: 'ar', label: 'Arabic' },
  { value: 'ur', label: 'Urdu' }, { value: 'es', label: 'Spanish' }, { value: 'fr', label: 'French' }, { value: 'de', label: 'German' },
  { value: 'pt', label: 'Portuguese' }, { value: 'it', label: 'Italian' }, { value: 'nl', label: 'Dutch' }, { value: 'ru', label: 'Russian' },
  { value: 'tr', label: 'Turkish' }, { value: 'id', label: 'Indonesian' }, { value: 'ms', label: 'Malay' }, { value: 'el', label: 'Greek' },
  { value: 'pl', label: 'Polish' }, { value: 'uk', label: 'Ukrainian' },
];
const OCR_LANGS = [
        { value: 'eng', label: 'English' }, { value: 'ben', label: 'Bengali' }, { value: 'hin', label: 'Hindi' }, { value: 'ara', label: 'Arabic' },
        { value: 'spa', label: 'Spanish' }, { value: 'fra', label: 'French' }, { value: 'deu', label: 'German' }, { value: 'eng+ben', label: 'English + Bengali' }];
const lossyFmt = (f: unknown) => ['jpg', 'webp', 'avif', 'heic', 'pdf'].includes(String(f));

const pagesOpt = (label = 'Pages', help = 'Leave empty for all pages. Example: 1-3,5,8-'): Option => ({
  name: 'pages', label, type: 'text', placeholder: 'All pages', help,
});

const positions = [
  { value: 'top-left', label: 'Top left' }, { value: 'top-center', label: 'Top center' }, { value: 'top-right', label: 'Top right' },
  { value: 'middle-center', label: 'Center' },
  { value: 'bottom-left', label: 'Bottom left' }, { value: 'bottom-center', label: 'Bottom center' }, { value: 'bottom-right', label: 'Bottom right' },
];

const officeTool = (id: string, title: string, accept: string, color: string, icon: LucideIcon, what: string): ToolDef => ({
  id, title, category: 'Convert to PDF', icon, color, api: 'office_to_pdf', accept, multiple: true, needs: 'office',
  description: `Convert ${what} to PDF with layout and formatting preserved.`,
  actionLabel: 'Convert to PDF',
  options: [{ name: 'merge', label: 'Combine all results into one PDF', type: 'checkbox', default: false }],
});

export const TOOLS: ToolDef[] = [
  // ---------------------------------------------------------------- View & edit (in browser)
  { id: 'view', title: 'Read PDF', description: 'Open and read PDFs with search, zoom, thumbnails and printing.', category: 'View & edit', icon: BookOpen, color: '#2563eb', route: '/view', accept: PDF, actionLabel: 'Open' },
  { id: 'edit', title: 'Edit PDF', description: 'Add text, images, shapes, highlights and drawings. White-out existing content.', category: 'View & edit', icon: PenLine, color: '#7c3aed', route: '/edit', accept: PDF, actionLabel: 'Edit' },
  { id: 'sign', title: 'Sign PDF', description: 'Draw, type or upload your signature and place it on any page.', category: 'View & edit', icon: Signature, color: '#0891b2', route: '/sign', accept: PDF, actionLabel: 'Sign' },
  { id: 'organize', title: 'Organize pages', description: 'Reorder, rotate, delete, duplicate and insert pages visually. Combine several PDFs.', category: 'Organize', icon: LayoutGrid, color: '#ea580c', route: '/organize', accept: PDF, multiple: true, actionLabel: 'Organize' },

  // ---------------------------------------------------------------- AI assistant (Claude; needs an API key on the server)
  { id: 'chat-pdf', title: 'Chat with PDF', description: 'Ask questions about a document and get answers that point to the exact pages.', category: 'AI assistant', icon: MessagesSquare, color: '#0f766e', route: '/chat', accept: PDF, needs: 'ai', actionLabel: 'Start chatting' },
  { id: 'summarize-pdf', title: 'Summarize PDF', description: 'Get the key points of a long document in seconds: brief, detailed, bullets or action items.', category: 'AI assistant', icon: NotebookText, color: '#0f766e', api: 'ai_summarize', accept: PDF, needs: 'ai', actionLabel: 'Summarize',
    options: [
      { name: 'style', label: 'Summary type', type: 'select', default: 'brief', options: [
        { value: 'brief', label: 'Brief overview' }, { value: 'detailed', label: 'Detailed, section by section' },
        { value: 'bullets', label: 'Key points as bullets' }, { value: 'actions', label: 'Action items, deadlines and amounts' }] },
      { name: 'language', label: 'Write the summary in', type: 'select', default: '', options: [{ value: '', label: 'The document’s language' }, ...AI_LANGS] },
      { name: 'output', label: 'Save as', type: 'select', default: 'md', options: [{ value: 'md', label: 'Text (shown on screen, .md)' }, { value: 'pdf', label: 'PDF' }] },
    ] },
  { id: 'translate-pdf', title: 'Translate PDF', description: 'Translate a document into another language, keeping its headings, lists and tables.', category: 'AI assistant', icon: Languages, color: '#0f766e', api: 'ai_translate', accept: PDF, needs: 'ai', actionLabel: 'Translate',
    options: [
      { name: 'language', label: 'Translate into', type: 'select', default: 'en', options: AI_LANGS },
      { name: 'output', label: 'Save as', type: 'select', default: 'pdf', options: [{ value: 'pdf', label: 'PDF' }, { value: 'md', label: 'Text (.md)' }] },
    ] },

  // ---------------------------------------------------------------- Organize
  { id: 'merge', title: 'Merge PDF', description: 'Combine many PDFs, images and Word/Excel/PowerPoint files into one PDF in the order you want.', category: 'Organize', icon: Combine, color: '#e5322d', api: 'merge', accept: `${PDF},${IMG},${OFFICE}`, multiple: true, minFiles: 2, reorder: true, actionLabel: 'Merge files',
    options: [
      { name: 'order', label: 'Order', type: 'select', default: 'upload', options: [
        { value: 'upload', label: 'As arranged in the list' }, { value: 'name', label: 'By file name (1, 2, 10…)' },
        { value: 'interleave', label: 'Alternate pages (mix files page by page)' }] },
      { name: 'reverse_last', label: 'Reverse the last file (for back sides scanned in reverse)', type: 'checkbox', default: false, showIf: (v) => v.order === 'interleave' },
      { name: 'bookmarks', label: 'Add a bookmark for each file', type: 'checkbox', default: true, showIf: (v) => v.order !== 'interleave' },
      { name: 'blank_between', label: 'Insert a blank page between files', type: 'checkbox', default: false, showIf: (v) => v.order !== 'interleave' },
    ] },
  { id: 'split', title: 'Split PDF', description: 'Split a PDF by page ranges, every N pages, file size or chapters.', category: 'Organize', icon: Scissors, color: '#e5322d', api: 'split', accept: PDF, actionLabel: 'Split PDF',
    options: [
      { name: 'mode', label: 'Split mode', type: 'select', default: 'ranges', options: [
        { value: 'ranges', label: 'Custom ranges' }, { value: 'every', label: 'Every N pages' }, { value: 'all', label: 'Every page into its own file' },
        { value: 'size', label: 'By file size (e.g. max 5 MB each)' }, { value: 'bookmarks', label: 'At each chapter (top-level bookmark)' }] },
      { name: 'max_mb', label: 'Maximum size per file (MB)', type: 'number', default: '5', min: 0.1, step: 0.1, showIf: (v) => v.mode === 'size' },
      { name: 'ranges', label: 'Ranges', type: 'text', placeholder: '1-3, 4-6, 7', help: 'Each range becomes a separate PDF.', required: true, showIf: (v) => v.mode === 'ranges' },
      { name: 'every', label: 'Pages per file', type: 'number', default: '1', min: 1, showIf: (v) => v.mode === 'every' },
      { name: 'merge_output', label: 'Merge the selected ranges into a single PDF', type: 'checkbox', default: false, showIf: (v) => v.mode === 'ranges' },
    ] },
  { id: 'remove-pages', title: 'Remove pages', description: 'Delete the pages you don’t need from a PDF.', category: 'Organize', icon: FileMinus, color: '#e5322d', api: 'remove_pages', accept: PDF, actionLabel: 'Remove pages',
    options: [{ ...pagesOpt('Pages to remove', 'Example: 2, 5-7'), required: true, placeholder: '2, 5-7' }] },
  { id: 'extract-pages', title: 'Extract pages', description: 'Create a new PDF from selected pages, in any order.', category: 'Organize', icon: FileOutput, color: '#e5322d', api: 'extract_pages', accept: PDF, actionLabel: 'Extract pages',
    options: [{ ...pagesOpt('Pages to keep', 'Order matters: "5,1-3" puts page 5 first.'), required: true, placeholder: '1-3, 5' }] },
  { id: 'rotate', title: 'Rotate PDF', description: 'Rotate all or selected pages of one or more PDFs.', category: 'Organize', icon: RotateCw, color: '#e5322d', api: 'rotate', accept: PDF, multiple: true, actionLabel: 'Rotate',
    options: [
      { name: 'angle', label: 'Rotation', type: 'select', default: '90', options: [
        { value: '90', label: '90° clockwise' }, { value: '180', label: '180°' }, { value: '270', label: '90° counter-clockwise' }] },
      pagesOpt(),
    ] },

  { id: 'remove-blank-pages', title: 'Remove blank pages', description: 'Find and delete empty pages automatically — great for scanned documents.', category: 'Organize', icon: Eraser, color: '#e5322d', api: 'remove_blank', accept: PDF, actionLabel: 'Remove blank pages',
    options: [{ name: 'sensitivity', label: 'Sensitivity', type: 'select', default: 'normal', options: [
      { value: 'strict', label: 'Only completely empty pages' }, { value: 'normal', label: 'Normal (ignores specks)' }, { value: 'loose', label: 'Also nearly blank pages (scan noise)' }] }] },
  { id: 'n-up', title: 'Pages per sheet (N-up)', description: 'Put 2, 4, 6, 9 or 16 pages on each sheet to save paper when printing.', category: 'Organize', icon: Grid3x3, color: '#e5322d', api: 'nup', accept: PDF, actionLabel: 'Create N-up PDF',
    options: [
      { name: 'per_sheet', label: 'Pages per sheet', type: 'select', default: '4', options: ['2', '4', '6', '8', '9', '16'].map((n) => ({ value: n, label: n })) },
      { name: 'sheet', label: 'Sheet size', type: 'select', default: 'a4', options: [
        { value: 'a4', label: 'A4' }, { value: 'letter', label: 'US Letter' }, { value: 'a3', label: 'A3' }, { value: 'same', label: 'Same as original' }] },
      { name: 'orientation', label: 'Orientation', type: 'select', default: 'auto', options: [
        { value: 'auto', label: 'Automatic' }, { value: 'portrait', label: 'Portrait' }, { value: 'landscape', label: 'Landscape' }] },
      { name: 'order', label: 'Page order', type: 'select', default: 'rows', options: [
        { value: 'rows', label: 'Left to right, then down' }, { value: 'columns', label: 'Top to bottom, then right' }] },
      { name: 'margin', label: 'Margin (mm)', type: 'number', default: '5', min: 0, max: 30 },
      { name: 'borders', label: 'Draw a border around each page', type: 'checkbox', default: false },
    ] },
  { id: 'booklet', title: 'Make a booklet', description: 'Arrange pages so the printout folds into a booklet that reads in order. Print double-sided, fold, staple.', category: 'Organize', icon: BookCopy, color: '#e5322d', api: 'booklet', accept: PDF, actionLabel: 'Create booklet',
    options: [
      { name: 'sheet', label: 'Paper size', type: 'select', default: 'a4', options: [
        { value: 'a4', label: 'A4 (folds to A5)' }, { value: 'letter', label: 'US Letter (folds to half letter)' }, { value: 'a3', label: 'A3 (folds to A4)' }, { value: 'double', label: 'Twice the original page' }] },
      { name: 'fold_line', label: 'Mark the fold line', type: 'checkbox', default: false },
    ] },
  { id: 'workflows', title: 'Workflows', description: 'Chain tools and run them on many files at once, e.g. compress → page numbers → password. Save your recipes.', category: 'Organize', icon: Workflow, color: '#e5322d', route: '/workflows', accept: PDF, multiple: true, actionLabel: 'Open' },
  { id: 'compare', title: 'Compare PDF', description: 'See the differences between two versions side by side: removed text in red, added text in green.', category: 'Organize', icon: FileDiff, color: '#e5322d', api: 'compare', accept: PDF, multiple: true, minFiles: 2, reorder: true, actionLabel: 'Compare',
    options: [] },

  // ---------------------------------------------------------------- Optimize
  { id: 'compress', title: 'Compress PDF', description: 'Reduce file size while keeping the best possible quality.', category: 'Optimize', icon: Minimize2, color: '#16a34a', api: 'compress', accept: PDF, multiple: true, actionLabel: 'Compress',
    options: [
      { name: 'level', label: 'Compression level', type: 'select', default: 'medium', options: [
        { value: 'low', label: 'Low — best quality' }, { value: 'medium', label: 'Recommended — good quality, smaller' }, { value: 'high', label: 'Extreme — smallest file, lower quality' },
        { value: 'target', label: 'Target size — get under a size limit (e.g. for email or upload forms)' }] },
      { name: 'target_mb', label: 'Target size (MB)', type: 'number', default: '2', min: 0.05, step: 0.1, showIf: (v) => v.level === 'target', help: 'Keeps the best quality that fits under this size.' },
      { name: 'grayscale', label: 'Convert to grayscale (saves more space)', type: 'checkbox', default: false },
    ] },
  { id: 'repair', title: 'Repair PDF', description: 'Try to recover data from a damaged or corrupt PDF.', category: 'Optimize', icon: Wrench, color: '#16a34a', api: 'repair', accept: PDF, actionLabel: 'Repair' },
  { id: 'grayscale', title: 'Grayscale PDF', description: 'Convert all colors in a PDF to black & white for printing.', category: 'Optimize', icon: Contrast, color: '#16a34a', api: 'grayscale', accept: PDF, actionLabel: 'Convert to grayscale' },
  { id: 'crop', title: 'Crop PDF', description: 'Trim the margins of PDF pages.', category: 'Optimize', icon: Crop, color: '#16a34a', api: 'crop', accept: PDF, actionLabel: 'Crop',
    options: [
      { name: 'top', label: 'Top (mm)', type: 'number', default: '10', min: 0 },
      { name: 'bottom', label: 'Bottom (mm)', type: 'number', default: '10', min: 0 },
      { name: 'left', label: 'Left (mm)', type: 'number', default: '10', min: 0 },
      { name: 'right', label: 'Right (mm)', type: 'number', default: '10', min: 0 },
      pagesOpt(),
    ] },

  { id: 'clean-scan', title: 'Clean up scans', description: 'Straighten tilted pages, even out shadows and make grey paper white in scanned PDFs.', category: 'Optimize', icon: WandSparkles, color: '#16a34a', api: 'clean_scan', accept: PDF, actionLabel: 'Clean up',
    options: [
      { name: 'filter', label: 'Look', type: 'select', default: 'auto', options: [
        { value: 'auto', label: 'Clean colour (recommended)' }, { value: 'gray', label: 'Clean greyscale' }, { value: 'bw', label: 'Black & white (smallest file)' }] },
      { name: 'deskew', label: 'Straighten tilted pages', type: 'checkbox', default: true },
      { name: 'dpi', label: 'Quality', type: 'select', default: '200', options: [
        { value: '150', label: 'Standard (150 DPI)' }, { value: '200', label: 'High (200 DPI)' }, { value: '300', label: 'Very high (300 DPI)' }] },
    ] },
  { id: 'resize-pages', title: 'Resize pages', description: 'Change the page size to A4, Letter, A3 and more. Content is scaled to fit.', category: 'Optimize', icon: Maximize2, color: '#16a34a', api: 'page_size', accept: PDF, actionLabel: 'Resize pages',
    options: [
      { name: 'size', label: 'New page size', type: 'select', default: 'a4', options: [
        { value: 'a4', label: 'A4' }, { value: 'letter', label: 'US Letter' }, { value: 'legal', label: 'US Legal' }, { value: 'a3', label: 'A3' }, { value: 'a5', label: 'A5' }, { value: 'tabloid', label: 'Tabloid' }] },
      { name: 'orientation', label: 'Orientation', type: 'select', default: 'auto', options: [
        { value: 'auto', label: 'Same as each page' }, { value: 'portrait', label: 'Portrait' }, { value: 'landscape', label: 'Landscape' }] },
      { name: 'margin', label: 'Margin (mm)', type: 'number', default: '0', min: 0, max: 50 },
      pagesOpt(),
    ] },

  // ---------------------------------------------------------------- Convert from PDF
  { id: 'pdf-to-word', title: 'PDF to Word', description: 'Convert PDF to an editable Word document (DOCX).', category: 'Convert from PDF', icon: FileText, color: '#2b579a', api: 'pdf_to_word', accept: PDF, actionLabel: 'Convert to Word' },
  { id: 'pdf-to-excel', title: 'PDF to Excel', description: 'Pull tables out of PDFs into Excel spreadsheets (XLSX).', category: 'Convert from PDF', icon: Sheet, color: '#217346', api: 'pdf_to_excel', accept: PDF, actionLabel: 'Convert to Excel',
    options: [
      { name: 'mode', label: 'Detection', type: 'select', default: 'tables', options: [
        { value: 'tables', label: 'Detect tables (falls back to text)' }, { value: 'text', label: 'Text lines split into columns' }] },
      { name: 'format', label: 'File type', type: 'select', default: 'xlsx', options: [
        { value: 'xlsx', label: 'Excel (XLSX)' }, { value: 'csv', label: 'CSV (one file per table)' }] },
      { name: 'layout', label: 'Sheets', type: 'select', default: 'per_table', options: [
        { value: 'per_table', label: 'One sheet per page/table' }, { value: 'single', label: 'Everything on one sheet' }] },
      pagesOpt(),
    ] },
  { id: 'pdf-to-powerpoint', title: 'PDF to PowerPoint', description: 'Turn each PDF page into a PowerPoint slide (PPTX).', category: 'Convert from PDF', icon: Presentation, color: '#d24726', api: 'pdf_to_powerpoint', accept: PDF, actionLabel: 'Convert to PowerPoint',
    options: [{ name: 'dpi', label: 'Quality', type: 'select', default: '150', options: [
      { value: '96', label: 'Standard' }, { value: '150', label: 'High' }, { value: '220', label: 'Very high (bigger file)' }] }] },
  { id: 'pdf-to-jpg', title: 'PDF to JPG', description: 'Convert each page into a JPG image, or choose PNG / WebP.', category: 'Convert from PDF', icon: FileImage, color: '#ca8a04', api: 'pdf_to_image', accept: PDF, actionLabel: 'Convert to images',
    options: [
      { name: 'format', label: 'Image format', type: 'select', default: 'jpg', options: [
        { value: 'jpg', label: 'JPG' }, { value: 'png', label: 'PNG' }, { value: 'webp', label: 'WebP' }] },
      { name: 'dpi', label: 'Resolution', type: 'select', default: '150', options: [
        { value: '72', label: 'Low (72 DPI)' }, { value: '150', label: 'Medium (150 DPI)' }, { value: '300', label: 'High (300 DPI)' }] },
      { name: 'quality', label: 'Quality', type: 'range', default: '85', min: 10, max: 100, showIf: (v) => v.format !== 'png' },
      pagesOpt(),
    ] },
  { id: 'extract-images', title: 'Extract images', description: 'Save all embedded images from a PDF in their original quality.', category: 'Convert from PDF', icon: Images, color: '#ca8a04', api: 'extract_images', accept: PDF, actionLabel: 'Extract images',
    options: [{ name: 'min_size', label: 'Ignore images smaller than (px)', type: 'number', default: '50', min: 0 }] },
  { id: 'pdf-to-text', title: 'PDF to Text', description: 'Extract all text from a PDF into a plain TXT file.', category: 'Convert from PDF', icon: FileType, color: '#475569', api: 'pdf_to_text', accept: PDF, actionLabel: 'Extract text', options: [pagesOpt()] },
  { id: 'pdf-to-html', title: 'PDF to HTML', description: 'Convert a PDF into a web page.', category: 'Convert from PDF', icon: Code, color: '#475569', api: 'pdf_to_html', accept: PDF, actionLabel: 'Convert to HTML' },
  { id: 'pdf-to-pdfa', title: 'PDF to PDF/A', description: 'Convert to PDF/A for long-term archiving.', category: 'Convert from PDF', icon: Archive, color: '#475569', api: 'pdf_to_pdfa', accept: PDF, needs: 'ghostscript', actionLabel: 'Convert to PDF/A',
    options: [{ name: 'level', label: 'Conformance', type: 'select', default: '2', options: [
      { value: '1', label: 'PDF/A-1b' }, { value: '2', label: 'PDF/A-2b (recommended)' }, { value: '3', label: 'PDF/A-3b' }] }] },

  { id: 'pdf-to-markdown', title: 'PDF to Markdown', description: 'Convert a PDF into clean Markdown with headings, lists and tables — ready for notes, wikis or AI tools.', category: 'Convert from PDF', icon: FileCode2, color: '#475569', api: 'pdf_to_markdown', accept: PDF, actionLabel: 'Convert to Markdown', options: [pagesOpt()] },

  // ---------------------------------------------------------------- Convert to PDF
  { id: 'scan-to-pdf', title: 'Scan to PDF', description: 'Turn photos of documents into a clean PDF. Finds the page, flattens it and removes shadows.', category: 'Convert to PDF', icon: ScanLine, color: '#b45309', api: 'scan_to_pdf', accept: IMG, multiple: true, reorder: true, camera: true, actionLabel: 'Create PDF',
    options: [
      { name: 'filter', label: 'Look', type: 'select', default: 'auto', options: [
        { value: 'auto', label: 'Clean colour (recommended)' }, { value: 'gray', label: 'Clean greyscale' }, { value: 'bw', label: 'Black & white document' }, { value: 'original', label: 'Original photo colours' }] },
      { name: 'crop', label: 'Page edges', type: 'select', default: 'auto', options: [
        { value: 'auto', label: 'Find the page and crop automatically' }, { value: 'none', label: 'Keep the whole photo' }] },
      { name: 'deskew', label: 'Straighten tilted text', type: 'checkbox', default: true },
      { name: 'page_size', label: 'Page size', type: 'select', default: 'a4', options: [
        { value: 'a4', label: 'A4' }, { value: 'letter', label: 'US Letter' }, { value: 'fit', label: 'Same as the photo' }] },
    ] },
  { id: 'markdown-to-pdf', title: 'Markdown to PDF', description: 'Turn Markdown notes and README files into neatly formatted PDFs.', category: 'Convert to PDF', icon: FileDown, color: '#b45309', api: 'markdown_to_pdf', accept: '.md,.markdown', multiple: true, actionLabel: 'Convert to PDF',
    options: [
      { name: 'page_size', label: 'Page size', type: 'select', default: 'a4', options: [{ value: 'a4', label: 'A4' }, { value: 'letter', label: 'US Letter' }, { value: 'a5', label: 'A5' }] },
      { name: 'font_size', label: 'Text size (pt)', type: 'number', default: '11', min: 7, max: 20 },
      { name: 'page_numbers', label: 'Add page numbers', type: 'checkbox', default: true },
      { name: 'merge', label: 'Combine all files into one PDF', type: 'checkbox', default: false },
    ] },
  officeTool('word-to-pdf', 'Word to PDF', '.doc,.docx,.odt,.rtf,.txt', '#2b579a', FileText, 'Word documents (DOC, DOCX, ODT, RTF, TXT)'),
  officeTool('excel-to-pdf', 'Excel to PDF', '.xls,.xlsx,.ods,.csv', '#217346', Sheet, 'Excel spreadsheets (XLS, XLSX, ODS, CSV)'),
  officeTool('powerpoint-to-pdf', 'PowerPoint to PDF', '.ppt,.pptx,.odp', '#d24726', Presentation, 'PowerPoint slides (PPT, PPTX, ODP)'),
  officeTool('html-to-pdf', 'HTML to PDF', '.html,.htm', '#475569', Code, 'HTML files'),
  { id: 'ebook-to-pdf', title: 'eBook to PDF', description: 'Convert EPUB, MOBI, FB2, XPS, CBZ comics and SVG files to PDF.', category: 'Convert to PDF', icon: BookText, color: '#475569', api: 'ebook_to_pdf', accept: EBOOK, multiple: true, actionLabel: 'Convert to PDF',
    options: [
      { name: 'page_size', label: 'Page size (for EPUB/MOBI/FB2)', type: 'select', default: 'a5', options: [
        { value: 'a5', label: 'A5 (book)' }, { value: 'a4', label: 'A4' }, { value: 'letter', label: 'US Letter' }] },
      { name: 'font_size', label: 'Font size', type: 'number', default: '11', min: 6, max: 30 },
      { name: 'merge', label: 'Combine all results into one PDF', type: 'checkbox', default: false },
    ] },
  { id: 'jpg-to-pdf', title: 'Images to PDF', description: 'Convert JPG, PNG, HEIC (iPhone), WebP, AVIF and other images into a PDF.', category: 'Convert to PDF', icon: FileInput, color: '#ca8a04', api: 'images_to_pdf', accept: IMG, multiple: true, reorder: true, actionLabel: 'Convert to PDF',
    options: [
      { name: 'page_size', label: 'Page size', type: 'select', default: 'a4', options: [
        { value: 'fit', label: 'Same as image' }, { value: 'a4', label: 'A4' }, { value: 'letter', label: 'US Letter' }, { value: 'legal', label: 'US Legal' }, { value: 'a3', label: 'A3' }] },
      { name: 'orientation', label: 'Orientation', type: 'select', default: 'auto', showIf: (v) => v.page_size !== 'fit', options: [
        { value: 'auto', label: 'Automatic' }, { value: 'portrait', label: 'Portrait' }, { value: 'landscape', label: 'Landscape' }] },
      { name: 'margin', label: 'Margin (mm)', type: 'number', default: '0', min: 0, max: 50 },
    ] },
  { id: 'ocr', title: 'OCR PDF', description: 'Make scanned PDFs searchable and selectable with text recognition.', category: 'Convert to PDF', icon: ScanText, color: '#0d9488', api: 'ocr', accept: PDF, needs: 'ocr', actionLabel: 'Run OCR',
    options: [
      { name: 'language', label: 'Document language', type: 'select', default: 'eng', options: [
        { value: 'eng', label: 'English' }, { value: 'ben', label: 'Bengali' }, { value: 'hin', label: 'Hindi' }, { value: 'ara', label: 'Arabic' },
        { value: 'spa', label: 'Spanish' }, { value: 'fra', label: 'French' }, { value: 'deu', label: 'German' }, { value: 'por', label: 'Portuguese' },
        { value: 'ita', label: 'Italian' }, { value: 'chi_sim', label: 'Chinese (simplified)' }, { value: 'jpn', label: 'Japanese' }, { value: 'rus', label: 'Russian' },
        { value: 'eng+ben', label: 'English + Bengali' }] },
      { name: 'skip_text', label: 'Skip pages that already contain text', type: 'checkbox', default: true },
    ] },

  // ---------------------------------------------------------------- Edit content
  { id: 'watermark', title: 'Add watermark', description: 'Stamp text or an image over your PDF pages.', category: 'Edit content', icon: Stamp, color: '#7c3aed', api: 'watermark', accept: `${PDF},${IMG}`, multiple: true, actionLabel: 'Add watermark',
    options: [
      { name: 'text', label: 'Text', type: 'text', default: 'CONFIDENTIAL', help: 'To use an image watermark instead, add a PNG/JPG alongside your PDF.' },
      { name: 'font_size', label: 'Font size', type: 'number', default: '48', min: 6, max: 300 },
      { name: 'color', label: 'Color', type: 'color', default: '#d32f2f' },
      { name: 'opacity', label: 'Opacity', type: 'range', default: '0.3', min: 0.05, max: 1, step: 0.05 },
      { name: 'rotation', label: 'Rotation (°)', type: 'number', default: '45', min: -180, max: 180 },
      { name: 'position', label: 'Position', type: 'select', default: 'middle-center', options: [...positions, { value: 'tiled', label: 'Tiled (repeat)' }] },
      { name: 'layer', label: 'Layer', type: 'select', default: 'above', options: [{ value: 'above', label: 'Over the content' }, { value: 'below', label: 'Behind images (image only)' }] },
      { name: 'image_scale', label: 'Image size (% of page width)', type: 'range', default: '50', min: 5, max: 100 },
      pagesOpt(),
    ] },
  { id: 'page-numbers', title: 'Add page numbers', description: 'Number your pages with the position, style and format you choose.', category: 'Edit content', icon: ListOrdered, color: '#7c3aed', api: 'page_numbers', accept: PDF, actionLabel: 'Add page numbers',
    options: [
      { name: 'template', label: 'Format', type: 'select', default: '{n}', options: [
        { value: '{n}', label: '1' }, { value: 'Page {n}', label: 'Page 1' }, { value: 'Page {n} of {total}', label: 'Page 1 of 10' }, { value: '{n} / {total}', label: '1 / 10' }, { value: '- {n} -', label: '- 1 -' }] },
      { name: 'position', label: 'Position', type: 'select', default: 'bottom-center', options: positions.filter((p) => p.value !== 'middle-center') },
      { name: 'start', label: 'First number', type: 'number', default: '1' },
      { name: 'font_size', label: 'Font size', type: 'number', default: '11', min: 5, max: 72 },
      { name: 'margin', label: 'Margin (mm)', type: 'number', default: '10', min: 0 },
      { name: 'color', label: 'Color', type: 'color', default: '#000000' },
      pagesOpt('Pages to number'),
    ] },
  { id: 'header-footer', title: 'Header & footer', description: 'Add a header and/or footer text to every page.', category: 'Edit content', icon: PanelTop, color: '#7c3aed', api: 'header_footer', accept: PDF, actionLabel: 'Apply',
    options: [
      { name: 'header', label: 'Header', type: 'text', placeholder: 'e.g. {filename}', help: 'Placeholders: {n} page, {total} pages, {date}, {filename}' },
      { name: 'footer', label: 'Footer', type: 'text', default: 'Page {n} of {total}' },
      { name: 'align', label: 'Alignment', type: 'select', default: 'center', options: [{ value: 'left', label: 'Left' }, { value: 'center', label: 'Center' }, { value: 'right', label: 'Right' }] },
      { name: 'font_size', label: 'Font size', type: 'number', default: '10', min: 5, max: 72 },
      { name: 'color', label: 'Color', type: 'color', default: '#333333' },
      pagesOpt(),
    ] },
  { id: 'redact', title: 'Redact PDF', description: 'Permanently black out sensitive text like names, emails and numbers.', category: 'Edit content', icon: EyeOff, color: '#111827', api: 'redact', accept: PDF, actionLabel: 'Redact',
    options: [
      { name: 'terms', label: 'Words or phrases to redact', type: 'textarea', placeholder: 'One per line or comma-separated' },
      { name: 'emails', label: 'All email addresses', type: 'checkbox', default: false },
      { name: 'phones', label: 'All phone numbers', type: 'checkbox', default: false },
      { name: 'numbers', label: 'All numbers with 4+ digits (IDs, accounts)', type: 'checkbox', default: false },
      { name: 'color', label: 'Box color', type: 'color', default: '#000000' },
      { name: 'strip_metadata', label: 'Also remove document metadata', type: 'checkbox', default: true },
      pagesOpt(),
    ] },
  { id: 'flatten', title: 'Flatten PDF', description: 'Merge form fields and annotations into the page so they can’t be changed.', category: 'Edit content', icon: Layers, color: '#7c3aed', api: 'flatten', accept: PDF, actionLabel: 'Flatten' },
  { id: 'metadata', title: 'Edit metadata', description: 'Change the title, author, subject and keywords — or remove all metadata.', category: 'Edit content', icon: Info, color: '#7c3aed', api: 'metadata', accept: PDF, actionLabel: 'Save metadata',
    options: [
      { name: 'mode', label: 'Action', type: 'select', default: 'edit', options: [{ value: 'edit', label: 'Edit metadata' }, { value: 'strip', label: 'Remove all metadata' }] },
      { name: 'title', label: 'Title', type: 'text', showIf: (v) => v.mode !== 'strip' },
      { name: 'author', label: 'Author', type: 'text', showIf: (v) => v.mode !== 'strip' },
      { name: 'subject', label: 'Subject', type: 'text', showIf: (v) => v.mode !== 'strip' },
      { name: 'keywords', label: 'Keywords', type: 'text', showIf: (v) => v.mode !== 'strip' },
    ] },

  { id: 'bookmarks', title: 'Bookmarks', description: 'Add a clickable table of contents: detect headings automatically, one per page, or type your own.', category: 'Edit content', icon: Bookmark, color: '#7c3aed', api: 'bookmarks', accept: PDF, actionLabel: 'Save bookmarks',
    options: [
      { name: 'mode', label: 'Bookmarks', type: 'select', default: 'auto', options: [
        { value: 'auto', label: 'Detect headings automatically' }, { value: 'pages', label: 'One bookmark per page' },
        { value: 'custom', label: 'Type my own' }, { value: 'remove', label: 'Remove all bookmarks' }] },
      { name: 'levels', label: 'Heading levels', type: 'select', default: '2', showIf: (v) => v.mode === 'auto', options: [
        { value: '1', label: 'Main headings only' }, { value: '2', label: 'Headings and subheadings' }, { value: '3', label: 'Three levels' }] },
      { name: 'entries', label: 'Your bookmarks', type: 'textarea', required: true, showIf: (v) => v.mode === 'custom',
        placeholder: 'Introduction | 1\n  Background | 2\nResults | 5', help: 'One per line: title | page. Indent with two spaces for a sub-bookmark.' },
    ] },
  { id: 'remove-annotations', title: 'Remove annotations', description: 'Delete comments, highlights, sticky notes and drawings from a PDF.', category: 'Edit content', icon: MessageSquareOff, color: '#7c3aed', api: 'remove_annotations', accept: PDF, multiple: true, actionLabel: 'Remove annotations',
    options: [
      { name: 'keep_links', label: 'Keep links', type: 'checkbox', default: true },
      { name: 'keep_forms', label: 'Keep form fields', type: 'checkbox', default: true },
    ] },

  // ---------------------------------------------------------------- Security
  { id: 'protect', title: 'Protect PDF', description: 'Encrypt a PDF with a password (AES-256) and set permissions.', category: 'Security', icon: Lock, color: '#b45309', api: 'protect', accept: PDF, actionLabel: 'Protect PDF',
    options: [
      { name: 'password', label: 'Password', type: 'password', required: true },
      { name: 'confirm', label: 'Repeat password', type: 'password', required: true },
      { name: 'allow_print', label: 'Allow printing', type: 'checkbox', default: true },
      { name: 'allow_copy', label: 'Allow copying text', type: 'checkbox', default: true },
      { name: 'allow_annotate', label: 'Allow comments & form filling', type: 'checkbox', default: true },
      { name: 'allow_modify', label: 'Allow editing', type: 'checkbox', default: false },
    ] },
  { id: 'unlock', title: 'Unlock PDF', description: 'Remove the password and restrictions from a PDF you have the password for.', category: 'Security', icon: Unlock, color: '#b45309', api: 'unlock', accept: PDF, actionLabel: 'Unlock PDF',
    options: [{ name: 'password', label: 'Current password', type: 'password', help: 'Leave empty if the PDF opens without a password but has restrictions.' }] },
  { id: 'digital-signature', title: 'Digital signature', description: 'Sign with a certificate (.pfx / .p12) so anyone can check who signed and that nothing changed since.', category: 'Security', icon: FileKey, color: '#b45309', api: 'sign_certificate', accept: `${PDF},.pfx,.p12`, multiple: true, actionLabel: 'Sign PDF',
    options: [
      { name: 'mode', label: 'Certificate', type: 'select', default: 'upload', options: [
        { value: 'upload', label: 'Use my certificate file (add it next to the PDF)' }, { value: 'self', label: 'Create a personal certificate for me' }] },
      { name: 'password', label: 'Certificate password', type: 'password', showIf: (v) => v.mode !== 'self' },
      { name: 'name', label: 'Your name', type: 'text', required: true, showIf: (v) => v.mode === 'self', help: 'Personal certificates prove the file wasn’t changed, but aren’t vouched for by an authority.' },
      { name: 'email', label: 'Email (optional)', type: 'text', showIf: (v) => v.mode === 'self' },
      { name: 'reason', label: 'Reason (optional)', type: 'text', placeholder: 'e.g. Approved' },
      { name: 'location', label: 'Location (optional)', type: 'text' },
      { name: 'visible', label: 'Show a signature box on the page', type: 'checkbox', default: true },
      { name: 'position', label: 'Box position', type: 'select', default: 'bottom-right', showIf: (v) => Boolean(v.visible), options: [
        { value: 'bottom-right', label: 'Bottom right' }, { value: 'bottom-left', label: 'Bottom left' }, { value: 'top-right', label: 'Top right' }, { value: 'top-left', label: 'Top left' }] },
      { name: 'page', label: 'On page', type: 'text', placeholder: 'Last page', showIf: (v) => Boolean(v.visible), help: 'A page number, or leave empty for the last page.' },
    ] },
  { id: 'verify-signatures', title: 'Verify signatures', description: 'Check digital signatures: who signed, when, and whether the document changed afterwards.', category: 'Security', icon: FileCheck2, color: '#b45309', api: 'verify_signatures', accept: PDF, actionLabel: 'Check signatures', options: [] },
  { id: 'sanitize', title: 'Sanitize PDF', description: 'Remove hidden data before sharing: JavaScript, attachments, metadata, links and comments.', category: 'Security', icon: ShieldCheck, color: '#b45309', api: 'sanitize', accept: PDF, multiple: true, actionLabel: 'Sanitize',
    options: [
      { name: 'javascript', label: 'Remove JavaScript', type: 'checkbox', default: true },
      { name: 'attachments', label: 'Remove attached files', type: 'checkbox', default: true },
      { name: 'metadata', label: 'Remove metadata (author, software, dates…)', type: 'checkbox', default: true },
      { name: 'comments', label: 'Remove comments & annotations', type: 'checkbox', default: false },
      { name: 'links', label: 'Remove links', type: 'checkbox', default: false },
      { name: 'hidden_text', label: 'Remove hidden text', type: 'checkbox', default: false },
    ] },

  // ---------------------------------------------------------------- Image tools
  { id: 'image-converter', title: 'Convert images', description: 'Change image format: PNG to JPG, HEIC to JPG, JPG to WebP/AVIF, and more. Many files at once.', category: 'Image tools', icon: Image, color: '#db2777', api: 'image_convert', accept: IMG_ANY, multiple: true, actionLabel: 'Convert images',
    options: [
      { name: 'format', label: 'Convert to', type: 'select', default: 'jpg', options: imageFormats },
      { name: 'quality', label: 'Quality', type: 'range', default: '92', min: 10, max: 100, showIf: (v) => lossyFmt(v.format) },
      { name: 'background', label: 'Background for transparent areas', type: 'color', default: '#ffffff', showIf: (v) => ['jpg', 'bmp', 'pdf'].includes(String(v.format)) },
      { name: 'keep_metadata', label: 'Keep photo info (camera, date, location)', type: 'checkbox', default: false },
    ] },
  { id: 'compress-image', title: 'Compress images', description: 'Make photos and images much smaller while keeping their full resolution and sharp quality.', category: 'Image tools', icon: ImageMinus, color: '#db2777', api: 'image_compress', accept: IMG_ANY, multiple: true, actionLabel: 'Compress images',
    options: [
      { name: 'mode', label: 'Method', type: 'select', default: 'quality', options: [
        { value: 'quality', label: 'By quality (recommended)' }, { value: 'target', label: 'To a target file size (KB)' }] },
      { name: 'quality', label: 'Quality', type: 'range', default: '80', min: 10, max: 100, showIf: (v) => v.mode !== 'target', help: '75–85 is visually identical for most photos.' },
      { name: 'target_kb', label: 'Target size (KB)', type: 'number', default: '200', min: 5, showIf: (v) => v.mode === 'target' },
      { name: 'allow_resize', label: 'Allow reducing the resolution if needed to reach the size', type: 'checkbox', default: false, showIf: (v) => v.mode === 'target' },
      { name: 'format', label: 'Output format', type: 'select', default: 'same', options: [
        { value: 'same', label: 'Keep the original format' }, { value: 'webp', label: 'WebP (smaller)' }, { value: 'avif', label: 'AVIF (smallest)' }, { value: 'jpg', label: 'JPG' }, { value: 'png', label: 'PNG' }] },
      { name: 'lossy_png', label: 'Smart PNG compression (reduces colors, keeps transparency)', type: 'checkbox', default: true, showIf: (v) => v.mode !== 'target' },
      { name: 'max_side', label: 'Also limit the longest side to (px)', type: 'number', placeholder: 'Keep full resolution', min: 0, help: 'Optional. Leave empty to keep the original resolution.' },
      { name: 'keep_metadata', label: 'Keep photo info (camera, date, location)', type: 'checkbox', default: false },
    ] },
  { id: 'resize-image', title: 'Resize & rotate images', description: 'Resize by percentage or exact pixels, rotate and flip — in bulk.', category: 'Image tools', icon: Scaling, color: '#db2777', api: 'image_resize', accept: IMG_ANY, multiple: true, actionLabel: 'Apply',
    options: [
      { name: 'mode', label: 'Resize', type: 'select', default: 'percent', options: [
        { value: 'percent', label: 'By percentage' }, { value: 'dimensions', label: 'To exact size (pixels)' }, { value: 'none', label: 'Don’t resize (rotate/flip only)' }] },
      { name: 'percent', label: 'Scale (%)', type: 'range', default: '50', min: 5, max: 200, showIf: (v) => v.mode === 'percent' },
      { name: 'width', label: 'Width (px)', type: 'number', min: 1, showIf: (v) => v.mode === 'dimensions' },
      { name: 'height', label: 'Height (px)', type: 'number', min: 1, showIf: (v) => v.mode === 'dimensions' },
      { name: 'keep_ratio', label: 'Keep aspect ratio', type: 'checkbox', default: true, showIf: (v) => v.mode === 'dimensions' },
      { name: 'rotate', label: 'Rotate', type: 'select', default: '0', options: [
        { value: '0', label: 'No rotation' }, { value: '90', label: '90° clockwise' }, { value: '180', label: '180°' }, { value: '270', label: '90° counter-clockwise' }] },
      { name: 'flip', label: 'Flip', type: 'select', default: 'none', options: [
        { value: 'none', label: 'No flip' }, { value: 'horizontal', label: 'Mirror (horizontal)' }, { value: 'vertical', label: 'Upside down (vertical)' }] },
      { name: 'format', label: 'Output format', type: 'select', default: 'same', options: [{ value: 'same', label: 'Keep the original format' }, ...imageFormats] },
    ] },
  { id: 'crop-image', title: 'Crop images', description: 'Crop to a shape like square or 16:9, trim plain borders automatically, or cut exact margins.', category: 'Image tools', icon: Crop, color: '#db2777', api: 'image_crop', accept: IMG_ANY, multiple: true, actionLabel: 'Crop',
    options: [
      { name: 'mode', label: 'Crop', type: 'select', default: 'ratio', options: [
        { value: 'ratio', label: 'To an aspect ratio' }, { value: 'trim', label: 'Trim plain borders automatically' }, { value: 'margins', label: 'Cut margins (pixels)' }] },
      { name: 'ratio', label: 'Aspect ratio', type: 'select', default: '1:1', showIf: (v) => v.mode === 'ratio', options: [
        { value: '1:1', label: 'Square (1:1) — profile photos, Instagram' }, { value: '4:5', label: 'Portrait post (4:5)' }, { value: '16:9', label: 'Widescreen (16:9)' }, { value: '9:16', label: 'Story / reel (9:16)' },
        { value: '4:3', label: '4:3' }, { value: '3:2', label: '3:2 (photo print)' }, { value: '2:3', label: '2:3' }, { value: 'a4', label: 'A4 portrait' }, { value: 'a4-landscape', label: 'A4 landscape' }] },
      { name: 'anchor', label: 'Keep', type: 'select', default: 'center', showIf: (v) => v.mode === 'ratio', options: [
        { value: 'center', label: 'The centre' }, { value: 'top', label: 'The top' }, { value: 'bottom', label: 'The bottom' }, { value: 'left', label: 'The left side' }, { value: 'right', label: 'The right side' }] },
      { name: 'top', label: 'Top (px)', type: 'number', default: '0', min: 0, showIf: (v) => v.mode === 'margins' },
      { name: 'bottom', label: 'Bottom (px)', type: 'number', default: '0', min: 0, showIf: (v) => v.mode === 'margins' },
      { name: 'left', label: 'Left (px)', type: 'number', default: '0', min: 0, showIf: (v) => v.mode === 'margins' },
      { name: 'right', label: 'Right (px)', type: 'number', default: '0', min: 0, showIf: (v) => v.mode === 'margins' },
    ] },
  { id: 'watermark-image', title: 'Watermark images', description: 'Stamp your name, brand or © on photos — in a corner or tiled across the picture.', category: 'Image tools', icon: Droplets, color: '#db2777', api: 'image_watermark', accept: IMG_ANY, multiple: true, actionLabel: 'Add watermark',
    options: [
      { name: 'text', label: 'Text', type: 'text', default: '© ', required: true },
      { name: 'position', label: 'Position', type: 'select', default: 'bottom-right', options: [
        { value: 'bottom-right', label: 'Bottom right' }, { value: 'bottom-left', label: 'Bottom left' }, { value: 'top-right', label: 'Top right' }, { value: 'top-left', label: 'Top left' },
        { value: 'middle-center', label: 'Centre' }, { value: 'tiled', label: 'Tiled across the image' }] },
      { name: 'size', label: 'Text size (% of image)', type: 'range', default: '5', min: 2, max: 20 },
      { name: 'color', label: 'Colour', type: 'color', default: '#ffffff' },
      { name: 'opacity', label: 'Opacity', type: 'range', default: '0.5', min: 0.1, max: 1, step: 0.05 },
      { name: 'rotation', label: 'Rotation (°)', type: 'number', default: '0', min: -180, max: 180 },
    ] },
  { id: 'image-to-text', title: 'Image to text', description: 'Copy the text out of photos and screenshots (OCR), or make them a searchable PDF.', category: 'Image tools', icon: TextSelect, color: '#db2777', api: 'image_ocr', accept: IMG, multiple: true, needs: 'ocr', camera: true, actionLabel: 'Get text',
    options: [
      { name: 'language', label: 'Language', type: 'select', default: 'eng', options: OCR_LANGS },
      { name: 'output', label: 'Result', type: 'select', default: 'txt', options: [
        { value: 'txt', label: 'Plain text (.txt)' }, { value: 'pdf', label: 'Searchable PDF' }] },
    ] },
];

export const toolById = (id: string) => TOOLS.find((t) => t.id === id);

/** Colour (used as a tint behind icons) and a one-line summary for each category. */
export const CATEGORY_META: Record<Category, { color: string; blurb: string }> = {
  'View & edit': { color: '#2563eb', blurb: 'Read, annotate, fill and sign — right on your device.' },
  'AI assistant': { color: '#0f766e', blurb: 'Ask, summarize and translate documents with Claude.' },
  Organize: { color: '#d9480f', blurb: 'Combine, split and rearrange pages.' },
  Optimize: { color: '#16a34a', blurb: 'Smaller, cleaner, print-ready files.' },
  'Convert from PDF': { color: '#4f46e5', blurb: 'Turn PDFs into Word, Excel, images and more.' },
  'Convert to PDF': { color: '#b45309', blurb: 'Make PDFs from documents, images and eBooks.' },
  'Edit content': { color: '#be185d', blurb: 'Stamp, number, redact and tidy up pages.' },
  Security: { color: '#475569', blurb: 'Passwords, permissions and hidden data.' },
  'Image tools': { color: '#0891b2', blurb: 'Convert, shrink and resize photos in bulk.' },
};

/** Most-used tools, shown first on the home page and when suggesting tools for dropped files. */
export const POPULAR = ['merge', 'compress', 'pdf-to-word', 'edit', 'sign', 'scan-to-pdf', 'jpg-to-pdf', 'image-converter', 'compress-image', 'split', 'word-to-pdf'];

export const toneOf = (t: ToolDef) => CATEGORY_META[t.category].color;

/** Whether a tool can take this file (by extension, like the server checks). */
export function acceptsFile(tool: ToolDef, f: File) {
  const name = f.name.toLowerCase();
  return tool.accept.split(',').some((a) => a.trim().startsWith('.') && name.endsWith(a.trim()));
}

/** Tools that can work on all of these files, most popular first. */
export function toolsForFiles(files: File[]): ToolDef[] {
  const fits = TOOLS.filter((t) => files.every((f) => acceptsFile(t, f))
    && files.length >= (t.minFiles ?? 1) && (t.multiple || files.length === 1));
  const rank = (t: ToolDef) => { const i = POPULAR.indexOf(t.id); return i < 0 ? 100 + TOOLS.indexOf(t) : i; };
  return fits.sort((a, b) => rank(a) - rank(b));
}

/** Short, human list of accepted formats, e.g. "PDF, JPG, PNG and 5 more". */
export function acceptLabel(tool: ToolDef) {
  const alias: Record<string, string> = { JPEG: 'JPG', JFIF: 'JPG', TIF: 'TIFF', HEIF: 'HEIC', HTM: 'HTML', OXPS: 'XPS' };
  const exts = [...new Set(tool.accept.split(',').map((a) => a.trim()).filter((a) => a.startsWith('.'))
    .map((a) => { const e = a.slice(1).toUpperCase(); return alias[e] ?? e; }))];
  return exts.length > 6 ? `${exts.slice(0, 5).join(', ')} and ${exts.length - 5} more` : exts.join(', ');
}
