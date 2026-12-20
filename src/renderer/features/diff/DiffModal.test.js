import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/svelte';
import DiffModal from './DiffModal.svelte';
import { diffModal } from './model.svelte.js';
import { parseDiffFile } from '../../lib/diff.js';
import { buildDiffView } from '../../lib/diff-view.js';

const SAMPLE = `--- a/foo.js
+++ b/foo.js
@@ -1,3 +1,3 @@
 const a = 1;
-const b = 2;
+const b = 20;
`;

beforeEach(() => Object.assign(diffModal, {
  open: false, loading: false, empty: false, relPath: '', status: 'M', lang: 'plaintext', add: 0, del: 0, hunks: [],
  semanticOpen: true, semanticLoading: false, semanticError: '', semanticReview: null, semanticFile: null, semanticEngine: '', semanticKnowledgeSources: [], semanticStartedAt: 0,
}));
afterEach(() => cleanup());

describe('DiffModal', () => {
  it('hidden when closed', () => {
    const { container } = render(DiffModal);
    expect(container.querySelector('#diff-modal')).toBeNull();
  });

  it('renders header (status/title/stat) and hunks', () => {
    const view = buildDiffView(parseDiffFile(SAMPLE));
    Object.assign(diffModal, { open: true, relPath: 'foo.js', status: 'M', add: 1, del: 1, hunks: view });
    const { container } = render(DiffModal);
    expect(container.querySelector('#diff-modal-st').textContent).toBe('M');
    expect(container.querySelector('#diff-modal-title').textContent).toBe('foo.js');
    expect(container.querySelector('#diff-modal-stat .ch-add').textContent).toBe('+1');
    expect(container.querySelector('.diffm-block')).toBeTruthy();
    expect(container.querySelectorAll('.du-row.del').length).toBe(1);
    expect(container.querySelectorAll('.du-row.add').length).toBe(1);
  });

  it('per-block revert button calls onRevertBlock(hunkIdx, blockIdx)', async () => {
    const view = buildDiffView(parseDiffFile(SAMPLE));
    Object.assign(diffModal, { open: true, relPath: 'foo.js', hunks: view });
    const onRevertBlock = vi.fn();
    const { container } = render(DiffModal, { props: { onRevertBlock } });
    await fireEvent.click(container.querySelector('.diffm-revert'));
    expect(onRevertBlock).toHaveBeenCalledWith(0, [1, 2]);
  });

  it('header buttons fire callbacks; close hides via store', async () => {
    Object.assign(diffModal, { open: true, relPath: 'foo.js', empty: true });
    const onRevertFile = vi.fn(); const onOpen = vi.fn();
    const { container } = render(DiffModal, { props: { onRevertFile, onOpen } });
    const btns = container.querySelectorAll('#diff-modal-bar button');
    await fireEvent.click(btns[0]); // revert file
    await fireEvent.click(btns[1]); // open
    expect(onRevertFile).toHaveBeenCalled();
    expect(onOpen).toHaveBeenCalled();
    await fireEvent.click(btns[2]); // close
    expect(diffModal.open).toBe(false);
  });

  it('shows empty state', () => {
    Object.assign(diffModal, { open: true, empty: true });
    const { container } = render(DiffModal);
    expect(container.querySelector('.diffm-loading').textContent).toContain('No textual changes');
  });

  it('renders the semantic overview, file behavior, risks, and tests', () => {
    Object.assign(diffModal, {
      open: true,
      empty: true,
      semanticEngine: 'codex',
      semanticReview: { overview: 'Requests retry once after a transient error.' },
      semanticFile: {
        summary: 'The request owner now performs a bounded retry.',
        changes: ['Retries only transient failures.'],
        risks: ['A retry increases worst-case latency.'],
        tests: ['The integration test proves the second attempt succeeds.'],
      },
    });
    const { container } = render(DiffModal);
    expect(container.querySelector('.semantic-overview').textContent).toContain('retry once');
    expect(container.querySelector('.semantic-file').textContent).toContain('Retries only transient failures');
    expect(container.querySelector('.semantic-file').textContent).toContain('worst-case latency');
    expect(container.querySelector('.semantic-engine').textContent).toBe('codex');
  });

  it('regenerates the semantic review from the refresh icon', async () => {
    Object.assign(diffModal, { open: true, empty: true });
    const onRefreshSemantic = vi.fn();
    const { container } = render(DiffModal, { props: { onRefreshSemantic } });
    await fireEvent.click(container.querySelector('#semantic-view summary button'));
    expect(onRefreshSemantic).toHaveBeenCalledOnce();
  });
});
