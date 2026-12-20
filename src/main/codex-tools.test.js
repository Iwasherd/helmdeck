import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  getReview: vi.fn(),
  postReply: vi.fn(),
  resolveThread: vi.fn(),
  createPR: vi.fn(),
  updatePR: vi.fn(),
  branchStatus: vi.fn(),
  fetchOrigin: vi.fn(),
  pushOriginBranch: vi.fn(),
  listPipelineDefinitions: vi.fn(),
  listPipelines: vi.fn(),
  getPipeline: vi.fn(),
  runPipeline: vi.fn(),
  retryPipeline: vi.fn(),
  cancelPipeline: vi.fn(),
  listPipelineJobs: vi.fn(),
  getPipelineJobLog: vi.fn(),
  listPipelineArtifacts: vi.fn(),
  downloadPipelineArtifact: vi.fn(),
  kbSearch: vi.fn(),
  kbGet: vi.fn(),
  kbSave: vi.fn(),
  kbPatch: vi.fn(),
  kbVisible: vi.fn(),
  kbStats: vi.fn(),
  kbAnonymize: vi.fn(),
}));

vi.mock('./forge.js', () => ({
  getReview: mocks.getReview,
  postReply: mocks.postReply,
  resolveThread: mocks.resolveThread,
  createPR: mocks.createPR,
  updatePR: mocks.updatePR,
  branchStatus: mocks.branchStatus,
  fetchOrigin: mocks.fetchOrigin,
  pushOriginBranch: mocks.pushOriginBranch,
  listPipelineDefinitions: mocks.listPipelineDefinitions,
  listPipelines: mocks.listPipelines,
  getPipeline: mocks.getPipeline,
  runPipeline: mocks.runPipeline,
  retryPipeline: mocks.retryPipeline,
  cancelPipeline: mocks.cancelPipeline,
  listPipelineJobs: mocks.listPipelineJobs,
  getPipelineJobLog: mocks.getPipelineJobLog,
  listPipelineArtifacts: mocks.listPipelineArtifacts,
  downloadPipelineArtifact: mocks.downloadPipelineArtifact,
}));

vi.mock('./kb.js', () => ({
  kbSearch: mocks.kbSearch,
  kbGet: mocks.kbGet,
  kbSave: mocks.kbSave,
  kbPatch: mocks.kbPatch,
  kbVisible: mocks.kbVisible,
  kbStats: mocks.kbStats,
  kbAnonymize: mocks.kbAnonymize,
}));

const { buildCodexDynamicTools } = await import('./codex-tools.js');

function tool(name, opts = {}) {
  return buildCodexDynamicTools({
    projectDir: (id) => `/repo/${id}`,
    ...opts,
  }).find((t) => t.name === name);
}

beforeEach(() => {
  for (const fn of Object.values(mocks)) fn.mockReset();
});

describe('buildCodexDynamicTools forge tools', () => {
  it('registers forge tools for Codex alongside Helmdeck tools', () => {
    const names = buildCodexDynamicTools({ projectDir: () => '/repo', debugManager: {} }).map((t) => t.name);
    expect(names).toContain('kb_search');
    expect(names).toContain('kb_anonymize');
    expect(names).toContain('forge_list_prs');
    expect(names).toContain('forge_list_threads');
    expect(names).toContain('forge_reply');
    expect(names).toContain('forge_resolve');
    expect(names).toContain('forge_create_pr');
    expect(names).toContain('forge_update_pr');
    expect(names).toContain('forge_branch_status');
    expect(names).toContain('forge_fetch_origin');
    expect(names).toContain('forge_push_origin');
    expect(names).toContain('forge_list_pipeline_definitions');
    expect(names).toContain('forge_list_pipelines');
    expect(names).toContain('forge_get_pipeline');
    expect(names).toContain('forge_run_pipeline');
    expect(names).toContain('forge_retry_pipeline');
    expect(names).toContain('forge_cancel_pipeline');
    expect(names).toContain('forge_list_pipeline_jobs');
    expect(names).toContain('forge_get_job_log');
    expect(names).toContain('forge_list_artifacts');
    expect(names).toContain('forge_download_artifact');
    expect(names).toContain('debug_toolchain_status');
    expect(names).toContain('debug_discover');
    expect(names).toContain('debug_launch');
    expect(names).toContain('debug_set_breakpoint');
    expect(names).toContain('debug_continue');
  });

  it('previews KB anonymization without applying by default', async () => {
    mocks.kbAnonymize.mockReturnValue({
      apply: false,
      mode: 'team',
      scanned: 2,
      changed: 1,
      replacements: { people: 1 },
      preview: [{ collection: 'default', id: 'kb1', fields: ['title'], titleBefore: '@alice profile', titleAfter: '@reviewer-001 profile' }],
    });
    const out = await tool('kb_anonymize').run({ collection: 'default' }, 'p1');
    expect(mocks.kbAnonymize).toHaveBeenCalledWith({ projectId: 'p1', collection: 'default', mode: 'team', includeGlobal: false, apply: false });
    expect(out).toContain('Previewed anonymization patches: 1/2');
    expect(out).toContain('@reviewer-001');
  });

  it('lists PRs using the current project dir by default', async () => {
    mocks.getReview.mockResolvedValue({
      status: 'ok',
      prs: [{ num: '#7', title: 'Fix auth', branch: 'feat/auth', base: 'main', ref: { provider: 'github', number: 7 } }],
    });
    const out = await tool('forge_list_prs').run({}, 'p1');
    expect(mocks.getReview).toHaveBeenCalledWith('/repo/p1');
    expect(out).toContain('#7');
    expect(out).toContain('feat/auth -> main');
  });

  it('lets dir target a sibling repo for review threads', async () => {
    mocks.getReview.mockResolvedValue({
      status: 'ok',
      meta: { title: 'MR', branch: 'feature', base: 'main', pr: { iid: 3 } },
      threads: [{ status: 'open', file: 'a.js', line: 4, ref: { provider: 'gitlab', iid: 3 }, comments: [{ name: 'rev', text: 'fix' }] }],
    });
    const out = await tool('forge_list_threads').run({ dir: '/svc/api', pr: { iid: 3 } }, 'p1');
    expect(mocks.getReview).toHaveBeenCalledWith('/svc/api', { iid: 3 });
    expect(out).toContain('a.js:4');
    expect(out).toContain('rev: fix');
  });

  it('forwards reply, resolve, create and update calls', async () => {
    mocks.createPR.mockResolvedValue({ number: 9, url: 'https://example/pr/9' });
    mocks.updatePR.mockResolvedValue({ url: 'https://example/pr/9' });
    await expect(tool('forge_reply').run({ ref: { threadId: 't' }, body: 'done' }, 'p1')).resolves.toBe('Replied.');
    await expect(tool('forge_resolve').run({ ref: { threadId: 't' }, resolved: false }, 'p1')).resolves.toBe('Reopened.');
    await expect(tool('forge_create_pr').run({ title: 'T', base: 'main' }, 'p1')).resolves.toContain('#9');
    await expect(tool('forge_update_pr').run({ ref: { number: 9 }, base: 'release' }, 'p1')).resolves.toContain('Updated');
    expect(mocks.postReply).toHaveBeenCalledWith('/repo/p1', { threadId: 't' }, 'done');
    expect(mocks.resolveThread).toHaveBeenCalledWith('/repo/p1', { threadId: 't' }, false);
    expect(mocks.createPR).toHaveBeenCalledWith('/repo/p1', { title: 'T', body: undefined, base: 'main', head: undefined });
    expect(mocks.updatePR).toHaveBeenCalledWith('/repo/p1', { number: 9 }, { title: undefined, body: undefined, base: 'release', state: undefined });
  });

  it('forwards local/origin branch sync calls', async () => {
    mocks.branchStatus.mockResolvedValue({ current: 'feat', remote: 'origin', local: [], origin: [] });
    mocks.fetchOrigin.mockResolvedValue({ ok: true, remote: 'origin', out: 'fetched' });
    mocks.pushOriginBranch.mockResolvedValue({ ok: true, remote: 'origin', branch: 'feat', out: 'pushed' });
    await expect(tool('forge_branch_status').run({}, 'p1')).resolves.toContain('Current: feat');
    await expect(tool('forge_fetch_origin').run({ prune: false }, 'p1')).resolves.toBe('fetched');
    await expect(tool('forge_push_origin').run({ branch: 'feat' }, 'p1')).resolves.toBe('pushed');
    expect(mocks.branchStatus).toHaveBeenCalledWith('/repo/p1', 'origin');
    expect(mocks.fetchOrigin).toHaveBeenCalledWith('/repo/p1', { remote: 'origin', prune: false });
    expect(mocks.pushOriginBranch).toHaveBeenCalledWith('/repo/p1', { branch: 'feat', remote: 'origin', setUpstream: true, forceWithLease: false });
  });

  it('forwards pipeline calls', async () => {
    const pipeRef = { provider: 'github', runId: 22 };
    const jobRef = { provider: 'github', jobId: 33 };
    const artifactRef = { provider: 'github', artifactId: 44 };
    mocks.listPipelineDefinitions.mockResolvedValue({ definitions: [{ name: 'CI', path: 'ci.yml', ref: { workflow: 11 } }] });
    mocks.listPipelines.mockResolvedValue({ pipelines: [{ id: 22, status: 'completed', conclusion: 'success', title: 'Build', refName: 'main', url: 'run', ref: pipeRef }] });
    mocks.getPipeline.mockResolvedValue({ pipeline: { id: 22, status: 'completed', conclusion: 'success', title: 'Build', url: 'run' }, jobs: [{ id: 33, status: 'completed', conclusion: 'success', name: 'test', ref: jobRef }] });
    mocks.runPipeline.mockResolvedValue({ message: 'Dispatched CI on main' });
    mocks.retryPipeline.mockResolvedValue({ message: 'Re-running pipeline.' });
    mocks.cancelPipeline.mockResolvedValue({ message: 'Cancel requested.' });
    mocks.listPipelineJobs.mockResolvedValue({ jobs: [{ id: 33, status: 'completed', conclusion: 'success', name: 'test', url: 'job', ref: jobRef }] });
    mocks.getPipelineJobLog.mockResolvedValue({ text: 'log', truncated: false });
    mocks.listPipelineArtifacts.mockResolvedValue({ artifacts: [{ name: 'dist', size: 3, ref: artifactRef }] });
    mocks.downloadPipelineArtifact.mockResolvedValue({ bytes: 3, path: '/tmp/dist.zip' });

    await expect(tool('forge_list_pipeline_definitions').run({}, 'p1')).resolves.toContain('CI');
    await expect(tool('forge_list_pipelines').run({ limit: 5 }, 'p1')).resolves.toContain('Build');
    await expect(tool('forge_get_pipeline').run({ ref: pipeRef }, 'p1')).resolves.toContain('test');
    await expect(tool('forge_run_pipeline').run({ workflow: 'ci.yml', ref: 'main' }, 'p1')).resolves.toContain('Dispatched');
    await expect(tool('forge_retry_pipeline').run({ ref: pipeRef }, 'p1')).resolves.toContain('Re-running');
    await expect(tool('forge_cancel_pipeline').run({ ref: pipeRef }, 'p1')).resolves.toContain('Cancel');
    await expect(tool('forge_list_pipeline_jobs').run({ ref: pipeRef }, 'p1')).resolves.toContain('test');
    await expect(tool('forge_get_job_log').run({ ref: jobRef }, 'p1')).resolves.toBe('log');
    await expect(tool('forge_list_artifacts').run({ ref: pipeRef }, 'p1')).resolves.toContain('dist');
    await expect(tool('forge_download_artifact').run({ ref: artifactRef, outDir: '/tmp' }, 'p1')).resolves.toContain('/tmp/dist.zip');

    expect(mocks.listPipelines).toHaveBeenCalledWith('/repo/p1', { ref: undefined, status: undefined, limit: 5 });
    expect(mocks.getPipeline).toHaveBeenCalledWith('/repo/p1', pipeRef);
    expect(mocks.runPipeline).toHaveBeenCalledWith('/repo/p1', { workflow: 'ci.yml', ref: 'main', inputs: undefined, variables: undefined });
    expect(mocks.retryPipeline).toHaveBeenCalledWith('/repo/p1', pipeRef, { failedOnly: false });
    expect(mocks.cancelPipeline).toHaveBeenCalledWith('/repo/p1', pipeRef);
    expect(mocks.listPipelineJobs).toHaveBeenCalledWith('/repo/p1', pipeRef);
    expect(mocks.getPipelineJobLog).toHaveBeenCalledWith('/repo/p1', jobRef, { maxChars: undefined });
    expect(mocks.listPipelineArtifacts).toHaveBeenCalledWith('/repo/p1', pipeRef);
    expect(mocks.downloadPipelineArtifact).toHaveBeenCalledWith('/repo/p1', artifactRef, { outDir: '/tmp' });
  });
});
