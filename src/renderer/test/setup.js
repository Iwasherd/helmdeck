// Global pre-setup of tests for the renderer.
import '@testing-library/jest-dom/vitest';

// jsdom does not implement ResizeObserver — needed for Svelte bind:clientWidth/Height.
if (!globalThis.ResizeObserver) {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
