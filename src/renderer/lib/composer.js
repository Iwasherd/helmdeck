// Pure composer logic (Stage 9): autocomplete parsing, ranking, insertion.
// No DOM — menu positioning and input stay in app.js. Covered by composer.test.js.

// A slash command is recognized only at the very start of the message: "/foo".
// Returns the query string (may be '') or null if this is not a slash context.
export function parseSlash(uptoCaret) {
  const m = (uptoCaret || '').match(/^\/([\w-]*)$/);
  return m ? m[1] : null;
}

// @-mention: "@" after a space/line start. Returns {query, at} or null,
// where at is the position of the '@' character (for replacement on insert).
export function parseMention(uptoCaret) {
  const s = uptoCaret || '';
  const m = s.match(/(?:^|\s)@([^\s@]*)$/);
  if (!m) return null;
  return { query: m[1], at: s.length - m[1].length - 1 };
}

// Cyclic shift of the selected index (up/down arrows).
export function wrapIndex(i, delta, len) { return len ? ((i + delta) % len + len) % len : 0; }

// Ranking files for an @-mention: a match in the file name beats the path, then length.
export function rankMentions(files, query, limit = 8) {
  const q = (query || '').toLowerCase();
  const base = (rel) => rel.slice(rel.lastIndexOf('/') + 1);
  return (files || [])
    .filter((f) => f.toLowerCase().includes(q))
    .sort((a, b) => {
      const an = base(a).toLowerCase().includes(q) ? 0 : 1;
      const bn = base(b).toLowerCase().includes(q) ? 0 : 1;
      return an - bn || a.length - b.length;
    })
    .slice(0, limit)
    .map((rel) => ({ name: base(rel), dir: rel.slice(0, rel.lastIndexOf('/') + 1), insert: rel }));
}

// Insert an @-mention into the text: replace "@query" (from at to caret) with "@insert ".
export function insertMention(value, at, caret, insert) {
  const before = value.slice(0, at);
  const after = value.slice(caret);
  const ins = `@${insert} `;
  return { value: before + ins + after, caret: before.length + ins.length };
}

// Markdown-editor style smart list continuation for Shift+Enter in the chat textarea.
// Supports unordered bullets (-/*/+ and •), GitHub task lists, and ordered lists (1. / 1)).
// Empty list items exit the list by removing the marker, matching common editor UX.
export function smartListBreak(value, selectionStart, selectionEnd = selectionStart) {
  if (selectionStart !== selectionEnd) return null;
  const text = String(value || '');
  const caret = Math.max(0, Math.min(selectionStart ?? text.length, text.length));
  const lineStart = text.lastIndexOf('\n', Math.max(0, caret - 1)) + 1;
  let lineEnd = text.indexOf('\n', caret);
  if (lineEnd < 0) lineEnd = text.length;
  const beforeCaret = text.slice(lineStart, caret);
  const afterCaret = text.slice(caret, lineEnd);

  const bareOrdered = beforeCaret.match(/^(\s*)(\d+)([.)])$/);
  const bullet = beforeCaret.match(/^(\s*)([-*+]|\u2022)\s+(\[(?: |x|X)\]\s+)?(.*)$/);
  const ordered = beforeCaret.match(/^(\s*)(\d+)([.)])\s+(.*)$/);
  if (!bareOrdered && !bullet && !ordered) return null;

  if (bareOrdered && afterCaret.trim() === '') {
    const [, indent, rawNumber, delimiter] = bareOrdered;
    const nextNumber = String(Number(rawNumber) + 1);
    const insert = ` \n${indent}${nextNumber}${delimiter} `;
    return { value: text.slice(0, caret) + insert + text.slice(caret), caret: caret + insert.length };
  }

  if (bullet) {
    const [, indent, marker, task = '', itemBefore] = bullet;
    const emptyItem = `${itemBefore}${afterCaret}`.trim() === '';
    if (emptyItem) {
      const nextValue = text.slice(0, lineStart) + indent + text.slice(lineEnd);
      return { value: nextValue, caret: lineStart + indent.length };
    }
    const taskMarker = task ? '[ ] ' : '';
    const insert = `\n${indent}${marker} ${taskMarker}`;
    return { value: text.slice(0, caret) + insert + text.slice(caret), caret: caret + insert.length };
  }

  const [, indent, rawNumber, delimiter, itemBefore] = ordered;
  const emptyItem = `${itemBefore}${afterCaret}`.trim() === '';
  if (emptyItem) {
    const nextValue = text.slice(0, lineStart) + indent + text.slice(lineEnd);
    return { value: nextValue, caret: lineStart + indent.length };
  }
  const nextNumber = String(Number(rawNumber) + 1);
  const insert = `\n${indent}${nextNumber}${delimiter} `;
  return { value: text.slice(0, caret) + insert + text.slice(caret), caret: caret + insert.length };
}

function isSmartListLine(line) {
  return /^\s*(?:[-*+]|\u2022)\s+(?:\[(?: |x|X)\]\s+)?/.test(line)
    || /^\s*\d+[.)](?:\s+|$)/.test(line);
}

// Autoformat Markdown list starts on Space, e.g. "1." + Space -> "  1. ".
// In a plain textarea we cannot render true rich list blocks, so we create the same
// reading affordance with text: left indent, and a blank line before the list when
// it follows a paragraph.
export function smartListAutoStart(value, selectionStart, selectionEnd = selectionStart) {
  if (selectionStart !== selectionEnd) return null;
  const text = String(value || '');
  const caret = Math.max(0, Math.min(selectionStart ?? text.length, text.length));
  const lineStart = text.lastIndexOf('\n', Math.max(0, caret - 1)) + 1;
  const lineEnd = text.indexOf('\n', caret);
  const afterCaret = text.slice(caret, lineEnd < 0 ? text.length : lineEnd);
  if (afterCaret.trim()) return null;

  const beforeCaret = text.slice(lineStart, caret);
  const match = beforeCaret.match(/^(\s*)((?:\d+[.)])|[-*+]|\u2022)$/);
  if (!match) return null;

  const [, rawIndent, marker] = match;
  const indent = rawIndent.length >= 2 ? rawIndent : '  ';
  const beforeLine = text.slice(0, lineStart);
  const needsTopGap = beforeLine.trim() && !beforeLine.endsWith('\n\n');
  const prefix = beforeLine + (needsTopGap ? '\n' : '');
  const replacement = `${indent}${marker} `;
  const nextValue = prefix + replacement + text.slice(caret);
  return { value: nextValue, caret: prefix.length + replacement.length };
}

function selectedLineBlock(text, selectionStart, selectionEnd) {
  const start = Math.max(0, Math.min(selectionStart ?? text.length, text.length));
  let end = Math.max(0, Math.min(selectionEnd ?? start, text.length));
  if (end > start && text[end - 1] === '\n') end -= 1;
  const blockStart = text.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
  let blockEnd = text.indexOf('\n', end);
  if (blockEnd < 0) blockEnd = text.length;
  return { start, end: Math.max(start, selectionEnd ?? start), blockStart, blockEnd };
}

function transformSelectionPosition(pos, ops) {
  let next = pos;
  for (const op of ops) {
    if (op.kind === 'insert') {
      if (op.pos <= next) next += op.count;
    } else if (op.pos < next) {
      next -= Math.min(op.count, next - op.pos);
    }
  }
  return next;
}

// Tab / Shift+Tab inside Markdown lists: indent or outdent the current list item,
// or all selected list items. This mirrors common editor behavior without rich text.
export function smartListIndent(value, selectionStart, selectionEnd = selectionStart, direction = 'in') {
  const text = String(value || '');
  const block = selectedLineBlock(text, selectionStart, selectionEnd);
  const lines = text.slice(block.blockStart, block.blockEnd).split('\n');
  const ops = [];
  const nextLines = [];
  let pos = block.blockStart;

  for (const line of lines) {
    if (!isSmartListLine(line)) {
      nextLines.push(line);
      pos += line.length + 1;
      continue;
    }
    if (direction === 'out') {
      const remove = Math.min(2, (line.match(/^ */)?.[0] || '').length);
      if (remove > 0) {
        ops.push({ kind: 'remove', pos, count: remove });
        nextLines.push(line.slice(remove));
      } else {
        nextLines.push(line);
      }
    } else {
      ops.push({ kind: 'insert', pos, count: 2 });
      nextLines.push(`  ${line}`);
    }
    pos += line.length + 1;
  }

  if (!ops.length) return null;
  const nextBlock = nextLines.join('\n');
  return {
    value: text.slice(0, block.blockStart) + nextBlock + text.slice(block.blockEnd),
    selection: [
      transformSelectionPosition(block.start, ops),
      transformSelectionPosition(block.end, ops),
    ],
  };
}

// Build slash-menu options from three sources: Helmdeck actions, agent commands,
// library prompts. Sources are passed in from outside (app.js) — the function is pure.
export function filterSlash(query, { deckActions = [], slashCommands = [], prompts = [], cmdDescriptions = {} } = {}) {
  const q = (query || '').toLowerCase();
  const items = [];
  for (const a of deckActions) {
    if (!q || a.name.toLowerCase().includes(q) || (a.desc || '').toLowerCase().includes(q)) {
      items.push({ name: a.name, desc: a.desc || '', tag: 'Helmdeck', run: a.run });
    }
  }
  for (const c of slashCommands) {
    if (!q || c.toLowerCase().includes(q)) {
      items.push({ name: '/' + c, desc: cmdDescriptions[c] || '', tag: 'Agent', cmd: c });
    }
  }
  for (const p of prompts) {
    if (!q || p.name.toLowerCase().includes(q) || (p.desc || '').toLowerCase().includes(q)) {
      items.push({ name: p.name, desc: p.desc || (p.body || '').slice(0, 60), tag: 'Prompt', prompt: p });
    }
  }
  return items;
}
