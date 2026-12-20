// Short friendly model name from the raw id of an assistant message
// (claude-sonnet-4-6… → Sonnet). For the "who answered" badge under the message.
export function shortModelName(model) {
  if (!model) return '';
  const m = String(model).toLowerCase();
  if (m.includes('opus')) return 'Opus';
  if (m.includes('sonnet')) return 'Sonnet';
  if (m.includes('haiku')) return 'Haiku';
  return String(model); // unknown model — show as is
}
