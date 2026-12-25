// The agent engines Helmdeck can drive. Shared by the main process and the renderer.
export const ENGINES = { claude: 'Claude', codex: 'Codex', grok: 'Grok', google: 'Google AI' };

// Engines that speak the Agent Client Protocol and share one manager (src/main/acp.js).
export const ACP_ENGINES = ['grok', 'google'];

export function isEngine(engine) {
  return Object.hasOwn(ENGINES, engine);
}

export function engineLabel(engine) {
  return isEngine(engine) ? ENGINES[engine] : ENGINES.claude;
}

// A missing or unknown engine is a legacy project and follows the app default: Codex.
export function projectEngine(project) {
  return isEngine(project?.engine) ? project.engine : 'codex';
}

// The project field that stores the selected model of an engine.
export function engineModelKey(engine) {
  return engine === 'claude' ? 'model' : `${engine}Model`;
}
