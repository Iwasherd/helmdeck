// The agent publishes tasks with a fenced ```tasks block that holds a JSON array. A block in the
// answer works the same for every engine, also in a conversation that started before this feature.
const BLOCK = /^```tasks[ \t]*\n([\s\S]*?)^```[ \t]*$\n?/gm;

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
