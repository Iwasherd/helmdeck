// ViewModel for the "Attach files" media browser.
// entries — raw directory entries at `current`; selected — chosen file paths (array);
// query — in-folder search filter; recent — recently visited folders (quick nav).
export const attachStore = $state({
  open: false, current: '/', entries: [], showHidden: false, selected: [], query: '', recent: [],
});
