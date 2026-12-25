import { describe, expect, it } from 'vitest';
import { renderTaskCardsIn } from './task-cards.js';

function render(source, options) {
  const el = document.createElement('div');
  const code = document.createElement('code');
  code.className = 'language-tasks';
  code.textContent = source;
  el.appendChild(document.createElement('pre')).appendChild(code);
  renderTaskCardsIn(el, options);
  return el;
}

describe('task cards', () => {
  it('shows tasks as plain text with a safe link', () => {
    const el = render(JSON.stringify([
      { key: 'A-1', title: '<img src=x>', url: 'https://t.example/A-1', summary: 'API is ready' },
      { key: 'A-2', url: 'javascript:alert(1)' },
    ]));
    expect(el.querySelector('pre, img')).toBe(null);
    expect([...el.querySelectorAll('.chat-task-head')].map((node) => node.textContent)).toEqual(['A-1<img src=x>', 'A-2']);
    expect([...el.querySelectorAll('a')].map((node) => node.href)).toEqual(['https://t.example/A-1']);
    expect(el.querySelector('.chat-task-meta').textContent).toBe('API is ready');
  });

  it('shows progress while the block is written and keeps broken JSON as code', () => {
    expect(render('[{"key":', { openFence: true }).textContent).toBe('Updating tasks…');
    expect(render('[{"key":').querySelector('pre > code')).not.toBe(null);
  });
});
