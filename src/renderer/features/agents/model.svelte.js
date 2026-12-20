// ViewModel for the agent library menu. list: [{id, name, desc, body, source}];
// activeId — the agent selected for the active project (null = Default).
export const agentsStore = $state({ list: [], activeId: null });
