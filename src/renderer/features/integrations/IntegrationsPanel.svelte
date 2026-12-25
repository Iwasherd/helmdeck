<script>
  import deck from '../../shared/ipc/deck.js';
  import { onMount } from 'svelte';
  import { ENGINES, engineLabel } from '../../lib/engines.js';

  const STATE_TEXT = {
    active: 'Subscription works',
    attention: 'Needs attention',
    'signed-out': 'Not signed in',
    'not-installed': 'Not installed',
  };

  let statuses = $state({}); // engine -> { state, plan, detail }
  let runtimes = $state({}); // engine -> { current, latest, path }
  let loginUrls = $state({}); // engine -> link of the running sign-in
  let busy = $state({}); // engine -> 'login' | 'install' | 'update'
  let errors = $state({}); // engine -> text
  let notices = $state({}); // engine -> text
  let checking = $state(false);

  export async function refresh() {
    if (checking) return;
    checking = true;
    // Versions ask the npm registry and are slower; do not hold back the statuses.
    deck.agentRuntimesStatus().then((next) => { runtimes = next; }).catch(() => {});
    try {
      statuses = Object.fromEntries((await deck.integrationsStatus()).map((item) => [item.engine, item]));
    } finally {
      checking = false;
    }
  }

  async function act(engine, kind, run) {
    busy[engine] = kind;
    errors[engine] = '';
    notices[engine] = '';
    try {
      const result = await run();
      if (result?.replaced) return; // a newer sign-in owns this row
      if (result?.error) errors[engine] = result.error;
      else if (kind === 'update' && result?.before?.current === result?.after?.current) notices[engine] = 'Already the latest version.';
      delete busy[engine];
      delete loginUrls[engine];
      await refresh();
    } catch (error) {
      errors[engine] = error?.message || String(error);
      delete busy[engine];
    }
  }

  const authorize = (engine) => act(engine, 'login', () => deck.integrationLogin(engine));
  const install = (engine) => act(engine, 'install', () => deck.agentRuntimeInstall(engine));
  const update = (engine) => act(engine, 'update', () => deck.agentRuntimeUpdate(engine));

  const isLatest = (runtime) => !!runtime?.latest && runtime.current === runtime.latest;

  onMount(() => {
    deck.onIntegrationLoginUrl?.(({ engine, url }) => { loginUrls[engine] = url; });
  });
</script>

<div class="settings-panel">
  <div class="settings-head">
    <span class="i-lucide-badge-check"></span>
    <div>
      <div class="settings-title">Integrations</div>
      <div class="settings-sub">Agents that work with your subscriptions</div>
    </div>
  </div>

  <div class="settings-section">
    <div class="settings-section-head">
      <span class="settings-hint">{checking ? 'Checking subscriptions…' : 'Sign-in opens in your browser.'}</span>
      <button disabled={checking} onclick={refresh} title="Check again"><span class="i-lucide-refresh-cw"></span></button>
    </div>

    {#each Object.keys(ENGINES) as engine (engine)}
      {@const status = statuses[engine]}
      {@const runtime = runtimes[engine]}
      <div class="integration-item" data-engine={engine} data-state={status?.state || 'unknown'}>
        <span class="integration-dot"></span>
        <div class="settings-main">
          <span class="settings-label">
            {engineLabel(engine)}
            {#if status?.plan}<span class="integration-plan">{status.plan}</span>{/if}
          </span>
          <span class="settings-hint">{status ? STATE_TEXT[status.state] : 'Checking…'}{runtime?.current ? ` · v${runtime.current}${isLatest(runtime) ? ' (latest)' : ''}` : ''}</span>
          {#if status?.detail}<span class="settings-hint">{status.detail}</span>{/if}
          {#if busy[engine] === 'login'}
            <span class="settings-hint">
              Finish the sign-in in your browser.
              {#if loginUrls[engine]}<a href={loginUrls[engine]} target="_blank" rel="noreferrer">Open the page again</a>{/if}
            </span>
          {/if}
          {#if notices[engine]}<span class="settings-hint">{notices[engine]}</span>{/if}
          {#if errors[engine]}<span class="integration-error">{errors[engine]}</span>{/if}
        </div>
        <div class="integration-actions">
          {#if status?.state === 'not-installed' && runtime?.installable}
            <button disabled={!!busy[engine]} title="Run the official installer" onclick={() => install(engine)}>{busy[engine] === 'install' ? 'Installing…' : 'Install'}</button>
          {:else if status?.state === 'signed-out' || status?.state === 'attention'}
            <button class="primary" onclick={() => authorize(engine)}>{busy[engine] === 'login' ? 'Try again' : 'Authorize'}</button>
          {/if}
          {#if runtime?.path && !isLatest(runtime)}
            <button disabled={!!busy[engine]} title={runtime.latest ? `Update to ${runtime.latest}` : 'Check for an update'} onclick={() => update(engine)}>{busy[engine] === 'update' ? 'Updating…' : 'Update'}</button>
          {/if}
        </div>
      </div>
    {/each}
  </div>
</div>
