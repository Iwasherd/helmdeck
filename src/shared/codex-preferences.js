export const CODEX_PREFERENCE_KEYS = ['codexModel', 'codexEffort', 'codexServiceTier'];

export function codexPreferencePatch(source = {}) {
  const patch = {};
  for (const key of CODEX_PREFERENCE_KEYS) {
    if (key in source) patch[key] = typeof source[key] === 'string' ? source[key] : '';
  }
  return patch;
}

export function completeCodexPreferences(source = {}) {
  return Object.fromEntries(CODEX_PREFERENCE_KEYS.map((key) => [
    key,
    typeof source?.[key] === 'string' ? source[key] : '',
  ]));
}

export function applyCodexPreferences(projects = [], source = {}) {
  const patch = codexPreferencePatch(source);
  if (!Object.keys(patch).length) return 0;
  let changed = 0;
  for (const project of projects) {
    if (!project || project.engine === 'claude') continue;
    for (const [key, value] of Object.entries(patch)) {
      if (project[key] === value) continue;
      project[key] = value;
      changed += 1;
    }
  }
  return changed;
}

export function normalizeCodexPreferenceStore(data = {}) {
  if (!Array.isArray(data.projects)) data.projects = [];
  let changed = 0;
  let defaults;

  if (data.codexDefaults && typeof data.codexDefaults === 'object' && !Array.isArray(data.codexDefaults)) {
    defaults = completeCodexPreferences(data.codexDefaults);
  } else {
    const lastOpened = data.projects.find((project) => (
      project.id === data.lastOpenedProjectId
      && project.engine !== 'claude'
      && CODEX_PREFERENCE_KEYS.some((key) => key in project)
    ));
    const configured = data.projects.find((project) => (
      project.engine !== 'claude' && CODEX_PREFERENCE_KEYS.some((key) => key in project)
    ));
    defaults = completeCodexPreferences(lastOpened || configured || {});
    changed += 1;
  }

  if (JSON.stringify(data.codexDefaults) !== JSON.stringify(defaults)) {
    data.codexDefaults = defaults;
    changed += 1;
  }
  changed += applyCodexPreferences(data.projects, defaults);
  return changed;
}
