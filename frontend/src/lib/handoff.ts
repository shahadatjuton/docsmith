/** Pass files between pages (e.g. "open the result in the editor") without re-uploading. */
let pending: File[] = [];

export function setHandoff(files: File[]) {
  pending = files;
}

export function takeHandoff(): File[] {
  const f = pending;
  pending = [];
  return f;
}
