// ViewModel for the projects sidebar. list — enriched items (session status, badges)
// produced by renderProjects in app.js; activeId — the selected project; renamingId —
// id of the project currently in inline-rename mode.
export const projectsStore = $state({ list: [], activeId: null, renamingId: null });
