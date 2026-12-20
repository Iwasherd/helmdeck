<script>
  import { tick } from 'svelte';
  import { fsStore } from './model.svelte.js';
  import {
    setScope, onQuery, move, openSelected, openResult, selectResult,
    closeFileSearch, highlightParts,
  } from './filesearch.js';
  import { fileIconForKind, fileTypeForPath } from '../../../shared/file-types.js';

  const scopes = [
    { id: 'all', label: 'All' },
    { id: 'files', label: 'Files' },
    { id: 'text', label: 'Text' },
  ];
  function autofocus(node) { setTimeout(() => node.focus(), 0); }
  async function moveSelection(delta) {
    move(delta);
    await tick();
    document.querySelector('.search-everywhere .search-result.active')?.scrollIntoView({ block: 'nearest' });
  }
  function onKey(e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); moveSelection(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); moveSelection(-1); }
    else if (e.key === 'PageDown') { e.preventDefault(); moveSelection(6); }
    else if (e.key === 'PageUp') { e.preventDefault(); moveSelection(-6); }
    else if (e.key === 'Enter') { e.preventDefault(); openSelected(); }
    else if (e.key === 'Escape') { e.preventDefault(); closeFileSearch(); }
  }
  function resultIcon(result) {
    if (result.source === 'recent') return 'i-lucide-history';
    if (result.type === 'text') return 'i-lucide-text-search';
    return fileIconForKind(fileTypeForPath(result.rel).kind);
  }
  function emptyLabel() {
    if (fsStore.scope === 'text' && fsStore.query.length < 2) return 'Type at least 2 characters to search file contents';
    if (fsStore.loading) return 'Searching project…';
    return fsStore.query ? 'Nothing found' : 'No project files';
  }
</script>

{#if fsStore.open}
  <div class="search-overlay" role="presentation">
    <button class="search-scrim" aria-label="Close search" onclick={closeFileSearch}></button>
    <div class="search-everywhere" role="dialog" aria-label="Search everywhere">
      <div class="search-input-row">
        <span class="i-lucide-search"></span>
        <input aria-label="Search project" placeholder="Search files and text…" value={fsStore.query}
               oninput={(e) => onQuery(e.currentTarget.value)} onkeydown={onKey} use:autofocus />
        {#if fsStore.loading}<span class="search-spinner i-lucide-loader-circle"></span>{/if}
        {#if fsStore.query}
          <button class="search-clear" title="Clear" aria-label="Clear search" onclick={() => onQuery('')}><span class="i-lucide-x"></span></button>
        {/if}
        <span class="kbd">Esc</span>
      </div>

      <div class="search-scopes" role="tablist" aria-label="Search scope">
        {#each scopes as scope (scope.id)}
          <button role="tab" aria-selected={fsStore.scope === scope.id} class:active={fsStore.scope === scope.id}
                  onclick={() => setScope(scope.id)}>{scope.label}</button>
        {/each}
      </div>

      <div class="search-results" role="listbox" aria-label="Search results">
        {#each fsStore.sections as section (section.id)}
          <div class="search-section">
            <div class="search-section-head">
              <span class={section.icon}></span>
              <span>{section.label}</span>
              <span class="section-count">{section.items.length}</span>
            </div>
            {#each section.items as result (result.id)}
              {@const index = fsStore.results.indexOf(result)}
              <button class="search-result" class:active={index === fsStore.selected} role="option"
                      aria-selected={index === fsStore.selected} onmouseenter={() => selectResult(result)}
                      onclick={() => openResult(result)}>
                <span class="result-icon {resultIcon(result)}"></span>
                <span class="result-main">
                  <span class="result-line">
                    <span class="result-name">
                      {#each highlightParts(result.name, fsStore.query) as part}
                        {#if part.hit}<mark>{part.text}</mark>{:else}{part.text}{/if}
                      {/each}
                    </span>
                    {#if result.line}<span class="line-number">:{result.line}</span>{/if}
                    <span class="result-dir">{result.dir}</span>
                  </span>
                  {#if result.snippet}<span class="result-snippet">{result.snippet}</span>{/if}
                </span>
                {#if result.source === 'recent'}<span class="result-tag">recent</span>{/if}
              </button>
            {/each}
          </div>
        {:else}
          <div class="search-empty">
            <span class={fsStore.loading ? 'i-lucide-loader-circle search-spinner' : 'i-lucide-search-x'}></span>
            <span>{emptyLabel()}</span>
          </div>
        {/each}
      </div>

      <footer class="search-foot">
        <span><span class="kbd">↑↓</span> navigate</span>
        <span><span class="kbd">Enter</span> open</span>
        <span class="search-foot-path">{fsStore.results[fsStore.selected]?.rel || ''}</span>
      </footer>
    </div>
  </div>
{/if}
