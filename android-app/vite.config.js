import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';
const version = (readFileSync(new URL('./android/app/build.gradle', import.meta.url), 'utf8').match(/versionName\s+"([^"]+)"/) || [])[1] || '';
export default defineConfig({
  root: 'src',
  base: './',
  publicDir: '../public',
  define: { __APP_VERSION__: JSON.stringify(version) },
  build: { outDir: '../dist', emptyOutDir: true, target: 'es2020', assetsInlineLimit: 0, chunkSizeWarningLimit: 2000 },
  server: { port: 5173 }
});
