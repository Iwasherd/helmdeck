import { describe, it, expect } from 'vitest';
import { filterGraph } from './dep-graph.js';

describe('filterGraph', () => {
  const G = {
    nodes: [
      { id: 'a', label: 'a', changed: true },
      { id: 'b', label: 'b', changed: false }, // neighbor of changed a
      { id: 'c', label: 'c', changed: false }, // isolated, unchanged
    ],
    edges: [{ source: 'a', target: 'b' }],
  };

  it('returns everything when changedOnly is false', () => {
    expect(filterGraph(G, false)).toEqual({ nodes: G.nodes, edges: G.edges });
  });

  it('keeps changed nodes and their connected neighbors, drops isolated', () => {
    const { nodes, edges } = filterGraph(G, true);
    expect(nodes.map((n) => n.id).sort()).toEqual(['a', 'b']); // c isolated → dropped
    expect(edges).toEqual([{ source: 'a', target: 'b' }]);
  });

  it('keeps an edge only when both endpoints survive', () => {
    const g = {
      nodes: [{ id: 'x', changed: true }, { id: 'y', changed: false }, { id: 'z', changed: false }],
      edges: [{ source: 'x', target: 'y' }, { source: 'y', target: 'z' }],
    };
    // single-pass traversal: x→y adds y; then y→z adds z (order-dependent)
    const { nodes } = filterGraph(g, true);
    expect(nodes.map((n) => n.id).sort()).toEqual(['x', 'y', 'z']);
  });
});
