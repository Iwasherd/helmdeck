import { describe, it, expect } from 'vitest';
import {
  parseSlash, parseMention, wrapIndex, rankMentions, insertMention, filterSlash, smartListBreak, smartListIndent, smartListAutoStart,
} from './composer.js';

describe('composer parsing', () => {
  it('parseSlash matches only at message start', () => {
    expect(parseSlash('/comp')).toBe('comp');
    expect(parseSlash('/')).toBe('');
    expect(parseSlash('hello /comp')).toBe(null);
    expect(parseSlash('/foo bar')).toBe(null); // space → no longer autocomplete
  });

  it('parseMention finds @ after space/start and returns position', () => {
    expect(parseMention('@fo')).toEqual({ query: 'fo', at: 0 });
    expect(parseMention('hi @ba')).toEqual({ query: 'ba', at: 3 });
    expect(parseMention('@')).toEqual({ query: '', at: 0 });
    expect(parseMention('email@x')).toBe(null); // no space before @
    expect(parseMention('no mention')).toBe(null);
  });

  it('wrapIndex cycles within bounds', () => {
    expect(wrapIndex(0, 1, 3)).toBe(1);
    expect(wrapIndex(2, 1, 3)).toBe(0);
    expect(wrapIndex(0, -1, 3)).toBe(2);
    expect(wrapIndex(0, 1, 0)).toBe(0);
  });
});

describe('rankMentions', () => {
  const files = ['src/app.js', 'src/lib/app-util.js', 'README.md', 'src/components/App.svelte'];
  it('filters by substring and prioritizes filename matches', () => {
    const r = rankMentions(files, 'app');
    // matches in the file name (app.js, app-util.js, App.svelte) rank before the path
    expect(r[0].insert).toBe('src/app.js');
    expect(r.every((x) => x.insert.toLowerCase().includes('app'))).toBe(true);
    expect(r[0]).toEqual({ name: 'app.js', dir: 'src/', insert: 'src/app.js' });
  });
  it('respects limit', () => {
    expect(rankMentions(files, '', 2).length).toBe(2);
  });
  it('handles empty input', () => {
    expect(rankMentions(null, 'x')).toEqual([]);
  });
});

describe('insertMention', () => {
  it('replaces @query span with @insert and a trailing space', () => {
    // "see @ap|" caret at 7, at=4
    const { value, caret } = insertMention('see @ap', 4, 7, 'src/app.js');
    expect(value).toBe('see @src/app.js ');
    expect(caret).toBe(value.length);
  });
  it('keeps text after caret', () => {
    const { value } = insertMention('a @x end', 2, 4, 'f.js');
    expect(value).toBe('a @f.js  end');
  });
});

describe('smartListBreak', () => {
  it('continues unordered markdown bullets with the same indent and marker', () => {
    const r = smartListBreak('todo:\n  - first', 'todo:\n  - first'.length);
    expect(r.value).toBe('todo:\n  - first\n  - ');
    expect(r.caret).toBe(r.value.length);
  });

  it('continues GitHub task lists as unchecked items', () => {
    const r = smartListBreak('- [x] done', '- [x] done'.length);
    expect(r.value).toBe('- [x] done\n- [ ] ');
  });

  it('increments ordered markdown lists', () => {
    const r = smartListBreak('9) item', '9) item'.length);
    expect(r.value).toBe('9) item\n10) ');
  });

  it('starts an ordered list from a bare marker', () => {
    const r = smartListBreak('1.', '1.'.length);
    expect(r.value).toBe('1. \n2. ');
    expect(r.caret).toBe(r.value.length);
  });

  it('splits list text at the caret', () => {
    const r = smartListBreak('- foobar', 4);
    expect(r.value).toBe('- fo\n- obar');
    expect(r.caret).toBe(7);
  });

  it('exits the list when the current list item is empty', () => {
    const r = smartListBreak('before\n- ', 'before\n- '.length);
    expect(r.value).toBe('before\n');
    expect(r.caret).toBe('before\n'.length);
  });

  it('does not handle non-list lines or selected ranges', () => {
    expect(smartListBreak('plain text', 5)).toBe(null);
    expect(smartListBreak('- selected', 2, 6)).toBe(null);
  });
});

describe('smartListIndent', () => {
  it('indents the current unordered list item with two spaces', () => {
    const r = smartListIndent('- one', 3, 3, 'in');
    expect(r.value).toBe('  - one');
    expect(r.selection).toEqual([5, 5]);
  });

  it('outdents the current list item by up to two spaces', () => {
    const r = smartListIndent('  1. one', 5, 5, 'out');
    expect(r.value).toBe('1. one');
    expect(r.selection).toEqual([3, 3]);
  });

  it('indents every selected list item and leaves non-list lines alone', () => {
    const text = '- one\nplain\n- two';
    const r = smartListIndent(text, 0, text.length, 'in');
    expect(r.value).toBe('  - one\nplain\n  - two');
    expect(r.selection).toEqual([2, text.length + 4]);
  });

  it('does not handle Tab on non-list text', () => {
    expect(smartListIndent('plain text', 3, 3, 'in')).toBe(null);
  });
});

describe('smartListAutoStart', () => {
  it('converts a bare ordered marker into an indented list block on Space', () => {
    const r = smartListAutoStart('1.', '1.'.length);
    expect(r.value).toBe('  1. ');
    expect(r.caret).toBe(r.value.length);
  });

  it('adds a top gap when a list starts after a paragraph', () => {
    const r = smartListAutoStart('Intro\n1.', 'Intro\n1.'.length);
    expect(r.value).toBe('Intro\n\n  1. ');
  });

  it('keeps existing indentation when starting a nested list', () => {
    const r = smartListAutoStart('    -', '    -'.length);
    expect(r.value).toBe('    - ');
  });

  it('does not autoformat when there is selected text or trailing content', () => {
    expect(smartListAutoStart('1.x', 2)).toBe(null);
    expect(smartListAutoStart('1.', 0, 2)).toBe(null);
  });
});

describe('filterSlash', () => {
  const sources = {
    deckActions: [{ name: '/map', desc: 'treemap', run: () => {} }, { name: '/diagram', desc: 'render', run: () => {} }],
    slashCommands: ['compact', 'clear'],
    prompts: [{ name: 'Summarize', desc: 'sum it', body: '...' }],
    cmdDescriptions: { compact: 'compact ctx' },
  };
  it('combines all three sources tagged', () => {
    const all = filterSlash('', sources);
    expect(all.map((i) => i.tag)).toEqual(['Helmdeck', 'Helmdeck', 'Agent', 'Agent', 'Prompt']);
    expect(all.find((i) => i.cmd === 'compact').desc).toBe('compact ctx');
    expect(all.find((i) => i.tag === 'Prompt').prompt.name).toBe('Summarize');
  });
  it('filters by query across name and desc', () => {
    const r = filterSlash('comp', sources);
    expect(r.map((i) => i.name)).toEqual(['/compact']);
  });
  it('matches deck action by description', () => {
    const r = filterSlash('treemap', sources);
    expect(r.map((i) => i.name)).toEqual(['/map']);
  });
});
