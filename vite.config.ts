// Vite: SPA v src/web, build do dist/web (servíruje ho Fastify). V dev režimu proxy na server (scripts/dev.ts).
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const repoRoot = dirname(fileURLToPath(import.meta.url));
const apiTarget = process.env.ANKETOVAC_API ?? `http://localhost:${process.env.PORT || 3000}`;

export default defineConfig({
  root: resolve(repoRoot, 'src/web'),
  publicDir: false,
  plugins: [react()],
  build: {
    outDir: resolve(repoRoot, 'dist/web'),
    emptyOutDir: true,
    // Žádné externí requesty za běhu: všechno (fonty, SVG) jde do bundlu nebo assetů.
    assetsInlineLimit: 4096,
    chunkSizeWarningLimit: 1200,
  },
  server: {
    host: true,
    port: Number(process.env.VITE_PORT) || 5173,
    fs: { allow: [repoRoot] },
    proxy: {
      '/api': { target: apiTarget, changeOrigin: false },
      '/mcp': { target: apiTarget, changeOrigin: false },
      '/socket.io': { target: apiTarget, ws: true, changeOrigin: false },
    },
  },
});
