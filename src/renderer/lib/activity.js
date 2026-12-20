// Activity category by tool name (for the "thinking/reading/..." indicator).
// Extracted from app.js (Stage A).
export function categoryForTool(name = '') {
  const n = name.toLowerCase();
  if (n.includes('browser') || n.includes('webfetch') || n.includes('websearch') || n.includes('fetch')) return 'web';
  if (n.startsWith('mcp__')) return 'work';
  if (['read', 'glob', 'ls', 'notebookread'].includes(n)) return 'read';
  if (n === 'grep') return 'search';
  if (['edit', 'write', 'multiedit', 'notebookedit'].includes(n)) return 'edit';
  if (n === 'bash' || n === 'bashoutput' || n === 'killbash') return 'run';
  if (n === 'task') return 'think';
  return 'work';
}
