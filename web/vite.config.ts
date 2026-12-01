import { cpSync } from 'node:fs';
import { resolve } from 'node:path';

import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

// pdf.js loads its standard fonts and image decoders by URL; copy them next to the
// PDF viewer page (pdf-viewer.html) so the server serves them itself.
const pdfjsFiles = (): Plugin => ({
  name: 'pdfjs-files',
  apply: 'build',
  closeBundle() {
    const from = resolve(import.meta.dirname, 'node_modules/pdfjs-dist');
    for (const dir of ['standard_fonts', 'wasm']) {
      cpSync(resolve(from, dir), resolve(import.meta.dirname, 'dist/pdfjs', dir), { recursive: true });
    }
  },
});

// Development: the website on :5173, the API (and live hints) proxied to the
// server on :8787. Production: `npm run build`, then the server serves web/dist.
// Two pages: the staff website (index.html) and the app's PDF viewer (pdf-viewer.html).
export default defineConfig({
  plugins: [react(), pdfjsFiles()],
  build: {
    rollupOptions: {
      input: { main: resolve(import.meta.dirname, 'index.html'), pdf: resolve(import.meta.dirname, 'pdf-viewer.html') },
    },
  },
  server: {
    port: 5173,
    fs: { allow: ['..'] },
    proxy: { '/v1': { target: 'http://127.0.0.1:8787', ws: true } },
  },
});
