import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/svelte';
import CtxPanel from './CtxPanel.svelte';
import { ctxPanelStore } from './model.svelte.js';
import { buildCtxBreakdown } from '../../lib/ctx-breakdown.js';

beforeEach(() => Object.assign(ctxPanelStore, { loading: false, hasProject: true, breakdown: null }));
afterEach(() => cleanup());

describe('CtxPanel', () => {
  it('shows "No project" when no active project', () => {
    ctxPanelStore.hasProject = false;
    const { container } = render(CtxPanel);
    expect(container.querySelector('.ctxp-empty').textContent).toBe('No project');
  });

  it('shows Loading while breakdown is null', () => {
    ctxPanelStore.loading = true;
    const { container } = render(CtxPanel);
    expect(container.querySelector('.ctxp-empty').textContent).toBe('Loading…');
  });

  it('renders total, pct and section rows from the breakdown', () => {
    ctxPanelStore.breakdown = buildCtxBreakdown({
      pins: ['src/app.js'], pinSizes: [{ chars: 4000 }],
      memory: [{ chars: 2000, label: 'CLAUDE.md', scope: 'project', path: '/p/CLAUDE.md' }],
      fileSizes: [{ chars: 8000, path: '/p/lib/big.js' }],
      used: 50000, win: 200000, model: 'sonnet', projectDir: '/p',
      toolCount: 9, skillCount: 2,
    });
    const { container } = render(CtxPanel);
    const meta = [...container.querySelectorAll('.ctxp-total-meta span')].map((e) => e.textContent);
    expect(meta).toEqual(['Window 200k', '25% used', 'sonnet']);
    expect(container.querySelector('.ctxp-status').textContent).toBe('Healthy');
    const labels = [...container.querySelectorAll('.ctxp-row-label')].map((e) => e.textContent);
    expect(labels).toContain('app.js');     // pinned
    expect(labels).toContain('CLAUDE.md');  // memory
    expect(labels).toContain('big.js');     // file in session
  });

  it('Unpin fires onAction("unpin", rel)', async () => {
    ctxPanelStore.breakdown = buildCtxBreakdown({ pins: ['src/app.js'], pinSizes: [{ chars: 4000 }], used: 1000 });
    const onAction = vi.fn();
    const { getAllByText } = render(CtxPanel, { props: { onAction } });
    await fireEvent.click(getAllByText('Unpin')[0]);
    expect(onAction).toHaveBeenCalledWith('unpin', 'src/app.js');
  });

  it('Compact button fires onAction("compact")', async () => {
    ctxPanelStore.breakdown = buildCtxBreakdown({ used: 1000 });
    const onAction = vi.fn();
    const { container } = render(CtxPanel, { props: { onAction } });
    await fireEvent.click(container.querySelector('.ctxp-compact'));
    expect(onAction).toHaveBeenCalledWith('compact');
  });

  it('Exclude on a session file fires onAction("exclude", rel)', async () => {
    ctxPanelStore.breakdown = buildCtxBreakdown({
      projectDir: '/p', fileSizes: [{ chars: 8000, path: '/p/lib/big.js' }], used: 5000,
    });
    const onAction = vi.fn();
    const { getAllByText } = render(CtxPanel, { props: { onAction } });
    await fireEvent.click(getAllByText('Exclude')[0]);
    expect(onAction).toHaveBeenCalledWith('exclude', 'lib/big.js');
  });
});
