import { defineConfig } from 'vite';

export default defineConfig({
  publicDir: false,
  build: {
    ssr: 'server/index.ts',
    outDir: 'dist-server',
    emptyOutDir: true,
    target: 'node22',
    rollupOptions: {
      external: ['ws', /^node:/],
      output: {
        entryFileNames: 'index.mjs',
        format: 'es',
      },
    },
  },
  ssr: {
    external: ['ws'],
  },
});
