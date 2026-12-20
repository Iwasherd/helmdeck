import { describe, expect, it } from 'vitest';
import { buildWidgetDocument, endsInsideFence, liveWidgets, renderWidgetsIn } from './widgets.js';

function message(html) {
  const el = document.createElement('div');
  el.innerHTML = html;
  return el;
}

const widgetPre = (source) => `<pre><code class="language-widget">${source}</code></pre>`;

describe('chat widgets', () => {
  it('builds a page that blocks network access and reports its height', () => {
    const page = buildWidgetDocument('<div class="card">Hi</div>', { dark: true });
    expect(page).toContain("default-src 'none'");
    expect(page).toContain('<div class="card">Hi</div>');
    expect(page).toContain('class="dark"');
    expect(page).toContain('deckWidgetHeight');
    expect(buildWidgetDocument('x', { dark: false })).toContain('class="light"');
    expect(buildWidgetDocument('x', { autoHeight: false })).not.toContain('deckWidgetHeight');
  });

  it('replaces a finished widget block with a sandboxed iframe without same-origin access', () => {
    const el = message(`<p>Before</p>${widgetPre('&lt;b&gt;Live&lt;/b&gt;')}`);
    renderWidgetsIn(el);
    const frame = el.querySelector('iframe.chat-widget-frame');
    expect(frame).not.toBeNull();
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    expect(frame.hasAttribute('srcdoc')).toBe(false);
    const src = frame.getAttribute('src');
    expect(src.startsWith('widget-frame.html#')).toBe(true);
    expect(decodeURIComponent(src.slice(src.indexOf('#') + 1))).toContain('<b>Live</b>');
    expect(el.querySelector('pre')).toBeNull();
  });

  it('cuts a tall widget to 800px and offers full screen', () => {
    const el = message(widgetPre('tall'));
    document.body.appendChild(el);
    renderWidgetsIn(el);
    const frame = el.querySelector('iframe.chat-widget-frame');
    const holder = el.querySelector('.chat-widget');
    const report = (height) => window.dispatchEvent(new MessageEvent('message', { data: { deckWidgetHeight: height }, source: frame.contentWindow }));

    report(500);
    expect(frame.style.height).toBe('500px');
    expect(holder.classList.contains('is-clipped')).toBe(false);
    report(1300);
    expect(frame.style.height).toBe('800px');
    expect(holder.classList.contains('is-clipped')).toBe(true);

    holder.querySelector('.chat-widget-expand').click();
    const overlay = document.querySelector('.chat-widget-overlay');
    expect(overlay.querySelector('iframe').getAttribute('sandbox')).toBe('allow-scripts');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(document.querySelector('.chat-widget-overlay')).toBeNull();
    el.remove();
  });

  it('reuses a live widget with the same source instead of creating a new one', () => {
    const first = message(widgetPre('same'));
    renderWidgetsIn(first);
    const reuse = liveWidgets(first);
    const kept = first.querySelector('.chat-widget');
    const next = message(`${widgetPre('same')}${widgetPre('other')}`);
    renderWidgetsIn(next, { reuse });
    expect(next.querySelector('.chat-widget')).toBe(kept);
    expect(next.querySelectorAll('iframe')).toHaveLength(2);
  });

  it('shows a placeholder while the agent is still writing the last widget', () => {
    const el = message(`${widgetPre('done')}${widgetPre('&lt;div')}`);
    renderWidgetsIn(el, { openFence: true });
    expect(el.querySelectorAll('iframe')).toHaveLength(1);
    expect(el.querySelector('.chat-widget-pending')?.textContent).toBe('Building widget…');
  });

  it('keeps a finished widget when a later code block is still open', () => {
    const el = message(`${widgetPre('done')}<pre><code class="language-js">let a</code></pre>`);
    renderWidgetsIn(el, { openFence: true });
    expect(el.querySelectorAll('iframe')).toHaveLength(1);
    expect(el.querySelector('.chat-widget-pending')).toBeNull();
  });

  it('detects an unfinished fenced block', () => {
    expect(endsInsideFence('text\n```widget\n<div>')).toBe(true);
    expect(endsInsideFence('```widget\n<div></div>\n```\nafter')).toBe(false);
    expect(endsInsideFence('no code')).toBe(false);
  });
});
