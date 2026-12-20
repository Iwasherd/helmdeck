<!-- A review thread: comments + status + actions (resolve / add-to-composer / agent link) + reply.
     kind="inline" → rendered inside the diff; kind="card" → rendered in the summary list. -->
<script>
  import Avatar from './Avatar.svelte';
  import { fileById, reply, toggleResolve, toComposer } from './model.svelte.js';

  let { t, kind = 'inline', selected = false, onOpen = null, onOpenChat = () => {} } = $props();

  let txt = $state('');
  const f = $derived(fileById(t.file));
  function send() { const v = txt.trim(); if (v) { reply(t.id, v); txt = ''; } }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div class="{kind === 'inline' ? 'rv-thread' : 'rv-card'} {t.status}{selected ? ' selected' : ''}{kind !== 'inline' && t.status !== 'open' ? ' done' : ''}"
     id={kind === 'inline' ? `th-${t.id}` : undefined}>
  <div class="rv-thread-h">
    <span class="i i-lucide-message-square"></span>
    {#if kind === 'inline'}
      <span>Thread · line {t.line}</span>
    {:else}
      <button class="rv-anchor" onclick={() => onOpen && onOpen(t)}>{f.name}:{t.line}<span class="i-lucide-chevron-right"></span></button>
    {/if}
    {#if t.status === 'resolved'}<span class="tag-pill ok"><span class="i-lucide-check"></span>resolved</span>{/if}
    {#if t.status === 'outdated'}<span class="tag-pill"><span class="i-lucide-clock"></span>outdated</span>{/if}
    {#if t.agent}
      <button class="rv-agentlink" onclick={(e) => { e.stopPropagation(); onOpenChat(); }}>
        <span class="statusdot green"></span>agent · {t.agent.session}<span class="i-lucide-chevron-right"></span>
      </button>
    {/if}
    <span class="grow"></span>
    <button class="chip" style="height:24px" onclick={() => toggleResolve(t.id)}>
      {#if t.status === 'open'}<span class="i-lucide-check"></span>Resolve{:else}Reopen{/if}
    </button>
  </div>

  {#each t.comments as c, i (i)}
    <div class="rv-cmt">
      <Avatar {c} />
      <div class="grow" style="min-width:0">
        <div class="rv-cmt-top"><span class="nm">{c.name}</span><span class="tm">{c.time}</span></div>
        <div class="rv-cmt-text">{c.text}</div>
      </div>
    </div>
  {/each}

  <div class="rv-foot">
    <button class="chip" style="height:28px" title="Add this thread to the composer as agent context"
            disabled={!!t.agent} onclick={() => toComposer(t)}>
      <span class="i-lucide-paperclip"></span>Add to composer
    </button>
    <div class="rv-reply">
      <input bind:value={txt} placeholder="Reply…" onkeydown={(e) => { if (e.key === 'Enter') send(); }} />
      <button class="send" style="width:28px;height:28px" title="Send reply" aria-label="Send reply" onclick={send}><span class="i-lucide-arrow-up"></span></button>
    </div>
  </div>
</div>
