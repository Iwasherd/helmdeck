import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SemanticReview from './SemanticReview.svelte';

afterEach(() => cleanup());

describe('SemanticReview', () => {
  it('renders ticket coverage, current-file findings, and behavioral evidence', () => {
    const review = {
      verdict: 'needs-work',
      overview: 'The retry flow is only partially implemented.',
      requirements: [{ requirement: 'Retry once', status: 'partial', evidence: 'One transport bypasses the retry owner.' }],
      findings: [
        { severity: 'high', title: 'Bypassed retry', path: 'src/a.ts', line: 42, evidence: 'The direct client call skips the wrapper.', recommendation: 'Route through the wrapper.' },
        { severity: 'low', title: 'Other file', path: 'src/b.ts', evidence: 'Not relevant to the selected file.' },
      ],
    };
    const file = {
      path: 'src/a.ts',
      purpose: 'Owns retry policy for outbound requests.',
      summary: 'Owns bounded retries.',
      changes: ['Retries transient errors.'],
      rationale: ['The ticket requires one retry after a transient failure.'],
      recommendations: [{ title: 'Extract retry policy', reason: 'Two callers duplicate the same decision.', impact: 'Reduces drift.' }],
      risks: [],
      tests: ['A test covers the second attempt.'],
    };
    const { container } = render(SemanticReview, {
      props: { review, file, open: true, knowledgeSources: [{ id: 'kb_1', collection: 'default', title: 'Retry policy' }] },
    });
    expect(container.querySelector('.semantic-verdict').textContent).toBe('needs-work');
    expect(container.querySelector('.semantic-requirements').textContent).toContain('Retry once');
    expect(container.querySelector('.semantic-findings').textContent).toContain('Bypassed retry');
    expect(container.querySelector('.semantic-findings').textContent).not.toContain('Other file');
    expect(container.querySelector('.semantic-file').textContent).toContain('Retries transient errors');
    expect(container.querySelector('.semantic-file').textContent).toContain('What happens here');
    expect(container.querySelector('.semantic-file').textContent).toContain('Owns retry policy');
    expect(container.querySelector('.semantic-file').textContent).toContain('What changed');
    expect(container.querySelector('.semantic-file').textContent).toContain('Why');
    expect(container.querySelector('.semantic-file').textContent).toContain('ticket requires one retry');
    expect(container.querySelector('.semantic-file-recommendations').textContent).toContain('Extract retry policy');
    expect(container.querySelector('.semantic-file-recommendations').textContent).toContain('Reduces drift');
    expect(container.querySelector('.semantic-file').compareDocumentPosition(container.querySelector('.semantic-overview')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelector('.semantic-kb').textContent).toBe('KB · 1');
    expect(container.querySelector('.semantic-kb').title).toContain('Retry policy');
  });

  it('calls refresh from the icon without collapsing the panel', async () => {
    const onRefresh = vi.fn();
    const { container } = render(SemanticReview, { props: { open: true, onRefresh } });
    await fireEvent.click(container.querySelector('summary button'));
    expect(onRefresh).toHaveBeenCalledOnce();
    expect(container.querySelector('details').open).toBe(true);
  });

  it('shows elapsed analysis time and the review size', () => {
    const { container } = render(SemanticReview, {
      props: { loading: true, open: true, totalFiles: 51, startedAt: Date.now() - 65_000 },
    });
    expect(container.querySelector('.semantic-progress').textContent).toMatch(/^Analyzing 51 files · 1:0[45]$/);
  });

  it('shows a stale cached result without starting analysis', () => {
    const { container } = render(SemanticReview, {
      props: {
        review: { overview: 'Cached review', findings: [] },
        stale: true,
        staleReasons: ['diff'],
        loading: false,
        open: true,
      },
    });
    expect(container.querySelector('.semantic-stale').textContent).toBe('stale');
    expect(container.querySelector('.semantic-stale-note').textContent).toContain('Refresh manually');
    expect(container.querySelector('.semantic-progress')).toBeNull();
  });
});
