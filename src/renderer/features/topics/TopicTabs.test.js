import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { tick } from 'svelte';
import { render, fireEvent, cleanup } from '@testing-library/svelte';

const mocks = vi.hoisted(() => ({
  deck: {
    listTopics: vi.fn(), createTopic: vi.fn(), deleteTopic: vi.fn(), classifyTopics: vi.fn(), addTopicRefs: vi.fn(),
  },
  confirmModal: vi.fn(),
  records: [],
}));
vi.mock('../../shared/ipc/deck.js', () => ({ default: mocks.deck }));
vi.mock('../../shared/ui/prompt.svelte.js', () => ({ confirmModal: mocks.confirmModal }));
vi.mock('../chat/ledger.js', () => ({ liveRecords: () => mocks.records }));

import TopicTabs from './TopicTabs.svelte';
import { topicsStore } from './topics.svelte.js';
import { chatHeader } from '../chat/model.svelte.js';

const topic = (id, over = {}) => ({ id, key: '', title: id, kind: 'incident', prompt: '', refs: [], ...over });

beforeEach(() => {
  Object.values(mocks.deck).forEach((fn) => fn.mockReset());
  mocks.confirmModal.mockReset();
  mocks.records = [];
  chatHeader.active = true;
  Object.assign(topicsStore, { projectId: 'p1', topics: [], active: 'all', busy: false, error: '', turns: {} });
});
afterEach(() => cleanup());

describe('TopicTabs', () => {
  it('always offers All, new tab and sort history', () => {
    const { container } = render(TopicTabs);
    expect(container.querySelector('.tt-tab').textContent.trim()).toBe('All');
    expect(container.querySelector('[aria-label="New topic tab"]')).toBeTruthy();
    expect(container.querySelector('[aria-label="Sort history into topics"]')).toBeTruthy();
  });

  it('renders topics with key-or-title labels and ref counts, and selects on click', async () => {
    topicsStore.topics = [
      topic('a', { key: 'PAY-1511', title: 'Refund', kind: 'ticket', refs: [{ h: '00000001' }, { h: '00000002' }] }),
      topic('b', { title: 'ZignSec key' }),
    ];
    const { container } = render(TopicTabs);
    const tabs = [...container.querySelectorAll('.tt-item .tt-tab')];
    expect(tabs.map((t) => t.querySelector('.tt-name').textContent)).toEqual(['PAY-1511', 'ZignSec key']);
    expect(tabs[0].querySelector('.tt-count').textContent).toBe('2');
    await fireEvent.click(tabs[1]);
    expect(topicsStore.active).toBe('b');
    expect(container.querySelectorAll('.tt-tab.active')).toHaveLength(1);
  });

  it('creates a custom tab from the inline form', async () => {
    mocks.deck.createTopic.mockResolvedValue({ topic: topic('c', { kind: 'custom', title: 'Deploys' }), topics: [topic('c', { kind: 'custom', title: 'Deploys' })] });
    const { container } = render(TopicTabs);
    await fireEvent.click(container.querySelector('[aria-label="New topic tab"]'));
    const save = container.querySelector('.tt-save');
    expect(save.disabled).toBe(true);
    await fireEvent.input(container.querySelector('input.tt-input'), { target: { value: 'Deploys' } });
    await fireEvent.input(container.querySelector('textarea.tt-input'), { target: { value: 'all about deploys' } });
    await fireEvent.click(container.querySelector('.tt-save'));
    await tick();
    await Promise.resolve();
    expect(mocks.deck.createTopic).toHaveBeenCalledWith('p1', { title: 'Deploys', prompt: 'all about deploys' });
    await vi.waitFor(() => expect(topicsStore.active).toBe('c'));
    expect(container.querySelector('.tt-form')).toBeNull();
  });

  it('cancel closes the form without creating anything', async () => {
    const { container } = render(TopicTabs);
    await fireEvent.click(container.querySelector('[aria-label="New topic tab"]'));
    await fireEvent.click(container.querySelector('.tt-cancel'));
    expect(container.querySelector('.tt-form')).toBeNull();
    expect(mocks.deck.createTopic).not.toHaveBeenCalled();
  });

  it('deletes a topic only after confirmation', async () => {
    topicsStore.topics = [topic('a')];
    topicsStore.active = 'a';
    mocks.deck.deleteTopic.mockResolvedValue({ topics: [] });
    mocks.confirmModal.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const { container } = render(TopicTabs);
    await fireEvent.click(container.querySelector('.tt-x'));
    expect(mocks.deck.deleteTopic).not.toHaveBeenCalled();
    await fireEvent.click(container.querySelector('.tt-x'));
    await vi.waitFor(() => expect(mocks.deck.deleteTopic).toHaveBeenCalledWith('p1', 'a'));
    await vi.waitFor(() => expect(topicsStore.active).toBe('all'));
  });

  it('sort history shows a busy state and disables the button until classification ends', async () => {
    let finish;
    mocks.records = [{ id: 1, kind: 'bubble', cls: 'user', text: 'fix PAY-1511', ts: 5 }];
    mocks.deck.classifyTopics.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const { container } = render(TopicTabs);
    const button = container.querySelector('[aria-label="Sort history into topics"]');
    await fireEvent.click(button);
    await tick();
    expect(mocks.deck.classifyTopics).toHaveBeenCalledWith('p1', [expect.objectContaining({ cls: 'user', text: 'fix PAY-1511', ts: 5 })]);
    expect(topicsStore.busy).toBe(true);
    expect(button.disabled).toBe(true);
    expect(button.querySelector('.spin')).toBeTruthy();
    finish({ topics: [topic('x', { key: 'PAY-1511' })] });
    await vi.waitFor(() => expect(topicsStore.busy).toBe(false));
    expect(topicsStore.topics.map((t) => t.id)).toEqual(['x']);
  });

  it('is hidden when no project is open', () => {
    chatHeader.active = false;
    const { container } = render(TopicTabs);
    expect(container.querySelector('#topic-tabs')).toBeNull();
  });
});
