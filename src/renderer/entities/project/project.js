// Domain model: pure project helpers (no state singleton, no DOM, no IPC).
// Everything here takes its inputs explicitly so it stays trivially testable.
import { compareProjectTasks } from '../../../shared/task-metadata.js';

// Order the project list for the sidebar: top-level projects first (pinned ahead of
// the rest, each group alphabetical), and every worktree right under its parent.
// Returns [{ p, worktree }] in display order.
export function orderProjects(all) {
  const hasParent = (p) => p.parentId && all.some((x) => x.id === p.parentId);
  const parents = all.filter((p) => !hasParent(p))
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  const ordered = [...parents.filter((p) => p.pinned), ...parents.filter((p) => !p.pinned)];

  const result = [];
  for (const p of ordered) {
    result.push({ p, worktree: false });
    const wts = all.filter((w) => w.parentId === p.id)
      .sort(compareProjectTasks);
    for (const w of wts) result.push({ p: w, worktree: true });
  }
  return result;
}

// Whether a project-relative path is excluded by the given rules. A rule matches the path itself
// or any descendant of it. Pure (no project object) so any consumer with a rel path can reuse it.
export function isPathExcluded(rel, excludes) {
  return (excludes || []).some((ex) => rel === ex || rel.startsWith(ex + '/'));
}

// Whether an absolute path is excluded by the project's exclude rules.
export function isExcluded(project, absPath) {
  return isPathExcluded(absPath.slice(project.dir.length + 1), project.excludes || []);
}
