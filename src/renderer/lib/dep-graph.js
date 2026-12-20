// Dependency graph filtering. Extracted from app.js (Stage D).
// g: { nodes:[{id,label,changed}], edges:[{source,target}], changedCount }
// changedOnly=true → keep changed nodes + their direct neighbors.
export function filterGraph(g, changedOnly) {
  if (!changedOnly) return { nodes: g.nodes, edges: g.edges };
  const keep = new Set(g.nodes.filter((n) => n.changed).map((n) => n.id));
  for (const e of g.edges) {
    if (keep.has(e.source)) keep.add(e.target);
    if (keep.has(e.target)) keep.add(e.source);
  }
  return {
    nodes: g.nodes.filter((n) => keep.has(n.id)),
    edges: g.edges.filter((e) => keep.has(e.source) && keep.has(e.target)),
  };
}
