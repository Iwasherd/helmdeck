# helmdeck renderer architecture

Goal: **Svelte renders and provides reactivity, logic is written separately.** No new hand-written
CSS and no imperative DOM. Code stays concise.

We move from the current state (islands + god-`app.js` + `styles.css`) to a **single-root** Svelte
tree organized by **feature slices**, each feature split into strict **3 layers**, with all IPC behind
one gateway. Migration is incremental (strangler-fig): 1 feature = 1 commit, tests stay green.

## Layers and dependency direction (downward only)

```
app.js            bootstrap (~30 lines): initTheme(), subscriptions, mount(App), vendor globals
App.svelte        root layout; just {#if} composition of features, no logic
shared/
  ipc/deck.js     the ONLY boundary to window.deck (Proxy + snapshot on send)
  lib/            pure functions: no DOM, no Svelte, unit-tested
  ui/             dumb shared components (Modal, Menu, Button, Icon) + tiny presentational ones
  theme/          theme store + registerWidgetThemer() for heavy widgets
entities/
  session/ project/   domain model: FLAT state + pure ops
features/<feature>/
  <Name>.svelte   VIEW + reactivity
  model.svelte.js feature reactive store (runes) — the "ViewModel"
  <feature>.js    logic/orchestration (plain, testable)
  *.test.js
```

Imports flow strictly downward: `view → model, shared/ui, shared/lib`;
`model → shared/lib, entities`; `logic → shared/ipc, shared/lib, entities` (and writes to `model`).
Features **do not import each other** — shared things live in `shared/`/`entities/`.

## Rules (non-negotiable)

1. **`.svelte` = view + reactivity only.** No `deck.*`, no business branching, no manual DOM
   (`document.createElement`/`innerHTML`). A component reads `model` and calls `<feature>.js`
   functions (via callback props or by importing the logic directly).
2. **`deck` is touched only by `shared/ipc/**`.** Everywhere else: `import deck from '…/shared/ipc/deck.js'`.
   The gateway strips `$state` proxies from plain objects on send (fixes "could not be cloned"
   centrally). No manual `snapshot()` in features.
3. **`deck.onX` subscriptions are registered ONCE** (bootstrap `initSubscriptions()`), idempotently.
   Never inside component lifecycle (preload `on*` has no unsubscribe → duplicates under HMR).
4. **Authoritative state is flat** (`entities/`), mutated by pure ops / the reducer.
   Views read **reactive projections** (`model.svelte.js`). Do NOT proxy the whole session state
   into `$state` (clone bomb at IPC + double stream reactivity). Reactive `Map`/`Set` only via
   `svelte/reactivity` (`SvelteMap`/`SvelteSet`); otherwise plain + explicit `rev++` (as in `ChatLog`).
5. **No `<style>` blocks and no edits to `styles.css`** (it is being deleted). UnoCSS utilities only.

## Styling and class policy (how to kill styles.css without breaking tests)

- Style with UnoCSS utilities in markup. Theme via CSS variables (`theme.css`); utilities reference
  `var(--…)` (see `uno.config.js`) → instant switching.
- Tests and JS anchors depend on semantic class names (`.msg`, `.tool-card`, `.iact-primary`,
  `data-pid`…). So: **keep the semantic class name in markup.** When moving a component's styling from
  `styles.css` to utilities, do it atomically in one commit:
  1) delete the component's rules from `styles.css`,
  2) reproduce them as a **UnoCSS shortcut** under the same name in `uno.config.js`
     (`['msg', 'rounded-lg px-3 py-2 …']`), or as a set of utilities, keeping `class="msg …"`.
  Markup stays `class="msg"`, tests pass unchanged, hand-written CSS goes away.
- `styles.css` is permission-locked for the Read/Edit tools — edit it via `node -e fs`.

## Tests

- Logic (`<feature>.js`, `shared/lib`) — pure unit tests, no DOM.
- Components — `@testing-library/svelte` + `flushSync`; assert behavior/text/roles, classes only when
  they are stable semantic hooks (shortcut-backed), not "utility soup".
- Heavy widgets (Monaco/xterm/cytoscape/mermaid) — no unit tests; manual smoke checklist,
  including theme switching (the widget registers a re-skinner with `shared/theme`).
- Every commit: `npx vitest run` green, `npm run build` clean.

## Per-PR checklist

- [ ] `.svelte` has no `deck.*`, no imperative DOM, no business logic
- [ ] IPC goes only through `shared/ipc/deck.js`
- [ ] New/moved CSS is utilities/shortcuts, not `styles.css`
- [ ] Semantic classes / `data-*` that tests/anchors rely on are preserved
- [ ] `vitest` + `build` green
