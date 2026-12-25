import { engineModelKey, isEngine, projectEngine } from '../shared/engines.js';

// The phone uses the same catalogs and preference scope as the desktop picker.
export function createRemoteModelHandlers({
  projectById, listProjects, updateProject, remoteProject, engines,
  claudeModels, agentState, publish,
}) {
  const checkedProject = (projectId, engine) => {
    const project = projectById(projectId);
    if (!isEngine(engine) || projectEngine(project) !== engine) {
      throw new Error('Agent changed. Close the model picker and try again.');
    }
    return project;
  };
  const catalog = (engine) => engine === 'claude' ? claudeModels() : engines[engine].listModels();
  const changing = new Set();
  return {
    'engine.models': async ({ projectId, engine }) => {
      checkedProject(projectId, engine);
      const models = await catalog(engine);
      checkedProject(projectId, engine);
      return models;
    },
    'model.set': async ({ projectId, engine, model }) => {
      checkedProject(projectId, engine);
      if (typeof model !== 'string' || model.length > 200 || model !== model.trim()) {
        throw new Error('Invalid model');
      }
      // Codex settings are computer-wide; serialize changes across its projects.
      const key = engine === 'codex' ? 'codex' : projectId;
      if (changing.has(key)) throw new Error('Model change is already in progress');
      changing.add(key);
      try {
        if (model && !(await catalog(engine)).some((item) => item.id === model)) {
          throw new Error('Model is not available. Refresh the model list and try again.');
        }
        checkedProject(projectId, engine);
        if (agentState(projectId).busy) throw new Error('Wait for the agent to finish before changing its model.');
        if (engine !== 'codex' && engines[engine].has(projectId)) {
          if (!await engines[engine].setModel(projectId, model)) {
            throw new Error('Could not change the running agent model. The saved model was not changed.');
          }
          checkedProject(projectId, engine);
        }
        updateProject(projectId, { [engineModelKey(engine)]: model });
        if (engine === 'codex') engines.codex.applyPreferences({ codexModel: model });
        const projects = (engine === 'codex'
          ? listProjects().filter((project) => projectEngine(project) === 'codex')
          : [projectById(projectId)]).map(remoteProject);
        for (const project of projects) publish(project);
        return { projects };
      } finally {
        changing.delete(key);
      }
    },
  };
}
