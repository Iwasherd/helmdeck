import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

// Svelte 5 config. Runes mode is the default for .svelte files with runes; vitePreprocess
// provides TS/PostCSS in components when needed.
export default {
  preprocess: vitePreprocess(),
};
