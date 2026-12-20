<!-- Env panel body (Stage F): Skills / Hooks / Tools. The tabs (#env-tabs) and scope
     (#env-scope) stay in app.js; renderEnv loads the active tab data into envStore.
     Rendered into #env-body. The env-* classes are for the global CSS.
     props: onOpenSkill(sk), onSummarizeSkill(sk). -->
<script>
  import { envStore } from './model.svelte.js';
  let { onOpenSkill = () => {}, onSummarizeSkill = () => {} } = $props();

  // Group hooks by source (folder/file).
  const hookGroups = $derived.by(() => {
    const by = {};
    for (const h of envStore.hooks) (by[h.source] ||= []).push(h);
    return Object.entries(by);
  });
</script>

{#if !envStore.hasProject}
  <div class="env-empty">No project</div>
{:else if envStore.loading}
  <div class="env-empty">Loading…</div>
{:else if envStore.tab === 'tools'}
  {#if !envStore.tools.length}
    <div class="env-empty">No tools (start the session first)</div>
  {:else}
    <div class="env-chips">{#each envStore.tools as t}<span class="env-chip">{t}</span>{/each}</div>
  {/if}
{:else if envStore.tab === 'hooks'}
  {#if !envStore.hooks.length}
    <div class="env-empty">No hooks configured</div>
  {:else}
    {#each hookGroups as [source, items] (source)}
      <div class="env-group">
        <div class="env-group-head">{source}</div>
        {#each items as h, i (i)}
          <div class="env-row">
            <span class="env-hook-ev">{h.event}{h.matcher ? ` · ${h.matcher}` : ''}</span>
            <div class="env-hook-cmd" title={h.path}>{h.command}</div>
          </div>
        {/each}
      </div>
    {/each}
  {/if}
{:else}
  {#if !envStore.skills.length && !envStore.initSkills.length}
    <div class="env-empty">No skills found</div>
  {:else}
    {#each envStore.skills as sk (sk.path)}
      <div class="env-skill">
        <div class="env-skill-top">
          <span class="env-skill-name">{sk.name}</span>
          <span class="env-skill-src">{sk.source}</span>
        </div>
        <div class="env-skill-desc">{sk.description || '(no description)'}</div>
        <div class="env-skill-acts">
          <button onclick={() => onOpenSkill(sk)}><span class="i-lucide-file"></span> Open</button>
          <button title="Ask the agent to read the skill folder and summarize" onclick={() => onSummarizeSkill(sk)}><span class="i-lucide-wand-sparkles"></span> Summarize</button>
        </div>
      </div>
    {/each}
    {#if envStore.initSkills.length}
      <div class="env-group">
        <div class="env-group-head">built-in / plugin skills</div>
        <div class="env-chips">{#each envStore.initSkills as n (n)}<span class="env-chip">{n}</span>{/each}</div>
      </div>
    {/if}
  {/if}
{/if}
