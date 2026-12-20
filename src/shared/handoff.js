// Build a portable, engine-neutral transcript from Helmdeck's persisted chat ledger so
// Claude and Codex can take over the same task from either the desktop or mobile UI.

const MAX_TEXT = 12000;
const MAX_TOOL_OUT = 2000;
const MAX_TOTAL = 200000;

function clip(value, max) {
  const text = String(value || '').trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function toolSummary(record) {
  const input = record.input || {};
  let argument = '';
  if (input.command) argument = input.command;
  else if (input.file_path) argument = input.file_path;
  else if (input.path) argument = input.path;
  else if (input.query) argument = input.query;
  const head = `- ${record.name || 'tool'}${argument ? `(${clip(argument, 200)})` : ''}`;
  const output = clip(record.resultText, MAX_TOOL_OUT);
  return output ? `${head}\n  ↳ ${output.replace(/\n/g, '\n  ')}` : head;
}

export function buildHandoffTranscript(records = [], { from = 'Claude', to = 'Codex' } = {}) {
  const lines = [];
  for (const record of records) {
    if (!record) continue;
    if (record.kind === 'bubble') {
      if (record.cls === 'user') lines.push(`**User:** ${clip(record.text, MAX_TEXT)}`);
      else if (record.cls === 'assistant') lines.push(`**Assistant:** ${clip(record.text, MAX_TEXT)}`);
    } else if (record.kind === 'prompt') {
      lines.push(`**User:** ${clip(record.fullText || record.label, MAX_TEXT)}`);
    } else if (record.kind === 'tool') {
      lines.push(toolSummary(record));
    }
  }
  const body = lines.filter(Boolean).join('\n\n');
  const trimmed = body.length > MAX_TOTAL
    ? `…(earlier context omitted)…\n\n${body.slice(-MAX_TOTAL)}`
    : body;
  return [
    `[Engine handoff: this task was in progress with ${from}; you (${to}) are taking over.`,
    'Below is the conversation so far. Continue the work seamlessly — do not restart from scratch.]',
    '',
    '--- Conversation so far ---',
    trimmed || '(no prior messages)',
    '--- End of prior conversation ---',
  ].join('\n');
}
