import { defineConfig } from 'vite';
import { precachePlugin } from './scripts/precache.ts';

// Cross-origin isolation lets the audio ring live in a SharedArrayBuffer. Hosts that cannot send these
// headers (GitHub Pages) still work: the shell falls back to posting audio to the worklet.
const isolation = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' };

export default defineConfig({
  base: './',
  plugins: [precachePlugin()],
  build: { target: 'es2022' },
  server: { headers: isolation },
  preview: { headers: isolation },
});
