import { afterEach, describe, expect, it, vi } from 'vitest';
import { autoGrowInput } from './composer.js';

afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('composer layout', () => {
  it('lets native content sizing handle typing without synchronously measuring the chat layout', () => {
    document.body.innerHTML = '<textarea id="input" style="height: 100px"></textarea>';
    const input = document.getElementById('input');
    const measured = vi.fn(() => 120);
    Object.defineProperty(input, 'scrollHeight', { get: measured });
    vi.stubGlobal('CSS', { supports: () => true });

    for (let i = 0; i < 20; i += 1) {
      input.value += 'word ';
      autoGrowInput();
    }

    expect(measured).not.toHaveBeenCalled();
    expect(input.style.height).toBe('');
  });

  it('keeps the existing height cap where native content sizing is unavailable', () => {
    document.body.innerHTML = '<textarea id="input"></textarea>';
    const input = document.getElementById('input');
    Object.defineProperty(input, 'scrollHeight', { get: () => 300 });
    vi.stubGlobal('CSS', { supports: () => false });

    autoGrowInput();

    expect(input.style.height).toBe('200px');
  });
});
