import { describe, expect, it } from 'vitest';
import { buildEditPreview, renderMarkdown, setMarkdownImageLoader, setMarkdownImageOpener, setMarkdownLinkHandler } from './render.js';

describe('chat render edit preview', () => {
  it('loads local markdown images through the app image loader', async () => {
    globalThis.marked = {
      parse: () => '<p><img src="/abs/shot.png" alt="T16a"><img src="output/chart.png" alt="chart"><img src="https://example.com/a.png" alt="web"></p>',
    };
    const asked = [];
    setMarkdownImageLoader(async (src) => { asked.push(src); return src === '/abs/shot.png' ? 'data:image/png;base64,AAAA' : null; });
    const el = document.createElement('div');

    renderMarkdown(el, '![T16a](/abs/shot.png)');
    const [abs, rel, web] = el.querySelectorAll('img');
    expect(abs.hasAttribute('src')).toBe(false);
    await Promise.resolve();
    await Promise.resolve();

    expect(asked).toEqual(['/abs/shot.png', 'output/chart.png']);
    expect(abs.getAttribute('src')).toBe('data:image/png;base64,AAAA');
    expect(rel.hasAttribute('src')).toBe(false);
    expect(rel.alt).toBe('chart');
    expect(web.getAttribute('src')).toBe('https://example.com/a.png');
    setMarkdownImageLoader(null);
    delete globalThis.marked;
  });

  it('strips scripts, event handlers and javascript: links but keeps local paths', () => {
    globalThis.marked = {
      parse: () => '<p>Hi<script>window.pwned = 1</script><img src="x.png" onerror="window.pwned = 2"></p>'
        + '<a href="javascript:alert(1)">bad</a><a href="file:///tmp/a.txt">file</a><a href="C:\\tmp\\b.txt">win</a>'
        + '<pre><code class="language-widget">&lt;b&gt;ok&lt;/b&gt;</code></pre>',
    };
    const el = document.createElement('div');
    renderMarkdown(el, 'x');
    expect(el.querySelector('script')).toBe(null);
    expect(el.innerHTML).not.toContain('onerror');
    const links = [...el.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(links).toEqual([null, 'file:///tmp/a.txt', 'C:\\tmp\\b.txt']);
    expect(el.querySelector('img')).not.toBe(null);
    expect(el.querySelector('.chat-widget')).not.toBe(null);
    delete globalThis.marked;
  });

  it('keeps a finished widget running while the rest of the message streams', () => {
    const widget = '<pre><code class="language-widget">&lt;b&gt;Live&lt;/b&gt;</code></pre>';
    let html = `${widget}<p>Part</p>`;
    globalThis.marked = { parse: () => html };
    const el = document.createElement('div');
    document.body.appendChild(el);

    renderMarkdown(el, '```widget\n<b>Live</b>\n```\nPart');
    const frame = el.querySelector('iframe.chat-widget-frame');
    html = `${widget}<p>Part two</p>`;
    renderMarkdown(el, '```widget\n<b>Live</b>\n```\nPart two');

    expect(el.querySelector('iframe.chat-widget-frame')).toBe(frame);
    expect(el.textContent).toContain('Part two');
    expect(el.querySelectorAll('.chat-widget')).toHaveLength(1);
    expect(el.children[0].classList.contains('chat-widget')).toBe(true);
    el.remove();
    delete globalThis.marked;
  });

  it('opens the original image source on click, but leaves linked images to the link', () => {
    globalThis.marked = {
      parse: () => '<p><img src="output/chart.png" alt="chart"><img src="https://example.com/a.png" alt="web"><a href="https://x.test"><img src="https://example.com/b.png" alt="linked"></a></p>',
    };
    setMarkdownImageLoader(() => null);
    const opened = [];
    setMarkdownImageOpener((src) => opened.push(src));
    const el = document.createElement('div');

    renderMarkdown(el, 'images');
    const [local, web, linked] = el.querySelectorAll('img');
    for (const img of [local, web, linked]) img.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

    expect(opened).toEqual(['output/chart.png', 'https://example.com/a.png']);
    expect(local.classList.contains('chat-img')).toBe(true);
    expect(linked.classList.contains('chat-img')).toBe(false);
    setMarkdownImageOpener(null);
    setMarkdownImageLoader(null);
    delete globalThis.marked;
  });

  it('routes markdown link clicks through the app link handler', () => {
    globalThis.marked = { parse: () => '<p><a href="https://example.com/a">open</a></p>' };
    const calls = [];
    setMarkdownLinkHandler((href, ev, anchor) => calls.push({ href, type: ev.type, text: anchor.textContent }));
    const el = document.createElement('div');

    renderMarkdown(el, '[open](https://example.com/a)');
    el.querySelector('a').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

    expect(calls).toEqual([{ href: 'https://example.com/a', type: 'click', text: 'open' }]);
    setMarkdownLinkHandler(null);
    delete globalThis.marked;
  });

  it('renders unified diff output with add/remove/meta rows', () => {
    const el = buildEditPreview('DiffResult', {
      file_path: 'src/a.ts',
      diff: '@@ -1,2 +1,2 @@\n-import { A } from "x";\n+import { B } from "x";\n ctx',
    });

    expect(el.querySelector('.tdl.meta').textContent).toContain('@@ -1,2 +1,2 @@');
    expect(el.querySelector('.tdl.del .diff-sign').textContent).toBe('-');
    expect(el.querySelector('.tdl.del .diff-code').textContent).toContain('import { A }');
    expect(el.querySelector('.tdl.add .diff-sign').textContent).toBe('+');
    expect(el.querySelector('.tdl.add .diff-code').textContent).toContain('import { B }');
  });

  it('renders apply_patch input as a diff preview', () => {
    const el = buildEditPreview('apply_patch', {
      input: '*** Begin Patch\n*** Update File: src/a.ts\n@@ -1 +1 @@\n-old\n+new\n*** End Patch',
    });

    expect(el.querySelector('.tdl.meta').textContent).toContain('Update File: src/a.ts');
    expect(el.querySelector('.tdl.del .diff-code').textContent).toBe('old');
    expect(el.querySelector('.tdl.add .diff-code').textContent).toBe('new');
  });

  it('shows a drafted message as wrapped text and other fences as code', () => {
    const html = '<pre><code class="language-message">Hello Anna,\n&lt;b&gt;beta&lt;/b&gt; is ready.\n</code></pre><pre><code class="language-js">run()</code></pre>';
    globalThis.marked = { parse: () => html };
    const el = document.createElement('div');
    renderMarkdown(el, '```message\nHello Anna,\n<b>beta</b> is ready.\n```\n\n```js\nrun()\n```');
    expect(el.querySelector('.whitespace-pre-wrap').textContent).toBe('Hello Anna,\n<b>beta</b> is ready.');
    expect(el.querySelectorAll('pre')).toHaveLength(1);
    delete globalThis.marked;
  });
});
