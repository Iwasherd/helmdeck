<script>
  import deck from '../../shared/ipc/deck.js';
  import { ago } from '../notifications/monitor-summary.js';
  import { mergeRequestsStore as s } from './model.svelte.js';
  import { mergeRequestMarkdown, mergeRequestLink } from './markdown.js';
  import {
    closeMergeRequests, loadMergeRequests, setScope, setState,
    openMergeRequest, closeMergeRequest, loadMergeRequest, rerequestReview, replyToDiscussion,
    resolveDiscussion, discussionPrompt, ASK_KINDS,
  } from './merge-requests.js';

  let { onOpenReview = async () => {}, onAsk = async () => {} } = $props();
  let search = $state('');
  let showActivity = $state(false);
  let replyFor = $state('');
  let replyText = $state('');

  const SCOPES = [{ value: 'authored', label: 'Authored by me' }, { value: 'review', label: 'Review requests' }];
  const TABS = [{ value: 'opened', label: 'Open' }, { value: 'merged', label: 'Merged' }, { value: 'closed', label: 'Closed' }, { value: 'all', label: 'All' }];
  const PIPELINE = {
    success: { icon: 'i-lucide-circle-check', tone: 'ok', label: 'Pipeline passed' },
    failed: { icon: 'i-lucide-circle-x', tone: 'bad', label: 'Pipeline failed' },
    running: { icon: 'i-lucide-loader-circle', tone: 'run', label: 'Pipeline running' },
    pending: { icon: 'i-lucide-clock', tone: 'run', label: 'Pipeline pending' },
    created: { icon: 'i-lucide-clock', tone: 'run', label: 'Pipeline created' },
    canceled: { icon: 'i-lucide-circle-slash', tone: 'muted', label: 'Pipeline canceled' },
    skipped: { icon: 'i-lucide-circle-slash', tone: 'muted', label: 'Pipeline skipped' },
    manual: { icon: 'i-lucide-hand', tone: 'muted', label: 'Pipeline waiting for a manual job' },
  };
  const REVIEW_STATE = {
    approved: { label: 'Approved', tone: 'ok' },
    requested_changes: { label: 'Requested changes', tone: 'bad' },
    reviewed: { label: 'Reviewed', tone: 'info' },
    review_started: { label: 'Reviewing', tone: 'info' },
    unreviewed: { label: 'Awaiting review', tone: 'warn' },
    unapproved: { label: 'Approval revoked', tone: 'warn' },
  };
  const STATE_TONE = { opened: 'ok', merged: 'info', closed: 'bad' };

  const when = (iso) => (iso ? ago(Date.parse(iso)) : '');
  const initials = (user) => String(user.name || user.username || '?').split(/\s+/).map((part) => part[0]).join('').slice(0, 2).toUpperCase();
  const pipelineOf = (item) => PIPELINE[item.pipeline] || null;
  const reviewerTone = (reviewer) => (reviewer.approved ? 'ok' : REVIEW_STATE[reviewer.state]?.tone || 'muted');
  const fullyApproved = (item) => item.approvals.approved && !item.approvals.left;
  const approvalsText = (item) => (fullyApproved(item)
    ? 'Approved' : `${item.approvals.required - item.approvals.left} of ${item.approvals.required} Approvals`);
  const threadsText = (item) => (item.threads.resolved === item.threads.resolvable
    ? 'Resolved' : `${item.threads.resolved} of ${item.threads.resolvable}`);

  const items = $derived((s.data?.items || []).filter((item) =>
    `${item.num} ${item.title} ${item.branch} ${item.author.name}`.toLowerCase().includes(search.toLowerCase())));
  const discussions = $derived((s.detail?.data?.discussions || []).filter((d) => showActivity || !d.system));
  const mr = $derived(s.detail?.data?.mr || s.detail?.item || null);

  function startReply(discussion) { replyFor = discussion.id; replyText = ''; }
  async function sendReply(discussion) {
    if (await replyToDiscussion(discussion, replyText)) { replyFor = ''; replyText = ''; }
  }
  function back() { replyFor = ''; closeMergeRequest(); }
  // Leaves the dialog for another Helmdeck view; keeps it open with the error if that fails.
  async function handOff(run) {
    try { await run(); closeMergeRequests(); }
    catch (error) { if (s.detail) s.detail.error = error.message || String(error); }
  }
  const openReview = (item) => handOff(() => onOpenReview(item));
  const ask = (kind, discussion) => handOff(() => onAsk(discussionPrompt(kind, mr, discussion)));
  // Links in MR text open in the system browser instead of navigating the Helmdeck window.
  function onTextClick(event) {
    const anchor = event.target.closest?.('a[href]');
    if (!anchor) return;
    event.preventDefault();
    const url = mergeRequestLink(anchor.getAttribute('href'), mr?.url);
    if (url) deck.openExternal(url);
  }
  function onKey(event) {
    if (!s.open || event.key !== 'Escape') return;
    if (s.detail) back(); else closeMergeRequests();
  }
</script>

<svelte:window onkeydown={onKey} />

{#snippet pills(item)}
  {#if item.conflicts}<span class="pill t-bad"><span class="i-lucide-git-merge" aria-hidden="true"></span> Conflicts</span>{/if}
  {#if pipelineOf(item)}
    <span class="pipe tone-{pipelineOf(item).tone}" title={pipelineOf(item).label} aria-label={pipelineOf(item).label}>
      <span class={pipelineOf(item).icon} class:spin={item.pipeline === 'running'} aria-hidden="true"></span>
    </span>
  {/if}
  {#if item.reviewers.length}
    <span class="avatars" title={`Reviewers: ${item.reviewers.map((r) => `${r.name} (${REVIEW_STATE[r.state]?.label || r.state || 'no review'})`).join(', ')}`}>
      {#each item.reviewers as reviewer (reviewer.id)}
        <span class="avatar ring-{reviewerTone(reviewer)}">{initials(reviewer)}</span>
      {/each}
    </span>
  {/if}
  {#if item.approvals.required || item.approvals.approved}
    <span class="pill t-{fullyApproved(item) ? 'ok' : 'warn'}">
      <span class={fullyApproved(item) ? 'i-lucide-circle-check' : 'i-lucide-circle-dashed'} aria-hidden="true"></span>
      {approvalsText(item)}
    </span>
  {/if}
  {#if item.threads.resolvable}
    <span class="pill t-{item.threads.resolved === item.threads.resolvable ? 'ok' : 'warn'}" title="Resolved threads">
      <span class="i-lucide-messages-square" aria-hidden="true"></span> {threadsText(item)}
    </span>
  {/if}
{/snippet}

{#if s.open}
  <div class="mr-overlay">
    <button class="mr-scrim" aria-label="Close merge requests" onclick={closeMergeRequests}></button>
    <div class="mr-dialog" role="dialog" aria-modal="true" aria-label="Merge requests" tabindex="-1">
      {#if !s.detail}
        <header class="mr-head">
          <h2>Merge requests <span class="project">{s.projectName}</span></h2>
          <button class="btn-ghost" disabled={s.loading} onclick={loadMergeRequests}>
            <span class="i-lucide-refresh-cw" class:spin={s.loading} aria-hidden="true"></span> Refresh
          </button>
          <button class="btn-icon" aria-label="Close merge requests" onclick={closeMergeRequests}><span class="i-lucide-x" aria-hidden="true"></span></button>
        </header>

        <div class="toolbar">
          <div class="segmented" role="radiogroup" aria-label="Whose merge requests">
            {#each SCOPES as option (option.value)}
              <button role="radio" aria-checked={s.scope === option.value} class:active={s.scope === option.value} onclick={() => setScope(option.value)}>{option.label}</button>
            {/each}
          </div>
          <div class="search">
            <span class="i-lucide-search" aria-hidden="true"></span>
            <input aria-label="Search merge requests" placeholder="Search by title, !iid or branch…" bind:value={search} />
          </div>
        </div>

        <div class="tabs" role="tablist" aria-label="Merge request state">
          {#each TABS as tab (tab.value)}
            <button role="tab" aria-selected={s.state === tab.value} class:active={s.state === tab.value} onclick={() => setState(tab.value)}>
              {tab.label} <span class="count">{s.data?.counts?.[tab.value] ?? '–'}</span>
            </button>
          {/each}
        </div>

        {#if s.error}<p class="error" role="alert"><span class="i-lucide-circle-alert" aria-hidden="true"></span> {s.error}</p>{/if}
        {#each s.data?.errors || [] as line}<p class="error" role="alert">{line}</p>{/each}

        <div class="list">
          {#if s.loading && !s.data}
            <p class="empty"><span class="i-lucide-loader-circle spin" aria-hidden="true"></span> Loading merge requests…</p>
          {:else if s.data}
            {#each items as item (`${item.ref.dir}:${item.ref.iid}`)}
              <button class="row" onclick={() => openMergeRequest(item)}>
                <span class="main">
                  <span class="title">
                    {#if item.draft}<span class="pill t-warn">Draft</span>{/if}
                    {#if s.state === 'all' && item.state !== 'opened'}<span class="pill t-{STATE_TONE[item.state] || 'muted'}">{item.state}</span>{/if}
                    {item.title}
                  </span>
                  <span class="sub">{item.num}{item.repo ? ` · ${item.repo}` : ''} · created {when(item.createdAt)} by {item.author.name} · {item.branch} → {item.base}</span>
                </span>
                <span class="side">
                  <span class="pills">{@render pills(item)}</span>
                  <span class="sub">updated {when(item.updatedAt)}</span>
                </span>
              </button>
            {:else}
              <p class="empty">{search ? 'No merge requests match the search.' : 'No merge requests here.'}</p>
            {/each}
            {#if s.data.more}<p class="empty">Showing the newest 100. Narrow the search on GitLab for older ones.</p>{/if}
          {/if}
        </div>
      {:else}
        <header class="mr-head">
          <button class="btn-icon" aria-label="Back to merge requests" onclick={back}><span class="i-lucide-arrow-left" aria-hidden="true"></span></button>
          <h2 class="detail-title">{mr.num} · {mr.title}</h2>
          <button class="btn-ghost" disabled={s.detail.loading} onclick={loadMergeRequest} aria-label="Refresh merge request">
            <span class="i-lucide-refresh-cw" class:spin={s.detail.loading} aria-hidden="true"></span>
          </button>
          <button class="btn-ghost" onclick={() => openReview(s.detail.item)}><span class="i-lucide-file-diff" aria-hidden="true"></span> Open diff in Review</button>
          <button class="btn-ghost" onclick={() => deck.openExternal(mr.url)}><span class="i-lucide-external-link" aria-hidden="true"></span> GitLab</button>
          <button class="btn-icon" aria-label="Close merge requests" onclick={closeMergeRequests}><span class="i-lucide-x" aria-hidden="true"></span></button>
        </header>

        <div class="summary">
          <span class="pill t-{STATE_TONE[mr.state] || 'muted'}">{mr.state}</span>
          {#if mr.draft}<span class="pill t-warn">Draft</span>{/if}
          <span class="sub">{mr.branch} → {mr.base} · by {mr.author.name} · updated {when(mr.updatedAt)}</span>
          <span class="pills">{@render pills(mr)}</span>
        </div>
        {#if s.detail.error}<p class="error" role="alert"><span class="i-lucide-circle-alert" aria-hidden="true"></span> {s.detail.error}</p>{/if}

        <div class="list detail">
          {#if s.detail.loading && !s.detail.data}
            <p class="empty"><span class="i-lucide-loader-circle spin" aria-hidden="true"></span> Loading merge request…</p>
          {/if}
          {#if s.detail.data}
            <section>
              <h3>Reviewers</h3>
              {#each mr.reviewers as reviewer (reviewer.id)}
                <div class="reviewer">
                  <span class="avatar ring-{reviewerTone(reviewer)}">{initials(reviewer)}</span>
                  <span class="name">{reviewer.name}</span>
                  {#if reviewer.approved || reviewer.state}
                    <span class="pill t-{reviewerTone(reviewer)}">{reviewer.approved ? 'Approved' : REVIEW_STATE[reviewer.state]?.label || reviewer.state}</span>
                  {/if}
                  <button class="btn-ghost small" disabled={!!s.busy} onclick={() => rerequestReview(reviewer)} aria-label={`Re-request review from ${reviewer.name}`}>
                    <span class={s.busy === reviewer.id ? 'i-lucide-loader-circle spin' : 'i-lucide-rotate-ccw'} aria-hidden="true"></span> Re-request review
                  </button>
                </div>
              {:else}
                <p class="sub">No reviewers assigned.</p>
              {/each}
            </section>

            {#if mr.description}
              <section>
                <h3>Description</h3>
                <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
                <div class="md" onclick={onTextClick}>{@html mergeRequestMarkdown(mr.description)}</div>
              </section>
            {/if}

            <section>
              <div class="section-head">
                <h3>Comments</h3>
                <label class="sub"><input type="checkbox" bind:checked={showActivity} /> Show activity</label>
              </div>
              {#each discussions as discussion (discussion.id)}
                <article class="discussion" class:system={discussion.system} class:resolvable={discussion.resolvable} class:resolved={discussion.resolved}>
                  {#if !discussion.system}
                    <div class="where">
                      {#if discussion.file}<span class="file">{discussion.file}{discussion.line ? `:${discussion.line}` : ''}</span>{/if}
                      {#if discussion.resolvable}<span class="pill t-{discussion.resolved ? 'ok' : 'warn'}">{discussion.resolved ? 'Resolved' : 'Unresolved'}</span>{/if}
                      <span class="actions">
                        {#each ASK_KINDS as kind (kind.value)}
                          <button class="btn-ghost small" title={kind.title} onclick={() => ask(kind.value, discussion)}>
                            <span class={kind.icon} aria-hidden="true"></span> {kind.label}
                          </button>
                        {/each}
                        {#if discussion.resolvable}
                          <button class="btn-ghost small" disabled={!!s.busy} onclick={() => resolveDiscussion(discussion, !discussion.resolved)}>
                            <span class={s.busy === discussion.id ? 'i-lucide-loader-circle spin' : discussion.resolved ? 'i-lucide-rotate-ccw' : 'i-lucide-check'} aria-hidden="true"></span>
                            {discussion.resolved ? 'Unresolve' : 'Resolve'}
                          </button>
                        {/if}
                      </span>
                    </div>
                  {/if}
                  {#each discussion.notes as note (note.id)}
                    <div class="note">
                      <div class="note-head"><b>{note.name}</b> <span class="sub">{when(note.createdAt)}</span></div>
                      {#if note.system}<div class="text">{note.body}</div>
                      {:else}
                        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
                        <div class="md" onclick={onTextClick}>{@html mergeRequestMarkdown(note.body)}</div>
                      {/if}
                    </div>
                  {/each}
                  {#if !discussion.system}
                    {#if replyFor === discussion.id}
                      <div class="reply">
                        <textarea aria-label="Reply" rows="3" bind:value={replyText} placeholder="Write a reply…"></textarea>
                        <div class="reply-actions">
                          <button class="btn-ghost small" onclick={() => (replyFor = '')}>Cancel</button>
                          <button class="btn-primary small" disabled={!!s.busy || !replyText.trim()} onclick={() => sendReply(discussion)}>
                            {s.busy === discussion.id ? 'Sending…' : 'Reply'}
                          </button>
                        </div>
                      </div>
                    {:else}
                      <button class="link" onclick={() => startReply(discussion)}>Reply</button>
                    {/if}
                  {/if}
                </article>
              {:else}
                <p class="sub">No comments yet.</p>
              {/each}
            </section>
          {/if}
        </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  .mr-overlay { position:fixed; inset:0; z-index:var(--z-modal,2000); display:grid; place-items:center; padding:24px; }
  .mr-scrim { position:absolute; inset:0; border:0; width:100%; height:100%; background:color-mix(in srgb, var(--bg-sunken) 72%, transparent); backdrop-filter:blur(3px); }
  .mr-dialog {
    position:relative; width:min(1080px,100%); height:min(86vh,900px); display:flex; flex-direction:column; gap:12px;
    background:var(--bg-elevated); color:var(--text); border:1px solid var(--border-strong);
    border-radius:var(--radius-xl,12px); padding:18px 20px; box-shadow:var(--shadow-lg);
  }
  button { font:inherit; cursor:pointer; color:inherit; }
  button:disabled { cursor:default; opacity:.5; }
  .mr-head { display:flex; align-items:center; gap:8px; }
  .mr-head h2 { flex:1; min-width:0; margin:0; font-size:17px; font-weight:650; display:flex; align-items:center; gap:8px; }
  .detail-title { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; display:block !important; }
  .project { font-size:12px; font-weight:550; padding:2px 8px; border-radius:999px; background:var(--accent-subtle); color:var(--accent); border:1px solid var(--accent-strong); }
  .btn-ghost { display:inline-flex; align-items:center; gap:6px; padding:7px 11px; font-size:13px; border:1px solid var(--border); border-radius:var(--radius-md,6px); background:var(--surface); white-space:nowrap; }
  .btn-ghost:hover:not(:disabled) { background:var(--surface-hover); border-color:var(--border-strong); }
  .btn-ghost.small, .btn-primary.small { padding:4px 9px; font-size:12px; }
  .btn-primary { border:1px solid var(--accent-strong); background:var(--accent-subtle); color:var(--accent); border-radius:var(--radius-md,6px); font-weight:550; }
  .btn-icon { display:grid; place-items:center; width:32px; height:32px; flex-shrink:0; border:1px solid var(--border); border-radius:var(--radius-md,6px); background:var(--surface); font-size:15px; }
  .btn-icon:hover:not(:disabled) { background:var(--surface-hover); }
  .link { align-self:flex-start; padding:0; border:0; background:none; font-size:12px; color:var(--accent); }

  .toolbar { display:flex; gap:10px; align-items:center; flex-wrap:wrap; }
  .segmented { display:inline-flex; padding:3px; gap:2px; background:var(--surface); border:1px solid var(--border); border-radius:var(--radius-lg,9px); }
  .segmented button { padding:5px 11px; font-size:12.5px; border:0; border-radius:var(--radius-sm,6px); background:transparent; color:var(--text-dim); }
  .segmented button.active { background:var(--bg-elevated); color:var(--text); box-shadow:var(--shadow-sm); }
  .search { position:relative; flex:1; min-width:200px; display:flex; align-items:center; }
  .search span { position:absolute; left:10px; color:var(--text-muted); pointer-events:none; }
  .search input { width:100%; padding:7px 10px 7px 32px; font:inherit; color:inherit; background:var(--surface); border:1px solid var(--border); border-radius:var(--radius-md,6px); }
  .search input:focus { outline:none; border-color:var(--accent); }

  .tabs { display:flex; gap:4px; border-bottom:1px solid var(--border); }
  .tabs button { padding:8px 12px; border:0; border-bottom:2px solid transparent; margin-bottom:-1px; background:none; font-size:13.5px; color:var(--text-dim); }
  .tabs button.active { color:var(--text); font-weight:600; border-bottom-color:var(--accent); }
  .count { display:inline-block; min-width:18px; padding:0 6px; margin-left:4px; border-radius:999px; background:var(--surface); border:1px solid var(--border); font-size:11px; text-align:center; }

  .error { margin:0; padding:8px 11px; font-size:12.5px; color:var(--danger); background:color-mix(in srgb, var(--danger) 10%, transparent); border:1px solid color-mix(in srgb, var(--danger) 32%, transparent); border-radius:var(--radius-md,6px); }
  .list { flex:1; min-height:0; overflow:auto; display:flex; flex-direction:column; }
  .empty { margin:24px 0; text-align:center; font-size:13px; color:var(--text-muted); }
  .row { display:flex; gap:16px; align-items:center; width:100%; padding:11px 8px; text-align:left; border:0; border-bottom:1px solid var(--border); background:none; }
  .row:hover { background:var(--surface-hover); }
  .main { flex:1; min-width:0; display:flex; flex-direction:column; gap:4px; }
  .title { font-size:14px; font-weight:600; display:flex; align-items:center; gap:6px; }
  .side { flex-shrink:0; display:flex; flex-direction:column; align-items:flex-end; gap:5px; }
  .pills { display:flex; align-items:center; gap:6px; flex-wrap:wrap; justify-content:flex-end; }
  .sub { font-size:11.5px; color:var(--text-muted); }

  .pill { display:inline-flex; align-items:center; gap:4px; padding:2px 8px; font-size:11.5px; border-radius:999px; border:1px solid var(--border); background:var(--surface); color:var(--text-dim); white-space:nowrap; }
  /* Status tones: green = done/approved, red = blocking, amber = waiting on someone, blue = in progress/merged. */
  .t-ok { --tone:var(--success); } .t-bad { --tone:var(--danger); } .t-warn { --tone:var(--warning); } .t-info { --tone:var(--info); }
  .pill:is(.t-ok, .t-bad, .t-warn, .t-info) { color:var(--tone); border-color:color-mix(in srgb, var(--tone) 40%, transparent); background:color-mix(in srgb, var(--tone) 13%, transparent); font-weight:550; }
  .pipe { display:grid; place-items:center; font-size:17px; }
  .tone-ok { color:var(--success); } .tone-bad { color:var(--danger); } .tone-run { color:var(--info); } .tone-muted { color:var(--text-muted); }
  .avatars { display:inline-flex; }
  .avatar { display:grid; place-items:center; width:22px; height:22px; border-radius:50%; font-size:9.5px; font-weight:650; background:var(--surface-hover); border:1.5px solid var(--bg-elevated); color:var(--text-dim); }
  .avatar.ring-ok { box-shadow:0 0 0 2px var(--success); }
  .avatar.ring-bad { box-shadow:0 0 0 2px var(--danger); }
  .avatar.ring-warn { box-shadow:0 0 0 2px var(--warning); }
  .avatar.ring-info { box-shadow:0 0 0 2px var(--info); }
  .avatars .avatar + .avatar { margin-left:-3px; }

  .summary { display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
  .summary .pills { margin-left:auto; }
  .detail { gap:18px; padding-right:4px; }
  section { display:flex; flex-direction:column; gap:8px; }
  h3 { margin:0; font-size:12px; font-weight:650; text-transform:uppercase; letter-spacing:.05em; color:var(--text-dim); }
  .section-head { display:flex; align-items:center; justify-content:space-between; }
  .reviewer { display:flex; align-items:center; gap:8px; }
  .reviewer .name { font-size:13px; font-weight:550; }
  .reviewer button { margin-left:auto; }
  .text { white-space:pre-wrap; overflow-wrap:anywhere; font-size:13px; line-height:1.5; }
  .md { font-size:13px; line-height:1.5; overflow-wrap:anywhere; }
  .md :global(:is(p, ul, ol, pre, table, blockquote, details)) { margin:0 0 8px; }
  .md :global(:last-child) { margin-bottom:0; }
  .md :global(:is(h1, h2, h3, h4)) { margin:12px 0 6px; font-size:14px; font-weight:650; text-transform:none; letter-spacing:0; color:var(--text); }
  .md :global(:is(ul, ol)) { padding-left:20px; }
  .md :global(a) { color:var(--accent); }
  .md :global(code) { font-family:var(--font-mono,monospace); font-size:12px; padding:1px 4px; border-radius:4px; background:var(--surface-hover); }
  .md :global(pre) { padding:8px 10px; overflow:auto; border-radius:var(--radius-md,6px); background:var(--bg-sunken); }
  .md :global(pre code) { padding:0; background:none; }
  .md :global(table) { border-collapse:collapse; display:block; overflow:auto; }
  .md :global(:is(th, td)) { padding:4px 8px; border:1px solid var(--border); text-align:left; vertical-align:top; }
  .md :global(blockquote) { padding-left:10px; border-left:3px solid var(--border-strong); color:var(--text-dim); }
  .md :global(summary) { cursor:pointer; }
  .discussion { display:flex; flex-direction:column; gap:10px; padding:10px 12px; border:1px solid var(--border); border-radius:var(--radius-lg,9px); background:var(--surface); }
  .discussion.resolvable { border-left:3px solid var(--warning); }
  .discussion.resolvable.resolved { border-left-color:var(--success); opacity:.75; }
  .discussion.system { padding:6px 12px; background:none; border-style:dashed; }
  .discussion.system .text { font-size:12px; color:var(--text-muted); }
  .where { display:flex; align-items:center; gap:8px; min-height:24px; }
  .actions { margin-left:auto; display:flex; gap:4px; flex-wrap:wrap; justify-content:flex-end; opacity:0; transition:opacity .12s; }
  .discussion:hover .actions, .discussion:focus-within .actions { opacity:1; }
  .file { font-family:var(--font-mono,monospace); font-size:11.5px; color:var(--text-dim); overflow-wrap:anywhere; }
  .note { display:flex; flex-direction:column; gap:3px; }
  .note + .note { padding-top:8px; border-top:1px solid var(--border); }
  .note-head { font-size:12.5px; }
  .reply { display:flex; flex-direction:column; gap:6px; }
  .reply textarea { width:100%; box-sizing:border-box; padding:7px 9px; font:inherit; font-size:13px; color:inherit; background:var(--bg-elevated); border:1px solid var(--border); border-radius:var(--radius-md,6px); resize:vertical; }
  .reply-actions { display:flex; justify-content:flex-end; gap:6px; }
  .spin { animation:mr-spin 1s linear infinite; }
  @keyframes mr-spin { to { transform:rotate(360deg); } }
</style>
