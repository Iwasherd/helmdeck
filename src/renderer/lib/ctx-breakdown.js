// Pure math for the context breakdown in the Context inspector (Stage F).
// Counts tokens per section (pins / memory / files / rest); the rest (formatting,
// rendering) is done by CtxPanel.svelte. estTokens is a shared estimate of ~4 chars/token.
import { estTokens } from './format.js';

// Path relative to the project root (for nice session file names).
export function relativeTo(dir, path) {
  const p = path || '';
  return dir && p.startsWith(dir) ? p.slice(dir.length).replace(/^\//, '') : p;
}

function splitName(rel) {
  const i = rel.lastIndexOf('/');
  return { name: rel.slice(i + 1), dir: rel.slice(0, i + 1) };
}

export function buildCtxBreakdown({
  pins = [], memory = [], fileSizes = [], pinSizes = [],
  used = 0, win = 200000, model = '', projectDir = '',
  toolCount = 0, skillCount = 0,
} = {}) {
  const memTokens = memory.reduce((a, m) => a + estTokens(m.chars), 0);
  const fileTokens = fileSizes.reduce((a, f) => a + estTokens(f.chars), 0);
  const pinTokens = pinSizes.reduce((a, f) => a + estTokens(f.chars), 0);
  // Rest = real size minus what we could break down (history + system + tool defs).
  const restTokens = Math.max(0, used - memTokens - fileTokens - pinTokens);
  const measured = used > 0;
  const pct = measured && win ? Math.round((used / win) * 100) : 0;

  const pinRows = pins.map((rel, i) => {
    const { name, dir } = splitName(rel);
    return { name, dir, rel, tokens: estTokens(pinSizes[i]?.chars) };
  });
  const memRows = memory.map((m) => ({
    label: m.label, scope: m.scope, path: m.path, tokens: estTokens(m.chars),
  }));
  // Session files — by descending size (largest on top).
  const fileRows = fileSizes.slice().sort((a, b) => b.chars - a.chars).map((f) => {
    const rel = relativeTo(projectDir, f.path);
    const { name, dir } = splitName(rel);
    return { name, dir, rel, path: f.path, tokens: estTokens(f.chars) };
  });

  return {
    used, win, pct, model, measured,
    memTokens, fileTokens, pinTokens, restTokens,
    pins: pinRows, memory: memRows, files: fileRows,
    toolCount, skillCount,
  };
}
