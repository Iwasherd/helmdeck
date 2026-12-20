import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/svelte';
import CodeNavPopover from './CodeNavPopover.svelte';
import { codeNav } from './model.svelte.js';

beforeEach(() => Object.assign(codeNav, { open: false, x: 0, y: 0, title: '', items: [] }));
afterEach(() => cleanup());

const items = [
  { file: 'src/a.js', line: 10, text: 'foo(1)', abs: '/p/src/a.js' },
  { file: 'src/b.js', line: 20, text: 'foo(2)', abs: '/p/src/b.js' },
];

describe('CodeNavPopover', () => {
  it('hidden when closed', () => {
    const { container } = render(CodeNavPopover);
    expect(container.querySelector('.codenav-pop')).toBeNull();
  });

  it('renders title and rows with file/line/code', () => {
    Object.assign(codeNav, { open: true, title: 'References to foo', items });
    const { container } = render(CodeNavPopover);
    expect(container.querySelector('.cn-head').textContent).toBe('References to foo');
    const rows = container.querySelectorAll('.cn-row');
    expect(rows).toHaveLength(2);
    expect(rows[0].querySelector('.cn-file').textContent).toBe('a.js');
    expect(rows[0].querySelector('.cn-line').textContent).toBe(':10');
    expect(rows[0].querySelector('.cn-code').textContent).toBe('foo(1)');
  });

  it('picks a row → onPick with item, closes', async () => {
    Object.assign(codeNav, { open: true, title: 't', items });
    const onPick = vi.fn();
    const { container } = render(CodeNavPopover, { props: { onPick } });
    await fireEvent.click(container.querySelectorAll('.cn-row')[1]);
    expect(onPick).toHaveBeenCalledWith(items[1]);
    expect(codeNav.open).toBe(false);
  });
});
