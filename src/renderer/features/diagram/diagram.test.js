import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderMermaidIn } from './diagram.js';

const mermaidPre = (source) => `<pre><code class="language-mermaid">${source}</code></pre>`;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('inline chat diagrams', () => {
  let renders;
  beforeEach(() => {
    renders = [];
    globalThis.mermaid = {
      initialize() {},
      async render(id, source) {
        renders.push(source);
        if (source.includes('broken')) throw new Error('Parse error on line 1');
        return { svg: '<svg viewBox="0 0 300 120"><g></g></svg>' };
      },
    };
  });
  afterEach(() => { delete globalThis.mermaid; });

  it('draws the diagram inline and renders the same source only once', async () => {
    const el = document.createElement('div');
    el.innerHTML = `<h2>Flow</h2>${mermaidPre('flowchart LR\nA-->B')}`;
    renderMermaidIn(el);
    el.innerHTML = `<h2>Flow</h2>${mermaidPre('flowchart LR\nA-->B')}`;
    renderMermaidIn(el);
    await flush();

    const card = el.querySelector('.chat-diagram');
    expect(card.querySelector('.cd-title').textContent).toBe('Flow');
    const svg = card.querySelector('.cd-body svg');
    expect(svg.getAttribute('width')).toBe('300');
    expect(svg.style.maxWidth).toBe('100%');
    expect(renders).toEqual(['flowchart LR\nA-->B']);
  });

  it('shows a placeholder while the last diagram is still being written', () => {
    const el = document.createElement('div');
    el.innerHTML = mermaidPre('flowchart LR\nA--');
    renderMermaidIn(el, { openFence: true });
    expect(el.querySelector('.chat-diagram-pending').textContent).toBe('Building diagram…');
    expect(renders).toEqual([]);
  });

  it('shows the error and the source when mermaid cannot parse the diagram', async () => {
    const el = document.createElement('div');
    el.innerHTML = mermaidPre('broken graph');
    renderMermaidIn(el);
    await flush();
    const err = el.querySelector('.chat-diagram pre.mermaid-error');
    expect(err.textContent).toContain('Parse error on line 1');
    expect(err.textContent).toContain('broken graph');
  });
});
