// The agent publishes tasks with a fenced ```tasks block that holds a JSON array. A block in the
// answer works the same for every engine, also in a conversation that started before this feature.
const BLOCK = /^```tasks[ \t]*\n([\s\S]*?)^```[ \t]*$\n?/gm;

// The card of a task goes before the user's text. The last line lets the history show only the text.
const CARD_END = '[Message about this task]';
const CARD = /^\[Helmdeck task: [\s\S]*?\n\[Message about this task\]\s*/;

export const taskCardText = (lines) => [...lines, CARD_END].filter(Boolean).join('\n');
export const stripTaskCard = (text) => String(text || '').replace(CARD, '');

export function parseTaskRows(source) {
  try {
    const parsed = JSON.parse(source);
    const rows = Array.isArray(parsed) ? parsed : parsed?.tasks;
    return Array.isArray(rows) ? rows.filter((row) => row && typeof row === 'object' && (row.key || row.title)) : [];
  } catch {
    return [];
  }
}

export function splitTaskBlocks(value) {
  const rows = [];
  const text = String(value || '').replace(BLOCK, (_block, source) => {
    rows.push(...parseTaskRows(source));
    return '';
  });
  return { rows, text: text.replace(/\n{3,}/g, '\n\n').trim() };
}
