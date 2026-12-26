import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { fileURLToPath } from 'node:url';

// Renderer test infra. jsdom is for modules/components that touch the DOM;
// pure logic (lib/*.js) works without it. The svelte plugin compiles .svelte
// for tests and (later) for the build, one resolver for everything.
export default defineConfig({
  plugins: [svelte()],
  test: {
    environment: 'jsdom',
    include: ['src/renderer/**/*.test.js', 'src/main/**/*.test.js', 'src/remote/**/*.test.js', 'src/shared/**/*.test.js'],
    setupFiles: ['src/renderer/test/setup.js'],
    globals: false,
    // Node 25+ has its own localStorage, which hides the one from jsdom.
    execArgv: ['--no-experimental-webstorage'],
  },
  // @testing-library/svelte mounts client components -> browser resolution is needed
  resolve: {
    conditions: ['browser'],
    // `browser` conditions are needed by Svelte tests, but the relay exercises
    // the real Node ws server rather than ws/browser.js.
    alias: { ws: fileURLToPath(new URL('./node_modules/ws/wrapper.mjs', import.meta.url)) },
  },
});
