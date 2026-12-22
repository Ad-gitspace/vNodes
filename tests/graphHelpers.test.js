import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getCascadeDeleteIds, duplicateSubtree } from '../src/utils/graphHelpers.js';

function makeNode(id, { minimized = false, hidden = false } = {}) {
  return {
    id,
    type: 'custom',
    position: { x: 0, y: 0 },
    hidden,
    data: {
      windowLabel: id,
      isLocallyMinimized: minimized,
    },
  };
}

describe('getCascadeDeleteIds', () => {
  it('deletes a minimized node and its full multi-level hidden subtree', () => {
    const nodes = [
      makeNode('root', { minimized: true }),
      makeNode('child_a', { hidden: true }),
      makeNode('child_b', { hidden: true }),
      makeNode('grandchild', { hidden: true }),
      makeNode('unrelated'),
    ];
    const edges = [
      { id: 'e1', source: 'root', target: 'child_a' },
      { id: 'e2', source: 'root', target: 'child_b' },
      { id: 'e3', source: 'child_a', target: 'grandchild' },
    ];

    const result = getCascadeDeleteIds('root', nodes, edges);
    assert.deepEqual(
      [...result].sort(),
      ['child_a', 'child_b', 'grandchild', 'root']
    );
  });

  it('keeps visible children when deleting a non-minimized node', () => {
    const nodes = [
      makeNode('parent', { minimized: false }),
      makeNode('visible_child', { hidden: false }),
      makeNode('grandchild', { hidden: false }),
    ];
    const edges = [
      { id: 'e1', source: 'parent', target: 'visible_child' },
      { id: 'e2', source: 'visible_child', target: 'grandchild' },
    ];

    const result = getCascadeDeleteIds('parent', nodes, edges);
    assert.deepEqual([...result], ['parent']);
  });

  it('cascades into orphaned hidden children even if parent is not minimized', () => {
    const nodes = [
      makeNode('parent', { minimized: false }),
      makeNode('hidden_child', { hidden: true }),
      makeNode('hidden_grandchild', { hidden: true }),
      makeNode('visible_child', { hidden: false }),
    ];
    const edges = [
      { id: 'e1', source: 'parent', target: 'hidden_child' },
      { id: 'e2', source: 'hidden_child', target: 'hidden_grandchild' },
      { id: 'e3', source: 'parent', target: 'visible_child' },
    ];

    const result = getCascadeDeleteIds('parent', nodes, edges);
    assert.deepEqual(
      [...result].sort(),
      ['hidden_child', 'hidden_grandchild', 'parent']
    );
  });

  it('handles cycles safely without infinite loops', () => {
    const nodes = [
      makeNode('a', { minimized: true }),
      makeNode('b', { hidden: true }),
      makeNode('c', { hidden: true }),
    ];
    const edges = [
      { id: 'e1', source: 'a', target: 'b' },
      { id: 'e2', source: 'b', target: 'c' },
      { id: 'e3', source: 'c', target: 'a' },
    ];

    const result = getCascadeDeleteIds('a', nodes, edges);
    assert.deepEqual([...result].sort(), ['a', 'b', 'c']);
  });

  it('handles diamond DAGs without duplicates', () => {
    const nodes = [
      makeNode('a', { minimized: true }),
      makeNode('b', { hidden: true }),
      makeNode('c', { hidden: true }),
      makeNode('d', { hidden: true }),
    ];
    const edges = [
      { id: 'e1', source: 'a', target: 'b' },
      { id: 'e2', source: 'a', target: 'c' },
      { id: 'e3', source: 'b', target: 'd' },
      { id: 'e4', source: 'c', target: 'd' },
    ];

    const result = getCascadeDeleteIds('a', nodes, edges);
    assert.equal(result.size, 4);
    assert.deepEqual([...result].sort(), ['a', 'b', 'c', 'd']);
  });

  it('returns an empty set for missing node IDs', () => {
    const nodes = [makeNode('a')];
    const result = getCascadeDeleteIds('missing', nodes, []);
    assert.equal(result.size, 0);
  });

  it('upgrades a target to cascade when also reached from a minimized ancestor', () => {
    const nodes = [
      makeNode('a', { minimized: true }),
      makeNode('b', { minimized: false, hidden: false }),
      makeNode('c', { hidden: false }),
    ];
    const edges = [
      { id: 'e1', source: 'a', target: 'b' },
      { id: 'e2', source: 'b', target: 'c' },
    ];

    const result = getCascadeDeleteIds(['b', 'a'], nodes, edges);
    assert.deepEqual([...result].sort(), ['a', 'b', 'c']);
  });
});

describe('duplicateSubtree', () => {
  it('clones subtree, remaps internal edges, clears glow, shifts without overlap, and avoids mutating input', () => {
    const nodes = [
      {
        id: 'node_1',
        type: 'custom',
        position: { x: 100, y: 100 },
        width: 180,
        height: 104,
        selected: true,
        data: { windowLabel: 'Root', label: 'A', isGlowing: true, styleConfig: { color: 'blue' } },
      },
      {
        id: 'node_2',
        type: 'custom',
        position: { x: 100, y: 260 },
        width: 180,
        height: 104,
        data: { windowLabel: 'Child', label: 'B', isGlowing: true },
      },
      {
        id: 'node_3',
        type: 'custom',
        position: { x: 350, y: 100 },
        width: 180,
        height: 104,
        data: { windowLabel: 'Blocker', label: 'C' },
      },
    ];
    const edges = [{ id: 'edge_node_1_node_2', source: 'node_1', target: 'node_2', className: 'glowing' }];
    const origSnap = structuredClone({ nodes, edges });

    const res = duplicateSubtree(nodes, edges, 'node_1', { gapX: 64, titleSuffix: ' (copy)' });
    assert.equal(res.ok, true);
    assert.equal(res.clonedNodes.length, 2);
    assert.equal(res.clonedEdges.length, 1);
    assert.equal(res.nextNodes.length, 5);
    assert.equal(res.nextEdges.length, 2);

    const newRootId = res.rootMap.node_1;
    const newChildId = res.idMap.node_2;
    assert.equal(newRootId, 'node_4');
    assert.equal(newChildId, 'node_5');
    assert.equal(res.clonedEdges[0].source, newRootId);
    assert.equal(res.clonedEdges[0].target, newChildId);
    assert.equal(res.clonedEdges[0].className, '');

    const clonedRoot = res.clonedNodes.find((n) => n.id === newRootId);
    assert.equal(clonedRoot.data.windowLabel, 'Root (copy)');
    assert.equal(clonedRoot.data.isGlowing, false);
    assert.equal(clonedRoot.selected, true);
    // Originals deselected, input untouched
    assert.equal(res.nextNodes[0].selected, false);
    assert.deepEqual({ nodes, edges }, origSnap);
    // Must clear blocker at x=350..530
    assert.ok(clonedRoot.position.x >= 530 + 64);
  });

  it('handles cycles safely and rejects clones exceeding maxNodes', () => {
    const nodes = [
      { id: '1', type: 'custom', position: { x: 0, y: 0 }, data: { windowLabel: 'A' } },
      { id: '2', type: 'custom', position: { x: 0, y: 120 }, data: { windowLabel: 'B' } },
    ];
    const edges = [
      { id: 'e1', source: '1', target: '2' },
      { id: 'e2', source: '2', target: '1' },
    ];
    const okRes = duplicateSubtree(nodes, edges, '1', { idPrefix: 'node_' });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.clonedNodes.length, 2);
    assert.equal(okRes.clonedEdges.length, 2);
    assert.equal(okRes.rootMap['1'], 'node_3');

    const capped = duplicateSubtree(nodes, edges, '1', { maxNodes: 1 });
    assert.equal(capped.ok, false);
    assert.match(capped.error, /exceeds safety cap/i);
  });
});
