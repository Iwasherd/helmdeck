<script>
  import { onMount } from 'svelte';
  import QRCode from 'qrcode';
  import { prefs, STT_LANGS, setSttLanguage } from './model.svelte.js';
  import { pairingQrText } from './pairing-qr.js';

  const EMPTY_REMOTE = {
    enabled: false,
    desktopId: '',
    desktopPublicKey: '',
    devices: [],
    connections: [],
    activePairings: [],
    audit: [],
  };

  let remote = $state({ ...EMPTY_REMOTE });
  let relay = $state({ url: '', connected: false, sessions: [] });
  let localRelay = $state({ running: false, urls: [] });
  let relayUrl = $state('');
  let pairing = $state(null);
  let pairingQrImage = $state('');
  let remoteBusy = $state(false);
  let remoteError = $state('');
  let runtimes = $state({ codex: null, claude: null });
  let runtimesBusy = $state('');
  let runtimesError = $state('');

  function shortId(value) {
    if (!value) return '';
    return value.length > 14 ? `${value.slice(0, 8)}...${value.slice(-4)}` : value;
  }

  function fmt(value) {
    if (!value) return 'never';
    try { return new Date(value).toLocaleString(); } catch { return value; }
  }

  function pairingText() {
    return pairing ? JSON.stringify(pairing.payload, null, 2) : '';
  }

  function phoneUrl() {
    return relay.url || remote.relayUrl || relayUrl || localRelay.urls?.[0] || '';
  }

  function runtimeSummary(runtime) {
    if (!runtime) return 'not checked';
    const current = runtime.current || 'unknown';
    const latest = runtime.latest || 'latest unknown';
    return `${current} / ${latest}`;
  }

  function runtimeFresh(runtime) {
    return !!runtime?.current && !!runtime?.latest && runtime.current === runtime.latest;
  }

  async function refreshRuntimes() {
    if (!window.deck?.agentRuntimesStatus) return;
    runtimesError = '';
    try {
      runtimes = await window.deck.agentRuntimesStatus();
    } catch (err) {
      runtimesError = err?.message || String(err);
    }
  }

  async function updateRuntime(kind) {
    if (!window.deck?.agentRuntimeUpdate) return;
    runtimesBusy = kind;
    runtimesError = '';
    try {
      const result = await window.deck.agentRuntimeUpdate(kind);
      if (result?.after) runtimes = { ...runtimes, [kind]: result.after };
      else await refreshRuntimes();
      if (result?.error) runtimesError = result.out || result.error;
    } catch (err) {
      runtimesError = err?.message || String(err);
    } finally {
      runtimesBusy = '';
    }
  }

  async function refreshRemote() {
    if (!window.deck?.remoteSnapshot) return;
    remoteError = '';
    try {
      remote = await window.deck.remoteSnapshot();
      if (window.deck.remoteRelayStatus) relay = await window.deck.remoteRelayStatus();
      if (window.deck.remoteLocalRelayStatus) localRelay = await window.deck.remoteLocalRelayStatus();
      if (relay.url || remote.relayUrl) relayUrl = relay.url || remote.relayUrl;
    } catch (err) {
      remoteError = err?.message || String(err);
    }
  }

  async function remoteAction(fn) {
    remoteBusy = true;
    remoteError = '';
    try {
      const result = await fn();
      if (result?.enabled !== undefined && result?.devices) remote = result;
      else await refreshRemote();
    } catch (err) {
      remoteError = err?.message || String(err);
    } finally {
      remoteBusy = false;
    }
  }

  async function toggleRemote() {
    await remoteAction(() => window.deck.remoteSetEnabled(!remote.enabled));
    if (!remote.enabled) {
      pairing = null;
      pairingQrImage = '';
    }
  }

  async function createPairing() {
    await remoteAction(async () => {
      const nextPairing = await window.deck.remoteCreatePairing();
      pairingQrImage = await QRCode.toDataURL(pairingQrText(nextPairing.payload), {
        width: 512,
        margin: 3,
        errorCorrectionLevel: 'M',
        color: { dark: '#171715ff', light: '#ffffffff' },
      });
      pairing = nextPairing;
    });
  }

  async function copyPairing() {
    const text = pairingText();
    if (text && navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
  }

  onMount(() => {
    refreshRemote();
    refreshRuntimes();
    const off = window.deck?.onRemoteEvent?.(() => refreshRemote());
    return () => off?.();
  });
</script>

<div class="settings-panel">
  <div class="settings-head">
    <span class="i-lucide-settings-2"></span>
    <div>
      <div class="settings-title">Settings</div>
      <div class="settings-sub">App-wide preferences</div>
    </div>
  </div>

  <label class="settings-row">
    <span class="settings-main">
      <span class="settings-label">Voice language</span>
      <span class="settings-hint">{STT_LANGS.find((l) => l.value === prefs.sttLanguage)?.hint}</span>
    </span>
    <select value={prefs.sttLanguage} onchange={(e) => setSttLanguage(e.currentTarget.value)}>
      {#each STT_LANGS as lang (lang.value)}
        <option value={lang.value}>{lang.label}</option>
      {/each}
    </select>
  </label>

  <div class="settings-section">
    <div class="settings-section-head">
      <div class="settings-main">
        <span class="settings-label">Agent runtimes</span>
        <span class="settings-hint">Model lists come from the installed CLI/runtime, not from Helmdeck fallback values.</span>
      </div>
      <button disabled={!!runtimesBusy || !window.deck?.agentRuntimesStatus} onclick={refreshRuntimes} title="Refresh versions">
        <span class="i-lucide-refresh-cw"></span>
      </button>
    </div>

    {#if runtimesError}
      <div class="settings-error">{runtimesError}</div>
    {/if}

    {#each ['codex', 'claude'] as kind (kind)}
      {@const runtime = runtimes[kind]}
      <div class="runtime-item">
        <div class="settings-main">
          <span class="settings-label">{runtime?.label || (kind === 'codex' ? 'Codex' : 'Claude Code')}</span>
          <span class="settings-hint">Current / latest: {runtimeSummary(runtime)}</span>
          <code>{runtime?.path || runtime?.error || 'Runtime path not found yet'}</code>
        </div>
        <button
          disabled={!!runtimesBusy || !runtime?.path || runtimeFresh(runtime)}
          onclick={() => updateRuntime(kind)}
          title={runtimeFresh(runtime) ? 'Already latest' : `Update ${runtime?.label || kind}`}
        >
          <span class={runtimesBusy === kind ? 'i-lucide-loader-circle' : 'i-lucide-download'}></span>
          {runtimeFresh(runtime) ? 'Latest' : runtimesBusy === kind ? 'Updating' : 'Update'}
        </button>
      </div>
    {/each}
  </div>

  <div class="settings-section">
    <div class="settings-section-head">
      <div class="settings-main">
        <span class="settings-label">Remote access</span>
        <span class="settings-hint">Phone/web clients get full control only after explicit pairing on this desktop.</span>
      </div>
      <button
        class:danger={remote.enabled}
        disabled={remoteBusy || !window.deck?.remoteSetEnabled}
        onclick={toggleRemote}
        title={remote.enabled ? 'Disable remote access' : 'Enable remote access'}
      >
        <span class={remote.enabled ? 'i-lucide-toggle-right' : 'i-lucide-toggle-left'}></span>
        {remote.enabled ? 'On' : 'Off'}
      </button>
    </div>

    {#if remoteError}
      <div class="settings-error">{remoteError}</div>
    {/if}

    <div class="remote-meta">
      <span>Desktop</span>
      <code>{shortId(remote.desktopId)}</code>
    </div>

    <div class="remote-relay">
      <input value={relayUrl} readonly aria-label="Remote relay URL" />
    </div>
    <div class="settings-hint">Relay: {relay.connected ? `connected to ${relay.url}` : relay.reconnecting ? `reconnecting to ${relay.url || relayUrl}` : 'offline'}. Phone opens the same relay URL.</div>

    <div class="pairing-box">
      <div class="pairing-head">
        <span>Open on phone</span>
        <button disabled={!navigator.clipboard?.writeText || !phoneUrl()} onclick={() => navigator.clipboard.writeText(phoneUrl())} title="Copy phone URL">
          <span class="i-lucide-copy"></span>
        </button>
      </div>
      <code>{phoneUrl() || 'Waiting for relay URL...'}</code>
    </div>

    <div class="remote-actions">
      <button disabled={!remote.enabled || !relay.connected || remoteBusy} onclick={createPairing} title="Create short-lived pairing payload">
        <span class="i-lucide-qr-code"></span>
        Pair phone
      </button>
      <button class="danger" disabled={remoteBusy || (!remote.enabled && remote.devices.length === 0)} onclick={() => remoteAction(() => window.deck.remoteLockdown())} title="Revoke all devices and disable remote access">
        <span class="i-lucide-shield-alert"></span>
        Lockdown
      </button>
    </div>

    {#if pairing}
      <div class="pairing-box">
        <div class="pairing-head">
          <span>Code {pairing.code}</span>
          <button disabled={!navigator.clipboard?.writeText} onclick={copyPairing} title="Copy pairing payload">
            <span class="i-lucide-copy"></span>
          </button>
        </div>
        {#if pairingQrImage}
          <div class="pairing-qr">
            <img src={pairingQrImage} alt={`Pair phone using code ${pairing.code}`} />
            <div class="settings-hint">Scan this code in the Helmdeck mobile app to pair automatically.</div>
          </div>
        {/if}
        <textarea readonly value={pairingText()}></textarea>
        <div class="settings-hint">Expires {fmt(pairing.expiresAt)}</div>
      </div>
    {/if}

    <div class="remote-list">
      <div class="remote-list-title">Active connections</div>
      {#if remote.connections.length === 0}
        <div class="remote-empty">No active phone sessions.</div>
      {:else}
        {#each remote.connections as connection (connection.sessionId)}
          <div class="remote-item">
            <div class="settings-main">
              <span class="settings-label">{connection.name}</span>
              <span class="settings-hint">{connection.transport} · {fmt(connection.connectedAt)}</span>
            </div>
            <button disabled={remoteBusy} onclick={() => remoteAction(() => window.deck.remoteDisconnect(connection.sessionId))} title="Disconnect">
              <span class="i-lucide-unplug"></span>
            </button>
          </div>
        {/each}
      {/if}
    </div>

    <div class="remote-list">
      <div class="remote-list-title">Trusted devices</div>
      {#if remote.devices.length === 0}
        <div class="remote-empty">No trusted devices yet.</div>
      {:else}
        {#each remote.devices as device (device.id)}
          <div class:revoked={!!device.revokedAt} class="remote-item">
            <div class="settings-main">
              <span class="settings-label">{device.name}</span>
              <span class="settings-hint">{device.revokedAt ? `Revoked ${fmt(device.revokedAt)}` : `Last seen ${fmt(device.lastSeenAt)}`}</span>
            </div>
            <button class="danger" disabled={remoteBusy || !!device.revokedAt} onclick={() => remoteAction(() => window.deck.remoteRevokeDevice(device.id))} title="Revoke device">
              <span class="i-lucide-ban"></span>
            </button>
          </div>
        {/each}
      {/if}
    </div>

    <div class="remote-list compact">
      <div class="remote-list-title">Audit</div>
      {#each remote.audit.slice(0, 4) as entry (entry.id)}
        <div class="remote-audit">
          <span>{entry.type.replaceAll('_', ' ')}</span>
          <time>{fmt(entry.at)}</time>
        </div>
      {:else}
        <div class="remote-empty">No remote activity recorded.</div>
      {/each}
    </div>
  </div>
</div>
