<!-- Single-root shell. Owns the full app layout that used to live statically in
     index.html. For now this is plain markup with the same ids/classes/attributes as
     before, so the imperative wiring in app.js (getElementById + mount-into-div) keeps
     working unchanged; subsequent steps reactify each region and drop the ids. -->
<svelte:options runes={true} />

<script>
  import { untrack } from 'svelte';
  import { sidePanel } from './features/side-panel/model.svelte.js';
  import { switchSideTab } from './features/side-panel/side-panel.js';
  import { changesStore } from './features/changes/model.svelte.js';
  import { onCommitAll, onCommit, onRevertSelected, onCommitMsgInput } from './features/git/git.js';
  import { chatHeader, thinking } from './features/chat/model.svelte.js';
  import { treeStore } from './features/file-tree/model.svelte.js';
  import AttachmentsBar from './features/composer/AttachmentsBar.svelte';
  import RequestQueue from './features/composer/RequestQueue.svelte';
  import ScreenshotPicker from './features/composer/ScreenshotPicker.svelte';
  import {
    removeAttachment, removePaste, captureScreenshotAttachment, addDroppedFiles, send,
    sendQueuedRequestNow, moveQueuedRequest, removeQueuedRequest, clearQueuedRequests, setComposerText,
  } from './features/composer/composer.js';
  import { composerStore } from './features/composer/model.svelte.js';
  import { layout } from './features/layout/model.svelte.js';
  import { restoreColumnWidth } from './features/layout/column-resize.js';
  import ViewerColumn from './features/viewer/ViewerColumn.svelte';
  import { openFile, closeTab, closeViewerSaved, openInDefaultApp } from './features/viewer/viewer.js';
  import DiagramModal from './features/diagram/DiagramModal.svelte';
  import { permStore } from './features/permissions/model.svelte.js';
  import { tasksStore } from './features/tasks/model.svelte.js';
  import { shell } from './features/shell/model.svelte.js';
  import { nextMode, readMode, applyMode } from './shared/theme/index.js';
  import { openFileSearch } from './features/filesearch/filesearch.js';
  import FileSearch from './features/filesearch/FileSearch.svelte';
  import CommandPalette from './features/command-palette/CommandPalette.svelte';
  import { openPalette, configureCommandPalette } from './features/command-palette/command-palette.js';
  import deck from './shared/ipc/deck.js';
  import { state as sessionState, activeProject } from './entities/session/session.js';
  import { projectEngine } from './lib/engines.js';
  import { openOpenProject } from './features/open-project/open-project.js';
  import Review from './features/review/Review.svelte';
  import DebugPanel from './features/debug/DebugPanel.svelte';
  import { reviewStore, removeCtx, loadReview, connectGit, visibleThreads } from './features/review/model.svelte.js';
  import { closeAllHeaderMenus } from './features/header-menus/header-menus.js';
  import { runHeaderAction } from './features/header-menus/header-actions.js';
  import { runUiAction } from './features/shell/ui-actions.js';
  import { kbStore } from './features/kb/model.svelte.js';
  import { envStore } from './features/env/model.svelte.js';
  import { browserStore } from './features/browser/model.svelte.js';
  import { commandMenuStore } from './features/command-menu/model.svelte.js';
  import { projectsStore } from './features/projects/model.svelte.js';
  import UsageModal from './features/usage/UsageModal.svelte';
  import TopicTabs from './features/topics/TopicTabs.svelte';
  import TaskList from './features/task-board/TaskList.svelte';
  import TaskHeader from './features/task-board/TaskHeader.svelte';
  import { boardStore, openTask, pinnedTask, showTask, closeTask, taskLabel } from './features/task-board/task-board.svelte.js';
  import { usageStore } from './features/usage/model.svelte.js';
  import { openUsage, usageChipHot, usageChipText } from './features/usage/usage.js';
  import NotificationInbox from './features/notifications/NotificationInbox.svelte';
  import { selectProject, createWorktreeForTicket, openTicketWorktree, analyzeTicketInWorktree } from './features/projects/orchestrator.js';
  import ProjectTickets from './features/project-tickets/ProjectTickets.svelte';
  import { openProjectTickets, rootProject } from './features/project-tickets/project-tickets.js';
  import MergeRequests from './features/merge-requests/MergeRequests.svelte';
  import { openMergeRequests } from './features/merge-requests/merge-requests.js';
  import { mergeRequestsStore } from './features/merge-requests/model.svelte.js';

  async function openNotification(item) {
    const project = sessionState.projects.find((p) => p.id === item.projectId && p.dir === item.dir);
    if (!project) throw new Error('This project is no longer open in Helmdeck');
    await selectProject(project.id);
    layout.viewer = false;
    layout.browser = false;
    setMode('chat');
  }

  // Rail mode switch: set the workspace mode + the minimal behavior wired today
  // (chat/git map to the side-panel tab; editor just marks active for now).
  function setMode(mode) {
    shell.mode = mode;
    if (mode === 'git') switchSideTab('changes');
    else if (mode === 'chat') { closeTask(); switchSideTab('files'); }
    else if (mode === 'tasks') { switchSideTab('tasks'); if (!openTask() && pinnedTask()) showTask(pinnedTask().id); }
    else if (mode === 'editor') { layout.viewer = true; switchSideTab('files'); } // file takes the center
    else if (mode === 'review') layout.browser = false; // Electron webviews can keep eating clicks when only CSS-hidden.
    else if (mode === 'debug') layout.browser = false;
  }
  // MR actions stay in the active project when it is the listed repo or one of its worktrees,
  // otherwise they switch to the listed project first.
  async function focusMergeRequestProject() {
    if (rootProject()?.dir !== mergeRequestsStore.dir) {
      const listed = sessionState.projects.find((p) => p.dir === mergeRequestsStore.dir);
      if (!listed) throw new Error('The project of this list was removed');
      await selectProject(listed.id);
    }
    const dir = activeProject()?.dir;
    if (!dir) throw new Error('Open a project first');
    return dir;
  }
  // In a multi-repo parent folder the MR is picked for its own service only.
  async function openMergeRequestReview(item) {
    const dir = await focusMergeRequestProject();
    setMode('review');
    await loadReview(dir, item.repo ? { [item.repo]: item.ref } : { iid: item.ref.iid });
  }
  // Puts an MR thread prompt into the composer (after any text already there) without sending it.
  async function askMergeRequestInChat(prompt) {
    await focusMergeRequestProject();
    setMode('chat');
    const current = composerStore.text.trim();
    const text = current ? `${current}\n\n${prompt}` : prompt;
    await setComposerText(text, text.length);
  }
  function askForTasks() {
    closeTask();
    void send('What tasks do I have? Put them on the task board.');
  }
  const openTasks = $derived(boardStore.tasks.filter((task) => task.state !== 'done').length);
  function toggleTheme() { applyMode(nextMode(readMode())); }
  function toggleDevTools() { deck.toggleDevTools?.(); }

  let fileDragActive = $state(false);
  function hasDraggedFiles(e) { return Array.from(e.dataTransfer?.types || []).includes('Files'); }
  function onComposerDragEnter(e) {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    fileDragActive = true;
  }
  function onComposerDragOver(e) {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }
  function onComposerDragLeave(e) {
    if (e.currentTarget.contains(e.relatedTarget)) return;
    fileDragActive = false;
  }
  async function onComposerDrop(e) {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    fileDragActive = false;
    await addDroppedFiles(e.dataTransfer.files);
  }

  // Project-area header buttons (moved off imperative app.js onclick → Svelte events).
  async function openProject() { openOpenProject(activeProject()?.dir || await deck.homeDir()); }
  function searchFiles() { if (sessionState.activeId) openFileSearch('all'); }
  let openHeaderMenu = $state(null);
  function closeHeaderMenus() {
    openHeaderMenu = null;
    closeAllHeaderMenus();
  }
  function toggleHeaderMenu(e, menu) {
    e.stopPropagation();
    closeAllHeaderMenus();
    openHeaderMenu = openHeaderMenu === menu ? null : menu;
  }
  // chatHeader.engine is the reactive signal: it changes with the project and its engine.
  const chipEngine = $derived(chatHeader.engine ? projectEngine(activeProject()) : 'claude');
  function pickHeaderAction(e, action) {
    e.stopPropagation();
    openHeaderMenu = null;
    runHeaderAction(action);
  }
  function onHeaderKey(e) {
    if (e.key === 'Escape') closeHeaderMenus();
    runUiAction('global:keydown', e);
    runUiAction('composer:global-keydown', e);
  }
  function onWindowClick(e) {
    if (!e.target?.closest?.('#chat-actions')) closeHeaderMenus();
    runUiAction('window:click', e);
  }

  // open review threads count — drives the rail badge (excluded folders/files don't count)
  const reviewOpen = $derived(visibleThreads().filter((t) => t.status === 'open').length);
  // review threads queued into the composer — scoped to the active project (no cross-project leak)
  const reviewCtx = $derived(reviewStore.composerCtxByProject[sessionState.activeId] || []);
  let reviewMounted = $state(false);
  // Follow project selection while review mode stays open. sessionState is intentionally plain,
  // so only the reactive active id is observed here. Reading projectsStore.list would rerun this
  // effect whenever project badges refresh, resetting an in-flight explicit MR selection.
  $effect(() => {
    const activeId = projectsStore.activeId;
    if (shell.mode === 'review') {
      reviewMounted = true;
      const dir = sessionState.projects.find((project) => project.id === activeId)?.dir || null;
      untrack(() => { void loadReview(dir); });
    }
  });

  // Workspace navigation commands surfaced in the ⌘K palette (Helmdeck actions + slash commands
  // are added by the palette itself from the active session).
  configureCommandPalette({ nav: [
    { title: 'Chat', sub: 'Switch to chat mode', icon: 'i-lucide-message-square', run: () => setMode('chat') },
    { title: 'Tasks', sub: 'Task board of the project', icon: 'i-lucide-list-checks', run: () => setMode('tasks') },
    { title: 'Source control', sub: 'Review changes', icon: 'i-lucide-git-branch', run: () => setMode('git') },
    { title: 'Editor', sub: 'Open the file editor', icon: 'i-lucide-code', run: () => setMode('editor') },
    { title: 'Debugger', sub: 'Launch Node, Bun, and Go targets', icon: 'i-lucide-bug-play', run: () => setMode('debug') },
    { title: 'Search everywhere', sub: 'Files, recent files, and project text', icon: 'i-lucide-search', run: () => openFileSearch('all') },
    { title: 'Search in files', sub: 'Find text across files', icon: 'i-lucide-search', run: () => openFileSearch('text') },
    { title: 'Toggle theme', sub: 'Cycle light / dark / auto', icon: 'i-lucide-moon', run: toggleTheme },
    { title: 'Connect git host…', sub: 'GitHub / GitLab token for code review', icon: 'i-lucide-git-branch', run: () => connectGit(activeProject()?.dir) },
  ] });
</script>

<svelte:window onclick={onWindowClick} onkeydown={onHeaderKey} />

<div class="deck-shell">
<div class="deck-body">
<nav class="rail">
  <button class="railbtn" title="Command palette (⌘K)" aria-label="Command palette" onclick={openPalette}><span class="i-lucide-search"></span></button>
  <button class="railbtn" class:active={shell.mode === 'chat'} title="Chat" aria-label="Chat" onclick={() => setMode('chat')}><span class="i-lucide-message-square"></span></button>
  <button class="railbtn iconbtn" class:active={shell.mode === 'tasks'} title="Tasks" aria-label="Tasks" onclick={() => setMode('tasks')}>
    <span class="i-lucide-list-checks"></span>
    {#if openTasks > 0}<span class="rail-cnt">{openTasks}</span>{/if}
  </button>
  <button class="railbtn" class:active={shell.mode === 'git'} title="Source control" aria-label="Source control" onclick={() => setMode('git')}><span class="i-lucide-git-branch"></span></button>
  <button class="railbtn" class:active={shell.mode === 'editor'} title="Editor" aria-label="Editor" onclick={() => setMode('editor')}><span class="i-lucide-code"></span></button>
  <button class="railbtn iconbtn" class:active={shell.mode === 'review'} title="Review" aria-label="Review" onclick={() => setMode('review')}>
    <span class="i-lucide-message-square-text"></span>
    {#if reviewOpen > 0}<span class="rail-cnt">{reviewOpen}</span>{/if}
  </button>
  <button class="railbtn" class:active={shell.mode === 'debug'} title="Debugger" aria-label="Debugger" onclick={() => setMode('debug')}><span class="i-lucide-bug-play"></span></button>
  <div class="spacer"></div>
  <NotificationInbox onOpen={openNotification} />
  <button class="railbtn" title="DevTools" aria-label="DevTools" onclick={toggleDevTools}><span class="i-lucide-wrench"></span></button>
  <button class="railbtn" title="Toggle theme" aria-label="Toggle theme" onclick={toggleTheme}><span class="i-lucide-moon"></span></button>
</nav>
<div class="deck-content mode-{shell.mode}">
{#if reviewMounted}
  <div class="review-keepalive" hidden={shell.mode !== 'review'}>
    <Review onOpenChat={() => setMode('chat')} />
  </div>
{/if}
{#if shell.mode === 'debug'}
  <DebugPanel />
{/if}
<!-- Column 1: projects + file tree -->
<aside id="col-side" use:restoreColumnWidth={'col-side'}>
  <header>
    <h1>Helmdeck</h1>
    <div id="theme-toggle-mount"></div>
    <button id="search-btn" title="Search files / text (Ctrl+P / Ctrl+Shift+F)" onclick={searchFiles}><span class="i-lucide-search"></span></button>
    <button id="add-project" title="Open project" onclick={openProject}><span class="i-lucide-plus"></span></button>
  </header>
  <button class="side-search" title="Search everywhere (Ctrl+P)" onclick={() => openFileSearch('all')}>
    <span class="i-lucide-search"></span>
    <span class="ss-label">Search…</span>
    <span class="kbd">Ctrl P</span>
  </button>
  <div class="side-label">Sessions</div>
  <ul id="project-list"></ul>

  <div id="side-tabs" hidden={!sidePanel.tabsVisible}>
    <button class="side-tab" class:active={sidePanel.tab === 'files'} data-tab="files" onclick={() => switchSideTab('files')}>Files</button>
    <button class="side-tab" class:active={sidePanel.tab === 'changes'} data-tab="changes" onclick={() => switchSideTab('changes')}>Changes <span id="changes-count">{sidePanel.changesCount || ''}</span></button>
    <button class="side-tab" class:active={sidePanel.tab === 'tasks'} data-tab="tasks" onclick={() => switchSideTab('tasks')}>Tasks</button>
  </div>

  <div id="tree-wrap" hidden={!(sidePanel.treeVisible && sidePanel.tab === 'files')}>
    <h2 id="tree-title">
      <span id="tree-name">{treeStore.name}</span>
      <button id="new-file-btn" title="New file" onclick={() => runUiAction('file-tree:new-file')}><span class="i-lucide-file-plus"></span></button>
      <button id="new-folder-btn" title="New folder" onclick={() => runUiAction('file-tree:new-folder')}><span class="i-lucide-folder-plus"></span></button>
      <button id="excludes-btn" title="Excluded files / folders" onclick={() => runUiAction('excludes:open')}><span class="i-lucide-settings-2"></span></button>
    </h2>
    <div id="file-tree-mount"></div>
  </div>

  {#if sidePanel.tab === 'tasks'}<TaskList onAsk={askForTasks} />{/if}

  <div id="changes-view" hidden={sidePanel.tab !== 'changes'}>
    <div id="git-toolbar">
      <button id="git-pull" hidden={changesStore.nested} title="git pull" disabled={changesStore.gitBusy} onclick={() => runUiAction('git:pull')}><span class="i-lucide-arrow-down-to-line"></span> Pull</button>
      <button id="git-push" hidden={changesStore.nested} title="git push" disabled={changesStore.gitBusy} onclick={() => runUiAction('git:push')}><span class="i-lucide-arrow-up-from-line"></span> Push</button>
      <button id="git-branch-btn" hidden={changesStore.nested} title="Checkout branch" disabled={changesStore.gitBusy} onclick={(e) => runUiAction('git:branch', e)}><span class="i-lucide-git-branch"></span> Branch</button>
      <button id="git-summary" title="Summarize changes with diagrams" disabled={changesStore.gitBusy} onclick={() => runUiAction('git:summary')}><span class="i-lucide-bar-chart-3"></span></button>
      <button id="git-changemap" title="Change map (treemap / heatmap)" disabled={changesStore.gitBusy} onclick={() => runUiAction('git:changemap')}><span class="i-lucide-layout-grid"></span></button>
      <button id="changes-refresh" title="Refresh" disabled={changesStore.gitBusy} onclick={() => runUiAction('git:refresh')}><span class="i-lucide-refresh-cw"></span></button>
    </div>
    <div id="commit-head">
      <label><input type="checkbox" id="commit-all" checked={changesStore.allChecked} indeterminate={changesStore.allIndeterminate} onchange={(e) => onCommitAll(e.currentTarget.checked)} /> <span id="commit-alllbl">All</span></label>
      <button id="revert-selected" title="Revert selected files" hidden={!changesStore.checked.length} onclick={(e) => onRevertSelected(e.currentTarget)}><span class="i-lucide-undo-2"></span> {changesStore.checked.length ? `Revert ${changesStore.checked.length}` : 'Revert'}</button>
      <span id="commit-count">{sidePanel.commitCount}</span>
      <span id="commit-stat">{#if sidePanel.addCount}<span class="ch-add">+{sidePanel.addCount}</span>{/if}{#if sidePanel.delCount}<span class="ch-del">−{sidePanel.delCount}</span>{/if}</span>
    </div>
    <div id="changes-list-mount"></div>
    <div id="commit-area">
      <textarea id="commit-msg" rows="2" placeholder="Commit message…" value={changesStore.commitMsg} oninput={(e) => onCommitMsgInput(e.currentTarget.value)}></textarea>
      <button id="commit-selected" disabled={!changesStore.checked.length || !changesStore.commitMsg.trim()} onclick={onCommit}>{changesStore.checked.length ? `Commit ${changesStore.checked.length} file${changesStore.checked.length === 1 ? '' : 's'}` : 'Commit'}</button>
    </div>
  </div>
</aside>

<button type="button" class="splitter" id="split-side" aria-label="Resize sessions column"
     onmousedown={(e) => runUiAction('layout:resize', e, 'col-side', false)}
     onkeydown={(e) => runUiAction('layout:resize-key', e, 'col-side', false)}></button>

<!-- Column 2: chat -->
<main id="col-chat">
  <div id="empty-state" hidden={chatHeader.active}>
    <p>Select a project on the left or add a new one — each project runs its own agent session under the hood.</p>
  </div>
  <div id="chat" hidden={!chatHeader.active}>
    <header id="chat-header">
      <div id="chat-meta">
        <span id="chat-title">{chatHeader.title}</span>
        <span id="chat-branch" hidden={!chatHeader.branch}>{chatHeader.branch}</span>
        <button id="agent-chip" type="button" hidden={!chatHeader.agent} title="Active agent — click to change" onclick={() => runUiAction('agent:open')}>{chatHeader.agent}</button>
        <button id="engine-chip" type="button" hidden={!chatHeader.engine} title="Engine — click to switch (Claude, Codex, Grok, Google AI)" onclick={(e) => runUiAction('engine:pick', e)}>{chatHeader.engine}</button>
        <button id="model-chip" type="button" hidden={!chatHeader.model} title="Model — click to change" onclick={(e) => runUiAction('model:pick', e)}>{chatHeader.model}</button>
        <button id="usage-chip" type="button" hidden={!usageChipText(sessionState.activeId, chipEngine)}
                class:hot={usageChipHot(sessionState.activeId, chipEngine)}
                title="Token usage and provider limits" onclick={openUsage}>
          <span class="i-lucide-chart-no-axes-combined"></span>{usageChipText(sessionState.activeId, chipEngine)}
        </button>
        <span id="chat-status">{chatHeader.status}</span>
      </div>
      <div id="chat-actions">
      <!-- Section: Session -->
      <div class="hmenu-wrap">
        <button id="session-btn" class="hmenu-btn" title="Session controls" aria-expanded={openHeaderMenu === 'session'} onclick={(e) => toggleHeaderMenu(e, 'session')}>Session<span class="caret i-lucide-chevron-down"></span></button>
        <div id="session-menu" class="hmenu" hidden={openHeaderMenu !== 'session'}>
          <button class="hmenu-item" data-act="commands" onclick={(e) => pickHeaderAction(e, 'commands')}><span class="mi-ico i-lucide-zap"></span> Slash commands…</button>
          <button class="hmenu-item" data-act="compact" onclick={(e) => pickHeaderAction(e, 'compact')}><span class="mi-ico i-lucide-shrink"></span> Compact context</button>
          <button class="hmenu-item" data-act="perm" class:allow-all={permStore.allowAll} onclick={(e) => pickHeaderAction(e, 'perm')}
                  title={permStore.allowAll ? 'Auto-approving every tool. Click for Ask mode.' : 'Asking before each tool. Click for Allow-all mode.'}><span class="mi-ico i-lucide-shield"></span> <span>{permStore.allowAll ? 'Permissions: Allow all' : 'Permissions: Ask'}</span></button>
          <button class="hmenu-item" id="tasks-item" data-act="tasks" onclick={(e) => pickHeaderAction(e, 'tasks')}><span class="mi-ico i-lucide-settings"></span> Background tasks <span class="hmenu-badge" hidden={!tasksStore.active}>{tasksStore.active || ''}</span></button>
          <button class="hmenu-item" onclick={() => { closeAllHeaderMenus(); openProjectTickets(); }}><span class="mi-ico i-lucide-list-todo"></span> My tickets</button>
          <button class="hmenu-item" onclick={() => { closeAllHeaderMenus(); openMergeRequests(); }}><span class="mi-ico i-lucide-git-pull-request"></span> Merge requests</button>
        </div>
      </div>
      <!-- Section: Tools -->
      <div class="hmenu-wrap">
        <button id="tools-btn" class="hmenu-btn" title="Tools, integrations &amp; panels" aria-expanded={openHeaderMenu === 'tools'} onclick={(e) => toggleHeaderMenu(e, 'tools')}>Tools<span class="caret i-lucide-chevron-down"></span></button>
        <div id="tools-menu" class="hmenu" hidden={openHeaderMenu !== 'tools'}>
          <button class="hmenu-item" data-act="integrations" onclick={(e) => pickHeaderAction(e, 'integrations')}><span class="mi-ico i-lucide-badge-check"></span> Integrations</button>
          <button class="hmenu-item" id="mcp-item" data-act="mcp" onclick={(e) => pickHeaderAction(e, 'mcp')}><span class="mi-ico i-lucide-plug"></span> MCP servers <span class="hmenu-badge" id="mcp-badge" hidden></span></button>
          <button class="hmenu-item" data-act="env" onclick={(e) => pickHeaderAction(e, 'env')}><span class="mi-ico i-lucide-puzzle"></span> Skills, hooks &amp; tools</button>
          <button class="hmenu-item" data-act="prompts" onclick={(e) => pickHeaderAction(e, 'prompts')}><span class="mi-ico i-lucide-file-text"></span> Prompt library</button>
          <button class="hmenu-item" data-act="agents" onclick={(e) => pickHeaderAction(e, 'agents')}><span class="mi-ico i-lucide-drama"></span> Agents (system prompts)</button>
          <button class="hmenu-item" data-act="kb" onclick={(e) => pickHeaderAction(e, 'kb')}><span class="mi-ico i-lucide-book"></span> Knowledge Base</button>
          <button class="hmenu-item" data-act="usage" onclick={(e) => { e.stopPropagation(); openHeaderMenu = null; openUsage(); }}><span class="mi-ico i-lucide-chart-no-axes-combined"></span> Token usage</button>
          <button class="hmenu-item" data-act="depgraph" onclick={(e) => pickHeaderAction(e, 'depgraph')}><span class="mi-ico i-lucide-network"></span> Dependency graph</button>
          <button class="hmenu-item" data-act="changemap" onclick={(e) => pickHeaderAction(e, 'changemap')}><span class="mi-ico i-lucide-layout-grid"></span> Change map (treemap)</button>
          <div class="hmenu-sep"></div>
          <button class="hmenu-item" data-act="settings" onclick={(e) => pickHeaderAction(e, 'settings')}><span class="mi-ico i-lucide-settings-2"></span> Settings</button>
          <button class="hmenu-item" data-act="terminal" onclick={(e) => pickHeaderAction(e, 'terminal')}><span class="mi-ico i-lucide-terminal"></span> Terminal</button>
          <button class="hmenu-item" data-act="browser" onclick={(e) => pickHeaderAction(e, 'browser')}><span class="mi-ico i-lucide-globe"></span> Browser</button>
        </div>
      </div>
      <!-- primary -->
      <button id="run-btn" title="Run &amp; drive: agent starts the app and opens it in the browser" onclick={() => runUiAction('project:run')}><span class="i-lucide-bot"></span> Run</button>
      <button class="hmenu-btn" title="Plan and run QA in the selected checkout" onclick={() => runUiAction('project:qa')}><span class="i-lucide-clipboard-check"></span> QA</button>

      <!-- popup panels (opened from menu items) -->
      <div id="cmd-menu" hidden>
        <input id="cmd-search" type="text" placeholder="Search commands…" autocomplete="off" bind:value={commandMenuStore.search} oninput={(e) => runUiAction('command-menu:search', e.currentTarget.value)} />
        <ul id="cmd-list">
          {#if !commandMenuStore.groups.length}
            <li class="cmd-empty">Nothing found</li>
          {:else}
            {#each commandMenuStore.groups as group (group.title)}
              <li class="cmd-group">{group.title}</li>
              {#each group.items as item (item.name)}
                <li class="cmd-option">
                  <button type="button" class="cmd-row" onclick={() => runUiAction('command-menu:run', item)}>
                    <span class="cmd-name">{item.name}</span>
                    {#if item.desc}<span class="cmd-desc">{item.desc}</span>{/if}
                  </button>
                </li>
              {/each}
            {/each}
          {/if}
        </ul>
      </div>
      <div id="tasks-menu" hidden>
        <div id="tasks-menu-head">Background tasks</div>
        <!-- BackgroundTasks — Svelte island, mounted from app.js -->
        <div id="tasks-mount"></div>
      </div>
      <div id="mcp-menu" hidden>
        <div class="menu-scope" id="mcp-scope"></div>
        <div id="mcp-menu-head">MCP servers <button id="mcp-refresh" title="Refresh" onclick={(e) => { e.stopPropagation(); runUiAction('mcp:refresh'); }}><span class="i-lucide-refresh-cw"></span></button></div>
        <div id="mcp-list-mount"></div>
      </div>
      <div id="prompts-menu" hidden>
        <div id="prompts-menu-head">Prompt library <button id="prompt-new" title="New prompt" onclick={(e) => { e.stopPropagation(); runUiAction('prompt:new'); }}><span class="i-lucide-plus"></span> New</button></div>
        <div id="prompts-list-mount"></div>
      </div>
      <div id="agents-menu" hidden>
        <div id="prompts-menu-head">Agents · system prompt
          <span class="amh-btns">
            <button id="agent-import" title="Import from GitHub" onclick={(e) => { e.stopPropagation(); runUiAction('agent:import'); }}><span class="i-lucide-download"></span></button>
            <button id="agent-new" title="New agent" onclick={(e) => { e.stopPropagation(); runUiAction('agent:new'); }}><span class="i-lucide-plus"></span> New</button>
          </span>
        </div>
        <div id="agents-list-mount"></div>
      </div>
      <div id="env-menu" hidden>
        <div class="menu-scope" id="env-scope"></div>
        <div id="env-tabs">
          <button class="env-tab" class:active={envStore.tab === 'skills'} data-tab="skills" onclick={(e) => { e.stopPropagation(); runUiAction('env:tab', 'skills'); }}>Skills</button>
          <button class="env-tab" class:active={envStore.tab === 'hooks'} data-tab="hooks" onclick={(e) => { e.stopPropagation(); runUiAction('env:tab', 'hooks'); }}>Hooks</button>
          <button class="env-tab" class:active={envStore.tab === 'tools'} data-tab="tools" onclick={(e) => { e.stopPropagation(); runUiAction('env:tab', 'tools'); }}>Tools</button>
        </div>
        <div id="env-body"></div>
      </div>
      <div id="integrations-menu" hidden>
        <div id="integrations-mount"></div>
      </div>
      <div id="settings-menu" hidden>
        <div id="settings-mount"></div>
      </div>
      </div>
    </header>
    {#if openTask()}<TaskHeader />{:else}<TopicTabs />{/if}
    <!-- ChatLog — Svelte island, renders its inner #messages -->
    <div id="messages-mount"></div>
    <div id="stt-status" hidden></div>
    <div id="ctx-panel" hidden>
      <div id="ctx-panel-head">
        <span>Context window</span>
        <button id="ctx-panel-treemap" title="Treemap view" onclick={(e) => runUiAction('context:treemap', e)}><span class="i-lucide-layout-grid"></span></button>
        <button id="ctx-panel-refresh" title="Refresh" onclick={(e) => runUiAction('context:refresh', e)}><span class="i-lucide-refresh-cw"></span></button>
        <button id="ctx-panel-close" title="Close" onclick={() => runUiAction('context:close')}><span class="i-lucide-x"></span></button>
      </div>
      <div id="ctx-panel-body"></div>
    </div>
    <!-- SlashMenu / MentionMenu — Svelte islands -->
    <div id="mention-menu-mount"></div>
    <div id="slash-menu-mount"></div>
    {#if pinnedTask() && !openTask()}
      <button class="pinned-task" title="Open the pinned task" onclick={() => showTask(pinnedTask().id)}>
        <span class="i-lucide-pin"></span>
        <strong>{taskLabel(pinnedTask())}</strong>
        <span class="pt-step">{pinnedTask().steps[pinnedTask().step]}</span>
        <span class="i-lucide-chevron-right"></span>
      </button>
    {/if}
    <footer id="composer" class:drop-active={fileDragActive}
            ondragenter={onComposerDragEnter} ondragover={onComposerDragOver}
            ondragleave={onComposerDragLeave} ondrop={onComposerDrop}>
      {#if fileDragActive}
        <div class="composer-drop" aria-hidden="true">
          <span class="i-lucide-files"></span>
          <strong>Drop files to attach</strong>
        </div>
      {/if}
      {#if composerStore.lock.active}
        <div id="composer-lock"><span class="cl-spin i-lucide-loader-circle"></span>{composerStore.lock.label}</div>
      {/if}
      <RequestQueue onSendNow={sendQueuedRequestNow} onMove={moveQueuedRequest}
                    onRemove={removeQueuedRequest} onClear={clearQueuedRequests} />
      <AttachmentsBar onRemoveAttachment={removeAttachment} onRemovePaste={removePaste} />
      <!-- ThinkingStrip floats above the composer and does not take space in the input bar. -->
      <div id="thinking-mount"></div>
      <div id="composer-box" class:locked={composerStore.lock.active || composerStore.sending}>
        {#if reviewCtx.length}
          <div class="composer-ctx">
            {#each reviewCtx as c (c.id)}
              <span class="chip mono" style="height:24px">{c.label}<button class="x i-lucide-x" title="Remove context" aria-label="Remove context" onclick={() => removeCtx(c.id)}></button></span>
            {/each}
          </div>
        {/if}
        <textarea id="input" rows="1" bind:value={composerStore.text} disabled={composerStore.lock.active || composerStore.sending}
                  oninput={(e) => runUiAction('composer:input', e)}
                  onkeydown={(e) => runUiAction('composer:keydown', e)}
                  onpaste={(e) => runUiAction('composer:paste', e)}
                  onblur={() => runUiAction('composer:blur')}
                  placeholder="{openTask() ? `Message about ${taskLabel(openTask())}…` : 'Message…'}  (@ to add a file to context · Enter to send · Shift+Enter newline · Ctrl+M dictate)"></textarea>
        <div id="composer-bar">
          <div class="cbar-left">
            <button id="attach-btn" class="icon-btn" title="Attach files" aria-label="Attach files" onclick={(e) => runUiAction('composer:attach', e)}>
              <span class="i-lucide-paperclip"></span>
            </button>
            <button id="screenshot-btn" class="icon-btn" title="Screenshot menu. Ctrl+Shift+S captures area; Ctrl+Alt+S is fallback. Shift-click captures primary screen." aria-label="Attach screenshot" onclick={(e) => runUiAction('composer:screenshot', e)}>
              <span class="i-lucide-scan-line"></span>
            </button>
            <!-- ContextGauge — Svelte island, mounted from app.js -->
            <div id="ctx-gauge-mount"></div>
          </div>
          <div class="cbar-right">
            <button id="mic-btn" class="icon-btn" title="Streaming voice input (Ctrl+M)" aria-label="Voice input" onclick={() => runUiAction('composer:mic')}>
              <span class="i-lucide-mic"></span>
            </button>
            {#if thinking.busy}
              <button id="send-now-btn" class="icon-btn" title="Send now (Ctrl/Cmd+Enter)" aria-label="Send now"
                      disabled={composerStore.lock.active || composerStore.sending} onclick={() => send(undefined, { immediate: true })}>
                <span class="i-lucide-zap"></span>
              </button>
            {/if}
            <button id="send-btn" class="send-btn" title={thinking.busy ? 'Add to queue (Enter)' : 'Send (Enter)'}
                    aria-label={thinking.busy ? 'Add to queue' : 'Send'} aria-busy={composerStore.sending}
                    disabled={composerStore.lock.active || composerStore.sending}
                    onclick={() => runUiAction('composer:send')}>
              <span class:send-spin={composerStore.sending}
                    class={composerStore.sending ? 'i-lucide-loader-circle' : (thinking.busy ? 'i-lucide-list-plus' : 'i-lucide-arrow-up')}></span>
            </button>
          </div>
        </div>
      </div>
    </footer>
    <div class="hsplitter" id="split-term" hidden={!layout.terminal}></div>
    <div id="term-panel" hidden={!layout.terminal}>
      <header>
        <span>Terminal</span>
        <span id="term-badge"></span>
        <button id="term-hide" title="Hide panel" onclick={() => runUiAction('terminal:hide')}><span class="i-lucide-x"></span></button>
      </header>
      <div id="term-container"></div>
    </div>
  </div>
</main>

<button type="button" class="splitter" id="split-viewer" aria-label="Resize editor column"
     hidden={!layout.viewer} onmousedown={(e) => runUiAction('layout:resize', e, 'col-viewer', true)}
     onkeydown={(e) => runUiAction('layout:resize-key', e, 'col-viewer', true)}></button>

<!-- Column 3: file viewer -->
<ViewerColumn onOpenTab={openFile} onCloseTab={closeTab} onClose={closeViewerSaved} onOpenExternal={openInDefaultApp} />

{#if layout.browser}
  <button type="button" class="splitter" id="split-browser" aria-label="Resize browser column"
       onmousedown={(e) => runUiAction('layout:resize', e, 'col-browser', true)}
       onkeydown={(e) => runUiAction('layout:resize-key', e, 'col-browser', true)}></button>

  <!-- Embedded browser (agent-controllable). Mounted lazily: a hidden webview still creates
       a Chromium renderer/GPU client on X11, so it must not exist until actually opened. -->
  <aside id="col-browser" use:restoreColumnWidth={'col-browser'}>
    <header id="browser-bar">
      <button id="br-back" title="Back" onclick={() => runUiAction('browser:back')}><span class="i-lucide-arrow-left"></span></button>
      <button id="br-fwd" title="Forward" onclick={() => runUiAction('browser:forward')}><span class="i-lucide-arrow-right"></span></button>
      <button id="br-reload" title="Reload" onclick={() => runUiAction('browser:reload')}><span class="i-lucide-refresh-cw"></span></button>
      <input id="br-url" type="text" placeholder="https://…" title={browserStore.status} bind:value={browserStore.url} onkeydown={(e) => runUiAction('browser:url-keydown', e)} />
      <button id="br-close" title="Hide browser" onclick={() => runUiAction('browser:close')}><span class="i-lucide-x"></span></button>
    </header>
    <webview id="br-view" partition="persist:deck-browser" src="about:blank"></webview>
  </aside>
{/if}
</div><!-- /.deck-content -->
</div><!-- /.deck-body -->

<!-- Knowledge Base modal (body-level overlay; fixed-position so nesting is layout-safe) -->
<div id="kb-modal" hidden={!kbStore.open}>
  <div id="kb-bar">
    <span id="kb-mtitle"><span class="i-lucide-book"></span> Knowledge Base</span>
    <select id="kb-collection" title="Collection" bind:value={kbStore.collection} onchange={(e) => runUiAction('kb:collection', e.currentTarget.value)}>
      {#each kbStore.collections as c (c)}
        <option value={c}>{c === 'default' ? 'Knowledge base' : c}</option>
      {/each}
    </select>
    <input id="kb-search" type="text" placeholder="Search knowledge…" autocomplete="off" bind:value={kbStore.search} oninput={(e) => runUiAction('kb:search', e.currentTarget.value)} />
    <label class="gb-check" title="Auto-add relevant knowledge to the agent's context"><input type="checkbox" bind:checked={kbStore.autoInject} onchange={(e) => runUiAction('kb:autoInject', e.currentTarget.checked)} /> Auto-inject</label>
    <button id="kb-graph-btn" title="Group this collection by meaning" onclick={() => runUiAction('kb:clusters')}><span class="i-lucide-folder-tree"></span> Clusters</button>
    <button id="kb-warm-btn" title="Precompute embeddings for this collection (speeds up semantic search)" disabled={kbStore.warmBusy} onclick={() => runUiAction('kb:warm')}><span class="i-lucide-flame"></span> {kbStore.warmLabel}</button>
    <button id="kb-anon-btn" title="Preview and apply anonymization patches" onclick={() => runUiAction('kb:anonymize')}><span class="i-lucide-user-round-x"></span> Anonymize</button>
    <button id="kb-build" title="Ask the agent to gather knowledge into the base" onclick={() => runUiAction('kb:build')}><span class="i-lucide-wand-sparkles"></span> Build from task</button>
    <button id="kb-new" class="primary" onclick={() => runUiAction('kb:new')}><span class="i-lucide-plus"></span> New</button>
    <button id="kb-close" title="Close (Esc)" onclick={() => runUiAction('kb:close')}><span class="i-lucide-x"></span></button>
  </div>
  <div id="kb-body"></div>
</div>

<div id="kbgraph-modal" hidden={!kbStore.graphOpen}>
  <div class="gmodal-bar">
    <span class="gmodal-title"><span class="i-lucide-folder-tree"></span> Knowledge clusters</span>
    <span id="kbgraph-stats" class="dg-hint">{kbStore.graphStats}</span>
    <button id="kbgraph-fit" title="Re-group" onclick={() => runUiAction('kb:clusters')}><span class="i-lucide-rotate-cw"></span></button>
    <button id="kbgraph-close" title="Close (Esc)" onclick={() => runUiAction('kbgraph:close')}><span class="i-lucide-x"></span></button>
  </div>
  <div id="kbgraph-canvas">
    {#if kbStore.graphLoading}
      <div class="dg-loading">Grouping by meaning…</div>
    {:else if kbStore.graphError}
      <div class="dg-loading">{kbStore.graphError}</div>
    {:else if !kbStore.graphClusters.length}
      <div class="dg-loading">No entries in this collection.</div>
    {:else}
      <div id="kbc-wrap">
        {#each kbStore.graphClusters as c (c.label)}
          <div class="kbc-card">
            <div class="kbc-head"><span class="kbc-label">{c.label}</span><span class="kbc-count">{c.size}</span></div>
            {#each c.entries as e (e.id)}
              <button class="kbc-row" style={`border-left-color:${e.color}`} title={e.snippet || ''} onclick={() => runUiAction('kbgraph:select', e.id)}>
                <div class="kbc-title">{e.title}</div>
                <div class="kbc-meta">{e.type || 'note'}{e.tags?.length ? ' · ' + e.tags.slice(0, 4).join(', ') : ''}</div>
              </button>
            {/each}
          </div>
        {/each}
      </div>
    {/if}
  </div>
</div>

<!-- Treemap — Svelte island, mounted from app.js -->
<div id="treemap-mount"></div>

<!-- DepGraph — Svelte island, mounted from app.js -->
<div id="graph-mount"></div>

<!-- Attach-files dialog — Svelte island, mounted from composer.js (inside .deck-shell so
     design tokens resolve; a dedicated empty div, never App's own root) -->
<div id="attach-mount"></div>

<!-- Context menu / promptMenu dropdown — Svelte island, mounted from app.js (inside .deck-shell
     so the design .menu tokens resolve) -->
<div id="ctxmenu-mount"></div>

<DiagramModal />
<ScreenshotPicker onCapture={captureScreenshotAttachment} />
<CommandPalette />
<FileSearch />
<UsageModal />
<ProjectTickets onCreate={createWorktreeForTicket} onOpen={openTicketWorktree} onAnalyze={analyzeTicketInWorktree} />
<MergeRequests onOpenReview={openMergeRequestReview} onAsk={askMergeRequestInChat} />
</div><!-- /.deck-shell -->
