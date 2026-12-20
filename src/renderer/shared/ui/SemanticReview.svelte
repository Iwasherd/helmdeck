<script>
  let {
    id = 'semantic-view',
    review = null,
    file = null,
    loading = false,
    error = '',
    engine = '',
    knowledgeSources = [],
    stale = false,
    staleReasons = [],
    startedAt = 0,
    totalFiles = 0,
    open = $bindable(true),
    label = 'Semantic review',
    onRefresh = () => {},
  } = $props();

  const findings = $derived((review?.findings || []).filter((item) => !item.path || item.path === file?.path));
  const staleTitle = $derived.by(() => {
    const labels = { diff: 'diff', task: 'ticket', knowledge: 'knowledge base', format: 'file semantics', model: 'selected model' };
    const changed = staleReasons.map((reason) => labels[reason] || reason).join(', ');
    return changed ? `Changed: ${changed}. Refresh manually.` : 'Source changed. Refresh manually.';
  });
  let now = $state(Date.now());
  const elapsed = $derived.by(() => {
    const seconds = Math.max(0, Math.floor((now - Number(startedAt || now)) / 1000));
    const minutes = Math.floor(seconds / 60);
    return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
  });

  $effect(() => {
    if (!loading || !startedAt) return;
    now = Date.now();
    const timer = setInterval(() => { now = Date.now(); }, 1000);
    return () => clearInterval(timer);
  });
</script>

<details {id} class="semantic-view" bind:open>
  <summary>
    <span class="semantic-icon i-lucide-sparkles"></span>
    <span>{label}</span>
    {#if review?.verdict}<span class="semantic-verdict {review.verdict}">{review.verdict}</span>{/if}
    {#if knowledgeSources.length}
      <span class="semantic-kb" title={knowledgeSources.map((item) => `[${item.collection}] ${item.title}`).join('\n')}>KB · {knowledgeSources.length}</span>
    {/if}
    {#if stale}<span class="semantic-stale" title={staleTitle}>stale</span>{/if}
    {#if engine}<span class="semantic-engine">{engine}</span>{/if}
    {#if loading}
      <span class="semantic-progress">Analyzing{totalFiles ? ` ${totalFiles} files` : ''} · {elapsed}</span>
      <span class="semantic-spin i-lucide-loader-circle"></span>
    {/if}
    <button
      type="button"
      title="Regenerate semantic review"
      aria-label="Regenerate semantic review"
      disabled={loading}
      onclick={(event) => { event.preventDefault(); event.stopPropagation(); onRefresh(); }}>
      <span class="i-lucide-refresh-cw"></span>
    </button>
  </summary>
  <div class="semantic-body">
    {#if loading}
      <div class="semantic-loading"><span></span><span></span><span></span></div>
    {:else if error}
      <div class="semantic-error"><span class="i-lucide-triangle-alert"></span>{error}</div>
    {:else if review}
      {#if stale}<div class="semantic-stale-note"><span class="i-lucide-history"></span>{staleTitle}</div>{/if}
      {#if file}
        <div class="semantic-file">
          <section class="semantic-file-purpose">
            <h3>What happens here</h3>
            <p>{file.purpose || file.summary}</p>
          </section>
          <section>
            <h3>What changed</h3>
            {#if file.changes?.length}<ul>{#each file.changes as item}<li>{item}</li>{/each}</ul>{/if}
          </section>
          <section>
            <h3>Why</h3>
            {#if file.rationale?.length}<ul>{#each file.rationale as item}<li>{item}</li>{/each}</ul>{/if}
          </section>
          {#if file.recommendations?.length}
            <section class="semantic-file-recommendations">
              <h3>Recommendations</h3>
              {#each file.recommendations as item}
                <div class="semantic-file-recommendation">
                  <strong>{item.title}</strong>
                  {#if item.reason}<p>{item.reason}</p>{/if}
                  {#if item.impact}<span>{item.impact}</span>{/if}
                </div>
              {/each}
            </section>
          {/if}
          {#if file.risks?.length}
            <section class="risks"><h3>Risks</h3><ul>{#each file.risks as item}<li>{item}</li>{/each}</ul></section>
          {/if}
          {#if file.tests?.length}
            <section><h3>Tests</h3><ul>{#each file.tests as item}<li>{item}</li>{/each}</ul></section>
          {/if}
        </div>
      {/if}
      <p class="semantic-overview">{review.overview}</p>
      {#if review.requirements?.length}
        <section class="semantic-requirements">
          <h3>Ticket coverage</h3>
          {#each review.requirements as item}
            <div class="semantic-requirement">
              <span class="semantic-requirement-status {item.status}">{item.status}</span>
              <div><strong>{item.requirement}</strong><p>{item.evidence}</p></div>
            </div>
          {/each}
        </section>
      {/if}
      {#if findings.length}
        <section class="semantic-findings">
          <h3>Findings</h3>
          {#each findings as item}
            <div class="semantic-finding {item.severity}">
              <span class="semantic-finding-severity">{item.severity}</span>
              <div>
                <strong>{item.title}</strong>
                {#if item.path}<span class="semantic-finding-location">{item.path}{item.line ? `:${item.line}` : ''}</span>{/if}
                <p>{item.evidence}</p>
                {#if item.recommendation}<p class="semantic-recommendation">{item.recommendation}</p>{/if}
              </div>
            </div>
          {/each}
        </section>
      {/if}
    {:else}
      <div class="semantic-empty">No semantic review is available for this diff.</div>
    {/if}
  </div>
</details>
