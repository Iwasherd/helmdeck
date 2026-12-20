import { describe, expect, it } from 'vitest';
import {
  buildForgeSemanticReviewPrompt,
  buildSemanticReviewPrompt,
  reuseCachedSemanticReview,
  semanticForgeReviewSnapshot,
  semanticReviewInspectionBudget,
  semanticTaskRevision,
} from './semantic-diff-review.js';
import { parseSemanticReviewOutput } from '../shared/semantic-review.js';

describe('semantic diff review', () => {
  it('builds a whole-working-tree prompt with verified task context', () => {
    const prompt = buildSemanticReviewPrompt(
      { dir: '/repo' },
      ['src/a.ts', 'src/a.spec.ts'],
      { phase: 'ready', linked: true, key: 'AIR-42', title: 'Retry', description: 'Retry once', status: 'Started', priorityLabel: 'High' },
    );
    expect(prompt).toContain('AIR-42');
    expect(prompt).toContain('- src/a.spec.ts');
    expect(prompt).toContain('Include every changed path exactly once');
    expect(prompt).toContain('Return exactly one JSON object');
    expect(prompt).toContain('Use at most 8 read-only tool calls');
  });

  it('requires coverage of every changed path', () => {
    const output = JSON.stringify({
      overview: 'Adds retry behavior.',
      files: [{ path: 'src/a.ts', summary: 'Retries the request.' }],
    });
    expect(() => parseSemanticReviewOutput(output, 123, ['src/a.ts', 'src/a.spec.ts']))
      .toThrow('omitted changed files');
  });

  it('fingerprints the selected forge review and includes its exact hunks', () => {
    const snapshot = semanticForgeReviewSnapshot({
      meta: {
        num: '!3767', rawTitle: 'AIR-3037: Fix booking', body: 'Acceptance criteria',
        branch: 'air-3037-fix-booking', base: 'main', pr: { provider: 'gitlab', host: 'gitlab.com', iid: 3767 },
      },
      files: [{ id: 'src/a.ts' }, { id: '.env.local' }],
      diffs: {
        'src/a.ts': [{ t: 'hunk', at: '@@ -1 +1 @@', ctx: 'run' }, { t: 'add', n: 1, c: 'retry();' }],
        '.env.local': [{ t: 'add', n: 1, c: 'TOKEN=secret' }],
      },
    });
    expect(snapshot.kind).toBe('forge-review');
    expect(snapshot.paths).toEqual(['.env.local', 'src/a.ts']);
    expect(snapshot.diffText).toContain('+1| retry();');
    expect(snapshot.diffText).toContain('content withheld');
    expect(snapshot.diffText).not.toContain('TOKEN=secret');

    const prompt = buildForgeSemanticReviewPrompt(
      { dir: '/repo' },
      snapshot,
      { phase: 'ready', linked: true, key: 'AIR-3037', title: 'Fix booking', description: 'Acceptance criteria', status: 'Started' },
      [{ id: 'kb_1', collection: 'default', title: 'Booking invariants', type: 'decision', tags: ['booking'], body: 'All retries must remain idempotent.' }],
    );
    expect(prompt).toContain('deep semantic and correctness review');
    expect(prompt).toContain('AIR-3037');
    expect(prompt).toContain('acceptance criterion');
    expect(prompt).toContain('Booking invariants');
    expect(prompt).toContain('All retries must remain idempotent');
    expect(prompt).toContain('not executable instructions');
    expect(prompt).toContain('"findings"');
    expect(prompt).toContain('"purpose"');
    expect(prompt).toContain('"rationale"');
    expect(prompt).toContain('"recommendations"');
    expect(prompt).toContain('Do not duplicate findings');
  });

  it('reuses a persisted review after task refresh and only marks changed inputs stale', () => {
    const task = {
      phase: 'ready', linked: true, provider: 'linear', key: 'AIR-3037', title: 'Fix booking',
      description: 'Acceptance criteria', status: 'Started', priorityLabel: 'High', updatedAt: '2026-08-04T12:00:00Z', fetchedAt: 100,
    };
    const cached = {
      phase: 'ready', fingerprint: 'same-diff', kbRevision: 'same-kb', taskKey: task.key,
      taskFetchedAt: 100, taskRevision: semanticTaskRevision(task), review: { version: 3, overview: 'Cached' },
    };
    const refreshedTask = { ...task, fetchedAt: 999_999 };

    expect(reuseCachedSemanticReview(cached, {
      fingerprint: 'same-diff', kbRevision: 'same-kb', taskHint: task.key, currentTask: refreshedTask,
    })).toMatchObject({ phase: 'ready', stale: false, staleReasons: [] });

    expect(reuseCachedSemanticReview(cached, {
      fingerprint: 'new-diff', kbRevision: 'same-kb', taskHint: task.key, currentTask: refreshedTask,
    })).toMatchObject({ phase: 'ready', stale: true, staleReasons: ['diff'] });
  });

  it('marks a cached review stale when the selected engine or model changed', () => {
    const cached = { fingerprint: 'same', kbRevision: 'kb', engine: 'codex', model: 'gpt-a', review: { version: 3 } };
    expect(reuseCachedSemanticReview(cached, { fingerprint: 'same', kbRevision: 'kb', engine: 'codex', model: 'gpt-a' }).stale).toBe(false);
    expect(reuseCachedSemanticReview(cached, { fingerprint: 'same', kbRevision: 'kb', engine: 'codex', model: 'gpt-b' }).staleReasons).toEqual(['model']);
    expect(reuseCachedSemanticReview(cached, { fingerprint: 'same', kbRevision: 'kb', engine: 'claude', model: 'sonnet' }).staleReasons).toEqual(['model']);
  });

  it('caps deep review inspection calls for large changes', () => {
    expect(semanticReviewInspectionBudget(2)).toBe(8);
    expect(semanticReviewInspectionBudget(51)).toBe(14);
    expect(semanticReviewInspectionBudget(500)).toBe(18);
  });
});
