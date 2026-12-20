// Right-hand columns visibility (reactive). viewer = Monaco file viewer, browser = embedded
// webview, terminal = xterm panel. App.svelte binds the columns + splitters to these flags;
// the feature modules just flip them (no getElementById for show/hide).
export const layout = $state({ viewer: false, browser: false, terminal: false });
