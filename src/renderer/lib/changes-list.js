// Grouping of git changes by folder for the Changes panel (Stage F).
// Pure transformation: entries [{path,status}] + statMap (file→{added,removed})
// → structure for ChangesList.svelte. Rendering/checkboxes/commit live in the component/app.js.

export const STATUS_TITLE = { M: 'Modified', A: 'Added', D: 'Deleted', R: 'Renamed', U: 'Untracked' };

export function groupChanges(entries = [], statMap = new Map()) {
  let totalAdd = 0, totalDel = 0;
  for (const s of statMap.values()) { totalAdd += s.added || 0; totalDel += s.removed || 0; }

  const byFolder = new Map();
  for (const e of entries) {
    const slash = e.path.lastIndexOf('/');
    const folder = slash >= 0 ? e.path.slice(0, slash) : '';
    if (!byFolder.has(folder)) byFolder.set(folder, []);
    byFolder.get(folder).push(e);
  }
  const folderKeys = [...byFolder.keys()].sort();
  const folders = folderKeys.map((folder) => ({
    folder,
    label: folder === '' ? '(root)' : folder,
    // show the folder header as in the original: non-root OR when there are several folders
    showHeader: folder !== '' || folderKeys.length > 1,
    items: byFolder.get(folder).map((e) => {
      const letter = e.status[0] === '?' ? 'U' : e.status[0];
      const ds = statMap.get(e.path) || (e.oldPath ? statMap.get(e.oldPath) : null) || {};
      return {
        path: e.path,
        oldPath: e.oldPath || '',
        status: e.status,
        name: e.path.slice(e.path.lastIndexOf('/') + 1),
        letter,
        statusTitle: STATUS_TITLE[letter] || e.status,
        added: ds.added || 0,
        removed: ds.removed || 0,
      };
    }),
  }));
  return { count: entries.length, totalAdd, totalDel, folders };
}
