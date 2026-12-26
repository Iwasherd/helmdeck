import { beforeEach, describe, expect, it, vi } from 'vitest';
import { state, sessionState } from '../../entities/session/session.js';
import { chatStore } from '../chat/model.svelte.js';
import { reviewStore } from '../review/model.svelte.js';
import { composerStore } from './model.svelte.js';
import { send } from './composer.js';
import { topicsStore } from '../topics/topics.svelte.js';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('composer send reliability', () => {
  beforeEach(() => {
    document.body.innerHTML = '<textarea id="input"></textarea>';
    localStorage.setItem('deck.kbAutoInject', 'off');
    globalThis.deck = {
      sendMessage: vi.fn(),
      updateProject: vi.fn(() => Promise.resolve()),
    };

    state.projects = [{ id: 'project-1', dir: '/repo' }];
    state.activeId = 'project-1';
    state.sessions.clear();
    sessionState('project-1').running = true;
    chatStore.records = [];
    composerStore.text = '';
    composerStore.attachments = [];
    composerStore.pastes = [];
    composerStore.sending = false;
    composerStore.lock = { active: false, label: '' };
    reviewStore.composerCtxByProject = {};
  });

  it('does not clear the draft or send twice while the first click is in flight', async () => {
    const pending = deferred();
    globalThis.deck.sendMessage.mockReturnValue(pending.promise);
    composerStore.text = 'keep this message';

    const first = send();
    await vi.waitFor(() => expect(globalThis.deck.sendMessage).toHaveBeenCalledTimes(1));

    expect(composerStore.sending).toBe(true);
    expect(composerStore.text).toBe('keep this message');
    expect(await send()).toBe(false);
    expect(globalThis.deck.sendMessage).toHaveBeenCalledTimes(1);
    expect(composerStore.text).toBe('keep this message');

    pending.resolve(undefined);
    expect(await first).toBe(true);
    expect(composerStore.sending).toBe(false);
    expect(composerStore.text).toBe('');
    expect(chatStore.records.filter((r) => r.cls === 'user')).toHaveLength(1);
  });

  it('keeps text and attachments when IPC rejects the message', async () => {
    globalThis.deck.sendMessage.mockRejectedValue(new Error('Session is not running'));
    const attachment = {
      path: '/tmp/screenshot.png',
      name: 'screenshot.png',
      mediaType: 'image/png',
      isImage: true,
      data: 'base64',
    };
    composerStore.text = 'retry me';
    composerStore.attachments = [attachment];

    expect(await send()).toBe(false);

    expect(composerStore.sending).toBe(false);
    expect(composerStore.text).toBe('retry me');
    expect(composerStore.attachments).toEqual([attachment]);
    expect(chatStore.records.some((r) => r.cls === 'user')).toBe(false);
    expect(chatStore.records.at(-1)?.text).toContain('Message was not sent: Session is not running');
  });

  describe('topic tabs', () => {
    const topic = { id: 'pay-aaaaaa', key: 'PAY-1511', title: 'Refund bug', kind: 'ticket', prompt: '', refs: [] };
    beforeEach(() => {
      globalThis.deck.addTopicRefs = vi.fn(() => Promise.resolve({ topics: [topic] }));
      Object.assign(topicsStore, { projectId: 'project-1', topics: [topic], active: topic.id, turns: {} });
    });

    it('prefixes only the agent content and files the user bubble under the topic', async () => {
      globalThis.deck.sendMessage.mockResolvedValue(undefined);
      composerStore.text = 'why does it fail?';
      expect(await send()).toBe(true);
      expect(globalThis.deck.sendMessage).toHaveBeenCalledWith('project-1', '[Deck topic tab: PAY-1511 — Refund bug]\n\nwhy does it fail?', expect.objectContaining({ taskId: '', text: 'why does it fail?' }));
      const bubble = chatStore.records.find((r) => r.cls === 'user');
      expect(bubble.text).toBe('why does it fail?');
      expect(globalThis.deck.addTopicRefs).toHaveBeenCalledWith('project-1', topic.id, [expect.objectContaining({ cls: 'user', ts: bubble.ts })]);
      expect(topicsStore.turns['project-1']).toEqual({ topicId: topic.id, startId: bubble.id });
    });

    it('keeps attachments and adds the prefix as a leading text block', async () => {
      globalThis.deck.sendMessage.mockResolvedValue(undefined);
      composerStore.text = 'see this';
      composerStore.attachments = [{ path: '/tmp/a.txt', name: 'a.txt', mediaType: 'text/plain', text: 'content' }];
      expect(await send()).toBe(true);
      const content = globalThis.deck.sendMessage.mock.calls[0][1];
      expect(content[0]).toEqual({ type: 'text', text: '[Deck topic tab: PAY-1511 — Refund bug]' });
      expect(content[1]).toEqual({ type: 'text', text: 'see this' });
      expect(content.some((b) => b.text?.includes('<attached_file name="a.txt"'))).toBe(true);
    });

    it('leaves slash commands untouched', async () => {
      globalThis.deck.sendMessage.mockResolvedValue(undefined);
      composerStore.text = '/compact';
      await send();
      expect(globalThis.deck.sendMessage).toHaveBeenLastCalledWith('project-1', '/compact');
    });

    it('sends plain content on the All tab', async () => {
      globalThis.deck.sendMessage.mockResolvedValue(undefined);
      topicsStore.active = 'all';
      composerStore.text = 'plain';
      await send();
      expect(globalThis.deck.sendMessage).toHaveBeenLastCalledWith('project-1', 'plain', expect.objectContaining({ taskId: '', text: 'plain' }));
      expect(globalThis.deck.addTopicRefs).not.toHaveBeenCalled();
    });
  });
});
