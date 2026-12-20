// Embedded browser (agent-controllable webview). This is a thin imperative adapter over
// the <webview id="br-view"> element — it legitimately touches the DOM/webview API.
// initBrowser() wires the chrome + the agent action channel once at bootstrap.
import deck from '../../shared/ipc/deck.js';
import { layout } from '../layout/model.svelte.js';
import { tick } from 'svelte';
import { beginRendererSpan, monitorEvent } from '../../shared/runtime/monitor.js';
import { registerUiActions } from '../shell/ui-actions.js';
import { browserStore } from './model.svelte.js';
import { waitForWebview } from './readiness.js';

let brView;
let brCrashReloads = 0;
let browserActionsBound = false;

// Show/hide the browser column (+ splitter, bound in App.svelte). force=true shows, false hides.
export function toggleBrowser(force) {
  layout.browser = force ?? !layout.browser;
  monitorEvent('browser:toggle', { open: layout.browser });
  if (layout.browser) void ensureBrowser().catch((err) => brStatus(`open failed: ${err?.message || err}`));
  else brView = null;
}

export async function openInDeckBrowser(url) {
  if (!url) return;
  let u = String(url).trim();
  if (u && !/^https?:\/\//.test(u) && !u.startsWith('about:')) u = 'https://' + u;
  if (!u) return;
  const span = beginRendererSpan('browser:open-url', { url: u });
  toggleBrowser(true);
  try {
    await ensureBrowser();
    if (!brView) {
      span.end({ mounted: false });
      return;
    }
    browserStore.url = u;
    await brView.loadURL(u);
    await brReady();
    span.end({ mounted: true });
  } catch (e) {
    span.fail(e);
    brStatus(`open failed: ${e?.message || e}`);
  }
}

function brStatus(msg) {
  browserStore.status = msg;
  console.log('[browser]', msg);
}

function brReady() {
  const view = brView;
  return new Promise((resolve) => {
    if (!view?.isLoading || !view.isLoading()) return resolve();
    const done = () => { clearTimeout(timer); view.removeEventListener('did-stop-loading', done); resolve(); };
    const timer = setTimeout(done, 15000);
    view.addEventListener('did-stop-loading', done);
  });
}

async function ensureBrowser() {
  await tick();
  const view = document.getElementById('br-view');
  if (!view) return null;
  if (brView !== view) {
    brView = view;
    wireBrowserChrome();
    monitorEvent('browser:mounted', { src: view.src || '' });
  }
  await waitForWebview(view);
  if (document.getElementById('br-view') !== view || !layout.browser) throw new Error('Browser view was closed');
  return view;
}

function wireBrowserChrome() {
  if (!brView) return;
  if (brView.__deckWired) return;
  brView.__deckWired = true;

  brView.addEventListener('did-navigate', (e) => { browserStore.url = e.url; });
  brView.addEventListener('did-navigate-in-page', (e) => { browserStore.url = e.url; });

  // Diagnostics + auto-recovery (black screen is usually a render/GPU crash).
  brView.addEventListener('render-process-gone', (e) => {
    const reason = e.reason || (e.details && e.details.reason) || 'unknown';
    monitorEvent('browser:render-process-gone', { reason });
    brStatus(`render gone: ${reason}`);
    if (brCrashReloads < 3) {
      brCrashReloads++;
      setTimeout(() => { try { brView.reloadIgnoringCache(); } catch {} }, 500);
    }
  });
  brView.addEventListener('crashed', () => {
    monitorEvent('browser:crashed');
    brStatus('webview crashed');
    if (brCrashReloads < 3) { brCrashReloads++; setTimeout(() => { try { brView.reload(); } catch {} }, 500); }
  });
  brView.addEventListener('did-fail-load', (e) => {
    if (e.errorCode && e.errorCode !== -3) brStatus(`load failed ${e.errorCode}: ${e.validatedURL || ''}`);
  });
  brView.addEventListener('unresponsive', () => { monitorEvent('browser:unresponsive'); brStatus('page unresponsive'); });
  brView.addEventListener('did-finish-load', () => { brCrashReloads = 0; });
  brView.addEventListener('console-message', (e) => {
    if (e.level >= 2) console.log('[webview console]', e.message); // 2=warning, 3=error
  });
}

// Wire the browser action channel once. The webview itself is lazy and may not exist at boot.
export function initBrowser() {
  if (browserActionsBound) return;
  browserActionsBound = true;
  registerUiActions({
    'browser:close': () => { layout.browser = false; brView = null; },
    'browser:back': () => { try { brView?.goBack(); } catch {} },
    'browser:forward': () => { try { brView?.goForward(); } catch {} },
    'browser:reload': () => { try { brView?.reload(); } catch {} },
    'browser:url-keydown': (e) => {
      if (e.key !== 'Enter') return;
      let u = e.currentTarget.value.trim();
      if (u && !/^https?:\/\//.test(u)) u = 'https://' + u;
      if (!u) return;
      browserStore.url = u;
      brView?.loadURL(u);
    },
  });
  // Agent actions over the embedded browser.
  deck.onBrowserAction(async ({ id, action, params }) => {
    const span = beginRendererSpan(`browser:action:${action}`, { id, params });
    if (!layout.browser) toggleBrowser(true); // reveal the browser when the agent uses it
    let result = {};
    let threw = false;
    try {
      await ensureBrowser();
      if (!brView) throw new Error('browser view is not mounted');
      if (action === 'navigate') {
        let u = params.url;
        if (u && !/^https?:\/\//.test(u) && !u.startsWith('about:')) u = 'https://' + u;
        await brView.loadURL(u);
        await brReady();
        result = { url: brView.getURL(), title: brView.getTitle() };
      } else if (action === 'screenshot') {
        const img = await brView.capturePage();
        result = { image: img.toPNG().toString('base64'), url: brView.getURL() };
      } else if (action === 'read') {
        const text = await brView.executeJavaScript('document.body ? document.body.innerText : ""');
        result = { url: brView.getURL(), title: brView.getTitle(), text: String(text || '') };
      } else if (action === 'back') {
        brView.goBack(); await brReady(); result = { ok: true };
      } else if (action === 'click') {
        if (params.selector) {
          const ok = await brView.executeJavaScript(
            `(()=>{const el=document.querySelector(${JSON.stringify(params.selector)});if(!el)return false;el.scrollIntoView({block:'center'});el.click();return true;})()`,
          );
          result = { ok: !!ok, error: ok ? '' : 'selector not found' };
        } else if (typeof params.x === 'number' && typeof params.y === 'number') {
          const at = { x: Math.round(params.x), y: Math.round(params.y) };
          brView.sendInputEvent({ type: 'mouseDown', x: at.x, y: at.y, button: 'left', clickCount: 1 });
          brView.sendInputEvent({ type: 'mouseUp', x: at.x, y: at.y, button: 'left', clickCount: 1 });
          result = { ok: true };
        } else {
          result = { ok: false, error: 'no selector or coordinates' };
        }
      } else if (action === 'type') {
        const js = params.selector
          ? `(()=>{const el=document.querySelector(${JSON.stringify(params.selector)});if(!el)return false;el.focus();
               const set=Object.getOwnPropertyDescriptor(el.__proto__,'value')&&Object.getOwnPropertyDescriptor(el.__proto__,'value').set;
               if(set)set.call(el,${JSON.stringify(params.text)});else el.value=${JSON.stringify(params.text)};
               el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`
          : `(()=>{const el=document.activeElement;if(!el)return false;
               const set=Object.getOwnPropertyDescriptor(el.__proto__,'value')&&Object.getOwnPropertyDescriptor(el.__proto__,'value').set;
               if(set)set.call(el,(el.value||'')+${JSON.stringify(params.text)});el.dispatchEvent(new Event('input',{bubbles:true}));return true;})()`;
        const ok = await brView.executeJavaScript(js);
        if (ok && params.submit) {
          brView.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
          brView.sendInputEvent({ type: 'char', keyCode: '\r' });
          brView.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
          await brReady();
        }
        result = { ok: !!ok, error: ok ? '' : 'selector not found' };
      }
    } catch (err) {
      result = { error: String(err.message || err), ok: false };
      threw = true;
      span.fail(err);
    }
    if (!threw) span.end({ ok: result.ok ?? !result.error, error: result.error || '' });
    deck.browserActionResult(id, result);
  });
}
