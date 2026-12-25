import { parseTaskRows } from '../../../shared/task-block.js';

function part(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

// Replace each ```tasks block in a rendered message with task cards. The text comes from the
// agent, so it goes in as text only. Broken JSON stays visible as a code block.
export function renderTaskCardsIn(container, { openFence = false } = {}) {
  const lastCode = [...container.querySelectorAll('pre > code')].at(-1);
  for (const code of container.querySelectorAll('pre > code.language-tasks')) {
    const holder = document.createElement('div');
    holder.className = 'chat-tasks';
    if (openFence && code === lastCode) {
      holder.append(part('div', 'chat-task-meta', 'Updating tasks…'));
      code.parentElement.replaceWith(holder);
      continue;
    }
    const rows = parseTaskRows(code.textContent);
    if (!rows.length) continue;
    for (const row of rows) {
      const card = document.createElement('div');
      card.className = 'chat-task';
      const head = part('div', 'chat-task-head', String(row.title || ''));
      if (row.key) {
        const link = /^https?:\/\//i.test(row.url || '');
        const key = part(link ? 'a' : 'span', 'chat-task-key', String(row.key));
        if (link) key.href = row.url;
        head.prepend(key);
      }
      card.append(head);
      if (row.summary) card.append(part('div', 'chat-task-meta', String(row.summary)));
      holder.append(card);
    }
    code.parentElement.replaceWith(holder);
  }
}
