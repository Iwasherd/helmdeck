<!-- Dependency graph (Stage D): an imperative island around Cytoscape.
     onMount/$effect creates the instance, onDestroy destroys it. Pure filtering lives in lib.
     Controlled via depGraphStore; openDepGraph/closeGraph in app.js write the store. -->
<script>
  import { onDestroy } from 'svelte';
  import { depGraphStore } from './model.svelte.js';
  import { filterGraph } from '../../lib/dep-graph.js';

  let changedOnly = $state(false);
  let canvasEl = $state(null);
  let cy = null;

  function destroy() { if (cy) { cy.destroy(); cy = null; } }
  onDestroy(destroy);

  function build() {
    destroy();
    const g = depGraphStore.data;
    const cytoscape = globalThis.cytoscape;
    if (!g || !canvasEl || !cytoscape) return;
    const { nodes, edges } = filterGraph(g, changedOnly);
    cy = cytoscape({
      container: canvasEl,
      elements: [
        ...nodes.map((n) => ({ data: { id: n.id, label: n.label, changed: n.changed ? 1 : 0 } })),
        ...edges.map((e) => ({ data: { id: `${e.source}>${e.target}`, source: e.source, target: e.target } })),
      ],
      style: [
        { selector: 'node', style: { 'background-color': '#4a473d', label: 'data(label)', color: '#9b988c', 'font-size': '9px', width: 13, height: 13, 'text-wrap': 'ellipsis', 'text-max-width': '90px', 'min-zoomed-font-size': 6 } },
        { selector: 'node[changed=1]', style: { 'background-color': '#d97757', color: '#e8e6dd', width: 22, height: 22, 'font-size': '11px', 'font-weight': 'bold', 'z-index': 10 } },
        { selector: 'edge', style: { width: 1, 'line-color': '#3a382f', 'target-arrow-color': '#3a382f', 'target-arrow-shape': 'triangle', 'curve-style': 'bezier', 'arrow-scale': 0.7 } },
        { selector: 'node:selected', style: { 'border-width': 2, 'border-color': '#d97757' } },
      ],
      layout: { name: nodes.length > 250 ? 'concentric' : 'cose', animate: false, fit: true, padding: 30 },
      wheelSensitivity: 0.2,
    });
    cy.on('tap', 'node', (evt) => {
      const id = evt.target.id();
      depGraphStore.open = false;
      depGraphStore.onOpenFile?.(id);
    });
  }

  // (re)build on open / data change / changedOnly toggle
  $effect(() => {
    if (depGraphStore.open && depGraphStore.data) {
      changedOnly; // tracked for rebuilding
      build();
    } else {
      destroy();
    }
  });

  function fit() { if (cy) cy.fit(undefined, 30); }
</script>

{#if depGraphStore.open}
  <div id="graph-modal">
    <div id="graph-bar">
      <span id="graph-title">Dependency graph</span>
      <span id="graph-stats" class="dg-hint">{depGraphStore.stats}</span>
      <label class="gb-check"><input type="checkbox" bind:checked={changedOnly} /> Changed only</label>
      <button id="graph-fit" title="Fit to screen" onclick={fit}>Fit</button>
      <button id="graph-close" title="Close (Esc)" onclick={() => (depGraphStore.open = false)}>✕</button>
    </div>
    <div id="graph-canvas" bind:this={canvasEl}>
      {#if depGraphStore.loading}<div class="dg-loading">Building dependency graph…</div>{/if}
      {#if depGraphStore.error}<div class="dg-loading">{depGraphStore.error}</div>{/if}
      {#if depGraphStore.empty}<div class="dg-loading">No JS/TS import graph found.</div>{/if}
    </div>
  </div>
{/if}
