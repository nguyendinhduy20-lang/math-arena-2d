import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/**
 * Remove `crossorigin` from built <script> / <link> tags so assets load cleanly
 * in same-origin mode behind authenticated reverse-proxy preview panes (matching vite dev).
 */
function stripCrossOrigin(): Plugin {
  return {
    name: 'strip-crossorigin',
    transformIndexHtml(html) {
      return html.replace(/\s+crossorigin(?:="[^"]*")?/g, '');
    },
  };
}

export default defineConfig({
  base: './',
  publicDir: 'public',
  plugins: [stripCrossOrigin()],
  build: {
    modulePreload: {
      polyfill: false,
    },
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalized = id.replace(/\\/g, '/');
          const marker = '/src/data/assets/';
          const idx = normalized.indexOf(marker);
          if (idx !== -1) {
            const base = path.basename(normalized, path.extname(normalized));
            return `pack-${base}`;
          }
          return undefined;
        },
      },
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    allowedHosts: true,
    cors: true,
    fs: {
      strict: false,
    },
  },
  preview: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    allowedHosts: true,
    cors: true,
  },
});
