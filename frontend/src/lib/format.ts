import { saveFile } from './platform';

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

/** Save a file using the platform's native mechanism (download / Save dialog / share sheet). */
export async function downloadBlob(blob: Blob, filename: string): Promise<void> {
  try {
    await saveFile(blob, filename);
  } catch (e) {
    window.alert(`Could not save the file: ${(e as Error).message}`);
  }
}

export function baseName(name: string) {
  return name.replace(/\.[^.]+$/, '');
}

export function uid() {
  return Math.random().toString(36).slice(2, 10);
}
