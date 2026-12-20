import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/svelte';
import Treemap from './Treemap.svelte';
import { treemapStore } from './model.svelte.js';

beforeEach(() => Object.assign(treemapStore, { open: false, title: '', legend: '', items: [], onClick: null }));
afterEach(() => cleanup());

describe('Treemap', () => {
  it('renders nothing when closed', () => {
    const { container } = render(Treemap);
    expect(container.querySelector('#treemap-modal')).toBeNull();
  });

  it('renders modal with title and legend when open', () => {
    Object.assign(treemapStore, { open: true, title: 'Change map', legend: '<span class="tm-leg">added</span>' });
    const { container } = render(Treemap);
    expect(container.querySelector('#treemap-title').textContent).toBe('Change map');
    expect(container.querySelector('#treemap-legend .tm-leg')).toBeTruthy();
  });

  it('shows empty state when no layout size (jsdom)', () => {
    Object.assign(treemapStore, { open: true, title: 't', items: [{ label: 'a', value: 5 }] });
    const { container } = render(Treemap);
    // in jsdom clientWidth/Height = 0 → no cells are computed
    expect(container.querySelector('.dg-loading')).toBeTruthy();
  });

  it('close button closes the modal via store', async () => {
    Object.assign(treemapStore, { open: true, title: 't' });
    const { container } = render(Treemap);
    await fireEvent.click(container.querySelector('#treemap-close'));
    expect(treemapStore.open).toBe(false);
    expect(container.querySelector('#treemap-modal')).toBeNull();
  });
});
