import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/** Write dist/routes.txt (all public pages) — the server turns it into /sitemap.xml. */
function sitemapRoutes(): Plugin {
  return {
    name: 'docsmith-sitemap-routes',
    generateBundle() {
      const src = readFileSync(new URL('./src/tools.ts', import.meta.url), 'utf8');
      const ids = [...src.matchAll(/\bid: '([\w-]+)'|officeTool\('([\w-]+)'/g)].map((m) => m[1] ?? m[2]);
      const inBrowser = new Set(['view', 'edit', 'sign', 'organize']);
      const routes = ['/', ...ids.map((id) => (inBrowser.has(id) ? `/${id}` : `/tool/${id}`)), '/privacy', '/terms'];
      this.emitFile({ type: 'asset', fileName: 'routes.txt', source: [...new Set(routes)].join('\n') });
    },
  };
}

export default defineConfig({
  plugins: [react(), sitemapRoutes()],
  server: {
    port: 5173,
    proxy: { '/api': 'http://127.0.0.1:8765' },
  },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  optimizeDeps: { esbuildOptions: { target: 'es2022' } },
});
