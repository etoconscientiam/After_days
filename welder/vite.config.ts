import { defineConfig } from 'vite';
export default defineConfig({
  base: './',
  // Inline the pixel font and every texture into the bundle (the game ships as one file: an asset left
  // outside it does not load in the artifact).
  build: { outDir: 'dist', chunkSizeWarningLimit: 2000, assetsInlineLimit: 262144 },
  // Models are plain assets (inlined as data URLs like the textures).
  assetsInclude: ['**/*.glb'],
  server: { host: true, port: 5174 },
});
