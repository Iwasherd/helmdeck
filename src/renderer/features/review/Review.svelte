<!-- Review mode: left panel (PR meta + filter + files/threads) and main area
     (topbar + diff with inline threads / summary). Replaces the normal columns when
     shell.mode === 'review' (see review.css .mode-review rule). -->
<script>
  import Avatar from './Avatar.svelte';
  import ThreadCard from './ThreadCard.svelte';
  import NewThreadDraft from './NewThreadDraft.svelte';
  import SemanticReview from '../../shared/ui/SemanticReview.svelte';
  import { projectEngine } from '../../lib/engines.js';
  import { state as sessionState } from '../../entities/session/session.js';
  import {
    reviewStore as s, matches, fileById, ctxFor,
    setFile, setFilter, setLayout, selectThread, toComposerAll, newThread,
    flattenFiles, toggleFolder, toggleViewed, loadReview, connectGit,
    changeBase, selectPr, selectRepoPr, startCreatePr, startEditPr, closePr, openPrOnHost, openUrl,
    loadBranches, refreshReview, minePrs, visibleFiles, visibleThreads,
    expandContext, revertReviewLine, toggleReviewDebug, refreshSemanticReview, loadBriefing,
    generateBriefing, narrateBriefingVideo, openBriefingVideo, setBriefingLanguage, setBriefingVariant,
  } from './model.svelte.js';

  let { onOpenChat = () => {} } = $props();

  const isCurrentPr = (p) => !!s.meta?.pr && p.ref?.number === s.meta.pr.number && p.ref?.iid === s.meta.pr.iid;
  const selectedProject = $derived(sessionState.projects.find((project) => project.dir === s.dir));
  const selectedEngine = $derived(projectEngine(selectedProject) === 'codex' ? 'codex' : 'claude');
  const selectedModel = $derived(selectedEngine === 'claude' ? selectedProject?.model || '' : selectedProject?.codexModel || '');
  const briefingModelChanged = $derived(!!s.briefing && (s.briefing.engine !== selectedEngine || s.briefing.model !== selectedModel));
  const isRepoCurrent = (repo, p) => !!repo.pr && p.ref?.number === repo.pr.number && p.ref?.iid === repo.pr.iid;

  // Files/threads with the project's excluded folders/files removed (same rule as the file tree).
  const files = $derived(visibleFiles());
  const vthreads = $derived(visibleThreads());
  // The picker lists only PRs I authored.
  const myPrs = $derived(minePrs(s.prs));

  // Empty-state shown when there are no files to render (no data / not connected / no PR).
  const empty = $derived.by(() => {
    switch (s.status) {
      case 'loading': return { icon: 'loader-circle', text: 'Loading review…' };
      case 'no-auth': return { icon: 'lock', text: `Connect to ${s.host || 'the git host'} to load review comments.`, action: () => connectGit(s.dir), label: 'Connect' };
      case 'no-pr': return { icon: 'git-pull-request', text: 'No open PR/MR for this branch.', action: () => startCreatePr(), label: 'Create PR' };
      case 'unsupported': return { icon: 'info', text: `Unsupported git host${s.host ? ' (' + s.host + ')' : ''} — GitHub/GitLab only.` };
      case 'error': return { kind: 'err', icon: 'triangle-alert', text: 'Couldn’t load review: ' + (s.error || 'unknown'), action: () => loadReview(s.dir), label: 'Retry' };
      default: return { icon: 'message-square-text', text: 'No review to show.' };
    }
  });

  const openCount = $derived(vthreads.filter((t) => t.status === 'open').length);
  const openLeft = $derived(vthreads.filter((t) => t.status === 'open' && !t.agent).length);
  const counts = $derived({
    open: vthreads.filter((t) => t.status === 'open').length,
    resolved: vthreads.filter((t) => t.status !== 'open').length,
    all: vthreads.length,
  });

  let baseMenu = $state(false);
  let prMenu = $state(false);     // single-repo open-PR picker
  let openRepoMenu = $state(null); // multi-repo: label of the repo whose picker is open
  let draftAt = $state(null); // { idx, n, side }
  let scroller;
  let briefingNow = $state(Date.now());
  const briefingElapsed = $derived.by(() => {
    const seconds = Math.max(0, Math.floor((briefingNow - (s.briefingStartedAt || briefingNow)) / 1000));
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  });
  $effect(() => {
    if (!s.briefingLoading) return;
    briefingNow = Date.now();
    const timer = setInterval(() => { briefingNow = Date.now(); }, 1000);
    return () => clearInterval(timer);
  });

  // Candidate base branches for the "compare with / change base" dropdown (remote branches; falls
  // back to the current base while they load).
  const baseList = $derived(s.branches.length ? s.branches : (s.base ? [s.base] : []));

  const curFile = $derived(files.find((f) => f.id === s.file) || files[0]);
  const diffLines = $derived(s.diffs[curFile?.id] || []);
  const fileThreads = $derived(s.threads.filter((t) => t.file === curFile?.id));
  const semanticFile = $derived(s.semanticReview?.files?.find((file) => file.path === curFile?.id) || null);
  const displayDiffLines = $derived.by(() => expandDiffLines(curFile?.id, diffLines));

  // Interleave diff lines with inline threads (anchored by line/side) and the new-thread draft.
  const rows = $derived.by(() => {
    const used = new Set();
    const out = [];
    displayDiffLines.forEach((d, i) => {
      const key = d.key || ('d' + i);
      out.push({ kind: d.t === 'hunk' ? 'hunk' : 'line', d, i, key });
      if (draftAt && draftAt.key === key) out.push({ kind: 'draft', key: 'draft' });
      fileThreads.forEach((t) => {
        if (used.has(t.id)) return;
        if (d.n === t.line && (!t.side || d.t === t.side)) { used.add(t.id); out.push({ kind: 'thread', t, key: t.id }); }
      });
    });
    return out;
  });

  let lastFile = null;
  $effect(() => { if (s.file !== lastFile) { lastFile = s.file; draftAt = null; } });
  // If the selected file got excluded (or wasn't visible), fall back to the first visible file.
  $effect(() => { if (files.length && !files.some((f) => f.id === s.file)) setFile(files[0].id); });
  $effect(() => {
    if (!s.sel || !scroller) return;
    const el = scroller.querySelector('#th-' + s.sel);
    if (el) scroller.scrollTo({ top: Math.max(0, el.offsetTop - 90), behavior: 'smooth' });
  });

  const sign = (t) => (t === 'add' ? '+' : t === 'del' ? '−' : '');
  const FILTERS = [['open', 'Open'], ['resolved', 'Resolved'], ['all', 'All']];
  const LAYOUTS = [['threads', 'Threads'], ['diff', 'Diff'], ['summary', 'Summary'], ['briefing', 'Briefing']];
  const newStart = (hunk) => Number(/\+(\d+)/.exec(hunk?.at || '')?.[1] || 1);
  function boundsFor(rows, hunk) {
    const first = rows.find((r) => r.t !== 'del')?.n ?? newStart(hunk);
    const last = rows.slice().reverse().find((r) => r.t !== 'del')?.n ?? (first - 1);
    return { first, last };
  }
  function expandedRows(lines, start, end, hunkNo, slot) {
    if (!lines || end < start) return [];
    const out = [];
    for (let n = start; n <= end; n += 1) out.push({ t: 'ctx', n, c: lines[n - 1] ?? '', expanded: true, key: `x-${hunkNo}-${slot}-${n}` });
    return out;
  }
  function expandDiffLines(fileId, source) {
    if (!fileId || !source?.length) return source || [];
    const chunks = [];
    let cur = null;
    for (const d of source) {
      if (d.t === 'hunk') { cur = { hunk: d, rows: [] }; chunks.push(cur); }
      else if (cur) cur.rows.push(d);
      else chunks.push({ hunk: null, rows: [d] });
    }
    const fileLines = s.fileText[fileId]?.lines || null;
    const exp = s.expanded[fileId] || {};
    const out = [];
    chunks.forEach((chunk, idx) => {
      if (!chunk.hunk) { out.push(...chunk.rows); return; }
      const hunkNo = chunks.slice(0, idx + 1).filter((c) => c.hunk).length - 1;
      const curB = boundsFor(chunk.rows, chunk.hunk);
      const prev = [...chunks.slice(0, idx)].reverse().find((c) => c.hunk);
      const next = chunks.slice(idx + 1).find((c) => c.hunk);
      const prevLast = prev ? boundsFor(prev.rows, prev.hunk).last : 0;
      const nextFirst = next ? boundsFor(next.rows, next.hunk).first : ((fileLines?.length || curB.last) + 1);
      const want = exp[hunkNo] || { above: 0, below: 0 };
      const aboveStart = Math.max(prevLast + 1, curB.first - want.above);
      const belowEnd = Math.min(nextFirst - 1, curB.last + want.below);
      out.push({ ...chunk.hunk, hunkNo, canUp: curB.first > prevLast + 1, canDown: fileLines ? curB.last < nextFirst - 1 : true, key: `h-${hunkNo}` });
      out.push(...expandedRows(fileLines, aboveStart, curB.first - 1, hunkNo, 'up'));
      out.push(...chunk.rows.map((r, i) => ({ ...r, key: `d-${hunkNo}-${i}` })));
      out.push(...expandedRows(fileLines, curB.last + 1, belowEnd, hunkNo, 'down'));
    });
    return out;
  }
  function onKeyActivate(e, fn) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    fn();
  }
  function elName(el) {
    if (!el || !el.tagName) return String(el || '');
    const cls = typeof el.className === 'string'
      ? el.className.split(/\s+/).filter(Boolean).slice(0, 3).map((c) => '.' + c).join('')
      : '';
    return `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${cls}`;
  }
  $effect(() => {
    if (!s.debug) return;
    const onPointerDown = (e) => {
      const root = document.querySelector('.review-root');
      if (!root || !root.contains(e.target)) return;
      const top = document.elementFromPoint(e.clientX, e.clientY);
      const hit = {
        x: Math.round(e.clientX),
        y: Math.round(e.clientY),
        target: elName(e.target),
        top: elName(top),
        path: e.composedPath().slice(0, 6).map(elName).join(' > '),
      };
      s.debugHit = hit;
      console.log('[review-debug] pointerdown', hit);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  });
</script>

<div class="review-root">
  {#if files.length || s.layout === 'briefing'}
  <div class="review-body">
  <!-- ── left panel ───────────────────────────── -->
  {#if files.length}
  {#if s.layout === 'threads'}
    <div class="side" style="width:296px;flex:none;min-width:0">
      <div class="side-h" style="padding:10px 10px 2px"><span class="seclabel">Review</span></div>
      {@render meta()}
      <div style="padding:0 10px 8px">{@render filterSeg('100%')}</div>
      <div style="flex:1;overflow-y:auto;min-height:0;padding-bottom:10px">
        {#each flattenFiles(files, s.collapsed) as row (row.type === 'folder' ? 'd:' + row.path : 'f:' + row.f.id)}
          {#if row.type === 'folder'}
            <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
            <div class="rv-folder" role="button" tabindex="0" style="padding-left:{8 + row.depth * 12}px" onclick={() => toggleFolder(row.path)} onkeydown={(e) => onKeyActivate(e, () => toggleFolder(row.path))}>
              {#if row.open}<span class="i i-lucide-chevron-down"></span>{:else}<span class="i i-lucide-chevron-right"></span>{/if}
              <span class="i-lucide-folder"></span><span class="truncate">{row.name}</span>
            </div>
          {:else}
            {@const f = row.f}
            {@const ts = s.threads.filter((t) => t.file === f.id && matches(t, s.filter))}
            {@const open = s.threads.filter((t) => t.file === f.id && t.status === 'open').length}
            {@const isViewed = !!s.viewed[f.id]}
            <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
            <div class="rv-file{s.file === f.id ? ' cur' : ''}{isViewed ? ' viewed' : ''}" role="button" tabindex="0" style="padding-left:{8 + row.depth * 12}px" onclick={() => setFile(f.id)} onkeydown={(e) => onKeyActivate(e, () => setFile(f.id))}>
              <input type="checkbox" class="rv-viewed" checked={isViewed} title="Mark file viewed" onclick={(e) => { e.stopPropagation(); toggleViewed(f.id); }} />
              <span class="st {f.st}">{f.st.toUpperCase()}</span>
              <span class="truncate">{f.name}</span>
              <span class="cnt">{open > 0 ? open : ''}</span>
            </div>
            {#if !isViewed}
              {#each ts as t (t.id)}
                {@const c0 = t.comments[0]}
                <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
                <div class="rv-row{s.sel === t.id ? ' selected' : ''}{t.status !== 'open' ? ' done' : ''}" role="button" tabindex="0" style="padding-left:{16 + row.depth * 12}px" onclick={() => selectThread(t)} onkeydown={(e) => onKeyActivate(e, () => selectThread(t))}>
                  <Avatar c={c0} size={20} />
                  <div class="grow" style="min-width:0">
                    <div class="rv-row-top">
                      <span class="nm truncate">{c0.name}</span>
                      <span class="ln mono">:{t.line}</span>
                      {#if t.status === 'resolved'}<span class="i i-lucide-check"></span>{/if}
                      {#if t.status === 'outdated'}<span class="i i-lucide-clock"></span>{/if}
                      {#if t.agent}<span class="statusdot green"></span>{/if}
                      <span class="grow"></span>
                      <span class="rc">{t.comments.length > 1 ? t.comments.length : ''}</span>
                    </div>
                    <div class="rv-ex">{c0.text}</div>
                  </div>
                </div>
              {/each}
            {/if}
          {/if}
        {/each}
      </div>
      <div class="side-f" style="gap:8px">
        <button class="btn" style="flex:1;justify-content:center" disabled={openLeft === 0}
                title="Add all open threads to the composer as context" onclick={toComposerAll}>
          <span class="i-lucide-paperclip"></span>Open → composer · {openLeft}
        </button>
      </div>
    </div>
  {:else}
    <div class="side" style="width:268px;flex:none;min-width:0">
      <div class="side-h" style="padding:10px 10px 2px"><span class="seclabel">Review</span></div>
      {@render meta()}
      <div class="seclabel" style="padding:6px 12px 4px">Files</div>
      <div style="flex:1;overflow-y:auto;min-height:0">
        {#each flattenFiles(files, s.collapsed) as row (row.type === 'folder' ? 'd:' + row.path : 'f:' + row.f.id)}
          {#if row.type === 'folder'}
            <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
            <div class="rv-folder" role="button" tabindex="0" style="padding-left:{8 + row.depth * 12}px" onclick={() => toggleFolder(row.path)} onkeydown={(e) => onKeyActivate(e, () => toggleFolder(row.path))}>
              {#if row.open}<span class="i i-lucide-chevron-down"></span>{:else}<span class="i i-lucide-chevron-right"></span>{/if}
              <span class="i-lucide-folder"></span><span class="truncate">{row.name}</span>
            </div>
          {:else}
            {@const f = row.f}
            {@const open = s.threads.filter((t) => t.file === f.id && t.status === 'open').length}
            {@const isViewed = !!s.viewed[f.id]}
            <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
            <div class="git-change{s.file === f.id ? ' selected' : ''}{isViewed ? ' viewed' : ''}" role="button" tabindex="0" style="padding-left:{8 + row.depth * 12}px"
                 onclick={() => { setFile(f.id); if (s.layout === 'summary') s.detail = true; else if (s.layout === 'briefing') setLayout('diff'); }}
                 onkeydown={(e) => onKeyActivate(e, () => { setFile(f.id); if (s.layout === 'summary') s.detail = true; else if (s.layout === 'briefing') setLayout('diff'); })}>
              <input type="checkbox" class="rv-viewed" checked={isViewed} title="Mark file viewed" onclick={(e) => { e.stopPropagation(); toggleViewed(f.id); }} />
              <span class="st {f.st}">{f.st.toUpperCase()}</span>
              <span class="nm">{f.name}</span>
              {#if open > 0}<span class="rv-fcnt"><span class="i-lucide-message-square"></span>{open}</span>{/if}
            </div>
          {/if}
        {/each}
      </div>
    </div>
  {/if}
  {/if}

  <!-- ── main ─────────────────────────────────── -->
  <div class="review-main">
    {@render topbar()}
    {#if s.layout === 'briefing'}
      {@render briefing()}
    {:else if s.layout === 'summary' && !s.detail}
      {@render summary()}
    {:else}
      {@render diffview()}
    {/if}
  </div>
  </div>
  {:else}
    <div class="rv-empty {empty.kind || ''}">
      {#if empty.icon === 'loader-circle'}
        <span class="i-lucide-loader-circle rv-empty-i"></span>
      {:else if empty.icon === 'lock'}
        <span class="i-lucide-lock rv-empty-i"></span>
      {:else if empty.icon === 'git-pull-request'}
        <span class="i-lucide-git-pull-request rv-empty-i"></span>
      {:else if empty.icon === 'info'}
        <span class="i-lucide-info rv-empty-i"></span>
      {:else if empty.icon === 'triangle-alert'}
        <span class="i-lucide-triangle-alert rv-empty-i"></span>
      {:else}
        <span class="i-lucide-message-square-text rv-empty-i"></span>
      {/if}
      <div class="rv-empty-t">{empty.text}</div>
      {#if empty.action}<button class="btn btn-primary" onclick={empty.action}>{empty.label}</button>{/if}
      {#if s.status !== 'loading'}<button class="btn" onclick={() => { setLayout('briefing'); void loadBriefing(); }}><span class="i-lucide-clapperboard"></span>Branch briefing</button>{/if}
    </div>
  {/if}
  {#if s.debug}
    <div class="rv-debug-panel" aria-hidden="true">
      <div class="rv-debug-title">Review debug</div>
      <div>target: <span>{s.debugHit?.target || '—'}</span></div>
      <div>top: <span>{s.debugHit?.top || '—'}</span></div>
      <div>xy: <span>{s.debugHit ? `${s.debugHit.x}, ${s.debugHit.y}` : '—'}</span></div>
      <div class="rv-debug-path">{s.debugHit?.path || 'Click inside review to inspect hit-test path.'}</div>
    </div>
  {/if}
</div>

{#snippet branchChips(branch, base)}
  <div class="row gap6" style="flex-wrap:wrap;min-width:0">
    <span class="chip mono pr-branch" style="height:22px" title={branch}><span class="i-lucide-git-branch"></span><span class="truncate">{branch}</span></span>
    <span class="faint">→</span>
    <span class="chip mono pr-branch" style="height:22px" title={base}><span class="truncate">{base}</span></span>
  </div>
{/snippet}

{#snippet meta()}
  {#if s.multi}
    <!-- microservices parent: one PR picker per service (my open PRs/MRs) -->
    <div class="repo-list">
      {#each s.repos as repo (repo.label)}
        {@const rprs = minePrs(repo.prs)}
        <div class="pr-card repo-card">
          <div class="repo-h">
            <span class="i-lucide-folder-git-2"></span><span class="grow truncate">{repo.label}</span>
            {#if repo.url}<button class="pr-act ghost" title="Open on host" onclick={() => openUrl(repo.url)}><span class="i-lucide-external-link"></span></button>{/if}
          </div>
          {#if rprs.length}
            <div class="pr-titlebar">
              <button class="pr-pick" title="Switch PR/MR for {repo.label}" onclick={() => { openRepoMenu = openRepoMenu === repo.label ? null : repo.label; }}>
                <span class="mono pr-num">{repo.num || '—'}</span>
                <span class="grow truncate">{repo.branch || repo.title || 'select…'}</span>
                <span class="i-lucide-chevrons-up-down"></span>
              </button>
              {#if openRepoMenu === repo.label}
                <div class="menu pr-pick-menu">
                  <div class="menu-label">My open · {rprs.length}</div>
                  {#each rprs as p (p.num)}
                    <button type="button" class="menu-item{isRepoCurrent(repo, p) ? ' active' : ''}" onclick={() => { openRepoMenu = null; selectRepoPr(repo.label, p.ref); }}>
                      <span class="mono pr-num">{p.num}</span>
                      <span class="grow truncate" title="{p.branch} · {p.title}">{p.branch || p.title}</span>
                      {#if p.draft}<span class="chip" style="height:18px">draft</span>{/if}
                      {#if isRepoCurrent(repo, p)}<span class="i-lucide-check"></span>{/if}
                    </button>
                  {/each}
                  <div class="menu-sep"></div>
                  <button type="button" class="menu-item" onclick={() => { openRepoMenu = null; startCreatePr(repo.dir); }}>
                    <span class="i-lucide-plus"></span><span class="grow">Create PR…</span>
                  </button>
                </div>
              {/if}
            </div>
            {#if repo.pr}{@render branchChips(repo.branch, repo.base)}{/if}
          {:else}
            <div class="repo-empty">
              <span class="faint truncate">{repo.status === 'no-auth' ? 'not connected' : repo.status === 'unsupported' ? 'unsupported host' : 'no open PR of mine'}</span>
              <span class="grow"></span>
              <button class="pr-act" title="Create PR for {repo.label}" onclick={() => startCreatePr(repo.dir)}><span class="i-lucide-plus"></span>Create</button>
            </div>
          {/if}
        </div>
      {/each}
    </div>
  {:else}
    <div class="pr-card">
      <div class="pr-titlebar">
        {#if myPrs.length}
          <button class="pr-pick" title="Switch pull request" onclick={() => { prMenu = !prMenu; baseMenu = false; }}>
            <span class="grow truncate">{s.meta.title}</span>
            <span class="i-lucide-chevrons-up-down"></span>
          </button>
          {#if prMenu}
            <div class="menu pr-pick-menu">
              <div class="menu-label">My open · {myPrs.length}</div>
              {#each myPrs as p (p.num)}
                <button type="button" class="menu-item{isCurrentPr(p) ? ' active' : ''}" onclick={() => { prMenu = false; selectPr(p.ref); }}>
                  <span class="mono pr-num">{p.num}</span>
                  <span class="grow truncate" title="{p.branch} · {p.title}">{p.title}</span>
                  {#if p.draft}<span class="chip" style="height:18px">draft</span>{/if}
                  {#if isCurrentPr(p)}<span class="i-lucide-check"></span>{/if}
                </button>
              {/each}
              <div class="menu-sep"></div>
              <button type="button" class="menu-item" onclick={() => { prMenu = false; startCreatePr(); }}>
                <span class="i-lucide-plus"></span><span class="grow">Create pull request…</span>
              </button>
            </div>
          {/if}
        {:else}
          <div class="pr-title">{s.meta.title}</div>
        {/if}
      </div>
      {@render branchChips(s.meta.branch, s.base)}
      <div class="pr-meta">{s.meta.files} files · <span class="tool-stat add">+{s.meta.add}</span> <span class="tool-stat del">−{s.meta.del}</span> · {s.meta.commits} commits</div>
      {#if s.meta.pr}
        <div class="pr-actions">
          <button class="pr-act" title="Edit title & description" onclick={startEditPr}><span class="i-lucide-pencil"></span>Edit</button>
          <button class="pr-act" title="Open on host" onclick={openPrOnHost}><span class="i-lucide-external-link"></span></button>
          <span class="grow"></span>
          <button class="pr-act danger" title="Close pull request" onclick={closePr}><span class="i-lucide-circle-x"></span>Close</button>
        </div>
      {/if}
    </div>
  {/if}
{/snippet}

{#snippet filterSeg(w)}
  <div class="segment sm" style="width:{w}">
    {#each FILTERS as [k, l] (k)}
      <button type="button" class="opt{s.filter === k ? ' active' : ''}" style="flex:1;justify-content:center" onclick={() => setFilter(k)}>{l} · {counts[k]}</button>
    {/each}
  </div>
{/snippet}

{#snippet topbar()}
  <div class="ctxbar">
    <div class="crumb">
      <span class="muted">deck</span><span class="sep">/</span>
      {#if s.meta.branch}<span class="chip mono pr-branch" style="height:24px;gap:5px;max-width:240px" title={s.meta.branch}><span class="i-lucide-git-branch"></span><span class="truncate">{s.meta.branch}</span></span>{/if}
      <span class="here">Review</span>
    </div>
    <div class="grow"></div>
    <div class="segment sm">
      {#each LAYOUTS as [k, l] (k)}
        <button type="button" class="opt{s.layout === k ? ' active' : ''}" onclick={() => setLayout(k)}>{l}</button>
      {/each}
    </div>
    {#if ctxFor().length > 0}
      <button class="rv-agentlink" title="Open chat" onclick={onOpenChat}>
        <span class="i-lucide-paperclip"></span>in composer · {ctxFor().length}<span class="i-lucide-chevron-right"></span>
      </button>
    {/if}
    {#if !s.multi && files.length}
      <span class="faint" style="font-size:12px">{s.meta.pr ? 'base' : 'compare with'}</span>
      <span style="position:relative">
        <button class="chip mono" style="height:24px;max-width:200px" title={s.meta.pr ? 'Change base branch' : 'Compare base'}
                onclick={() => { baseMenu = !baseMenu; prMenu = false; if (baseMenu) loadBranches(); }}>
          <span class="i-lucide-git-branch"></span><span class="truncate">{s.base}</span><span class="i-lucide-chevron-down"></span>
        </button>
        {#if baseMenu}
          <div class="menu" style="position:absolute;top:28px;right:0;z-index:60;min-width:200px;max-height:320px;overflow:auto">
            {#each baseList as b (b)}
              <button type="button" class="menu-item{b === s.base ? ' active' : ''}" onclick={() => { changeBase(b); baseMenu = false; }}>
                <span class="i-lucide-git-branch"></span><span class="grow mono truncate" style="font-size:12px">{b}</span>
                {#if b === s.base}<span class="i-lucide-check"></span>{/if}
              </button>
            {/each}
            {#if !baseList.length}<div class="menu-item" style="opacity:.6">No branches</div>{/if}
          </div>
        {/if}
      </span>
    {/if}
    {#if files.length}
      <span class="chip" style="height:24px"><span class="i-lucide-message-square"></span>{openCount} open</span>
      <button class="chip" style="height:24px" title="Refresh review" disabled={s.refreshing} onclick={refreshReview}>
        <span class="i-lucide-refresh-cw" class:rv-spin={s.refreshing}></span>
      </button>
    {/if}
    <button class="chip rv-debug-toggle" class:active={s.debug} style="height:24px" title="Review hit-test debugger" onclick={toggleReviewDebug}>
      <span class="i-lucide-bug"></span>
    </button>
  </div>
{/snippet}

{#snippet diffview()}
  <div class="dv-head">
    {#if s.layout === 'summary'}
      <button class="chip" style="height:24px" onclick={() => { s.detail = false; s.sel = null; }}><span class="i-lucide-chevron-left"></span>All comments</button>
    {/if}
    <span class="i-lucide-file"></span>
    <span class="fname"><span class="dir">{curFile.dir}</span>{curFile.name}</span>
    {#each curFile.stat.split(' ') as st (st)}
      <span class="tool-stat {st[0] === '+' ? 'add' : 'del'}">{st}</span>
    {/each}
    {#if fileThreads.length > 0}<span class="chip" style="height:22px"><span class="i-lucide-message-square"></span>{fileThreads.length}</span>{/if}
    <div class="grow"></div>
    <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
    <label class="rv-viewed-lbl" title="Mark file viewed">
      <input type="checkbox" class="rv-viewed" checked={!!s.viewed[curFile.id]} onclick={() => toggleViewed(curFile.id)} />Viewed
    </label>
    <span class="faint" style="font-size:12px">diff vs <span class="mono">{s.base}</span></span>
  </div>
  <SemanticReview
    id="review-semantic-view"
    review={s.semanticReview}
    file={semanticFile}
    loading={s.semanticLoading}
    error={s.semanticError}
    engine={s.semanticEngine}
    knowledgeSources={s.semanticKnowledgeSources}
    stale={s.semanticStale}
    staleReasons={s.semanticStaleReasons}
    startedAt={s.semanticStartedAt}
    totalFiles={s.semanticFileCount}
    bind:open={s.semanticOpen}
    label="File semantics"
    onRefresh={refreshSemanticReview} />
  <div class="dv" bind:this={scroller} style="position:relative">
    {#each rows as r (r.key)}
      {#if r.kind === 'hunk'}
        <div class="dv-hunk">
          <span class="at">{r.d.at}</span><span>{r.d.ctx}</span>
          <span class="grow"></span>
          <span class="dv-expand">
            <button type="button" disabled={!r.d.canUp} title="Show 20 lines above" onclick={() => expandContext(curFile.id, r.d.hunkNo, 'above', 20)}>↑ 20</button>
            <button type="button" disabled={!r.d.canUp} title="Show all lines above" onclick={() => expandContext(curFile.id, r.d.hunkNo, 'above', 'all')}>↑ all</button>
            <button type="button" disabled={!r.d.canDown} title="Show 20 lines below" onclick={() => expandContext(curFile.id, r.d.hunkNo, 'below', 20)}>↓ 20</button>
            <button type="button" disabled={!r.d.canDown} title="Show all lines below" onclick={() => expandContext(curFile.id, r.d.hunkNo, 'below', 'all')}>↓ all</button>
          </span>
        </div>
      {:else if r.kind === 'line'}
        <div class="dv-line {r.d.t === 'ctx' ? '' : r.d.t}{r.d.expanded ? ' expanded' : ''}">
          <span class="dv-actions">
            <button class="dv-linebtn" title="New thread here" onclick={() => draftAt = { key: r.key, n: r.d.n, side: r.d.t }}><span class="i-lucide-plus"></span></button>
            {#if r.d.t === 'add' || r.d.t === 'del'}
              <button class="dv-linebtn danger" title="Revert this line" onclick={() => revertReviewLine(curFile.id, r.d)}><span class="i-lucide-rotate-ccw"></span></button>
            {/if}
          </span>
          <span class="g">{r.d.n}</span><span class="s">{sign(r.d.t)}</span><span class="c">{r.d.c || ' '}</span>
        </div>
      {:else if r.kind === 'draft'}
        <NewThreadDraft line={draftAt.n}
          onSubmit={(text) => { newThread(curFile.id, draftAt.n, draftAt.side, text); draftAt = null; }}
          onCancel={() => draftAt = null} />
      {:else}
        <ThreadCard t={r.t} kind="inline" selected={s.sel === r.t.id} {onOpenChat} />
      {/if}
    {/each}
  </div>
{/snippet}

{#snippet summary()}
  <div class="rv-sum">
    <div class="rv-sum-col">
      <div class="row gap10" style="margin-bottom:6px">
        <span style="font-size:15px;font-weight:650">Review comments</span>
        <button class="chip" style="height:26px" disabled={openLeft === 0} title="Add all open threads to the composer" onclick={toComposerAll}>
          <span class="i-lucide-paperclip"></span>Open → composer · {openLeft}
        </button>
        <span class="grow"></span>
        <div style="width:280px">{@render filterSeg('100%')}</div>
      </div>
      {#each files as f (f.id)}
        {@const ts = s.threads.filter((t) => t.file === f.id && matches(t, s.filter))}
        {#if ts.length > 0}
          <div class="rv-sum-file">
            <span class="st {f.st}" style="font-weight:700">{f.st.toUpperCase()}</span>
            <span><span style="opacity:.55">{f.dir}</span>{f.name}</span>
          </div>
          {#each ts as t (t.id)}
            <ThreadCard {t} kind="card" onOpen={(th) => { setFile(th.file); s.sel = th.id; s.detail = true; }} {onOpenChat} />
          {/each}
        {/if}
      {/each}
      {#if vthreads.filter((t) => matches(t, s.filter)).length === 0}
        <div class="git-empty">No comments for this filter</div>
      {/if}
    </div>
  </div>
{/snippet}

{#snippet briefing()}
  <div class="rv-briefing">
    <div class="rv-briefing-head">
      <div>
        <h2>Branch briefing</h2>
        <span class="faint mono">{s.briefingTarget?.branch || s.meta.branch || s.current || 'local branch'} → {s.briefingTarget?.base || s.base}</span>
      </div>
      <span class="grow"></span>
      <div class="rv-briefing-variant" role="group" aria-label="Briefing view">
        <button type="button" class:active={s.briefingVariant === 'technical'} aria-pressed={s.briefingVariant === 'technical'} onclick={() => setBriefingVariant('technical')}>Technical</button>
        <button type="button" class:active={s.briefingVariant === 'user-journey'} aria-pressed={s.briefingVariant === 'user-journey'} onclick={() => setBriefingVariant('user-journey')}>User journey</button>
      </div>
      <label class="rv-briefing-language">Language
        <select value={s.briefingLanguage} onchange={(event) => setBriefingLanguage(event.currentTarget.value)}>
          <option value="en">English</option>
          <option value="ru">Русский</option>
          <option value="uk">Українська</option>
        </select>
      </label>
      {#if s.briefing?.videoAvailable}
        <button type="button" class="chip" title="Open generated MP4" onclick={openBriefingVideo}><span class="i-lucide-play"></span>Open video</button>
      {/if}
      {#if s.briefing?.briefing && !s.briefing.videoNarration}
        <button type="button" class="chip" disabled={s.briefingLoading} title="Add offline narration to this saved briefing" onclick={narrateBriefingVideo}><span class="i-lucide-volume-2"></span>Add voice</button>
      {/if}
      <button type="button" class="chip" disabled={s.briefingLoading || s.status === 'loading'} title={`${s.briefing ? 'Regenerate' : 'Generate'} with ${selectedEngine === 'claude' ? 'Claude' : 'Codex'}`} onclick={() => generateBriefing(!!s.briefing)}>
        <span class={s.briefing ? 'i-lucide-refresh-cw' : 'i-lucide-clapperboard'}></span>{s.briefing ? 'Regenerate' : 'Create briefing'}
      </button>
    </div>
    {#if s.briefingLoading}<div class="rv-briefing-status"><span class="i-lucide-loader-circle rv-spin"></span>{s.briefingNarrating ? 'Rendering voice and video' : 'Analyzing the branch and rendering video'} · {briefingElapsed}</div>{/if}
    {#if s.briefingError}<div class="rv-briefing-error"><span class="i-lucide-triangle-alert"></span>{s.briefingError}</div>{/if}
    {#if s.briefingTarget?.description?.startsWith('The branch is behind')}
      <div class="rv-briefing-status"><span class="i-lucide-triangle-alert"></span>{s.briefingTarget.description}</div>
    {/if}
    {#if s.briefing?.briefing}
      {@const report = s.briefing.briefing}
      <div class="rv-briefing-meta">{s.briefing.engine} · {s.briefing.model || 'default model'} · {new Date(s.briefing.generatedAt).toLocaleString()}</div>
      {#if report.version < 2}<div class="rv-briefing-status"><span class="i-lucide-history"></span>Older briefing format. Regenerate manually for flow diagrams and focused code walkthroughs.</div>{/if}
      {#if briefingModelChanged}<div class="rv-briefing-status"><span class="i-lucide-history"></span>Selected engine or model changed. Regenerate manually.</div>{/if}
      {#if s.briefing.stale}<div class="rv-briefing-status"><span class="i-lucide-history"></span>Source changed ({s.briefing.staleReasons.join(', ')}). Regenerate manually.</div>{/if}
      <h1>{report.title}</h1>
      <p class="rv-briefing-overview">{report.summary}</p>
      {#if report.userChanges?.length}
        <section class="rv-briefing-user-changes">
          <h2>Before and after</h2>
          {#each report.userChanges as change}
            <div class="rv-briefing-user-change">
              <h3>{change.action}</h3>
              <div class="rv-briefing-comparison">
                <div><strong>Before</strong><p>{change.before}</p></div>
                <div><strong>Now</strong><p>{change.after}</p></div>
              </div>
              <p><strong>Result</strong> {change.result}</p>
              {#if change.fields.length}<p><strong>Output fields</strong> {change.fields.join(' · ')}</p>{/if}
              <div class="rv-briefing-refs">{#each change.refs as ref}<button type="button" title="Open {ref} in diff" onclick={() => { setFile(ref); setLayout('diff'); }}><span class="i-lucide-file-code-2"></span>{ref}</button>{/each}</div>
            </div>
          {/each}
        </section>
      {/if}
      {#if report.diagrams?.length}
        <section class="rv-briefing-diagrams">
          <h2>System flows</h2>
          {#each report.diagrams as diagram}
            <div class="rv-briefing-diagram">
              <h3>{diagram.title}</h3>
              <p>{diagram.purpose}</p>
              <ol class="rv-briefing-flow-steps">
                {#each diagram.steps as step}
                  <li>
                    <strong>{step.label}</strong>
                    <span>{step.detail}</span>
                    <small>{step.refs.join(' · ')}</small>
                  </li>
                {/each}
              </ol>
            </div>
          {/each}
        </section>
      {/if}
      {#if s.briefing.videoError}<div class="rv-briefing-error">Video could not be rendered: {s.briefing.videoError}</div>{/if}
      <div class="rv-briefing-chapters">
        {#each report.chapters as chapter, index}
          <section class="rv-briefing-chapter">
            <div class="rv-briefing-num">{String(index + 1).padStart(2, '0')}</div>
            <div>
              <h3>{chapter.title}</h3>
              <p>{chapter.summary}</p>
              {#if chapter.detail}<p class="rv-briefing-detail">{chapter.detail}</p>{/if}
              <ul>{#each chapter.bullets as bullet}<li>{bullet}</li>{/each}</ul>
              {#if chapter.refs.length}
                <div class="rv-briefing-refs">
                  {#each chapter.refs as ref}
                    <button type="button" title="Open {ref} in diff" onclick={() => { setFile(ref); setLayout('diff'); }}><span class="i-lucide-file-code-2"></span>{ref}</button>
                  {/each}
                </div>
              {/if}
            </div>
          </section>
        {/each}
      </div>
      {#if report.codeWalkthroughs?.length}
        <section class="rv-briefing-code-walkthroughs">
          <h2>Code walkthroughs</h2>
          {#each report.codeWalkthroughs as item}
            <div class="rv-briefing-code-walkthrough">
              <h3><button type="button" title="Open {item.path} in diff" onclick={() => { setFile(item.path); setLayout('diff'); }}><span class="i-lucide-file-code-2"></span>{item.path}</button></h3>
              <p>{item.explanation}</p>
              <pre><code>{#each item.lines || [] as line}<span class:added={line.mark === '+'} class:removed={line.mark === '-'}>{line.mark} {line.text}</span>{/each}</code></pre>
              <p class="rv-briefing-impact">{item.impact}</p>
            </div>
          {/each}
        </section>
      {/if}
      {#if report.openQuestions.length}
        <section class="rv-briefing-questions"><h3>Open questions</h3><ul>{#each report.openQuestions as question}<li>{question}</li>{/each}</ul></section>
      {/if}
    {:else if !s.briefingLoading && !s.briefingError}
      <div class="rv-briefing-empty">{s.briefingEmpty || 'No briefing has been generated for this review.'}</div>
    {/if}
  </div>
{/snippet}
