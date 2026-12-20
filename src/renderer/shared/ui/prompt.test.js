import { describe, it, expect } from 'vitest';
import { promptStore, promptText, resolvePrompt } from './prompt.svelte.js';

describe('promptText', () => {
  it('opens the store with the given fields and resolves with the value', async () => {
    const p = promptText('Title', { desc: 'd', value: 'v', placeholder: 'ph' });
    expect(promptStore.open).toBe(true);
    expect(promptStore).toMatchObject({ title: 'Title', desc: 'd', value: 'v', placeholder: 'ph' });
    resolvePrompt('hello');
    expect(promptStore.open).toBe(false);
    await expect(p).resolves.toBe('hello');
  });

  it('cancel resolves null', async () => {
    const p = promptText('Title');
    resolvePrompt(null);
    await expect(p).resolves.toBeNull();
  });
});
