import { describe, expect, it } from 'vitest';
import { toolResultText } from './tool-result-text.js';

describe('toolResultText', () => {
  it('concatenates Codex input_text output blocks', () => {
    expect(toolResultText([
      { type: 'input_text', text: 'Script completed\nOutput:\n' },
      { type: 'input_text', text: 'actual output\n' },
    ])).toBe('Script completed\nOutput:\nactual output\n');
  });

  it('supports camel-case content blocks and images', () => {
    expect(toolResultText([
      { type: 'inputText', text: 'before\n' },
      { type: 'inputImage', imageUrl: 'data:image/png;base64,hidden' },
      { type: 'outputText', text: '\nafter' },
    ])).toBe('before\n[image]\nafter');
  });

  it('renders structured non-content results as readable JSON', () => {
    expect(toolResultText({ ok: true, count: 2 })).toBe('{\n  "ok": true,\n  "count": 2\n}');
  });
});
