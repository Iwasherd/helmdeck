import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/svelte';
import DepGraph from './DepGraph.svelte';
import { depGraphStore } from './model.svelte.js';

beforeEach(() => Object.assign(depGraphStore, { open: false, loading: false, error: '', empty: false, data: null, stats: '', onOpenFile: null }));
afterEach(() => cleanup());

// cytoscape is unavailable in jsdom -> build() is a safe no-op; we check store behavior/scaffolding.
describe('DepGraph', () => {
  it('renders nothing when closed', () => {
    const { container } = render(DepGraph);
    expect(container.querySelector('#graph-modal')).toBeNull();
  });

  it('shows loading placeholder', () => {
    Object.assign(depGraphStore, { open: true, loading: true });
    const { container } = render(DepGraph);
    expect(container.querySelector('.dg-loading').textContent).toContain('Building');
  });

  it('shows empty + stats', () => {
    Object.assign(depGraphStore, { open: true, empty: true, stats: '0 files' });
    const { container } = render(DepGraph);
    expect(container.querySelector('.dg-loading').textContent).toContain('No JS/TS');
    expect(container.querySelector('#graph-stats').textContent).toBe('0 files');
  });

  it('close button closes via store', async () => {
    Object.assign(depGraphStore, { open: true });
    const { container } = render(DepGraph);
    await fireEvent.click(container.querySelector('#graph-close'));
    expect(depGraphStore.open).toBe(false);
  });
});
