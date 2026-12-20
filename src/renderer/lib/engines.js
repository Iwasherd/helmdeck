// Engine metadata shared across the model/engine pickers and the handoff logic.
// Pure: no DOM, no IPC. Keeps model-picker.js and features/engine/engine.js free of a cycle.

export const ENGINES = { claude: 'Claude', codex: 'Codex' };

export function engineLabel(engine) {
  return ENGINES[engine] || ENGINES.claude;
}

// Normalize a project's engine to a known value. Missing engine is a legacy project and
// follows the current app default: Codex. Claude is used only when explicitly persisted.
export function projectEngine(project) {
  return project && project.engine === 'claude' ? 'claude' : 'codex';
}
