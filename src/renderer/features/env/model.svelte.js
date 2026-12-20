// ViewModel for the Env panel (Skills / Hooks / Tools). app.js's renderEnv loads the
// active tab's data into this store; EnvPanel renders the body. tab: 'skills'|'hooks'|'tools'.
export const envStore = $state({
  tab: 'skills', loading: false, hasProject: true,
  tools: [], hooks: [], skills: [], initSkills: [],
});
