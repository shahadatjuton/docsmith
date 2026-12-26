/** Pass files between pages (e.g. "open the result in the editor") without re-uploading. */
let pending: File[] = [];

export function setHandoff(files: File[]) {
  pending = files;
}

/** Returns the waiting files. They're cleared on the next tick rather than immediately, so a page that
 *  reads them twice while mounting (React StrictMode runs state initializers twice) gets them both times. */
export function takeHandoff(): File[] {
  const files = pending;
  if (files.length) setTimeout(() => { if (pending === files) pending = []; }, 0);
  return files;
}
