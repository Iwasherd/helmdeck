import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import UnoCSS from 'unocss/vite';

// Renderer build. root = src/renderer (index.html there is the entry point).
// Vendor libs live in public/ and are served as-is at absolute /vendor/... paths
// (works under both the dev server and the custom app:// protocol in prod).
// The CSP in index.html is strict for prod; in dev the devCsp plugin relaxes it (needed for HMR).

const DEV_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "frame-src 'self' data: blob:",
  "object-src 'self' data: blob:",
  "worker-src 'self' blob:",
  "connect-src 'self' ws://localhost:* http://localhost:*",
].join('; ');

function devCsp() {
  return {
    name: 'deck-dev-csp',
    apply: 'serve',
    transformIndexHtml(html) {
      return html.replace(
        /(<meta http-equiv="Content-Security-Policy" content=")[^"]*(")/,
        `$1${DEV_CSP}$2`,
      );
    },
  };
}

export default defineConfig({
  root: 'src/renderer',
  publicDir: 'public',
  base: '/',
  plugins: [UnoCSS(), svelte(), devCsp()],
  build: {
    outDir: '../../dist/renderer',
    // Deck can keep running while a new renderer is built. Preserve hashed lazy chunks so
    // that the live bundle can still load Monaco grammars until the app is restarted.
    emptyOutDir: false,
    target: 'chrome128',
  },
  server: { port: 5173, strictPort: true },
});
