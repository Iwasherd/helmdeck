import { describe, it, expect } from 'vitest';
import { buildHandoffTranscript } from './handoff.js';

describe('buildHandoffTranscript', () => {
  it('includes a handoff header naming both engines', () => {
    const md = buildHandoffTranscript([], { from: 'Claude', to: 'Codex' });
    expect(md).toContain('Claude');
    expect(md).toContain('Codex');
    expect(md).toContain('taking over');
    expect(md).toContain('(no prior messages)');
  });

  it('renders user and assistant bubbles, skipping info chatter', () => {
    const md = buildHandoffTranscript([
      { kind: 'bubble', cls: 'user', text: 'fix the bug' },
      { kind: 'bubble', cls: 'assistant', text: 'done, here is the patch' },
      { kind: 'bubble', cls: 'info', text: 'Session started' },
    ]);
    expect(md).toContain('**User:** fix the bug');
    expect(md).toContain('**Assistant:** done, here is the patch');
    expect(md).not.toContain('Session started');
  });

  it('summarizes tool records with their command and output', () => {
    const md = buildHandoffTranscript([
      { kind: 'tool', name: 'Bash', input: { command: 'npm test' }, resultText: 'ok 10 passed' },
    ]);
    expect(md).toContain('- Bash(npm test)');
    expect(md).toContain('ok 10 passed');
  });

  it('treats collapsible prompts as user messages', () => {
    const md = buildHandoffTranscript([
      { kind: 'prompt', label: 'Summarize changes', fullText: 'full prompt text here' },
    ]);
    expect(md).toContain('**User:** full prompt text here');
  });

  it('clips overly long messages', () => {
    const big = 'x'.repeat(30000);
    const md = buildHandoffTranscript([{ kind: 'bubble', cls: 'user', text: big }]);
    expect(md).toContain('…');
    expect(md.length).toBeLessThan(big.length);
  });
});
