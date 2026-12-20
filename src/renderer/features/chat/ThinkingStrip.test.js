import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/svelte';
import ThinkingStrip from './ThinkingStrip.svelte';
import { thinking } from './model.svelte.js';

beforeEach(() => Object.assign(thinking, { busy: false, activity: 'think', busyStart: 0 }));
afterEach(() => cleanup());

describe('ThinkingStrip', () => {
  it('does not render when not busy', () => {
    const { container } = render(ThinkingStrip);
    expect(container.querySelector('#thinking')).toBeNull();
  });

  it('shows a rotating word label when busy', () => {
    Object.assign(thinking, { busy: true, activity: 'read', busyStart: Date.now() });
    const { container } = render(ThinkingStrip);
    const strip = container.querySelector('#thinking');
    expect(strip).toBeTruthy();
    expect(container.querySelector('#think-label').textContent).toMatch(/…$/); // ends with ellipsis
  });

  it('calls onStop when Stop is clicked', async () => {
    Object.assign(thinking, { busy: true, busyStart: Date.now() });
    const onStop = vi.fn();
    const { container } = render(ThinkingStrip, { props: { onStop } });
    await fireEvent.click(container.querySelector('#think-stop'));
    expect(onStop).toHaveBeenCalledOnce();
  });
});
