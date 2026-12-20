<svelte:options runes={true} />

<script>
  import { onMount } from 'svelte';
  import deck from '../../shared/ipc/deck.js';
  import { activeProject } from '../../entities/session/session.js';
  import { viewerStore } from '../viewer/model.svelte.js';

  let loading = $state(false);
  let launching = $state(false);
  let error = $state('');
  let targets = $state([]);
  let envFiles = $state([]);
  let selectedId = $state('');
  let envCommand = $state('');
  let sourceQuery = $state('');
  let sourceFiles = $state([]);
  let selectedSource = $state('');
  let breakpointLine = $state(1);
  let session = $state(null);
  let logs = $state([]);
  let toolchain = $state(null);
  let installingTool = $state('');

  const project = $derived(activeProject());
  const selectedTarget = $derived(targets.find((t) => t.id === selectedId) || targets[0] || null);
  const hit = $derived(session?.hits?.[0] || null);
  const frames = $derived(hit?.frames || []);

  function pushLog(message, level = 'info') {
    logs = [{ ts: Date.now(), message: String(message || '').trim(), level }, ...logs].slice(0, 200);
  }

  function withBreakpoint(list, breakpoint) {
    if (!breakpoint?.id) return list || [];
    const next = (list || []).filter((bp) => bp.id !== breakpoint.id);
    next.push(breakpoint);
    return next;
  }

  function normalizePath(path) {
    return String(path || '').replace(/\\/g, '/');
  }

  function projectRelative(path) {
    const p = project;
    const file = normalizePath(path);
    const dir = normalizePath(p?.dir);
    if (!file) return '';
    if (dir && file.startsWith(`${dir}/`)) return file.slice(dir.length + 1);
    return file;
  }

  function useOpenFile() {
    const rel = projectRelative(viewerStore.activeTab || viewerStore.path);
    if (!rel) return;
    selectedSource = rel;
    sourceQuery = rel.split('/').pop() || rel;
  }

  async function refresh() {
    const p = project;
    if (!p?.id) return;
    loading = true;
    error = '';
    try {
      const res = await deck.debugDiscoverTargets(p.id);
      targets = res.targets || [];
      envFiles = res.envFiles || [];
      if (!targets.some((t) => t.id === selectedId)) selectedId = targets[0]?.id || '';
      session = await deck.debugSnapshot(p.id);
      await refreshToolchain();
      await refreshSources();
    } catch (e) {
      error = String(e?.message || e);
    } finally {
      loading = false;
    }
  }

  async function refreshSources() {
    const p = project;
    if (!p?.id) return;
    try {
      sourceFiles = await deck.debugListSources(p.id, { targetId: selectedId, query: sourceQuery, limit: 800 });
      if (!sourceFiles.some((f) => f.path === selectedSource)) selectedSource = sourceFiles[0]?.path || '';
    } catch (e) {
      pushLog(`Source scan failed: ${e?.message || e}`, 'error');
    }
  }

  async function refreshToolchain() {
    try {
      toolchain = await deck.debugToolchainStatus();
    } catch (e) {
      pushLog(`Toolchain status failed: ${e?.message || e}`, 'error');
    }
  }

  async function installTool(tool) {
    installingTool = tool;
    error = '';
    try {
      toolchain = await deck.debugInstallTool(tool);
      pushLog(`${tool} installed/updated`);
    } catch (e) {
      error = String(e?.message || e);
      pushLog(error, 'error');
    } finally {
      installingTool = '';
    }
  }

  async function launch() {
    const p = project;
    if (!p?.id || !selectedTarget) return;
    launching = true;
    error = '';
    try {
      session = await deck.debugLaunch(p.id, selectedTarget, {
        env: {
          autoEnvFiles: true,
          shellCommand: envCommand.trim(),
        },
      });
      pushLog(`Debug started: ${selectedTarget.label}`);
    } catch (e) {
      error = String(e?.message || e);
      pushLog(error, 'error');
    } finally {
      launching = false;
    }
  }

  async function stop() {
    const p = project;
    if (!p?.id) return;
    await deck.debugStop(p.id);
    session = null;
    pushLog('Debug stopped');
  }

  async function command(cmd) {
    const p = project;
    if (!p?.id || !session) return;
    try {
      session = await deck.debugCommand(p.id, cmd);
    } catch (e) {
      error = String(e?.message || e);
      pushLog(error, 'error');
    }
  }

  async function addBreakpoint() {
    const p = project;
    if (!p?.id || !selectedSource) return;
    try {
      const bp = await deck.debugSetBreakpoint(p.id, selectedSource, Number(breakpointLine || 1));
      session = { ...(session || { state: 'idle', hits: [] }), breakpoints: withBreakpoint(session?.breakpoints, bp) };
      pushLog(`Breakpoint set: ${bp.file}:${bp.line}`);
    } catch (e) {
      error = String(e?.message || e);
      pushLog(error, 'error');
    }
  }

  async function removeBreakpoint(id) {
    const p = project;
    if (!p?.id) return;
    try {
      await deck.debugRemoveBreakpoint(p.id, id);
      session = { ...(session || { state: 'idle', hits: [] }), breakpoints: (session?.breakpoints || []).filter((bp) => bp.id !== id) };
    } catch (e) {
      error = String(e?.message || e);
      pushLog(error, 'error');
    }
  }

  function applyEvent(event) {
    if (!event) return;
    if (event.type === 'toolchain:install') {
      if (event.message) pushLog(event.message, event.stream || event.state || 'toolchain');
      if (event.state === 'done') refreshToolchain();
      return;
    }
    if (event.type === 'log') pushLog(event.message, event.level || event.stream || 'info');
    else if (event.type === 'state') session = session ? { ...session, state: event.state } : session;
    else if (event.type === 'paused') {
      session = {
        ...(session || {}),
        state: 'paused',
        hits: [event.hit, ...((session?.hits || []).filter((h) => h.ts !== event.hit.ts))].slice(0, 100),
      };
    } else if (event.type === 'breakpoint') {
      if (event.action === 'removed') session = { ...(session || { state: 'idle', hits: [] }), breakpoints: (session?.breakpoints || []).filter((bp) => bp.id !== event.breakpoint?.id) };
      else if (event.breakpoint) session = { ...(session || { state: 'idle', hits: [] }), breakpoints: withBreakpoint(session?.breakpoints, event.breakpoint) };
    } else if (event.type === 'disconnect') {
      session = session ? { ...session, state: 'disconnected' } : session;
    }
  }

  let loadedProjectId = '';
  $effect(() => {
    const id = project?.id || '';
    if (id && id !== loadedProjectId) {
      loadedProjectId = id;
      refresh();
    }
  });

  let loadedSourceKey = '';
  $effect(() => {
    const key = `${project?.id || ''}:${selectedId}:${sourceQuery}`;
    if (project?.id && key !== loadedSourceKey) {
      loadedSourceKey = key;
      refreshSources();
    }
  });

  onMount(() => deck.onDebugEvent?.((projectId, event) => {
    if (projectId === null || projectId === project?.id) applyEvent(event);
  }));
</script>

<section class="debug-root">
  <header class="debug-head">
    <div>
      <div class="debug-kicker">Debugger</div>
      <h2>{project?.name || 'No project selected'}</h2>
    </div>
    <div class="debug-actions">
      <button class="ghost" onclick={refresh} disabled={loading || !project}><span class="i-lucide-refresh-cw"></span> Refresh</button>
      <button class="primary" onclick={launch} disabled={launching || !selectedTarget || !project}><span class="i-lucide-bug-play"></span> Debug</button>
      <button class="danger" onclick={stop} disabled={!session}><span class="i-lucide-square"></span> Stop</button>
    </div>
  </header>

  {#if error}
    <div class="debug-error">{error}</div>
  {/if}

  <div class="debug-grid">
    <aside class="debug-pane debug-targets">
      <div class="debug-pane-head">
        <span>Targets</span>
        <span class="debug-muted">{targets.length}</span>
      </div>
      {#if loading}
        <div class="debug-empty">Scanning project…</div>
      {:else if !targets.length}
        <div class="debug-empty">No package scripts or Go main entries found.</div>
      {:else}
        <select bind:value={selectedId}>
          {#each targets as t (t.id)}
            <option value={t.id}>{t.label}</option>
          {/each}
        </select>
        {#if selectedTarget}
          <div class="debug-target-card">
            <div><span class="debug-pill">{selectedTarget.runtime}</span><span class="debug-pill">{selectedTarget.kind}</span></div>
            <div class="debug-hint">Service: {selectedTarget.service || '.'}</div>
            <code>{selectedTarget.detail}</code>
            {#if selectedTarget.envFiles?.length}
              <div class="debug-env-list">
                {#each selectedTarget.envFiles as f}
                  <span>{f}</span>
                {/each}
              </div>
            {/if}
          </div>
        {/if}
      {/if}

      <label class="debug-label">
        Env shell command
        <textarea bind:value={envCommand} rows="3" placeholder="source ./export-env.sh .env.local.gitlab"></textarea>
      </label>
      <div class="debug-hint">
        Auto-loads {envFiles.length ? envFiles.join(', ') : '.env files if present'} and then runs this command before launch.
      </div>

      <div class="debug-toolchain">
        <div class="debug-pane-head">
          <span>Toolchain</span>
          <button class="icon-mini" title="Refresh toolchain" onclick={refreshToolchain}><span class="i-lucide-refresh-cw"></span></button>
        </div>
        {#if toolchain}
          <div class="debug-tool-row">
            <span>Go</span>
            <code class:missing={!toolchain.go?.ok}>{toolchain.go?.version || 'not found'}</code>
          </div>
          <div class="debug-tool-row">
            <span>Delve</span>
            <code class:missing={!toolchain.dlv?.ok}>{toolchain.dlv?.version || 'not installed'}</code>
          </div>
          <div class="debug-tool-row">
            <span>Node</span>
            <code class:missing={!toolchain.node?.ok}>{toolchain.node?.version || 'not found'}</code>
          </div>
          <div class="debug-tool-row">
            <span>Bun</span>
            <code class:missing={!toolchain.bun?.ok}>{toolchain.bun?.version || 'not found'}</code>
          </div>
          <div class="debug-hint">Managed: {toolchain.managedGoBin}</div>
          <button class="debug-install" onclick={() => installTool('dlv')} disabled={!toolchain.go?.ok || installingTool === 'dlv'}>
            <span class={installingTool === 'dlv' ? 'i-lucide-loader-circle spin' : 'i-lucide-download'}></span>
            {toolchain.dlv?.ok ? 'Update Delve' : 'Install Delve'}
          </button>
        {:else}
          <div class="debug-empty">Toolchain status not loaded.</div>
        {/if}
      </div>
    </aside>

    <main class="debug-pane debug-live">
      <div class="debug-pane-head">
        <span>Session</span>
        <span class:debug-ok={session?.state === 'paused' || session?.state === 'running'} class="debug-state">{session?.state || 'idle'}</span>
      </div>

      <div class="debug-toolbar">
        <button onclick={() => command('continue')} disabled={!session}><span class="i-lucide-play"></span> Continue</button>
        <button onclick={() => command('pause')} disabled={!session}><span class="i-lucide-pause"></span> Pause</button>
        <button onclick={() => command('stepOver')} disabled={!session}><span class="i-lucide-corner-down-right"></span> Over</button>
        <button onclick={() => command('stepInto')} disabled={!session}><span class="i-lucide-arrow-down-to-dot"></span> Into</button>
        <button onclick={() => command('stepOut')} disabled={!session}><span class="i-lucide-arrow-up-from-dot"></span> Out</button>
      </div>

      <div class="debug-breakpoints">
        <input bind:value={sourceQuery} placeholder="Search source file…" />
        <select bind:value={selectedSource} disabled={!sourceFiles.length && !selectedSource}>
          {#if selectedSource && !sourceFiles.some((f) => f.path === selectedSource)}
            <option value={selectedSource}>{selectedSource}</option>
          {/if}
          {#each sourceFiles as f (f.path)}
            <option value={f.path}>{f.path}</option>
          {/each}
        </select>
        <input class="line-input" bind:value={breakpointLine} type="number" min="1" />
        <button onclick={useOpenFile} disabled={!viewerStore.activeTab}><span class="i-lucide-file-code"></span> Open file</button>
        <button onclick={addBreakpoint} disabled={!selectedSource}><span class="i-lucide-circle-plus"></span> Breakpoint</button>
      </div>

      {#if session?.breakpoints?.length}
        <div class="debug-list">
          {#each session.breakpoints as bp (bp.id)}
            <div class="debug-row">
              <code>{bp.file}:{bp.line}</code>
              <button class="icon-mini" title="Remove breakpoint" onclick={() => removeBreakpoint(bp.id)}><span class="i-lucide-x"></span></button>
            </div>
          {/each}
        </div>
      {/if}

      <div class="debug-split">
        <section>
          <div class="debug-subhead">Call stack</div>
          {#if frames.length}
            {#each frames as frame (frame.id)}
              <div class="debug-frame">
                <div class="debug-frame-title">{frame.functionName}</div>
                <code>{frame.original?.file || frame.url}:{frame.original?.line || frame.line}</code>
              </div>
            {/each}
          {:else}
            <div class="debug-empty">No paused breakpoint yet.</div>
          {/if}
        </section>

        <section>
          <div class="debug-subhead">Variables</div>
          {#if frames[0]?.scopes?.length}
            {#each frames[0].scopes as scope}
              <details open={scope.type === 'local'}>
                <summary>{scope.type}</summary>
                {#each scope.vars as v}
                  <div class="debug-var"><span>{v.name}</span><code>{String(v.value).slice(0, 160)}</code></div>
                {/each}
              </details>
            {/each}
          {:else}
            <div class="debug-empty">Locals will appear here when execution pauses.</div>
          {/if}
        </section>
      </div>
    </main>

    <aside class="debug-pane debug-log">
      <div class="debug-pane-head">
        <span>Events</span>
        <span class="debug-muted">{logs.length}</span>
      </div>
      {#if logs.length}
        {#each logs as l (l.ts + l.message)}
          <div class="debug-log-line level-{l.level}">
            <span>{new Date(l.ts).toLocaleTimeString()}</span>
            <code>{l.message}</code>
          </div>
        {/each}
      {:else}
        <div class="debug-empty">Launch a target to see runtime logs and breakpoint hits.</div>
      {/if}
    </aside>
  </div>
</section>
