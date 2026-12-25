<script>
  // Chat code block: header (language + Copy) above a highlighted <pre>.
  // html — already-highlighted innerHTML of <code> (hljs); text — raw text to copy.
  let { lang = '', html = '', text = '' } = $props();
  let copied = $state(false);
  let timer;
  function copy() {
    navigator.clipboard.writeText(text)
      .then(() => { copied = true; clearTimeout(timer); timer = setTimeout(() => (copied = false), 1400); })
      .catch(() => { /* clipboard unavailable */ });
  }
</script>

<div class="my-2 overflow-hidden rounded-md border border-line bg-base">
  <div class="flex items-center justify-between gap-2 border-b border-line bg-elevated py-1 pl-3 pr-1.5">
    <span class="font-mono text-[10.5px] uppercase tracking-[0.06em] text-fg-dim">{lang || 'text'}</span>
    <button
      type="button"
      onclick={copy}
      class="inline-flex cursor-pointer items-center gap-1.5 rounded-sm border border-transparent bg-transparent px-2 py-1 text-[11px] transition-colors duration-150 hover:border-line hover:bg-surface-hover {copied ? 'text-success' : 'text-fg-dim hover:text-fg'}"
    >
      {#if copied}<span class="i-lucide-check"></span>{:else}<span class="i-lucide-copy"></span>{/if}
      {copied ? 'Copied' : 'Copy'}
    </button>
  </div>
  {#if lang === 'message'}
    <!-- A text for a person, not code: it wraps and uses the normal font. -->
    <div class="whitespace-pre-wrap break-words px-3 py-2.5">{text.trim()}</div>
  {:else}
    <pre class="!m-0 !rounded-none !border-0"><code class="hljs {lang ? `language-${lang}` : ''}">{@html html}</code></pre>
  {/if}
</div>
