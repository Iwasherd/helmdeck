// Pure worktree-lifecycle helpers (no electron/IPC) so they can be unit-tested.
// The IPC handlers in index.js are thin wrappers around these.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Deterministic per-worktree identifiers + state-file location.
// The state file lives in Helmdeck userData (not the repo), so the worktree's git status stays clean.
export function worktreeMeta(id, userDataDir) {
  const label = `deck.worktree=${id}`;
  const composeProject = `deck_wt_${String(id).replace(/-/g, '').slice(0, 12)}`;
  const statePath = join(userDataDir, 'worktrees', `${id}.json`);
  return { label, composeProject, statePath };
}

// Decide whether a new worktree should auto-provision a local env, and from what source.
// Hybrid: an explicit .deck/worktree.json wins; otherwise a compose file or a "worktree"
// mention in AGENTS.md/README triggers an agent-driven setup. No signals → plain worktree.
export function inspectWorktreeRules(dir) {
  const signals = [];
  let config = null;
  try {
    config = JSON.parse(readFileSync(join(dir, '.deck', 'worktree.json'), 'utf8'));
    signals.push('config');
  } catch { /* no config or invalid JSON */ }
  for (const f of ['docker-compose.yml', 'docker-compose.yaml', 'compose.yml', 'compose.yaml']) {
    if (existsSync(join(dir, f))) { signals.push('compose'); break; }
  }
  for (const f of ['AGENTS.md', 'README.md', 'readme.md']) {
    try {
      if (/worktree/i.test(readFileSync(join(dir, f), 'utf8'))) { signals.push(`doc:${f}`); break; }
    } catch { /* missing/unreadable — ignore */ }
  }
  return { provision: signals.length > 0, config, signals };
}
