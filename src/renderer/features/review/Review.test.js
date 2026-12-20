import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';
import Review from './Review.svelte';
import { reviewStore } from './model.svelte.js';

afterEach(cleanup);

describe('Review', () => {
  it('renders an empty review instead of crashing', () => {
    reviewStore.status = 'no-pr';
    reviewStore.files = [];
    reviewStore.layout = 'threads';
    const { getByText } = render(Review);
    expect(getByText('No open PR/MR for this branch.')).toBeTruthy();
  });

  it('renders a loaded review with files', () => {
    reviewStore.status = 'ok';
    reviewStore.layout = 'diff';
    reviewStore.files = [{ id: 'src/example.ts', dir: 'src/', name: 'example.ts', st: 'm', stat: '+1 -1' }];
    reviewStore.file = 'src/example.ts';
    reviewStore.diffs = { 'src/example.ts': [] };
    reviewStore.threads = [];
    const { getAllByText } = render(Review);
    expect(getAllByText('example.ts').length).toBeGreaterThan(0);
  });

  it('shows flow diagrams and changed-code evidence in a deep briefing', () => {
    reviewStore.status = 'no-pr';
    reviewStore.layout = 'briefing';
    reviewStore.files = [];
    reviewStore.briefing = {
      engine: 'codex', model: 'test', generatedAt: Date.now(), videoAvailable: false,
      briefing: {
        version: 2, title: 'Retry walkthrough', summary: 'The request can retry once.',
        diagrams: [{ title: 'Request path', purpose: 'Trace the retry.', steps: [{ label: 'Order service', detail: 'Starts the call.', refs: ['src/order.ts'] }] }],
        chapters: [{ title: 'Runtime flow', summary: 'One retry.', detail: 'The retry is bounded.', bullets: ['One retry'], refs: ['src/order.ts'] }],
        codeWalkthroughs: [{ path: 'src/order.ts', focus: 'retryOrder', explanation: 'Adds the retry.', impact: 'Transient failures recover.', lines: [{ mark: '+', text: 'retryOrder();' }] }],
        openQuestions: [],
      },
    };
    const { getByText } = render(Review);
    expect(getByText('System flows')).toBeTruthy();
    expect(getByText('Order service')).toBeTruthy();
    expect(getByText('Code walkthroughs')).toBeTruthy();
    expect(getByText('+ retryOrder();')).toBeTruthy();
    expect(getByText('Add voice')).toBeTruthy();
    reviewStore.briefing = null;
  });

  it('renders the user journey before and after without replacing the technical view', () => {
    reviewStore.status = 'no-pr';
    reviewStore.layout = 'briefing';
    reviewStore.files = [];
    reviewStore.briefingVariant = 'user-journey';
    reviewStore.briefing = {
      engine: 'codex', model: 'test', generatedAt: Date.now(), videoAvailable: false,
      briefing: { version: 2, title: 'Download changed', summary: 'Export is now tabular.', userChanges: [{ action: 'Click Download', before: 'PDF file', after: 'Excel file', result: 'Order table', fields: ['Order ID', 'Date'], refs: ['src/export.ts'] }], chapters: [], diagrams: [], codeWalkthroughs: [], openQuestions: [] },
    };
    const { getByText, getByRole } = render(Review);
    expect(getByText('Before and after')).toBeTruthy();
    expect(getByText('PDF file')).toBeTruthy();
    expect(getByText('Excel file')).toBeTruthy();
    expect(getByRole('button', { name: 'User journey' }).getAttribute('aria-pressed')).toBe('true');
    reviewStore.briefing = null;
    reviewStore.briefingVariant = 'technical';
  });
});
