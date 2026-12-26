// Build the shared frontend into mobile/www.
// Set DOCSMITH_SERVER=https://your-server to bake in the default server address
// (users can still change it in Settings).
import { execSync } from 'node:child_process';
import { resolve } from 'node:path';

const frontend = resolve(import.meta.dirname, '../../frontend');
const out = resolve(import.meta.dirname, '../www');
execSync(`npx vite build --outDir "${out}" --emptyOutDir`, {
  cwd: frontend,
  stdio: 'inherit',
  env: { ...process.env, VITE_API_URL: process.env.DOCSMITH_SERVER ?? '' },
});
