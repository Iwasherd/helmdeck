// ViewModel for the "Open Project" folder browser.
// entries — raw directory entries (dirs) at `current`; the view filters hidden by showHidden.
export const openProjectStore = $state({ open: false, current: '/', entries: [], showHidden: false });
