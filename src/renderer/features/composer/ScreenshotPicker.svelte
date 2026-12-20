<script>
  import { screenshotPickerStore as st } from './model.svelte.js';

  let { onCapture = () => {} } = $props();

  function close() {
    st.open = false;
    st.error = '';
  }

  function capture(screen, mode) {
    close();
    onCapture({ mode, screenId: screen?.id });
  }

  const sizeText = (s) => `${s?.size?.width || s?.bounds?.width || 0}x${s?.size?.height || s?.bounds?.height || 0}`;
  const imgSrc = (s) => s?.preview ? `data:image/png;base64,${s.preview}` : '';
  const usesNativeMacCapture = () => Array.isArray(st.screens)
    && st.screens.some((screen) => screen.captureBackend === 'macos-native');
</script>

{#if st.open}
  <div class="shot-overlay">
    <button type="button" class="shot-scrim" aria-label="Close screenshot picker" onclick={close}></button>
    <div class="shot-modal" role="dialog" aria-label="Capture screenshot">
      <header class="shot-head">
        <div>
          <h2>Capture Screenshot</h2>
          <p>{usesNativeMacCapture() ? 'Helmdeck hides while the native macOS screenshot picker is active.' : 'Capture an area anywhere, or choose a display for full-screen capture.'}</p>
        </div>
        <button class="shot-close i-lucide-x" aria-label="Close" onclick={close}></button>
      </header>

      <div class="shot-quick">
        <button class="shot-primary" onclick={() => capture(null, 'area')}>
          <span class="i-lucide-scan-line"></span>
          Area on any screen
        </button>
        <span>{usesNativeMacCapture() ? 'Uses native macOS capture.' : st.previewsLoading ? 'Loading previews...' : 'Temporary screenshots are cleaned after 24 hours.'}</span>
      </div>

      {#if st.loading}
        <div class="shot-state">Loading screen previews…</div>
      {:else if st.error}
        <div class="shot-state err">{st.error}</div>
      {:else if !Array.isArray(st.screens) || !st.screens.length}
        <div class="shot-grid">
          <article class="shot-card empty">
            <div class="shot-preview"><span class="shot-placeholder i-lucide-monitor"></span></div>
            <div class="shot-card-foot">
              <div>
                <strong>Primary screen</strong>
                <span>No preview available</span>
              </div>
              <div class="shot-actions">
                <button onclick={() => capture(null, 'area')}><span class="i-lucide-scan-line"></span>Area</button>
                <button onclick={() => capture(null, 'screen')}><span class="i-lucide-monitor"></span>Full</button>
              </div>
            </div>
          </article>
        </div>
      {:else}
        <div class="shot-grid">
          {#each st.screens as s (s.id)}
            <article class="shot-card">
              <div class="shot-preview">
                {#if s.preview}
                  <img alt={s.label} src={imgSrc(s)} />
                {:else}
                  <span class="shot-placeholder i-lucide-monitor"></span>
                {/if}
                {#if s.primary}<span class="shot-badge">primary</span>{/if}
              </div>
              <div class="shot-card-foot">
                <div class="shot-meta">
                  <strong>{s.label}</strong>
                  <span>{sizeText(s)} · {s.scaleFactor || 1}x</span>
                </div>
                <div class="shot-actions">
                  <button onclick={() => capture(s, 'area')}><span class="i-lucide-scan-line"></span>Area</button>
                  <button onclick={() => capture(s, 'screen')}><span class="i-lucide-monitor"></span>Full</button>
                </div>
              </div>
            </article>
          {/each}
        </div>
      {/if}

      <footer class="shot-foot">
        <span>Shortcut: Ctrl+Shift+S captures an area on any screen. If the OS takes it, use Ctrl+Alt+S.</span>
      </footer>
    </div>
  </div>
{/if}

<style>
  .shot-overlay {
    position: fixed;
    inset: 0;
    z-index: var(--z-modal, 2000);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;
  }

  .shot-scrim {
    position: absolute;
    inset: 0;
    border: 0;
    background: rgba(0, 0, 0, .62);
  }

  .shot-modal {
    position: relative;
    width: min(960px, calc(100vw - 48px));
    max-height: min(760px, calc(100vh - 48px));
    display: flex;
    flex-direction: column;
    gap: 14px;
    padding: 16px;
    overflow: hidden;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-lg);
    background: var(--bg-elevated);
    color: var(--text);
    box-shadow: var(--shadow-lg);
  }

  .shot-head {
    display: flex;
    justify-content: space-between;
    gap: 16px;
    align-items: flex-start;
  }

  .shot-head h2 {
    margin: 0;
    font-size: 16px;
    line-height: 1.2;
  }

  .shot-head p {
    margin: 4px 0 0;
    color: var(--text-dim);
    font-size: 12.5px;
  }

  .shot-close {
    width: 30px;
    height: 30px;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-dim);
    cursor: pointer;
  }

  .shot-close:hover {
    background: var(--surface-hover);
    color: var(--text);
  }

  .shot-grid {
    min-height: 0;
    overflow: auto;
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
    gap: 12px;
  }

  .shot-quick {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface);
  }

  .shot-quick > span {
    color: var(--text-muted);
    font-size: 12px;
  }

  .shot-primary {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    height: 32px;
    padding: 0 12px;
    border: 1px solid var(--accent-strong);
    border-radius: var(--radius-sm);
    background: color-mix(in srgb, var(--accent) 18%, var(--bg-elevated));
    color: var(--text);
    cursor: pointer;
    font: inherit;
    font-size: 12.5px;
    font-weight: 700;
  }

  .shot-primary:hover {
    background: color-mix(in srgb, var(--accent) 28%, var(--bg-elevated));
  }

  .shot-card {
    min-width: 0;
    overflow: hidden;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface);
  }

  .shot-preview {
    position: relative;
    aspect-ratio: 16 / 9;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--bg-sunken);
    border-bottom: 1px solid var(--border);
  }

  .shot-preview img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }

  .shot-placeholder {
    width: 40px;
    height: 40px;
    color: var(--text-muted);
  }

  .shot-badge {
    position: absolute;
    top: 8px;
    left: 8px;
    padding: 2px 7px;
    border: 1px solid var(--accent-strong);
    border-radius: 999px;
    background: color-mix(in srgb, var(--bg-elevated) 84%, var(--accent) 16%);
    color: var(--accent);
    font-size: 10px;
    font-weight: 700;
    text-transform: uppercase;
  }

  .shot-card-foot {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px;
  }

  .shot-meta,
  .shot-card-foot > div:first-child {
    min-width: 0;
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .shot-meta strong,
  .shot-card-foot strong {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 13px;
  }

  .shot-meta span,
  .shot-card-foot span {
    color: var(--text-muted);
    font-size: 11.5px;
  }

  .shot-actions {
    flex: none;
    display: flex;
    gap: 6px;
  }

  .shot-actions button {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 30px;
    padding: 0 9px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-elevated);
    color: var(--text-dim);
    cursor: pointer;
    font: inherit;
    font-size: 12px;
    font-weight: 650;
  }

  .shot-actions button:hover {
    border-color: var(--accent-strong);
    background: var(--accent-subtle);
    color: var(--accent);
  }

  .shot-actions span {
    width: 14px;
    height: 14px;
  }

  .shot-state {
    padding: 32px 12px;
    border: 1px dashed var(--border);
    border-radius: var(--radius-md);
    color: var(--text-dim);
    text-align: center;
  }

  .shot-state.err {
    color: var(--danger);
  }

  .shot-foot {
    color: var(--text-muted);
    font-size: 11.5px;
  }

  @media (max-width: 680px) {
    .shot-overlay { padding: 12px; }
    .shot-modal { width: calc(100vw - 24px); max-height: calc(100vh - 24px); }
    .shot-card-foot { align-items: stretch; flex-direction: column; }
    .shot-actions { width: 100%; }
    .shot-actions button { flex: 1; justify-content: center; }
  }
</style>
