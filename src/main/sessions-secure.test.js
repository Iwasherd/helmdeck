import { describe, expect, it, vi } from 'vitest';

const queryMock = vi.fn(() => ({
  async* [Symbol.asyncIterator]() {},
}));

vi.mock('@anthropic-ai/claude-agent-sdk', () => ({ query: (...args) => queryMock(...args) }));
vi.mock('./store.js', () => ({ setLastSession: vi.fn() }));

const { SessionManager } = await import('./sessions.js');

describe('secure gateway session wiring', () => {
  it('adds the secure MCP, prompt note and PreToolUse guard for gateway-enabled projects', () => {
    const preToolUse = vi.fn();
    const createMcp = vi.fn(() => ({ type: 'sdk', name: 'deck-secure' }));
    const manager = new SessionManager({
      emit: vi.fn(),
      makeSecureGateway: (project) => (project.id === 'secure' ? { prompt: 'GATEWAY NOTE', preToolUse, createMcp } : null),
    });
    manager.start({ id: 'secure', dir: '/tmp' });
    const options = queryMock.mock.calls.at(-1)[0].options;
    expect(options.mcpServers.secure).toEqual({ type: 'sdk', name: 'deck-secure' });
    expect(options.hooks.PreToolUse[0].hooks).toEqual([preToolUse]);
    expect(options.systemPrompt.append).toContain('GATEWAY NOTE');
    manager.stop('secure');
  });

  it('leaves other projects unchanged', () => {
    const manager = new SessionManager({ emit: vi.fn(), makeSecureGateway: () => null });
    manager.start({ id: 'plain', dir: '/tmp' });
    const options = queryMock.mock.calls.at(-1)[0].options;
    expect(options.mcpServers).not.toHaveProperty('secure');
    expect(options).not.toHaveProperty('hooks');
    expect(options.systemPrompt.append).not.toContain('secure_sql');
    manager.stop('plain');
  });

  it('applies the guard to one-shot agents too', async () => {
    queryMock.mockImplementationOnce(() => ({
      async* [Symbol.asyncIterator]() { yield { type: 'result', subtype: 'success' }; },
    }));
    const preToolUse = vi.fn();
    const manager = new SessionManager({
      emit: vi.fn(),
      makeSecureGateway: () => ({ prompt: 'x', preToolUse, createMcp: vi.fn() }),
    });
    await manager.runOneShot({ id: 'secure', dir: '/tmp' }, { prompt: 'hi' });
    expect(queryMock.mock.calls.at(-1)[0].options.hooks.PreToolUse[0].hooks).toEqual([preToolUse]);
  });
});
