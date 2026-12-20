export function macDisplayNumber(displays = [], primaryId, selectedId = null) {
  if (!displays.length) return 1;
  const primary = displays.find((display) => String(display.id) === String(primaryId)) || displays[0];
  const ordered = [primary, ...displays.filter((display) => display !== primary)];
  const selected = selectedId == null
    ? primary
    : displays.find((display) => String(display.id) === String(selectedId)) || primary;
  return Math.max(1, ordered.findIndex((display) => display === selected) + 1);
}

export function macScreenCaptureArgs(displayNumber, file) {
  return ['-x', '-T0', `-D${Math.max(1, Number(displayNumber) || 1)}`, file];
}

export function macAreaCaptureArgs(file) {
  return ['-i', '-s', '-x', '-o', file];
}

export function nativeCaptureCanceled(error, fileExists) {
  if (fileExists) return false;
  if (!error) return true;
  return !String(error.stderr || '').trim() && !String(error.stdout || '').trim();
}
