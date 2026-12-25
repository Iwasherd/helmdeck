import { describe, expect, it, vi } from 'vitest';
import { createLiveTranscriber, LiveTranscript } from './live-stt.js';

function setup({ connect = async () => {} } = {}) {
  let listener;
  const peer = { offer: async () => 'offer', connect: vi.fn(connect), push: vi.fn(async () => 0), close: vi.fn() };
  const codex = {
    request: vi.fn(async (method) => {
      if (method === 'thread/start') return { thread: { id: 't' } };
      if (method === 'thread/realtime/start') listener({ method: 'thread/realtime/sdp', params: { sdp: 'answer' } });
      return {};
    }),
    onThread: (_id, callback) => { listener = callback; return () => { listener = () => {}; }; },
  };
  const onText = vi.fn();
  const onError = vi.fn();
  const session = createLiveTranscriber(codex, async () => peer)({ lang: 'ru', onText, onError });
  return { session, codex, peer, onText, onError, note: (method, params) => listener({ method: `thread/realtime/${method}`, params }) };
}

describe('createLiveTranscriber', () => {
  it('uses a thread whose agent cannot do anything', async () => {
    const { codex, session } = setup();
    await vi.waitFor(() => expect(codex.request).toHaveBeenCalledWith('thread/realtime/start', expect.anything()));
    const [, params] = codex.request.mock.calls.find(([method]) => method === 'thread/start');
    expect(params).toMatchObject({ model: 'helmdeck-dictation-has-no-agent', sandbox: 'read-only', approvalPolicy: 'never', ephemeral: true });
    expect(params.dynamicTools).toBeUndefined();
    const [, voice] = codex.request.mock.calls.find(([method]) => method === 'thread/realtime/start');
    expect(voice.prompt).toContain('Transcribe the speech in Russian only.');
    session.close();
  });

  it('sends early audio after the connection and returns only the words of the user', async () => {
    const { session, peer, onText, note, codex } = setup();
    session.push(Buffer.from('ab'));
    session.push(Buffer.from('cd'));
    await vi.waitFor(() => expect(peer.push).toHaveBeenCalledWith(Buffer.from('abcd')));
    note('transcript/delta', { role: 'user', delta: ' Hello' });
    note('transcript/delta', { role: 'assistant', delta: ' Sure' });
    note('transcript/delta', { role: 'user', delta: ' world .' });
    expect(onText).toHaveBeenLastCalledWith('Hello world.');
    expect(await session.finish()).toBe('Hello world.');
    expect(peer.close).toHaveBeenCalled();
    expect(codex.request).toHaveBeenCalledWith('thread/realtime/stop', { threadId: 't' });
  });

  it('reports a failed session once and closes the page', async () => {
    const { session, peer, onError, note } = setup();
    await vi.waitFor(() => expect(peer.connect).toHaveBeenCalled());
    note('error', { message: 'limit reached' });
    await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    note('closed', {});
    expect(peer.close).toHaveBeenCalled();
    session.push(Buffer.from('ab'));
    await expect(session.finish()).rejects.toThrow('limit reached');
    expect(onError).toHaveBeenCalledTimes(1);
  });
});

describe('LiveTranscript', () => {
  it('removes sound tags', () => {
    const transcript = new LiveTranscript();
    transcript.delta(' Well, [laugh ]fine.');
    expect(transcript.text).toBe('Well, fine.');
  });

  it('joins turns and keeps the words that came before the end of the previous turn', () => {
    const transcript = new LiveTranscript();
    transcript.delta(' First turn');
    transcript.delta(' Second');
    transcript.done(' First turn');
    transcript.delta(' turn .');
    expect(transcript.text).toBe('First turn. Second turn.');
  });
});
