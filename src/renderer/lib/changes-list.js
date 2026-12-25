// Grouping of git changes by folder for the Changes panel (Stage F).
// Pure transformation: entries [{path,status,repo?,branch?}] + statMap (file→{added,removed})
// → structure for ChangesList.svelte. Rendering/checkboxes/commit live in the component/app.js.

export const STATUS_TITLE = { M: 'Modified', A: 'Added', D: 'Deleted', R: 'Renamed', U: 'Untracked' };

export function groupChanges(entries = [], statMap = new Map()) {
  let totalAdd = 0, totalDel = 0;
  for (const s of statMap.values()) { totalAdd += s.added || 0; totalDel += s.removed || 0; }

  // An untracked directory arrives as "dir/": its name is "dir/", its folder is the parent.
  const lastSlash = (path) => path.lastIndexOf('/', path.length - 2);
  const byRepo = new Map(); // repo ('' when the project is a checkout itself) → folder → entries
  for (const e of entries) {
    const repo = e.repo || '';
    const slash = lastSlash(e.path);
    const folder = slash >= 0 ? e.path.slice(0, slash) : '';
    if (!byRepo.has(repo)) byRepo.set(repo, new Map());
    const byFolder = byRepo.get(repo);
    if (!byFolder.has(folder)) byFolder.set(folder, []);
    byFolder.get(folder).push(e);
  }
  const keys = [...byRepo.keys()].sort()
    .flatMap((repo) => [...byRepo.get(repo).keys()].sort().map((folder) => [repo, folder]));
  const folders = keys.map(([repo, folder]) => ({
    folder,
    repo,
    branch: repo ? byRepo.get(repo).get(folder)[0].branch || '' : '',
    label: (repo ? folder.slice(repo.length + 1) : folder) || '(root)',
    // show the folder header as in the original: non-root OR when there are several folders
    showHeader: folder !== repo || byRepo.get(repo).size > 1,
    items: byRepo.get(repo).get(folder).map((e) => {
      const letter = e.status[0] === '?' ? 'U' : e.status[0];
      const ds = statMap.get(e.path) || (e.oldPath ? statMap.get(e.oldPath) : null) || {};
      return {
        path: e.path,
        oldPath: e.oldPath || '',
        repo,
        status: e.status,
        name: e.path.slice(lastSlash(e.path) + 1),
        letter,
        statusTitle: STATUS_TITLE[letter] || e.status,
        added: ds.added || 0,
        removed: ds.removed || 0,
      };
    }),
  }));
  return { count: entries.length, totalAdd, totalDel, folders };
}
