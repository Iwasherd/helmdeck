import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createCodexTranscriber, transcriptionInstructions } from './codex-stt.js';

describe('createCodexTranscriber', () => {
  it('sends the audio in a throwaway read-only turn and deletes the file', async () => {
    let path;
    const runOneShot = vi.fn(async (_project, options) => {
      path = options.input.find((item) => item.type === 'localAudio').path;
      expect(readFileSync(path, 'utf8')).toBe('wav');
      return { output: 'text' };
    });
    expect(await createCodexTranscriber({ runOneShot })(Buffer.from('wav'), 'uk')).toBe('text');
    const { thread, approvalBehavior } = runOneShot.mock.calls[0][1];
    expect(thread).toMatchObject({ ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never' });
    expect(thread.baseInstructions).toContain('Ukrainian');
    expect(approvalBehavior()).toBe('deny');
    expect(existsSync(path)).toBe(false);
  });

  it('returns no text when nobody speaks', async () => {
    const runOneShot = async () => ({ output: '[no speech]' });
    expect(await createCodexTranscriber({ runOneShot })(Buffer.from('wav'))).toBe('');
  });

  it('names no language for automatic detection', () => {
    expect(transcriptionInstructions('')).toContain('in the spoken language with punctuation');
  });
});
