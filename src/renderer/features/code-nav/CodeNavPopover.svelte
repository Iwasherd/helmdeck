<!-- Popup of code navigation results (go-to-definition / find-references).
     Editor-style (dark, monospace, line preview). Is not closed by
     the opening click (time-based guard). Controlled via the codeNav store. -->
<script>
  import { codeNav } from './model.svelte.js';

  let { onPick = () => {} } = $props();
  let openedAt = 0;

  $effect(() => {
    if (!codeNav.open) return;
    openedAt = Date.now();
    const onDoc = (e) => {
      if (Date.now() - openedAt < 300) return;            // ignore the opening click
      if (!e.target.closest?.('.codenav-pop')) codeNav.open = false;
    };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); codeNav.open = false; } };
    document.addEventListener('mousedown', onDoc, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDoc, true);
      document.removeEventListener('keydown', onKey, true);
    };
  });

  const base = (f) => { const i = f.lastIndexOf('/'); return i >= 0 ? f.slice(i + 1) : f; };
  const dirp = (f) => { const i = f.lastIndexOf('/'); return i >= 0 ? f.slice(0, i) : ''; };

  const left = $derived(Math.max(8, Math.min(codeNav.x, (globalThis.innerWidth || 1200) - 480)));
  const top = $derived(Math.max(8, Math.min(codeNav.y, (globalThis.innerHeight || 800) - 340)));

  function pick(it) { codeNav.open = false; onPick(it); }
</script>

{#if codeNav.open}
  <div class="codenav-pop" style="left:{left}px; top:{top}px;">
    <div class="cn-head">{codeNav.title}</div>
    <ul class="cn-list">
      {#each codeNav.items as it (it.file + ':' + it.line)}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
        <li class="cn-row" onclick={() => pick(it)}>
          <span class="cn-loc">
            <span class="cn-file">{base(it.file)}</span><span class="cn-line">:{it.line}</span>
            {#if dirp(it.file)}<span class="cn-dir">{dirp(it.file)}</span>{/if}
          </span>
          <code class="cn-code">{it.text}</code>
        </li>
      {/each}
    </ul>
  </div>
{/if}
