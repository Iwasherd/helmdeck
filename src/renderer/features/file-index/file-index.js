// File index: the active project's relative file paths, cached. Shared by the @-mention
// autocomplete and the Ctrl+P file search. Reset on project switch.
import deck from '../../shared/ipc/deck.js';
import { activeProject } from '../../entities/session/session.js';

let fileIndex = null;

export async function ensureFileIndex() {
  if (fileIndex) return fileIndex;
  const project = activeProject();
  if (!project) return [];
  fileIndex = await deck.listFiles(project.dir, project.excludes || []);
  return fileIndex;
}

// Drop the cache (e.g. on project switch).
export function resetFileIndex() { fileIndex = null; }
