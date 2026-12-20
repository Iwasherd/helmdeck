import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync, tick } from 'svelte';
import { render, fireEvent, cleanup } from '@testing-library/svelte';
import ChatLog from './ChatLog.svelte';
import { chatStore } from './model.svelte.js';
import { rec } from '../../lib/chat-log.js';
import { state } from '../../entities/session/session.js';
import { summarizeToolInput } from './render.js';
import { topicsStore } from '../topics/topics.svelte.js';
import { recordHash } from '../../lib/record-hash.js';

const reset = () => {
  Object.assign(chatStore, { records: [], winStart: 0, rev: 0, scrollReq: 0 });
  Object.assign(state, { projects: [], activeId: null, sessions: new Map() });
  Object.assign(topicsStore, { projectId: null, topics: [], active: 'all', busy: false, error: '', turns: {} });
};
beforeEach(reset);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

// force a re-render the way app.js does (+ a synchronous flush to check the DOM)
function bump() { chatStore.rev += 1; flushSync(); }

describe('ChatLog', () => {
  it('shows the full MCP consent message and routes Allow/Deny clicks', async () => {
    const message = 'Allow access to the active Edge tab? '.repeat(15);
    const r = rec('perm', {
      requestId: 'codex:71', toolName: 'MCP confirmation',
      input: { serverName: 'playwright', message }, resolved: null,
    });
    chatStore.records = [r];
    const onAllow = vi.fn();
    const onDeny = vi.fn();
    const { container, getByRole } = render(ChatLog, { props: { summarize: summarizeToolInput, onAllow, onDeny } });
    expect(container.querySelector('.iact-input').textContent).toBe(`playwright\n${message}`);
    await fireEvent.click(getByRole('button', { name: 'Allow', exact: true }));
    expect(onAllow).toHaveBeenCalledWith(expect.objectContaining({ requestId: 'codex:71' }));
    await fireEvent.click(getByRole('button', { name: 'Deny', exact: true }));
    expect(onDeny).toHaveBeenCalledWith(expect.objectContaining({ requestId: 'codex:71' }));
  });

  it('renders user/assistant/info bubbles', () => {
    chatStore.records = [
      rec('bubble', { cls: 'user', text: 'hi there' }),
      rec('bubble', { cls: 'assistant', text: '**bold**', streaming: false }),
      rec('bubble', { cls: 'info', text: 'session started' }),
    ];
    const render2 = (node, text) => { node.textContent = `MD:${text}`; };
    const { container } = render(ChatLog, { props: { renderAssistant: render2 } });
    const msgs = [...container.querySelectorAll('.msg')];
    expect(msgs[0].className).toContain('user');
    expect(msgs[0].textContent.trim()).toBe('hi there');
    expect(msgs[1].className).toContain('md');
    expect(msgs[1].textContent.trim()).toBe('MD:**bold**'); // went through renderAssistant
    expect(msgs[2].className).toContain('info');
    expect(container.querySelector('#messages')).toBeTruthy();
  });

  it('streaming assistant bubble shows plain text, no md class', () => {
    chatStore.records = [rec('bubble', { cls: 'assistant', text: 'partial', streaming: true })];
    const { container } = render(ChatLog);
    const el = container.querySelector('.msg.assistant');
    expect(el.className).not.toContain('md');
    expect(el.textContent.trim()).toBe('partial');
  });

  it('does not reprocess completed tool cards while an adjacent answer streams', () => {
    chatStore.records = [
      ...Array.from({ length: 40 }, (_, i) => rec('tool', {
        toolId: `finished-${i}`, name: 'Read', input: { file_path: `/file-${i}.js` },
        status: 'done', resultText: 'unchanged tool output\n'.repeat(2000),
      })),
      rec('bubble', { cls: 'assistant', text: '', streaming: true }),
    ];
    const summarize = vi.fn((_, input) => input.file_path);
    const { container } = render(ChatLog, { props: { summarize } });
    const initialCalls = summarize.mock.calls.length;

    for (let i = 0; i < 10; i += 1) {
      chatStore.records.at(-1).text += ' next token';
      bump();
    }

    expect(container.querySelector('.msg.assistant').textContent).toContain('next token');
    expect(container.querySelectorAll('.tool-card')).toHaveLength(40);
    expect(summarize).toHaveBeenCalledTimes(initialCalls);
  });

  it('coalesces scroll requests into one layout measurement per frame', async () => {
    const frames = [];
    vi.stubGlobal('requestAnimationFrame', (callback) => { frames.push(callback); return frames.length; });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    chatStore.records = [rec('bubble', { cls: 'assistant', text: 'first', streaming: true })];
    const { container } = render(ChatLog);
    const feed = container.querySelector('#messages');
    const measure = vi.fn(() => 500);
    Object.defineProperty(feed, 'scrollHeight', { get: measure });

    for (let i = 0; i < 5; i += 1) {
      chatStore.records[0].text += ' next';
      bump();
      await tick();
    }

    expect(measure).not.toHaveBeenCalled();
    expect(frames).toHaveLength(1);
    frames.shift()();
    expect(measure).toHaveBeenCalledTimes(1);
    expect(feed.scrollTop).toBe(500);
  });

  it('follows late rendered content but stops following after the user scrolls up', async () => {
    const frames = [];
    vi.stubGlobal('requestAnimationFrame', (callback) => { frames.push(callback); return frames.length; });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    chatStore.records = [rec('bubble', { cls: 'assistant', text: 'answer', streaming: true })];
    const { container } = render(ChatLog);
    const feed = container.querySelector('#messages');
    let height = 500;
    Object.defineProperty(feed, 'scrollHeight', { get: () => height });
    Object.defineProperty(feed, 'clientHeight', { get: () => 100 });
    await tick();
    frames.shift()();

    height = 900;
    container.querySelector('.prose').append(document.createElement('svg'));
    await tick();
    expect(frames).toHaveLength(1);
    frames.shift()();
    expect(feed.scrollTop).toBe(900);

    feed.scrollTop = 100;
    await fireEvent.scroll(feed);
    height = 1200;
    chatStore.records[0].text += ' extra text';
    bump();
    await tick();
    expect(frames).toHaveLength(0);
    expect(feed.scrollTop).toBe(100);
  });

  it('info link bubble is clickable → onOpenLink', async () => {
    chatStore.records = [rec('bubble', { cls: 'info', text: 'auth', link: 'https://x.y/z' })];
    const onOpenLink = vi.fn();
    const { container } = render(ChatLog, { props: { onOpenLink } });
    await fireEvent.click(container.querySelector('.msg.info'));
    expect(onOpenLink).toHaveBeenCalledWith('https://x.y/z');
  });

  it('tool card: pending → result updates status + shows output on rev bump', async () => {
    const r = rec('tool', { toolId: 't1', name: 'Read', input: { file_path: '/a.js' }, status: 'pending', resultText: '' });
    chatStore.records = [r];
    const summarize = (n, i) => i.file_path;
    const { container } = render(ChatLog, { props: { summarize } });
    expect(container.querySelector('.tool-ico').className).toContain('pending');
    expect(container.querySelector('.tool-path').textContent).toBe('/a.js');
    expect(container.querySelector('.tool-output')).toBeFalsy();

    // result arrived — mutate the record in the store + rev++ (like applyEffect)
    const o = chatStore.records[0];
    o.status = 'done'; o.resultText = 'line one\nline two';
    bump();
    expect(container.querySelector('.tool-ico').className).toContain('done');
    const out = container.querySelector('.tool-output');
    expect(out).toBeTruthy();
    expect(out.textContent).toBe('line one\nline two');
  });

  it('tool card: long output starts collapsed and toggles', async () => {
    const long = Array.from({ length: 20 }, (_, i) => `l${i}`).join('\n');
    const r = rec('tool', { toolId: 't2', name: 'Bash', input: {}, status: 'done', resultText: long });
    chatStore.records = [r];
    const { container } = render(ChatLog);
    const out = container.querySelector('.tool-output');
    expect(out.hidden).toBe(true); // >12 lines -> collapsed
    expect(container.querySelector('.tool-toggle').textContent).toContain('20 lines');
    await fireEvent.click(container.querySelector('.tool-toggle'));
    expect(container.querySelector('.tool-output').hidden).toBe(false);
  });

  it('tool card: builds edit preview via buildPreview callback', () => {
    const r = rec('tool', { toolId: 't3', name: 'Edit', input: { old_string: 'a', new_string: 'b' }, status: 'pending', resultText: '' });
    chatStore.records = [r];
    const buildPreview = vi.fn(() => { const d = document.createElement('div'); d.className = 'tool-diff'; return d; });
    const { container } = render(ChatLog, { props: { buildPreview } });
    expect(buildPreview).toHaveBeenCalledWith('Edit', r.input);
    expect(container.querySelector('.tool-diff')).toBeTruthy();
  });

  it('user bubble shows shortened paste previews instead of a pasted-count line', () => {
    chatStore.records = [rec('bubble', {
      cls: 'user',
      text: 'please inspect',
      pastes: [{ id: 'p1', chars: 437, lines: 12, preview: '@@ -1 +1 @@\n-old\n+new' }],
    })];
    const { container } = render(ChatLog);
    expect(container.querySelector('.bubble-text').textContent).toBe('please inspect');
    expect(container.querySelector('.bubble-paste pre').textContent).toContain('-old');
    expect(container.textContent).not.toContain('pasted 437 chars');
  });

  it('renders simple user markdown lists as semantic lists', () => {
    chatStore.records = [rec('bubble', { cls: 'user', text: '1. first\n2. second wraps naturally\n3. third' })];
    const { container } = render(ChatLog);
    const list = container.querySelector('.bubble-list');
    expect(list?.tagName).toBe('OL');
    expect([...list.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['first', 'second wraps naturally', 'third']);
  });

  it('trace cache card refreshes via callback', async () => {
    chatStore.records = [rec('traceCached', { symbol: 'sendMessage', filePath: '/repo/app.js', mins: 7 })];
    const onTraceRefresh = vi.fn();
    const { container } = render(ChatLog, { props: { onTraceRefresh } });
    expect(container.querySelector('.trace-cached').textContent).toContain('sendMessage');
    expect(container.querySelector('.trace-cached').textContent).toContain('7m ago');
    await fireEvent.click(container.querySelector('.trace-refresh'));
    expect(onTraceRefresh).toHaveBeenCalledWith('sendMessage', '/repo/app.js');
  });

  it('permission card: Allow / Deny / Allow all fire callbacks; resolved hides actions', async () => {
    const r = rec('perm', { requestId: 'q1', toolName: 'Bash', input: { command: 'ls' }, decisionReason: 'why', resolved: null });
    chatStore.records = [r];
    const onAllow = vi.fn(); const onDeny = vi.fn(); const onAllowAll = vi.fn();
    const summarize = (n, i) => i.command;
    const { container } = render(ChatLog, { props: { onAllow, onDeny, onAllowAll, summarize } });
    expect(container.querySelector('.iact-input').textContent).toBe('ls');
    expect(container.querySelector('.iact-reason').textContent).toBe('why');
    const btns = container.querySelectorAll('.iact button');
    await fireEvent.click(btns[0]); expect(onAllow.mock.calls[0][0].requestId).toBe('q1');
    await fireEvent.click(btns[1]); expect(onDeny.mock.calls[0][0].requestId).toBe('q1');
    await fireEvent.click(btns[2]); expect(onAllowAll.mock.calls[0][0].requestId).toBe('q1');

    chatStore.records[0].resolved = '✓ Allowed'; bump();
    expect(container.querySelector('.perm-card').className).toContain('resolved');
    expect(container.querySelector('.iact')).toBeFalsy();
    expect(container.querySelector('.iact-done').textContent).toBe('✓ Allowed');
  });

  it('question card: select option then submit collects answers', async () => {
    const r = rec('question', {
      requestId: 'qq1', input: { foo: 1 }, resolved: null,
      questions: [{ question: 'Pick one?', multiSelect: false, options: [{ label: 'A' }, { label: 'B', description: 'bee' }] }],
      picks: [null],
    });
    chatStore.records = [r];
    const onQuestionSubmit = vi.fn();
    const { container } = render(ChatLog, { props: { onQuestionSubmit } });
    const opts = container.querySelectorAll('.q-option');
    expect(opts.length).toBe(2);
    await fireEvent.click(opts[1]);
    expect(container.querySelectorAll('.q-option')[1].className).toContain('selected');
    await fireEvent.click(container.querySelector('.iact-primary'));
    expect(onQuestionSubmit.mock.calls[0][0].requestId).toBe('qq1');
    expect(onQuestionSubmit.mock.calls[0][1]).toEqual({ 'Pick one?': 'B' });
  });

  it('question card labels the active engine', () => {
    const r = rec('question', {
      requestId: 'qq-engine', input: {}, resolved: null,
      engineLabel: 'Codex',
      questions: [{ question: 'Pick one?', options: [{ label: 'A' }] }],
      picks: [null],
    });
    chatStore.records = [r];
    const { container } = render(ChatLog);
    expect(container.querySelector('.iact-head').textContent).toBe('Codex is asking:');
  });

  it('question card: custom answer overrides selected single-choice option', async () => {
    const r = rec('question', {
      requestId: 'qq-custom', input: {}, resolved: null,
      questions: [{ question: 'Pick one?', multiSelect: false, options: [{ label: 'A' }, { label: 'B' }, { label: 'C' }] }],
      picks: [null],
      customAnswers: [''],
    });
    chatStore.records = [r];
    const onQuestionSubmit = vi.fn();
    const { container } = render(ChatLog, { props: { onQuestionSubmit } });
    expect(container.querySelectorAll('.q-option').length).toBe(3);
    await fireEvent.click(container.querySelectorAll('.q-option')[0]);
    await fireEvent.input(container.querySelector('.q-custom input'), { target: { value: 'My own answer' } });
    await fireEvent.click(container.querySelector('.iact-primary'));
    expect(onQuestionSubmit.mock.calls[0][1]).toEqual({ 'Pick one?': 'My own answer' });
  });

  it('question card: multiSelect accumulates labels', async () => {
    const r = rec('question', {
      requestId: 'qq2', input: {}, resolved: null,
      questions: [{ question: 'Many?', multiSelect: true, options: [{ label: 'X' }, { label: 'Y' }, { label: 'Z' }] }],
      picks: [[]],
    });
    chatStore.records = [r];
    const onQuestionSubmit = vi.fn();
    const { container } = render(ChatLog, { props: { onQuestionSubmit } });
    const opts = container.querySelectorAll('.q-option');
    await fireEvent.click(opts[0]);
    await fireEvent.click(opts[2]);
    await fireEvent.click(container.querySelector('.iact-primary'));
    expect(onQuestionSubmit.mock.calls[0][0].requestId).toBe('qq2');
    expect(onQuestionSubmit.mock.calls[0][1]).toEqual({ 'Many?': 'X, Z' });
  });

  it('question card: custom answer is appended to multi-select answers', async () => {
    const r = rec('question', {
      requestId: 'qq-multi-custom', input: {}, resolved: null,
      questions: [{ question: 'Many?', multiSelect: true, options: [{ label: 'X' }, { label: 'Y' }] }],
      picks: [[]],
      customAnswers: [''],
    });
    chatStore.records = [r];
    const onQuestionSubmit = vi.fn();
    const { container } = render(ChatLog, { props: { onQuestionSubmit } });
    await fireEvent.click(container.querySelectorAll('.q-option')[0]);
    await fireEvent.input(container.querySelector('.q-custom input'), { target: { value: 'Z custom' } });
    await fireEvent.click(container.querySelector('.iact-primary'));
    expect(onQuestionSubmit.mock.calls[0][1]).toEqual({ 'Many?': 'X, Z custom' });
  });

  it('prompt card toggles full text', async () => {
    chatStore.records = [rec('prompt', { label: 'Summarize', fullText: 'big prompt body', open: false })];
    const { container } = render(ChatLog);
    expect(container.querySelector('.pc-body').hidden).toBe(true);
    await fireEvent.click(container.querySelector('.pc-head'));
    expect(container.querySelector('.pc-body').hidden).toBe(false);
    expect(container.querySelector('.pc-body').textContent).toBe('big prompt body');
  });

  it('virtualization: renders only records from winStart', () => {
    chatStore.records = Array.from({ length: 10 }, (_, i) => rec('bubble', { cls: 'user', text: `m${i}` }));
    chatStore.winStart = 7;
    const { container } = render(ChatLog);
    const msgs = [...container.querySelectorAll('.msg')];
    expect(msgs.map((m) => m.textContent.trim())).toEqual(['m7', 'm8', 'm9']);
  });

  describe('topic tabs', () => {
    const topic = (h) => ({ id: 't-1', key: 'PAY-1', title: 'Pay', kind: 'ticket', prompt: '', refs: h.map((x) => ({ ts: 1, h: x, cls: 'user' })) });

    it('shows only referenced messages on a topic tab and everything on All', async () => {
      chatStore.records = [
        rec('bubble', { cls: 'user', text: 'about payments' }),
        rec('bubble', { cls: 'user', text: 'unrelated' }),
        rec('tool', { toolId: 't', name: 'Read', status: 'done', resultText: '' }),
      ];
      Object.assign(topicsStore, { projectId: 'p', topics: [topic([recordHash('user', 'about payments')])], active: 't-1' });
      const { container } = render(ChatLog, { props: { summarize: summarizeToolInput } });
      let msgs = [...container.querySelectorAll('.msg')];
      expect(msgs.map((m) => m.textContent.trim())).toEqual(['about payments']);
      expect(container.querySelector('.tool-card')).toBeNull();
      topicsStore.active = 'all';
      await tick();
      msgs = [...container.querySelectorAll('.msg')];
      expect(msgs).toHaveLength(2);
      expect(container.querySelector('.tool-card')).toBeTruthy();
    });

    it('shows the empty state for a topic without messages', () => {
      chatStore.records = [rec('bubble', { cls: 'user', text: 'something' })];
      Object.assign(topicsStore, { projectId: 'p', topics: [topic([])], active: 't-1' });
      const { container } = render(ChatLog);
      expect(container.querySelector('.topic-empty').textContent).toBe('No messages in this topic yet.');
    });

    it('keeps a pending permission card visible on a topic tab', () => {
      chatStore.records = [rec('perm', { requestId: 'r1', toolName: 'Bash', input: {}, resolved: null })];
      Object.assign(topicsStore, { projectId: 'p', topics: [topic([])], active: 't-1' });
      const { container } = render(ChatLog, { props: { summarize: summarizeToolInput } });
      expect(container.querySelector('.perm-card')).toBeTruthy();
      expect(container.querySelector('.topic-empty')).toBeNull();
    });
  });
});
