import { describe, it, expect } from 'vitest';
import { categoryForTool } from './activity.js';

describe('categoryForTool', () => {
  it('classifies web tools', () => {
    expect(categoryForTool('WebFetch')).toBe('web');
    expect(categoryForTool('WebSearch')).toBe('web');
    expect(categoryForTool('mcp__browser__navigate')).toBe('web'); // browser wins over mcp__
  });

  it('classifies read / search / edit / run / think', () => {
    expect(categoryForTool('Read')).toBe('read');
    expect(categoryForTool('Glob')).toBe('read');
    expect(categoryForTool('Grep')).toBe('search');
    expect(categoryForTool('Edit')).toBe('edit');
    expect(categoryForTool('Write')).toBe('edit');
    expect(categoryForTool('Bash')).toBe('run');
    expect(categoryForTool('BashOutput')).toBe('run');
    expect(categoryForTool('Task')).toBe('think');
  });

  it('treats other mcp__ tools and unknowns as work', () => {
    expect(categoryForTool('mcp__knowledge__kb_search')).toBe('work');
    expect(categoryForTool('SomethingElse')).toBe('work');
    expect(categoryForTool('')).toBe('work');
  });
});
