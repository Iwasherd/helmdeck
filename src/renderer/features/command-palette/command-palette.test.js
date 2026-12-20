import { describe, it, expect, beforeEach } from 'vitest';
import { paletteStore } from './model.svelte.js';
import {
  configureCommandPalette, allCommands, filterCommands,
  openPalette, closePalette, togglePalette, onQuery, move,
} from './command-palette.js';
import { state, sessionState } from '../../entities/session/session.js';

beforeEach(() => {
  Object.assign(paletteStore, { open: false, query: '', selected: 0 });
  configureCommandPalette({ nav: [] });
  state.activeId = null;
});

describe('command-palette', () => {
  it('open / close / toggle flips the open flag', () => {
    openPalette(); expect(paletteStore.open).toBe(true);
    closePalette(); expect(paletteStore.open).toBe(false);
    togglePalette(); expect(paletteStore.open).toBe(true);
    togglePalette(); expect(paletteStore.open).toBe(false);
  });

  it('openPalette resets the query and selection', () => {
    Object.assign(paletteStore, { query: 'x', selected: 3 });
    openPalette();
    expect(paletteStore.query).toBe('');
    expect(paletteStore.selected).toBe(0);
  });

  it('allCommands lists nav, then Helmdeck actions, then the active session slash commands', () => {
    configureCommandPalette({ nav: [{ title: 'Chat', icon: 'i-lucide-x', run() {} }] });
    const id = 'p1';
    state.activeId = id;
    sessionState(id).slashCommands = ['compact', 'review'];

    const items = allCommands();
    expect(items[0].group).toBe('Go to');
    expect(items.map((i) => i.group)).toContain('Helmdeck');

    const slash = items.filter((i) => i.group === 'Slash commands');
    expect(slash.map((i) => i.title)).toEqual(['/compact', '/review']);
    expect(slash[0].sub).toBe('Compact session context'); // from CMD_DESCRIPTIONS
  });

  it('filterCommands matches title or sub, case-insensitive', () => {
    const items = [
      { title: 'Chat', sub: 'switch to chat' },
      { title: '/review', sub: 'Review a pull request' },
    ];
    expect(filterCommands(items, '').length).toBe(2);
    expect(filterCommands(items, 'REVIEW').map((i) => i.title)).toEqual(['/review']);
    expect(filterCommands(items, 'switch').map((i) => i.title)).toEqual(['Chat']);
    expect(filterCommands(items, 'zzz').length).toBe(0);
  });

  it('move wraps within range; onQuery resets selection', () => {
    paletteStore.selected = 0;
    move(-1, 3); expect(paletteStore.selected).toBe(2);
    move(1, 3); expect(paletteStore.selected).toBe(0);
    move(1, 0); expect(paletteStore.selected).toBe(0); // empty list is a no-op

    paletteStore.selected = 2;
    onQuery('a');
    expect(paletteStore.query).toBe('a');
    expect(paletteStore.selected).toBe(0);
  });
});
