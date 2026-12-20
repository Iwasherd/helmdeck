// Request-shaping tests for the PR-management ops (create / update / list branches). The git
// remote+branch (execFile) and the stored token (forge-auth) are mocked so we can assert the exact
// HTTP call the provider client issues, without touching the network or a real checkout.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({ remote: 'git@github.com:owner/repo.git', branch: 'feature-x', calls: [] }));

vi.mock('./forge-auth.js', () => ({
  getToken: () => 'tok',
  getLogin: () => 'me',
}));

// promisify(execFile) default form: resolve with the single value passed after err → pass {stdout}.
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal();
  const execFile = (_cmd, args, opts, cb) => {
    const callback = typeof opts === 'function' ? opts : cb;
    h.calls.push(args);
    let stdout = '';
    if (args.includes('rev-parse')) stdout = h.branch + '\n';
    else if (args.includes('remote')) stdout = h.remote + '\n';
    else if (args.includes('for-each-ref')) stdout = [
      'feature-x\torigin/feature-x\tabc123',
      'main\torigin/main\tdef456',
      'origin/feature-x\t\tabc123',
      'origin/main\t\tfff999',
    ].join('\n') + '\n';
    else if (args.includes('rev-list')) stdout = args.at(-1).includes('main...origin/main') ? '0\t2\n' : '0\t0\n';
    else if (args.includes('fetch')) stdout = 'fetched\n';
    else if (args.includes('push')) stdout = 'pushed\n';
    callback(null, { stdout, stderr: '' });
  };
  return { ...actual, default: { ...actual.default, execFile }, execFile };
});

// Treat any "<dir>/.git" as an existing repo so discoverRepos sees a single repo at the test dir.
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal();
  const existsSync = (p) => String(p).endsWith('.git');
  return { ...actual, default: { ...actual.default, existsSync }, existsSync };
});

import {
  createPR, updatePR, listBranches, getReview, branchStatus, fetchOrigin, pushOriginBranch,
  listPipelineDefinitions, listPipelines, getPipeline, runPipeline, retryPipeline, cancelPipeline,
  listPipelineJobs, getPipelineJobLog, listPipelineArtifacts, downloadPipelineArtifact,
  listMergeRequests, getMergeRequest, rerequestReview,
} from './forge.js';

const okJson = (obj) => ({ ok: true, status: 200, json: async () => obj, text: async () => '' });
const okText = (text) => ({ ok: true, status: 200, text: async () => text, arrayBuffer: async () => {
  const b = Buffer.from(text);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
} });
const okJsonHeaders = (obj, headers = {}) => ({
  ok: true,
  status: 200,
  json: async () => obj,
  text: async () => '',
  headers: { get: (name) => headers[String(name).toLowerCase()] || '' },
});

beforeEach(() => {
  h.remote = 'git@github.com:owner/repo.git';
  h.branch = 'feature-x';
  h.calls = [];
  global.fetch = vi.fn(async () => okJson({}));
});

describe('createPR', () => {
  it('GitHub: POST /pulls with title/body/head(=current branch)/base', async () => {
    global.fetch = vi.fn(async () => okJson({ html_url: 'https://gh/pr/7', number: 7 }));
    const r = await createPR('/repo', { title: 'T', body: 'B', base: 'main' });
    expect(r).toEqual({ ok: true, url: 'https://gh/pr/7', number: 7 });
    const [url, opts] = global.fetch.mock.calls[0];
    expect(url).toBe('https://api.github.com/repos/owner/repo/pulls');
    expect(opts.method).toBe('POST');
    expect(opts.headers.Authorization).toBe('Bearer tok');
    expect(JSON.parse(opts.body)).toEqual({ title: 'T', body: 'B', head: 'feature-x', base: 'main' });
  });

  it('GitLab: POST /merge_requests with source/target branch + description', async () => {
    h.remote = 'git@gitlab.com:group/sub/repo.git';
    global.fetch = vi.fn(async () => okJson({ web_url: 'https://gl/mr/3', iid: 3 }));
    const r = await createPR('/repo', { title: 'T', body: 'B', base: 'main', head: 'topic' });
    expect(r).toEqual({ ok: true, url: 'https://gl/mr/3', iid: 3 });
    const [url, opts] = global.fetch.mock.calls[0];
    expect(url).toBe('https://gitlab.com/api/v4/projects/group%2Fsub%2Frepo/merge_requests');
    expect(opts.headers['PRIVATE-TOKEN']).toBe('tok');
    expect(JSON.parse(opts.body)).toEqual({ title: 'T', description: 'B', source_branch: 'topic', target_branch: 'main' });
  });

  it('rejects when source and base are identical', async () => {
    await expect(createPR('/repo', { title: 'T', base: 'feature-x' })).rejects.toThrow(/same/i);
  });
});

describe('updatePR', () => {
  it('GitHub: PATCH the PR; base + state map straight through', async () => {
    global.fetch = vi.fn(async () => okJson({ html_url: 'https://gh/pr/7' }));
    await updatePR('/repo', { provider: 'github', dir: '/repo', number: 7 }, { base: 'develop', state: 'closed' });
    const [url, opts] = global.fetch.mock.calls[0];
    expect(url).toBe('https://api.github.com/repos/owner/repo/pulls/7');
    expect(opts.method).toBe('PATCH');
    expect(JSON.parse(opts.body)).toEqual({ base: 'develop', state: 'closed' });
  });

  it('GitLab: PUT the MR; base→target_branch, state→state_event(close)', async () => {
    h.remote = 'git@gitlab.com:group/repo.git';
    global.fetch = vi.fn(async () => okJson({ web_url: 'https://gl/mr/3' }));
    await updatePR('/repo', { provider: 'gitlab', dir: '/repo', iid: 3 }, { title: 'New', base: 'develop', state: 'closed' });
    const [url, opts] = global.fetch.mock.calls[0];
    expect(url).toBe('https://gitlab.com/api/v4/projects/group%2Frepo/merge_requests/3');
    expect(opts.method).toBe('PUT');
    expect(JSON.parse(opts.body)).toEqual({ title: 'New', target_branch: 'develop', state_event: 'close' });
  });

  it('GitLab: state open → state_event reopen', async () => {
    h.remote = 'git@gitlab.com:group/repo.git';
    global.fetch = vi.fn(async () => okJson({ web_url: 'x' }));
    await updatePR('/repo', { provider: 'gitlab', dir: '/repo', iid: 3 }, { state: 'open' });
    expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({ state_event: 'reopen' });
  });
});

describe('listBranches', () => {
  it('GitHub: maps /branches → names + current branch', async () => {
    global.fetch = vi.fn(async () => okJson([{ name: 'main' }, { name: 'develop' }]));
    const r = await listBranches('/repo');
    expect(r).toEqual({ branches: ['main', 'develop'], current: 'feature-x' });
    expect(global.fetch.mock.calls[0][0]).toBe('https://api.github.com/repos/owner/repo/branches?per_page=100');
  });

  it('tolerant: returns empty list (never throws) when the API call fails', async () => {
    global.fetch = vi.fn(async () => ({ ok: false, status: 500, text: async () => 'boom', json: async () => ({}) }));
    const r = await listBranches('/repo');
    expect(r).toEqual({ branches: [], current: 'feature-x' });
  });
});

describe('local/origin branch sync helpers', () => {
  it('branchStatus maps local and origin refs with ahead/behind', async () => {
    const r = await branchStatus('/repo');
    expect(r.current).toBe('feature-x');
    expect(r.origin.map((b) => b.name)).toEqual(['feature-x', 'main']);
    expect(r.local).toMatchObject([
      { name: 'feature-x', upstream: 'origin/feature-x', origin: 'origin/feature-x', sync: 'same', ahead: 0, behind: 0 },
      { name: 'main', upstream: 'origin/main', origin: 'origin/main', sync: 'behind', ahead: 0, behind: 2 },
    ]);
  });

  it('fetchOrigin runs git fetch --prune origin by default', async () => {
    const r = await fetchOrigin('/repo');
    expect(r).toEqual({ ok: true, remote: 'origin', out: 'fetched' });
    expect(h.calls.at(-1)).toEqual(['-C', '/repo', 'fetch', '--prune', 'origin']);
  });

  it('pushOriginBranch pushes the current branch to origin and sets upstream', async () => {
    const r = await pushOriginBranch('/repo');
    expect(r).toEqual({ ok: true, remote: 'origin', branch: 'feature-x', out: 'pushed' });
    expect(h.calls.at(-1)).toEqual(['-C', '/repo', 'push', '-u', 'origin', 'feature-x']);
  });
});

describe('pipeline helpers', () => {
  it('GitHub: lists workflows and runs, then loads jobs for a run', async () => {
    global.fetch = vi.fn(async (url) => {
      const s = String(url);
      if (/\/actions\/workflows\?/.test(s)) return okJson({ workflows: [{ id: 11, name: 'CI', path: '.github/workflows/ci.yml', state: 'active', html_url: 'wf' }] });
      if (/\/actions\/runs\?/.test(s)) return okJson({ workflow_runs: [{ id: 22, name: 'CI', display_title: 'Build', head_branch: 'feature-x', status: 'completed', conclusion: 'success', html_url: 'run' }] });
      if (/\/actions\/runs\/22$/.test(s)) return okJson({ id: 22, name: 'CI', display_title: 'Build', head_branch: 'feature-x', status: 'completed', conclusion: 'success', html_url: 'run' });
      if (/\/actions\/runs\/22\/jobs/.test(s)) return okJson({ jobs: [{ id: 33, name: 'test', status: 'completed', conclusion: 'success', html_url: 'job' }] });
      return okJson({});
    });

    const defs = await listPipelineDefinitions('/repo');
    expect(defs.definitions[0]).toMatchObject({ name: 'CI', ref: { provider: 'github', workflow: 11 } });
    const runs = await listPipelines('/repo', { ref: 'feature-x', limit: 5 });
    expect(global.fetch.mock.calls[1][0]).toBe('https://api.github.com/repos/owner/repo/actions/runs?per_page=5&branch=feature-x');
    expect(runs.pipelines[0].ref).toMatchObject({ provider: 'github', runId: 22 });
    const detail = await getPipeline('/repo', runs.pipelines[0].ref);
    expect(detail.jobs[0].ref).toMatchObject({ provider: 'github', runId: 22, jobId: 33 });
  });

  it('GitHub: dispatches, retries, cancels, reads logs and downloads artifacts', async () => {
    global.fetch = vi.fn(async (url) => {
      const s = String(url);
      if (/\/dispatches$/.test(s)) return { ok: true, status: 204, text: async () => '' };
      if (/\/rerun-failed-jobs$/.test(s)) return { ok: true, status: 201, json: async () => ({}), text: async () => '' };
      if (/\/cancel$/.test(s)) return { ok: true, status: 202, json: async () => ({}), text: async () => '' };
      if (/\/jobs\/33\/logs$/.test(s)) return okText('line1\nline2');
      if (/\/runs\/22\/artifacts/.test(s)) return okJson({ artifacts: [{ id: 44, name: 'dist', size_in_bytes: 3, expired: false }] });
      if (/\/artifacts\/44\/zip$/.test(s)) return okText('zip');
      return okJson({});
    });

    await expect(runPipeline('/repo', { workflow: 'ci.yml', ref: 'main', inputs: { smoke: true } })).resolves.toMatchObject({ ok: true, provider: 'github' });
    expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({ ref: 'main', inputs: { smoke: true } });
    await retryPipeline('/repo', { provider: 'github', runId: 22 }, { failedOnly: true });
    expect(global.fetch.mock.calls[1][0]).toBe('https://api.github.com/repos/owner/repo/actions/runs/22/rerun-failed-jobs');
    await cancelPipeline('/repo', { provider: 'github', runId: 22 });
    const log = await getPipelineJobLog('/repo', { provider: 'github', jobId: 33 });
    expect(log.text).toBe('line1\nline2');
    const artifacts = await listPipelineArtifacts('/repo', { provider: 'github', runId: 22 });
    expect(artifacts.artifacts[0].ref).toMatchObject({ provider: 'github', artifactId: 44 });
    const saved = await downloadPipelineArtifact('/repo', artifacts.artifacts[0].ref, { outDir: '/tmp/deck-test-artifacts' });
    expect(saved).toMatchObject({ ok: true, provider: 'github', artifactId: 44, bytes: 3 });
  });

  it('GitLab: creates pipelines, lists jobs, reads traces and downloads job artifacts', async () => {
    h.remote = 'git@gitlab.com:group/repo.git';
    global.fetch = vi.fn(async (url) => {
      const s = String(url);
      if (/\/pipeline$/.test(s)) return okJson({ id: 55, ref: 'feature-x', status: 'pending', web_url: 'pipe' });
      if (/\/pipelines\?/.test(s)) return okJson([{ id: 55, ref: 'feature-x', status: 'success', web_url: 'pipe' }]);
      if (/\/pipelines\/55\/jobs/.test(s)) return okJson([{ id: 66, name: 'build', stage: 'test', status: 'success', web_url: 'job', artifacts_file: { filename: 'build.zip', size: 4 } }]);
      if (/\/jobs\/66\/trace$/.test(s)) return okText('trace');
      if (/\/jobs\/66\/artifacts$/.test(s)) return okText('zips');
      return okJson({});
    });

    const started = await runPipeline('/repo', { variables: { ENV: 'test' } });
    expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({ ref: 'feature-x', variables: [{ key: 'ENV', value: 'test' }] });
    expect(started.pipeline.ref).toMatchObject({ provider: 'gitlab', pipelineId: 55 });
    const pipelines = await listPipelines('/repo');
    expect(pipelines.pipelines[0].ref.pipelineId).toBe(55);
    const jobs = await listPipelineJobs('/repo', pipelines.pipelines[0].ref);
    expect(jobs.jobs[0].ref).toMatchObject({ provider: 'gitlab', pipelineId: 55, jobId: 66 });
    await expect(getPipelineJobLog('/repo', jobs.jobs[0].ref)).resolves.toMatchObject({ text: 'trace' });
    const artifacts = await listPipelineArtifacts('/repo', pipelines.pipelines[0].ref);
    expect(artifacts.artifacts[0].ref).toMatchObject({ provider: 'gitlab', jobId: 66 });
    const saved = await downloadPipelineArtifact('/repo', artifacts.artifacts[0].ref, { outDir: '/tmp/deck-test-artifacts' });
    expect(saved).toMatchObject({ ok: true, provider: 'gitlab', jobId: 66, bytes: 4 });
  });
});

describe('getReview (single repo): lists my PRs and selects mine, not others', () => {
  // Route fetch by URL: pulls list, the chosen PR's files, and the GraphQL threads query.
  function routeFetch() {
    return vi.fn(async (url, opts) => {
      if (String(url).endsWith('/graphql')) return okJson({ data: { repository: { pullRequest: { reviewThreads: { nodes: [] } } } } });
      if (/\/pulls\/7\/files/.test(url)) return okJson([{ filename: 'a.js', status: 'modified', additions: 1, deletions: 0, patch: '@@ -1 +1 @@\n+x' }]);
      if (/\/pulls\?state=open/.test(url)) return okJson([
        { number: 7, title: 'Mine', user: { login: 'me' }, head: { ref: 'feature-x' }, base: { ref: 'main' }, html_url: 'u7', state: 'open' },
        { number: 8, title: 'Theirs', user: { login: 'bob' }, head: { ref: 'other' }, base: { ref: 'main' }, html_url: 'u8', state: 'open' },
      ]);
      return okJson({});
    });
  }

  it('marks mine vs others and auto-selects my current-branch PR', async () => {
    global.fetch = routeFetch();
    const r = await getReview('/repo');
    expect(r.status).toBe('ok');
    expect(r.meta.pr).toMatchObject({ provider: 'github', number: 7 }); // mine, current branch — not #8
    const byNum = Object.fromEntries(r.prs.map((p) => [p.num, p]));
    expect(byNum['#7'].mine).toBe(true);
    expect(byNum['#8'].mine).toBe(false);
    expect(byNum['#8'].author).toBe('bob');
  });

  it('an explicit selection can still target any PR (e.g. #8)', async () => {
    global.fetch = vi.fn(async (url) => {
      if (String(url).endsWith('/graphql')) return okJson({ data: { repository: { pullRequest: { reviewThreads: { nodes: [] } } } } });
      if (/\/pulls\/8\/files/.test(url)) return okJson([]);
      if (/\/pulls\?state=open/.test(url)) return okJson([
        { number: 7, title: 'Mine', user: { login: 'me' }, head: { ref: 'feature-x' }, base: { ref: 'main' }, html_url: 'u7', state: 'open' },
        { number: 8, title: 'Theirs', user: { login: 'bob' }, head: { ref: 'other' }, base: { ref: 'main' }, html_url: 'u8', state: 'open' },
      ]);
      return okJson({});
    });
    const r = await getReview('/repo', { number: 8 });
    expect(r.meta.pr.number).toBe(8);
  });

  it('GitLab: loads all discussion pages for the selected MR', async () => {
    h.remote = 'git@gitlab.com:group/repo.git';
    global.fetch = vi.fn(async (url) => {
      const s = String(url);
      if (/merge_requests\?state=opened/.test(s)) return okJson([{ iid: 3, title: 'MR', author: { username: 'me' }, source_branch: 'feature-x', target_branch: 'main', web_url: 'u' }]);
      if (/merge_requests\/3\/changes/.test(s)) return okJson({ changes: [{ new_path: 'a.js', diff: '@@ -1 +1 @@\n+x' }] });
      if (/discussions\?per_page=100&page=1/.test(s)) return okJsonHeaders([{
        id: 'd1',
        notes: [{ body: 'first', author: { username: 'rev' }, created_at: new Date().toISOString(), position: { new_path: 'a.js', new_line: 1 } }],
      }], { 'x-next-page': '2' });
      if (/discussions\?per_page=100&page=2/.test(s)) return okJsonHeaders([{
        id: 'd2',
        notes: [{ body: 'second', author: { username: 'rev' }, created_at: new Date().toISOString(), position: { new_path: 'a.js', new_line: 1 } }],
      }]);
      return okJson({});
    });

    const r = await getReview('/repo');

    expect(r.status).toBe('ok');
    expect(r.threads.map((t) => t.id)).toEqual(['d1', 'd2']);
  });
});

describe('GitLab merge request list', () => {
  const node = {
    iid: '4347', title: 'Reply to quote status inquiries', webUrl: 'https://gitlab.com/g/repo/-/merge_requests/4347',
    createdAt: '2026-10-22T10:00:00Z', updatedAt: '2026-10-27T08:00:00Z', draft: false, conflicts: true, state: 'opened',
    sourceBranch: 'air-3557', targetBranch: 'main', detailedMergeStatus: 'NOT_APPROVED', userNotesCount: 4,
    approved: false, approvalsRequired: 1, approvalsLeft: 1, resolvableDiscussionsCount: 3, resolvedDiscussionsCount: 0,
    author: { username: 'me', name: 'Alex' }, approvedBy: { nodes: [] },
    reviewers: { nodes: [{ id: 'gid://gitlab/User/7', username: 'rev', name: 'Reviewer', mergeRequestInteraction: { reviewState: 'REQUESTED_CHANGES', approved: false } }] },
    headPipeline: { status: 'SUCCESS' },
  };
  const project = { opened: { count: 3 }, merged: { count: 99 }, closed: { count: 12 }, all: { count: 114 },
    list: { pageInfo: { hasNextPage: false }, nodes: [node] } };

  it('queries counts and the selected tab for review requests in one GraphQL call', async () => {
    h.remote = 'git@gitlab.com:g/repo.git';
    global.fetch = vi.fn(async () => okJson({ data: { project } }));
    const r = await listMergeRequests('/repo', { scope: 'review', state: 'merged' });
    const [url, opts] = global.fetch.mock.calls[0];
    expect(url).toBe('https://gitlab.com/api/graphql');
    expect(opts.headers.Authorization).toBe('Bearer tok');
    const { query, variables } = JSON.parse(opts.body);
    expect(variables).toEqual({ path: 'g/repo', me: 'me' });
    expect(query).toContain('list: mergeRequests(reviewerUsername: $me, state: merged, first: 100');
    expect(query).toContain('all: mergeRequests(reviewerUsername: $me) { count }');
    expect(query).not.toContain('authorUsername');
    expect(r).toMatchObject({ status: 'ok', counts: { opened: 3, merged: 99, closed: 12, all: 114 }, more: false });
    expect(r.items[0]).toMatchObject({
      ref: { provider: 'gitlab', host: 'gitlab.com', dir: '/repo', iid: 4347 }, num: '!4347', conflicts: true, pipeline: 'success',
      approvals: { approved: false, required: 1, left: 1 }, threads: { resolvable: 3, resolved: 0 },
      reviewers: [{ id: 'gid://gitlab/User/7', name: 'Reviewer', state: 'requested_changes', approved: false }],
    });
  });

  it('reports GitHub checkouts as unsupported without calling the network', async () => {
    const r = await listMergeRequests('/repo');
    expect(r.status).toBe('unsupported');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('loads one MR with every discussion, including general comments and system notes', async () => {
    h.remote = 'git@gitlab.com:g/repo.git';
    global.fetch = vi.fn(async (url) => (String(url).endsWith('/graphql')
      ? okJson({ data: { project: { mergeRequest: { ...node, description: 'Why' } } } })
      : okJsonHeaders([
        { id: 'd1', notes: [{ id: 1, body: 'Please rename', author: { username: 'rev', name: 'Reviewer' }, created_at: '2026-10-23T10:00:00Z', resolvable: true, resolved: false, position: { new_path: 'a.js', new_line: 4 } }] },
        { id: 'd2', notes: [{ id: 2, body: 'Looks good overall', author: { username: 'rev' }, created_at: '2026-10-23T11:00:00Z' }] },
        { id: 'd3', notes: [{ id: 3, body: 'added 1 commit', system: true, author: { username: 'me' }, created_at: '2026-10-23T12:00:00Z' }] },
      ])));
    const r = await getMergeRequest('/repo', 4347);
    expect(r.mr).toMatchObject({ num: '!4347', description: 'Why' });
    expect(r.discussions.map((d) => [d.id, d.file, d.line, d.resolvable, d.resolved, d.system])).toEqual([
      ['d1', 'a.js', 4, true, false, false],
      ['d2', '', null, false, false, false],
      ['d3', '', null, false, false, true],
    ]);
    expect(r.discussions[0].ref).toEqual({ provider: 'gitlab', iid: 4347, discussion: 'd1' });
    expect(global.fetch.mock.calls.some(([url]) => url === 'https://gitlab.com/api/v4/projects/g%2Frepo/merge_requests/4347/discussions?per_page=100&page=1')).toBe(true);
  });

  it('re-requests a review through the GitLab mutation and surfaces its errors', async () => {
    h.remote = 'git@gitlab.com:g/repo.git';
    global.fetch = vi.fn(async () => okJson({ data: { mergeRequestReviewerRereview: { errors: [] } } }));
    await expect(rerequestReview('/repo', 4347, 'gid://gitlab/User/7')).resolves.toEqual({ ok: true });
    const { query, variables } = JSON.parse(global.fetch.mock.calls[0][1].body);
    expect(query).toContain('mergeRequestReviewerRereview');
    expect(variables).toEqual({ path: 'g/repo', iid: '4347', user: 'gid://gitlab/User/7' });
    global.fetch = vi.fn(async () => okJson({ data: { mergeRequestReviewerRereview: { errors: ['Reviewer not found'] } } }));
    await expect(rerequestReview('/repo', 4347, 'gid://gitlab/User/8')).rejects.toThrow('Reviewer not found');
  });

  it('opens a merged MR in Review when it is picked explicitly', async () => {
    h.remote = 'git@gitlab.com:g/repo.git';
    global.fetch = vi.fn(async (url) => {
      const path = String(url);
      if (path.includes('merge_requests?state=opened')) return okJson([]);
      if (path.endsWith('/merge_requests/99')) return okJson({ iid: 99, title: 'Old', state: 'merged', source_branch: 'old', target_branch: 'main', web_url: 'u' });
      if (path.includes('/changes')) return okJson({ changes: [] });
      return okJsonHeaders([]);
    });
    const r = await getReview('/repo', { iid: 99 });
    expect(r.status).toBe('ok');
    expect(r.meta).toMatchObject({ num: '!99', state: 'merged' });
  });
});
