import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/svelte';
import ContextGauge from './ContextGauge.svelte';
import { ctxGauge } from './model.svelte.js';

beforeEach(() => {
  Object.assign(ctxGauge, { used: 0, win: 200_000, model: '', visible: false });
});
afterEach(() => cleanup());

describe('ContextGauge', () => {
  it('shows dash and is hidden before any usage', () => {
    const { container } = render(ContextGauge);
    const gauge = container.querySelector('#ctx-gauge');
    expect(gauge).toBeTruthy();
    expect(gauge.hasAttribute('hidden')).toBe(true);
    expect(container.querySelector('.ctx-chip-used').textContent).toBe('No data');
    expect(container.querySelector('#ctx-pct').textContent).toBe('after first reply');
  });

  it('renders percentage and ok/warn/crit level from store', () => {
    Object.assign(ctxGauge, { used: 150_000, win: 200_000, visible: true }); // 75% → warn
    const { container } = render(ContextGauge);
    const gauge = container.querySelector('#ctx-gauge');
    expect(gauge.hasAttribute('hidden')).toBe(false);
    expect(container.querySelector('#ctx-pct').textContent).toBe('75%');
    expect(container.querySelector('.ctx-chip-used').textContent).toBe('150k');
    expect(gauge.classList.contains('warn')).toBe(true);
  });

  it('marks crit at >=90%', () => {
    Object.assign(ctxGauge, { used: 190_000, win: 200_000, visible: true });
    const { container } = render(ContextGauge);
    expect(container.querySelector('#ctx-gauge').classList.contains('crit')).toBe(true);
  });

  it('shows measured tokens instead of a fake percent when the window is unknown', () => {
    Object.assign(ctxGauge, { used: 42_000, win: 0, visible: true });
    const { container } = render(ContextGauge);
    expect(container.querySelector('.ctx-chip-used').textContent).toBe('42.0k');
    expect(container.querySelector('#ctx-pct').textContent).toBe('window unknown');
    expect(container.querySelector('#ctx-gauge').title).toContain('Window unknown');
  });

  it('calls onOpen on click', async () => {
    Object.assign(ctxGauge, { used: 10_000, visible: true });
    const onOpen = vi.fn();
    const { container } = render(ContextGauge, { props: { onOpen } });
    await fireEvent.click(container.querySelector('#ctx-gauge'));
    expect(onOpen).toHaveBeenCalledOnce();
  });
});
