import { describe, expect, it } from 'vitest';
import {
  normalizeSemanticReview,
  parseSemanticReviewOutput,
  semanticReviewCommandAllowed,
} from './semantic-review.js';

describe('semantic review', () => {
  it('normalizes the overview and per-file explanations', () => {
    const review = normalizeSemanticReview({
      overview: 'Requests now retry after a transient failure.',
      files: [{
        path: 'src/retry.ts',
        purpose: 'Owns retry policy for outbound requests.',
        summary: 'Owns the retry decision.',
        changes: ['Adds a bounded retry loop.'],
        rationale: ['The ticket requires one retry for transient transport failures.'],
        recommendations: [{ title: 'Extract retry policy', reason: 'Two callers duplicate the same decision.', impact: 'One ownership point.' }],
        risks: ['Retries can increase latency.'],
        tests: ['Covers a successful second attempt.'],
      }],
    }, 123);
    expect(review).toMatchObject({
      version: 3,
      generatedAt: 123,
      files: [{
        path: 'src/retry.ts',
        purpose: 'Owns retry policy for outbound requests.',
        changes: ['Adds a bounded retry loop.'],
        rationale: ['The ticket requires one retry for transient transport failures.'],
        recommendations: [{ title: 'Extract retry policy', reason: 'Two callers duplicate the same decision.', impact: 'One ownership point.' }],
      }],
    });
  });

  it('normalizes ticket coverage and evidence-backed findings', () => {
    const review = normalizeSemanticReview({
      verdict: 'needs-work',
      overview: 'The implementation is incomplete.',
      requirements: [{ requirement: 'Retry once', status: 'partial', evidence: 'Only one call site retries.' }],
      findings: [{ severity: 'high', title: 'Retry is unbounded', path: 'src/a.ts', line: 42, evidence: 'The loop has no cap.', recommendation: 'Add a maximum attempt count.' }],
      files: [{ path: 'src/a.ts', summary: 'Adds retry logic.' }],
    }, 123, ['src/a.ts']);
    expect(review.verdict).toBe('needs-work');
    expect(review.requirements[0].status).toBe('partial');
    expect(review.findings[0]).toMatchObject({ severity: 'high', path: 'src/a.ts', line: 42 });
  });

  it('drops findings that point outside the reviewed diff', () => {
    const review = normalizeSemanticReview({
      overview: 'A focused change.',
      findings: [{ severity: 'low', title: 'Unrelated', path: 'src/other.ts', evidence: 'No evidence in this diff.' }],
      files: [{ path: 'src/a.ts', summary: 'Changes behavior.' }],
    }, 123, ['src/a.ts']);
    expect(review.findings).toEqual([]);
  });

  it('extracts a fenced JSON response and rejects empty reviews', () => {
    expect(parseSemanticReviewOutput('```json\n{"overview":"Changed flow","files":[{"path":"a.ts","summary":"Adds validation"}]}\n```').files)
      .toHaveLength(1);
    expect(() => normalizeSemanticReview({ overview: 'No files', files: [] })).toThrow('no file explanations');
  });

  it('permits repository inspection but rejects writes and secret reads', () => {
    expect(semanticReviewCommandAllowed('git diff HEAD -- src/app.ts')).toBe(true);
    expect(semanticReviewCommandAllowed(['/usr/bin/zsh', '-lc', 'rg -n "retry" src'])).toBe(true);
    expect(semanticReviewCommandAllowed('git checkout -- src/app.ts')).toBe(false);
    expect(semanticReviewCommandAllowed('cat .env.local')).toBe(false);
    expect(semanticReviewCommandAllowed('git diff HEAD > /tmp/diff')).toBe(false);
  });
});
