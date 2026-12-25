import { describe, expect, it, vi } from 'vitest';
import { createRemoteModelHandlers } from './remote-models.js';

function fixture() {
  const projects = [
    { id: 'one', engine: 'codex', codexModel: 'old' },
    { id: 'two', codexModel: 'old' },
    { id: 'three', engine: 'claude', model: 'old-claude' },
    { id: 'four', engine: 'grok' },
  ];
  const projectById = (id) => {
    const project = projects.find((p) => p.id === id);
    if (!project) throw new Error('Unknown project');
    return project;
  };
  const deps = {
    projectById,
    listProjects: () => projects,
    remoteProject: (p) => ({ ...p }),
    updateProject: vi.fn((id, patch) => {
      for (const p of projects) {
        if (p.id === id || ('codexModel' in patch && p.engine !== 'claude')) Object.assign(p, patch);
      }
    }),
    codex: {
      listModels: vi.fn(async () => [{ id: 'new', name: 'New Codex' }]),
      applyPreferences: vi.fn(),
    },
    sessions: { has: vi.fn(() => true), setModel: vi.fn(async () => true) },
    claudeModels: vi.fn(async () => [{ id: 'new-claude', name: 'New Claude' }]),
    agentState: vi.fn(() => ({ busy: false })),
    publish: vi.fn(),
  };
  const { codex, sessions, ...rest } = deps;
  const grok = { listModels: async () => [{ id: 'grok-4.6' }], has: () => true, setModel: vi.fn(async () => true) };
  const handlers = createRemoteModelHandlers({ ...rest, engines: { claude: sessions, codex, grok } });
  return { ...deps, grok, handlers, projects };
}

describe('mobile model selection', () => {
  it('uses the selected engine catalog and rejects stale engine/project ids', async () => {
    const f = fixture();
    expect(await f.handlers['engine.models']({ projectId: 'three', engine: 'claude' }))
      .toEqual([{ id: 'new-claude', name: 'New Claude' }]);
    expect(f.codex.listModels).not.toHaveBeenCalled();
    await expect(f.handlers['engine.models']({ projectId: 'three', engine: 'codex' })).rejects.toThrow('Agent changed');
    await expect(f.handlers['engine.models']({ projectId: 'missing', engine: 'codex' })).rejects.toThrow('Unknown project');
  });

  it('persists Codex defaults, updates live preferences, and publishes every affected project', async () => {
    const f = fixture();
    const result = await f.handlers['model.set']({ projectId: 'one', engine: 'codex', model: 'new' });
    expect(result.projects.map((p) => [p.id, p.codexModel])).toEqual([['one', 'new'], ['two', 'new']]);
    expect(f.codex.applyPreferences).toHaveBeenCalledWith({ codexModel: 'new' });
    expect(f.publish).toHaveBeenCalledTimes(2);
    expect(f.projects[2].model).toBe('old-claude');
  });

  it('changes a live Claude session before saving only its project', async () => {
    const f = fixture();
    const result = await f.handlers['model.set']({ projectId: 'three', engine: 'claude', model: 'new-claude' });
    expect(f.sessions.setModel).toHaveBeenCalledWith('three', 'new-claude');
    expect(result.projects).toEqual([{ id: 'three', engine: 'claude', model: 'new-claude' }]);
    expect(f.codex.applyPreferences).not.toHaveBeenCalled();
  });

  it('does not persist a failed live switch', async () => {
    const f = fixture();
    f.sessions.setModel.mockResolvedValue(false);
    await expect(f.handlers['model.set']({ projectId: 'three', engine: 'claude', model: 'new-claude' }))
      .rejects.toThrow('saved model was not changed');
    expect(f.updateProject).not.toHaveBeenCalled();
    expect(f.publish).not.toHaveBeenCalled();
  });

  it('returns the actionable CLI version error to the phone without saving', async () => {
    const f = fixture();
    f.sessions.setModel.mockRejectedValue(new Error('Claude Code 2.1.280 or newer is required'));
    await expect(f.handlers['model.set']({ projectId: 'three', engine: 'claude', model: 'new-claude' }))
      .rejects.toThrow('2.1.280 or newer');
    expect(f.updateProject).not.toHaveBeenCalled();
    expect(f.publish).not.toHaveBeenCalled();
  });

  it('can reset to default without a catalog or a running session', async () => {
    const f = fixture();
    f.sessions.has.mockReturnValue(false);
    await f.handlers['model.set']({ projectId: 'three', engine: 'claude', model: '' });
    expect(f.projects[2].model).toBe('');
    expect(f.sessions.setModel).not.toHaveBeenCalled();
    expect(f.claudeModels).not.toHaveBeenCalled();
  });

  it('rejects unavailable models and busy agents without mutations', async () => {
    const f = fixture();
    await expect(f.handlers['model.set']({ projectId: 'one', engine: 'codex', model: 'invented' }))
      .rejects.toThrow('not available');
    f.agentState.mockReturnValue({ busy: true });
    await expect(f.handlers['model.set']({ projectId: 'one', engine: 'codex', model: 'new' }))
      .rejects.toThrow('Wait for the agent');
    expect(f.updateProject).not.toHaveBeenCalled();
  });

  it('rechecks the engine after catalog fetch and serializes concurrent changes', async () => {
    const f = fixture();
    let resolve;
    f.codex.listModels.mockReturnValue(new Promise((done) => { resolve = done; }));
    const pending = f.handlers['model.set']({ projectId: 'one', engine: 'codex', model: 'new' });
    await expect(f.handlers['model.set']({ projectId: 'two', engine: 'codex', model: '' }))
      .rejects.toThrow('already in progress');
    f.projects[0].engine = 'claude';
    resolve([{ id: 'new' }]);
    await expect(pending).rejects.toThrow('Agent changed');
    expect(f.updateProject).not.toHaveBeenCalled();
  });

  it('changes the model of a Grok project only', async () => {
    const f = fixture();
    await f.handlers['model.set']({ projectId: 'four', engine: 'grok', model: 'grok-4.6' });
    expect(f.grok.setModel).toHaveBeenCalledWith('four', 'grok-4.6');
    expect(f.projects.find((p) => p.id === 'four').grokModel).toBe('grok-4.6');
    expect(f.publish).toHaveBeenCalledTimes(1);
    await expect(f.handlers['model.set']({ projectId: 'four', engine: 'codex', model: 'new' })).rejects.toThrow('Agent changed');
  });
});
