<!-- Chat log (Stage 8). The source of truth is chatStore.records (a reference to the array
     of active-session records in app.js). Reactivity goes through chatStore.rev: app.js
     mutates records and bumps rev++, and we re-render the window. Virtualization: the DOM
     holds only records.slice(winStart); scrolling up loads another batch.

     Mutable records (tool/perm/question/prompt) are rendered INLINE so that reads of
     their fields re-run on rev++ (they cannot be passed to a child component:
     the plain-object reference does not change, so the component would not re-render).

     Heavy rendering (markdown+mermaid+hljs, edit diff) lives in app.js and is called
     through the renderAssistant/buildPreview/summarize callbacks, a strangler-fig bridge. -->
<script>
  import { tick, untrack, onMount } from 'svelte';
  import { chatStore } from './model.svelte.js';
  import {
    olderStart, computeWinStart, renderedCount, MAX_RENDERED, createRecordSnapshots,
  } from '../../lib/chat-log.js';
  import { activeProject } from '../../entities/session/session.js';
  import { engineLabel, projectEngine } from '../../lib/engines.js';
  import { topicsStore, activeTopic, refSet } from '../topics/topics.svelte.js';
  import { filterRecordsForTopic } from '../topics/topic-helpers.js';
  import { boardStore, taskRecords } from '../task-board/task-board.svelte.js';

  let {
    renderAssistant = () => {},     // (node, text, model) -> markdown + model badge
    buildPreview = () => null,      // (name, input) -> DOM node of the edit diff or null
    summarize = () => '',           // (name, input) -> short input preview
    onOpenLink = () => {},          // click on an info link (MCP auth)
    onTraceRefresh = () => {},      // cached trace card refresh
    onAllow = () => {}, onDeny = () => {}, onAllowAll = () => {}, // permission
    onQuestionSubmit = () => {},    // (record, answers)
  } = $props();

  let container;
  let atBottom = true; // last user position (for auto-scroll to the bottom)
  const TOOL_OUTPUT_RENDER_LIMIT = 64 * 1024;
  const TOOL_DIFF_RENDER_LIMIT = 96 * 1024;

  // Visible window: read rev (forces recompute on mutations) + winStart (scroll).
  // Clone changed rows only: rev must not reprocess all completed tool outputs
  // while one adjacent assistant message is streaming.
  const snapshotRecord = createRecordSnapshots();
  // Topic tab: only the messages the topic references (winStart is ignored in that mode).
  const topic = $derived(activeTopic());
  const topicHashes = $derived(refSet(topic));
  const topicTurnStart = $derived.by(() => {
    const turn = topicsStore.turns[topicsStore.projectId];
    return topic && turn?.topicId === topic.id ? turn.startId : null;
  });
  const visible = $derived.by(() => {
    chatStore.rev;
    // An open task shows its own conversation instead of the project chat.
    if (boardStore.openId) return taskRecords(chatStore.records).map(snapshotRecord);
    if (topic) {
      return filterRecordsForTopic(chatStore.records, topicHashes, { fromId: topicTurnStart })
        .slice(-MAX_RENDERED).map(snapshotRecord);
    }
    return chatStore.records.slice(chatStore.winStart).map(snapshotRecord);
  });

  // Original record by id (clones are for rendering only; the source is mutated).
  const orig = (id) => chatStore.records.find((r) => r.id === id);
  const questionAskingLabel = (r) => `${r.engineLabel || engineLabel(projectEngine(activeProject()))} is asking:`;

  function nearBottom() {
    if (!container) return true;
    return container.scrollHeight - container.scrollTop - container.clientHeight < 120;
  }

  const requestFrame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (fn) => setTimeout(fn, 16);
  const cancelFrame = typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : clearTimeout;
  let scrollFrame = null;

  // A stream, a resize and async markdown can all ask to scroll in the same
  // frame. Measure the feed once after DOM updates instead of twice per rev.
  function pinToBottom() {
    if (scrollFrame !== null) return;
    scrollFrame = requestFrame(() => {
      scrollFrame = null;
      if (!container || !atBottom) return;
      container.scrollTop = container.scrollHeight;
    });
  }

  onMount(() => {
    // Mermaid/code can finish after the revision's frame, and native textarea
    // sizing changes the viewport. Keep following those changes only while
    // the user is at the bottom; reading older messages must not jump away.
    const follow = () => { if (atBottom) pinToBottom(); };
    const content = new MutationObserver(follow);
    content.observe(container, { childList: true, characterData: true, subtree: true });
    const size = new ResizeObserver(follow);
    size.observe(container);
    return () => {
      content.disconnect();
      size.disconnect();
      if (scrollFrame !== null) cancelFrame(scrollFrame);
    };
  });

  async function onScroll() {
    if (!topic && !boardStore.openId && container.scrollTop < 80 && chatStore.winStart > 0) {
      const prevH = container.scrollHeight;
      chatStore.winStart = olderStart(chatStore.winStart);
      await tick();
      container.scrollTop += container.scrollHeight - prevH; // do not "jump"
    }
    atBottom = nearBottom();
  }

  // Autoscroll to the bottom + trim the window from the bottom on new records (when at bottom).
  $effect(() => {
    chatStore.rev;
    if (!container) return;
    untrack(() => {
      if (!atBottom) return;
      const len = chatStore.records.length;
      if (renderedCount(len, chatStore.winStart) > MAX_RENDERED) {
        chatStore.winStart = computeWinStart(len);
      }
    });
    if (atBottom) pinToBottom();
  });

  // "Scroll to bottom" request (project switch).
  $effect(() => {
    chatStore.scrollReq;
    topicsStore.active; // a tab switch also starts at the newest message
    boardStore.openId; // and so does an opened task
    if (!container) return;
    atBottom = true;
    pinToBottom();
  });

  // Action: render the assistant body (markdown). Cached so markdown is not re-parsed
  // on every rev++ (for example, while a neighboring message streams).
  function assistantBody(node, p) {
    let cur = {};
    const run = (q) => {
      if (q.text === cur.text && q.model === cur.model) return;
      cur = { text: q.text, model: q.model };
      q.render(node, q.text, q.model);
    };
    run(p);
    return { update: run };
  }

  // Action: draw the diff of the upcoming edit once (input is unchanged).
  function editPreview(node, p) {
    const el = p.build(p.name, p.input);
    if (el) node.appendChild(el);
  }

  function lineCountCapped(text, maxScan = TOOL_OUTPUT_RENDER_LIMIT) {
    const value = text || '';
    const end = Math.min(value.length, maxScan);
    let lines = value.length ? 1 : 0;
    for (let i = 0; i < end; i += 1) if (value.charCodeAt(i) === 10) lines += 1;
    return lines + (value.length > end ? 1 : 0);
  }
  function renderToolOutput(text) {
    const value = text || '';
    if (value.length <= TOOL_OUTPUT_RENDER_LIMIT) return { text: value, clipped: false, hiddenChars: 0 };
    return {
      text: `${value.slice(0, TOOL_OUTPUT_RENDER_LIMIT)}\n\n[Deck clipped ${value.length - TOOL_OUTPUT_RENDER_LIMIT} chars in the UI. The full tool output stays in the running session.]`,
      clipped: true,
      hiddenChars: value.length - TOOL_OUTPUT_RENDER_LIMIT,
    };
  }
  function looksLikeDiff(text) {
    const sample = (text || '').slice(0, TOOL_DIFF_RENDER_LIMIT);
    return /(^|\n)(@@ -\d|diff --git |--- |\+\+\+ |[+-][^\n])/.test(sample);
  }
  const imgSrc = (a) => `data:${a.mediaType};base64,${a.data}`;

  function userTextBlocks(text) {
    const lines = String(text || '').split('\n');
    const blocks = [];
    let list = null;
    const flushList = () => {
      if (list) blocks.push(list);
      list = null;
    };
    const pushParagraph = (line) => {
      flushList();
      const prev = blocks[blocks.length - 1];
      if (prev?.type === 'p') prev.text += `\n${line}`;
      else blocks.push({ type: 'p', text: line });
    };

    for (const line of lines) {
      const ordered = line.match(/^\s*(\d+)[.)]\s+(.+)$/);
      const bullet = line.match(/^\s*(?:[-*+]|\u2022)\s+(.+)$/);
      if (ordered) {
        const start = Number(ordered[1]);
        if (!list || list.type !== 'ol') {
          flushList();
          list = { type: 'ol', start, items: [] };
        }
        list.items.push(ordered[2]);
      } else if (bullet) {
        if (!list || list.type !== 'ul') {
          flushList();
          list = { type: 'ul', items: [] };
        }
        list.items.push(bullet[1]);
      } else {
        pushParagraph(line);
      }
    }
    flushList();
    return blocks.filter((b) => b.type !== 'p' || b.text.length);
  }

  function toggleTool(r, exp) { const o = orig(r.id); if (o) { o.expanded = !exp; chatStore.rev += 1; } }
  function togglePrompt(r) { const o = orig(r.id); if (o) { o.open = !o.open; chatStore.rev += 1; } }

  function choose(r, qi, opt, multi) {
    const o = orig(r.id); if (!o) return;
    if (multi) {
      const arr = o.picks[qi];
      const idx = arr.indexOf(opt.label);
      if (idx >= 0) arr.splice(idx, 1); else arr.push(opt.label);
    } else {
      o.picks[qi] = opt.label;
    }
    chatStore.rev += 1;
  }
  function setCustomAnswer(r, qi, value) {
    const o = orig(r.id); if (!o) return;
    if (!Array.isArray(o.customAnswers)) o.customAnswers = [];
    o.customAnswers[qi] = value;
  }
  function isPicked(r, qi, opt) {
    const p = r.picks[qi];
    return Array.isArray(p) ? p.includes(opt.label) : p === opt.label;
  }
  function submitQuestion(r) {
    const o = orig(r.id) || r;
    const answers = {};
    o.questions.forEach((q, qi) => {
      const p = o.picks[qi];
      const custom = String(o.customAnswers?.[qi] || '').trim();
      if (Array.isArray(p)) {
        const values = [...p];
        if (custom) values.push(custom);
        answers[q.question] = values.join(', ');
      } else {
        answers[q.question] = custom || p || '';
      }
    });
    onQuestionSubmit(o, answers);
  }
</script>

<div id="messages" bind:this={container} onscroll={onScroll}>
  {#if boardStore.openId && !visible.length}
    <div class="topic-empty" style="text-align:center;color:var(--ink-3);font-size:13px;padding:40px 0">Messages about this task stay here.</div>
  {:else if topic && !visible.length}
    <div class="topic-empty" style="text-align:center;color:var(--ink-3);font-size:13px;padding:40px 0">No messages in this topic yet.</div>
  {/if}
  {#each visible as r (r.id)}
    {#if r.kind === 'bubble'}
      {#if r.cls === 'assistant' && !r.streaming}
        <div class="msg assistant md turn-agent">
          <span class="avatar ai"><span class="av-i i-lucide-sparkles"></span></span>
          <div class="prose" use:assistantBody={{ text: r.text, model: r.model, render: renderAssistant }}></div>
        </div>
      {:else if r.cls === 'assistant'}
        <div class="msg assistant turn-agent">
          <span class="avatar ai"><span class="av-i i-lucide-sparkles"></span></span>
          <div class="prose">{r.text}</div>
        </div>
      {:else if r.cls === 'user'}
        <div class="msg user turn-user">
          <span class="avatar you"></span>
          <div class="bubble">
            {#if r.text}
              <div class="bubble-content">
                {#each userTextBlocks(r.text) as block, bi (`${block.type}-${bi}`)}
                  {#if block.type === 'ol'}
                    <ol class="bubble-list" start={block.start}>
                      {#each block.items as item, ii (`${bi}-${ii}`)}
                        <li>{item}</li>
                      {/each}
                    </ol>
                  {:else if block.type === 'ul'}
                    <ul class="bubble-list">
                      {#each block.items as item, ii (`${bi}-${ii}`)}
                        <li>{item}</li>
                      {/each}
                    </ul>
                  {:else}
                    <div class="bubble-text">{block.text}</div>
                  {/if}
                {/each}
              </div>
            {/if}
            {#if r.attachments?.length}
              <div class="bubble-attachments">
                {#each r.attachments as a (a.id)}
                  <div class="bubble-attachment">
                    {#if (a.previewKind === 'image' || a.isImage) && a.data}
                      <img alt={a.name} src={imgSrc(a)} />
                    {:else}
                      <span class="i-lucide-file"></span>
                    {/if}
                    <span>{a.name}</span>
                  </div>
                {/each}
              </div>
            {/if}
            {#each r.pastes || [] as p (p.id)}
              <div class="bubble-paste">
                <div class="bp-head"><span class="i-lucide-clipboard"></span><span>{p.chars} chars pasted</span></div>
                <pre>{p.preview}</pre>
              </div>
            {/each}
          </div>
        </div>
      {:else if r.link}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="msg {r.cls}" style="cursor:pointer" title="Open authentication page in browser" onclick={() => onOpenLink(r.link)}>{r.text}</div>
      {:else}
        <div class="msg {r.cls}">{r.text}</div>
      {/if}

    {:else if r.kind === 'prompt'}
      <div class="msg user prompt-card">
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="pc-head" onclick={() => togglePrompt(r)}>
          <span class="pc-ico">🔧</span>
          <span class="pc-label">{r.label}</span>
          <span class="pc-toggle">{r.open ? 'hide prompt ▾' : 'show prompt ▸'}</span>
        </div>
        <pre class="pc-body" hidden={!r.open}>{r.fullText}</pre>
      </div>

    {:else if r.kind === 'tool'}
      {@const out = (r.resultText || '').replace(/\s+$/, '')}
      {@const lines = out ? lineCountCapped(out) : 0}
      {@const exp = r.expanded ?? (lines <= 12)}
      {@const inputPreview = summarize(r.name, r.input)}
      {@const renderedOut = renderToolOutput(out)}
      {@const outputAsDiff = out && out.length <= TOOL_DIFF_RENDER_LIMIT && looksLikeDiff(out)}
      <div class="tool-card{exp && out ? ' open' : ''}">
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="tool-head{out ? ' clickable' : ''}" onclick={() => out && toggleTool(r, exp)}>
          <span class="tool-ico {r.status}">
            {#if r.status === 'error'}
              <span class="tool-ico-i i-lucide-circle-x"></span>
            {:else if r.status === 'done'}
              <span class="tool-ico-i i-lucide-circle-check"></span>
            {:else}
              <span class="tool-ico-i i-lucide-loader-circle"></span>
            {/if}
          </span>
          <span class="tool-name">{r.name}</span>
          {#if inputPreview}<span class="tool-path" title={inputPreview}>{inputPreview}</span>{/if}
          {#if out}
            <span class="tool-meta">
              <span class="tool-toggle">{exp ? 'hide' : `${lines} line${lines === 1 ? '' : 's'}`}</span>
              {#if exp}
                <span class="tool-chev i-lucide-chevron-down"></span>
              {:else}
                <span class="tool-chev i-lucide-chevron-right"></span>
              {/if}
            </span>
          {/if}
        </div>
        <div class="tool-body">
          <div use:editPreview={{ build: buildPreview, name: r.name, input: r.input }} hidden={!exp}></div>
          {#if outputAsDiff}
            <div use:editPreview={{ build: buildPreview, name: 'DiffResult', input: { diff: out, file_path: r.input?.file_path } }} hidden={!exp}></div>
          {:else if out}
            <pre class="tool-output{r.status === 'error' ? ' err' : ''}" class:clipped={renderedOut.clipped} hidden={!exp}>{renderedOut.text}</pre>
          {/if}
        </div>
      </div>

    {:else if r.kind === 'traceCached'}
      <div class="msg info trace-cached">
        <span>🔭 Trace "{r.symbol}" — from cache ({r.mins}m ago)</span>
        <button class="trace-refresh" onclick={() => onTraceRefresh(r.symbol, r.filePath)}>↻ Re-trace fresh</button>
      </div>

    {:else if r.kind === 'perm'}
      {@const preview = summarize(r.toolName, r.input)}
      <div class="msg perm-card{r.resolved ? ' resolved' : ''}">
        <div class="iact-head">Allow tool: {r.toolName}?</div>
        {#if preview}<pre class="iact-input">{preview}</pre>{/if}
        {#if r.decisionReason}<div class="iact-reason">{r.decisionReason}</div>{/if}
        {#if r.resolved}
          <div class="iact-done">{r.resolved}</div>
        {:else}
          <div class="iact">
            <button class="iact-primary" onclick={() => onAllow(orig(r.id) || r)}>Allow</button>
            <button onclick={() => onDeny(orig(r.id) || r)}>Deny</button>
            <button title="Allow this and auto-approve the rest of the session" onclick={() => onAllowAll(orig(r.id) || r)}>Allow all</button>
          </div>
        {/if}
      </div>

    {:else if r.kind === 'question'}
      <div class="msg q-card{r.resolved ? ' resolved' : ''}">
        <div class="iact-head">{questionAskingLabel(r)}</div>
        {#each r.questions as q, qi}
          <div class="q-block">
            <div class="q-text">{q.question}</div>
            <div class="q-options">
              {#each q.options || [] as opt}
                <button type="button" class="q-option{isPicked(r, qi, opt) ? ' selected' : ''}"
                        disabled={!!r.resolved} onclick={() => choose(r, qi, opt, q.multiSelect)}>
                  <div class="q-opt-label">{opt.label}</div>
                  {#if opt.description}<div class="q-opt-desc">{opt.description}</div>{/if}
                </button>
              {/each}
            </div>
            <label class="q-custom">
              <span>Other</span>
              <input
                type="text"
                placeholder="Type your own answer"
                disabled={!!r.resolved}
                value={r.customAnswers?.[qi] || ''}
                oninput={(e) => setCustomAnswer(r, qi, e.currentTarget.value)}
              />
            </label>
          </div>
        {/each}
        {#if r.resolved}
          <div class="iact-done">{r.resolved}</div>
        {:else}
          <div class="iact">
            <button class="iact-primary" onclick={() => submitQuestion(r)}>Send answers</button>
          </div>
        {/if}
      </div>
    {/if}
  {/each}
</div>
