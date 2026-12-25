<!-- File diff modal (Stage E). WebStorm-style, per-hunk revert. Keeps ids/classes
     (#diff-modal/-card/-bar/-body, .diffm/.du-*/.diffm-block) for the global CSS.
     Hunk rendering comes from lib/diff-view (testable). props:
       onRevertBlock(hunkIdx, blockIdx), onRevertFile(), onOpen(), hl(code, lang) -->
<script>
  import { diffModal } from './model.svelte.js';
  import SemanticReview from '../../shared/ui/SemanticReview.svelte';

  let {
    onRevertBlock = () => {}, onRevertFile = () => {}, onOpen = () => {},
    onRefreshSemantic = () => {}, hl = (c) => c,
  } = $props();

  const close = () => { diffModal.open = false; };

  $effect(() => {
    if (!diffModal.open) return;
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  });
</script>

{#if diffModal.open}
  <div id="diff-modal">
    <div id="diff-modal-card">
      <div id="diff-modal-bar">
        <span id="diff-modal-st" class="st {diffModal.status}">{diffModal.status}</span>
        <span id="diff-modal-title" title={diffModal.relPath}>{diffModal.relPath}</span>
        <span id="diff-modal-stat">
          {#if diffModal.add}<span class="ch-add">+{diffModal.add}</span>{/if}
          {#if diffModal.del}<span class="ch-del">−{diffModal.del}</span>{/if}
        </span>
        <span class="dg-hint">Hover a change → ↶ to revert it</span>
        <button class="danger" title="Revert the whole file to last commit" onclick={onRevertFile}>↶ Revert file</button>
        <button title="Open in editor" onclick={onOpen}>Open</button>
        <button title="Close (Esc)" onclick={close}>✕</button>
      </div>
      {#if diffModal.semanticAvailable}
      <SemanticReview
        review={diffModal.semanticReview}
        file={diffModal.semanticFile}
        loading={diffModal.semanticLoading}
        error={diffModal.semanticError}
        engine={diffModal.semanticEngine}
        knowledgeSources={diffModal.semanticKnowledgeSources}
        stale={diffModal.semanticStale}
        staleReasons={diffModal.semanticStaleReasons}
        startedAt={diffModal.semanticStartedAt}
        bind:open={diffModal.semanticOpen}
        label="File semantics"
        onRefresh={onRefreshSemantic} />
      {/if}
      <div id="diff-modal-body">
        {#if diffModal.loading}
          <div class="diffm-loading">Loading diff…</div>
        {:else if diffModal.empty}
          <div class="diffm-loading">No textual changes (binary, empty, or deleted file).</div>
        {:else}
          <div class="diffm du">
            {#each diffModal.hunks as hunk, hi (hi)}
              <div class="du-hunk">{hunk.header}</div>
              {#each hunk.items as item, ii (ii)}
                {#if item.kind === 'ctx'}
                  <div class="du-row ctx">
                    <span class="du-n">{item.row.o}</span><span class="du-n">{item.row.n}</span>
                    <span class="du-sign"> </span><code class="du-code">{@html hl(item.row.code, diffModal.lang)}</code>
                  </div>
                {:else}
                  <div class="diffm-block">
                    <button class="diffm-revert" title="Revert this change"
                            onclick={(e) => { e.stopPropagation(); onRevertBlock(hi, item.blockIdx); }}>↶</button>
                    {#each item.rows as r (r.sign + r.o + r.n)}
                      <div class="du-row {r.cls}">
                        <span class="du-n">{r.o}</span><span class="du-n">{r.n}</span>
                        <span class="du-sign">{r.sign}</span><code class="du-code">{@html hl(r.code, diffModal.lang)}</code>
                      </div>
                    {/each}
                  </div>
                {/if}
              {/each}
            {/each}
          </div>
        {/if}
      </div>
    </div>
  </div>
{/if}
