// ViewModels for composer autocomplete (Stage 9). Slash-command and @-mention menus:
// items — options, sel — selected index, pos — fixed position {left,width,bottom} (px),
// computed in app.js from the composer rect. mention.at — '@' position for insertion.
export const slashMenuStore = $state({ open: false, items: [], sel: 0, pos: { left: 0, width: 0, bottom: 0 } });
export const mentionMenuStore = $state({ open: false, items: [], sel: 0, at: -1, pos: { left: 0, width: 0, bottom: 0 } });

// Pending attachments + large-paste pills shown above the composer (rendered by AttachmentsBar.svelte).
// attachments: { path, name, mediaType, isImage, data }; pastes: { id, text, lines, chars }.
// lock: a system operation for the active project (engine handoff / compaction) is in progress;
// sending: one message is being prepared / handed to the main process. Both disable the
// composer so a second click cannot silently consume the current draft.
export const composerStore = $state({
  text: '',
  attachments: [],
  pastes: [],
  sending: false,
  lock: { active: false, label: '' },
});

// Lightweight projection of the active project's request queue. Full attachment payloads
// stay in the plain per-session state so Svelte does not deep-proxy large base64 blobs.
export const requestQueueStore = $state({ items: [], open: false, dispatchingId: null });

// Screenshot picker modal: shows current screen previews and lets the user choose
// area/full capture per display.
export const screenshotPickerStore = $state({ open: false, loading: false, previewsLoading: false, screens: [], error: '' });
