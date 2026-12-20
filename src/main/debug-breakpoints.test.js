import { describe, expect, it } from 'vitest';
import { breakpointLineProblem, breakpointProblemForLine } from '../shared/debug-breakpoints.js';

describe('debug breakpoint validation', () => {
  it('keeps JS object literal guardrails', () => {
    expect(breakpointLineProblem('host: dbHost,', 'config.js')).toBe('object/property literal line');
  });

  it('does not apply JS object literal guardrails to Go keyed fields', () => {
    expect(breakpointLineProblem('Host: dbHost,', 'config.go')).toBe('');
  });

  it('does not apply JS object context checks inside Go composite literals', () => {
    const lines = [
      'cfg := Config{',
      '  Host: dbHost,',
      '}',
    ];

    expect(breakpointProblemForLine({
      getLine: (n) => lines[n - 1] || '',
      lineNumber: 2,
      filePath: 'config.go',
    })).toBe('');
  });
});
