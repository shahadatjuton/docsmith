import { useRef } from 'react';
import { Camera } from 'lucide-react';
import { isNative } from '../lib/platform';

/** Phones and tablets: open the camera directly. Elsewhere the regular file picker is enough. */
export const hasCamera = () => isNative() || (typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches);

export default function CameraButton({ onFiles, label = 'Take a photo', large }: { onFiles: (files: File[]) => void; label?: string; large?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  if (!hasCamera()) return null;
  return (
    <>
      <button type="button" className={`btn ${large ? 'btn--lg' : ''} camera-btn`} onClick={() => input.current?.click()}>
        <Camera size={18} aria-hidden /> {label}
      </button>
      <input ref={input} type="file" hidden accept="image/*" capture="environment"
        onChange={(e) => { const f = Array.from(e.target.files ?? []); if (f.length) onFiles(f); e.target.value = ''; }} />
    </>
  );
}
