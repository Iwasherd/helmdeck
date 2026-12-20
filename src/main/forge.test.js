import { describe, it, expect } from 'vitest';
import {
  parseRemote, parsePatch,
  normalizeGithubFiles, normalizeGithubThreads, normalizeGitlabDiscussions, normalizeGitlabChanges,
  normalizeGithubReviewActivity, normalizeGitlabReviewActivity,
  selectReviewForBranch,
} from './forge.js';

describe('review selection', () => {
  const prs = [
    { branch: 'air-3037', ref: { iid: 3767 }, mine: true },
    { branch: 'air-3023', ref: { iid: 3766 }, mine: true },
  ];

  it('selects only the review matching the current worktree branch by default', () => {
    expect(selectReviewForBranch(prs, 'air-3023')?.ref.iid).toBe(3766);
    expect(selectReviewForBranch(prs, 'air-9999')).toBeNull();
  });

  it('allows another review only through an explicit selection', () => {
    expect(selectReviewForBranch(prs, 'air-3023', { iid: 3767 })?.ref.iid).toBe(3767);
  });
});

describe('parseRemote', () => {
  it('parses GitHub ssh + https (with/without .git)', () => {
    for (const url of ['git@github.com:owner/repo.git', 'https://github.com/owner/repo', 'https://github.com/owner/repo.git']) {
      const r = parseRemote(url);
      expect(r).toMatchObject({ provider: 'github', host: 'github.com', owner: 'owner', repo: 'repo', slug: 'owner/repo' });
    }
  });
  it('parses GitLab nested groups (projectPath keeps the full path)', () => {
    const r = parseRemote('git@gitlab.com:group/sub/repo.git');
    expect(r).toMatchObject({ provider: 'gitlab', owner: 'group', repo: 'repo', projectPath: 'group/sub/repo' });
  });
  it('detects self-hosted gitlab by host substring; unknown host → provider null', () => {
    expect(parseRemote('https://gitlab.example.com/g/r').provider).toBe('gitlab');
    expect(parseRemote('https://git.acme.io/g/r').provider).toBe(null);
  });
  it('returns null for junk', () => {
    expect(parseRemote('')).toBe(null);
    expect(parseRemote('not-a-url')).toBe(null);
  });
});

describe('parsePatch', () => {
  it('tracks new-line numbers for add/ctx and old-line numbers for del', () => {
    const rows = parsePatch('@@ -10,3 +10,4 @@ func\n ctxA\n-removed\n+added1\n+added2\n ctxB');
    expect(rows[0]).toMatchObject({ t: 'hunk', at: '@@ -10,3 +10,4 @@' });
    expect(rows[1]).toMatchObject({ t: 'ctx', n: 10, c: 'ctxA' });
    expect(rows[2]).toMatchObject({ t: 'del', n: 11, c: 'removed' });   // old line
    expect(rows[3]).toMatchObject({ t: 'add', n: 11, c: 'added1' });    // new line
    expect(rows[4]).toMatchObject({ t: 'add', n: 12, c: 'added2' });
    expect(rows[5]).toMatchObject({ t: 'ctx', n: 13, c: 'ctxB' });
  });
  it('ignores file headers and empty patch', () => {
    expect(parsePatch('')).toEqual([]);
    const rows = parsePatch('--- a/x\n+++ b/x\n@@ -1 +1 @@\n+hi');
    expect(rows.map((r) => r.t)).toEqual(['hunk', 'add']);
  });
});

describe('GitHub normalizers', () => {
  it('builds file rows + diffs from pulls/files', () => {
    const { files, diffs } = normalizeGithubFiles([
      { filename: 'src/a.js', status: 'modified', additions: 3, deletions: 1, patch: '@@ -1 +1,2 @@\n ctx\n+new' },
    ]);
    expect(files[0]).toMatchObject({ id: 'src/a.js', st: 'm', dir: 'src/', name: 'a.js', stat: '+3 −1' });
    expect(diffs['src/a.js'].some((r) => r.t === 'add')).toBe(true);
  });
  it('normalizes review threads (resolved/outdated/open + you vs reviewer)', () => {
    const nodes = [{
      id: 'T1', isResolved: true, isOutdated: false, path: 'src/a.js', line: 5, diffSide: 'RIGHT',
      comments: { nodes: [{ author: { login: 'me' }, bodyText: 'hi', createdAt: new Date().toISOString() }] },
    }];
    const out = normalizeGithubThreads(nodes, 'me');
    expect(out[0]).toMatchObject({ id: 'T1', file: 'src/a.js', line: 5, status: 'resolved' });
    expect(out[0].comments[0].who).toBe('you');
    expect(out[0].ref).toEqual({ provider: 'github', threadId: 'T1' });
  });
});

describe('GitLab normalizers', () => {
  it('maps changes → files/diffs', () => {
    const { files } = normalizeGitlabChanges([{ new_path: 'a/b.js', new_file: true, diff: '@@ -0,0 +1 @@\n+x' }]);
    expect(files[0]).toMatchObject({ id: 'a/b.js', st: 'a', dir: 'a/', name: 'b.js' });
  });
  it('maps diff discussions → threads with iid+discussion ref', () => {
    const out = normalizeGitlabDiscussions([{
      id: 'd1', notes: [{ type: 'DiffNote', resolved: false, body: 'q', author: { username: 'rev' },
        created_at: new Date().toISOString(), position: { new_path: 'a/b.js', new_line: 7 } }],
    }], 42, 'me');
    expect(out[0]).toMatchObject({ file: 'a/b.js', line: 7, status: 'open' });
    expect(out[0].ref).toEqual({ provider: 'gitlab', iid: 42, discussion: 'd1' });
  });

  it('maps GitLab line_range discussions even when note type is omitted', () => {
    const out = normalizeGitlabDiscussions([{
      id: 'd2',
      notes: [
        {
          body: 'range comment',
          author: { username: 'rev' },
          created_at: new Date().toISOString(),
          position: {
            new_path: 'src/a.js',
            line_range: { start: { new_line: 11 }, end: { new_line: 13 } },
          },
        },
        { body: 'reply', author: { username: 'me' }, created_at: new Date().toISOString() },
      ],
    }], 42, 'me');
    expect(out[0]).toMatchObject({ file: 'src/a.js', line: 13, status: 'open' });
    expect(out[0].comments).toHaveLength(2);
    expect(out[0].comments[1].who).toBe('you');
  });
});

describe('review activity normalizers', () => {
  it('collects GitHub reviewer activity without counting your own comments twice', () => {
    const result = normalizeGithubReviewActivity({ repository: { pullRequest: {
      comments: { nodes: [
        { id: 'general', author: { login: 'reviewer' }, createdAt: '2026-08-01T10:00:00Z' },
        { id: 'mine', author: { login: 'me' }, createdAt: '2026-08-01T10:01:00Z' },
      ] },
      reviews: { nodes: [{ id: 'review', author: { login: 'reviewer' }, submittedAt: '2026-08-01T10:02:00Z', body: 'Please fix' }] },
      reviewThreads: { nodes: [{ isResolved: false, comments: { nodes: [
        { id: 'inline', author: { login: 'reviewer' }, createdAt: '2026-08-01T10:03:00Z' },
      ] } }] },
    } } }, 'me');

    expect(result.comments.map((item) => item.id)).toEqual(['general', 'review', 'inline']);
    expect(result.unresolvedThreads).toBe(1);
    expect(result.hasConflicts).toBe(false);
  });

  it('reports a GitHub PR that conflicts with its base', () => {
    expect(normalizeGithubReviewActivity({ repository: { pullRequest: { mergeable: 'CONFLICTING' } } }, 'me').hasConflicts).toBe(true);
    expect(normalizeGithubReviewActivity({ repository: { pullRequest: { mergeable: 'UNKNOWN' } } }, 'me').hasConflicts).toBe(false);
  });

  it('collects GitLab general and diff notes from other reviewers', () => {
    const result = normalizeGitlabReviewActivity([
      { notes: [{ id: 1, body: 'General', author: { username: 'reviewer' }, created_at: '2026-08-01T10:00:00Z' }] },
      { notes: [{ id: 2, body: 'Inline', resolved: false, position: { new_path: 'a.js' }, author: { username: 'reviewer' }, created_at: '2026-08-01T10:01:00Z' }] },
      { notes: [{ id: 3, body: 'Mine', author: { username: 'me' }, created_at: '2026-08-01T10:02:00Z' }] },
    ], 'me');

    expect(result.comments.map((item) => item.id)).toEqual(['1', '2']);
    expect(result.unresolvedThreads).toBe(1);
  });
});
