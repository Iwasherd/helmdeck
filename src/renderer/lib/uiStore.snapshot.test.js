import { describe, it, expect } from 'vitest';
import { chatStore, snapshot } from './uiStore.svelte.js';

// Regression for the "An object could not be cloned" bug: AskUserQuestion answers and
// updatedInput go to main via ipcRenderer.send (structured clone). Feed records
// live in a $state store (chatStore), so record.input is a Svelte proxy with nested
// proxies (questions/options arrays). A raw proxy cannot be copied by structured clone
// → send throws and the answer never arrives. snapshot() strips the proxies (via $state.snapshot),
// making the IPC payload cloneable.
describe('snapshot — IPC-cloneable unwrap of $state proxies', () => {
  it('makes a nested store value suitable for structured clone', () => {
    const input = {
      questions: [
        { question: 'Q1', multiSelect: false, options: [{ label: 'A', description: 'a' }] },
        { question: 'Q2', multiSelect: true, options: [{ label: 'B' }, { label: 'C' }] },
      ],
    };
    // Run through a real $state store to get proxies (as at runtime).
    chatStore.records = [{ id: 'r1', kind: 'question', input }];
    const proxied = chatStore.records[0].input;

    const answers = { Q1: 'A', Q2: 'B, C' };
    // Spread copies only the top level — the nested questions stays a proxy,
    // as in onQuestionSubmit. Without snapshot this is the broken payload.
    const payload = snapshot({ ...proxied, answers });

    // After snapshot — a clean plain object, structured clone succeeds.
    expect(() => structuredClone(payload)).not.toThrow();
    expect(payload).toEqual({ ...input, answers });
  });
});
