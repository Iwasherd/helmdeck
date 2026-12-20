// Diagram widget reactive state. The mermaid SVG canvas itself stays imperative
// (vendor adapter on #diagram-canvas/#diagram-stage); this store drives the modal
// chrome, the change-notes list, and the node popover.
export const diagramStore = $state({
  open: false,
  title: 'Diagram',
  comments: [], // [{ node, label, ref, text }] for the active diagram
  popover: { open: false, label: '', ref: '', x: 0, y: 0 },
});
