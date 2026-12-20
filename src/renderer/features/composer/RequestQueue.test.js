import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { flushSync } from 'svelte';
import RequestQueue from './RequestQueue.svelte';
import { requestQueueStore } from './model.svelte.js';

const items = [
  { id: 'one', text: 'First full request', label: '', attachments: [], pasteCount: 0, reviewCount: 0, queuedAt: 1 },
  { id: 'two', text: 'Second request', label: 'Build', attachments: ['screen.png'], pasteCount: 1, reviewCount: 2, queuedAt: 2 },
];

beforeEach(() => Object.assign(requestQueueStore, { items: [], open: false, dispatchingId: null }));
afterEach(cleanup);

describe('RequestQueue', () => {
  it('shows the count and reveals the full ordered queue', async () => {
    requestQueueStore.items = items;
    const { container } = render(RequestQueue);
    flushSync();
    expect(container.querySelector('.rq-count').textContent).toBe('2');
    expect(container.querySelectorAll('.rq-item')).toHaveLength(0);
    await fireEvent.click(container.querySelector('.rq-toggle'));
    expect([...container.querySelectorAll('.rq-text')].map((node) => node.textContent)).toEqual([
      'First full request', 'Second request',
    ]);
    expect(container.textContent).toContain('screen.png');
  });

  it('routes send-now, reorder, remove, and clear actions', async () => {
    requestQueueStore.items = items;
    requestQueueStore.open = true;
    const onSendNow = vi.fn();
    const onMove = vi.fn();
    const onRemove = vi.fn();
    const onClear = vi.fn();
    const { container } = render(RequestQueue, { props: { onSendNow, onMove, onRemove, onClear } });
    flushSync();
    await fireEvent.click(container.querySelector('.rq-send-now'));
    await fireEvent.click(container.querySelectorAll('[aria-label="Move down"]')[0]);
    await fireEvent.click(container.querySelectorAll('[aria-label="Remove"]')[0]);
    await fireEvent.click(container.querySelector('[aria-label="Clear queue"]'));
    expect(onSendNow).toHaveBeenCalledWith('one');
    expect(onMove).toHaveBeenCalledWith('one', 1);
    expect(onRemove).toHaveBeenCalledWith('one');
    expect(onClear).toHaveBeenCalledOnce();
  });
});
