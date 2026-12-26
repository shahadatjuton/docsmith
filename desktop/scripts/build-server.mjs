// Freeze the Python API server with PyInstaller (uses backend/.venv if present, else the system python).
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const backend = resolve(import.meta.dirname, '../../backend');
const venvPy = process.platform === 'win32' ? join(backend, '.venv/Scripts/python.exe') : join(backend, '.venv/bin/python');
const py = existsSync(venvPy) ? venvPy : process.platform === 'win32' ? 'python' : 'python3';
execFileSync(py, ['build_desktop.py'], { cwd: backend, stdio: 'inherit' });
