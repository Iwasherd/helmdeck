import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/svelte';
import ContextNudge from './ContextNudge.svelte';
import { ctxGauge } from './model.svelte.js';

beforeEach(() => Object.assign(ctxGauge, { used: 0, win: 1_000_000, model: '', visible: true }));
afterEach(() => cleanup());

describe('ContextNudge', () => {
  it('hidden below 400k', () => {
    ctxGauge.used = 350_000;
    const { container } = render(ContextNudge);
    expect(container.querySelector('#ctx-nudge')).toBeNull();
  });

  it('shows at/above 400k with token count', () => {
    ctxGauge.used = 720_000;
    const { container } = render(ContextNudge);
    const el = container.querySelector('#ctx-nudge');
    expect(el).toBeTruthy();
    expect(el.querySelector('.cn-msg').textContent).toContain('720k');
  });

  it('Compact calls onCompact', async () => {
    ctxGauge.used = 450_000;
    const onCompact = vi.fn();
    const { container } = render(ContextNudge, { props: { onCompact } });
    await fireEvent.click(container.querySelector('.cn-go'));
    expect(onCompact).toHaveBeenCalled();
  });

  it('dismiss hides until +100k more', async () => {
    ctxGauge.used = 450_000;
    const { container } = render(ContextNudge);
    await fireEvent.click(container.querySelector('.cn-x'));
    expect(container.querySelector('#ctx-nudge')).toBeNull(); // hidden
    ctxGauge.used = 500_000; // less than +100k from 450k, still hidden
    expect(container.querySelector('#ctx-nudge')).toBeNull();
    ctxGauge.used = 560_000; // more than 450k+100k, shown again
    await Promise.resolve();
    expect(container.querySelector('#ctx-nudge')).toBeTruthy();
  });

  it('respects gauge visibility', () => {
    ctxGauge.used = 500_000; ctxGauge.visible = false;
    const { container } = render(ContextNudge);
    expect(container.querySelector('#ctx-nudge')).toBeNull();
  });
});
