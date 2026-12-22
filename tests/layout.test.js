import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getNodeDimensions,
  getLayoutedNodes,
  getNodesBounds,
} from '../src/utils/layout.js';

describe('layout helpers', () => {
  it('prefers React Flow measured dimensions over style, width/height, and fallbacks', () => {
    assert.deepEqual(
      getNodeDimensions(
        { id: 'a', width: 180, height: 80, style: { width: 200, height: 100 }, measured: { width: 260, height: 380 } },
        180,
        80
      ),
      { width: 260, height: 380 }
    );
    assert.deepEqual(
      getNodeDimensions({ id: 'b', style: { width: 220, height: 140 } }, 180, 80),
      { width: 220, height: 140 }
    );
    assert.deepEqual(
      getNodeDimensions({ id: 'c', width: 190 }, 180, 80),
      { width: 190, height: 80 }
    );
  });

  it('prevents overlaps when a sibling node grows tall via measured height (auto overflow)', () => {
    const nodes = [
      { id: '1', position: { x: 0, y: 0 }, measured: { width: 180, height: 104 } },
      // Node 2 has no explicit height (auto-expand mode), only measured height = 380
      { id: '2', position: { x: 0, y: 0 }, measured: { width: 180, height: 380 } },
      { id: '3', position: { x: 0, y: 0 }, measured: { width: 180, height: 104 } },
      { id: '4', position: { x: 0, y: 0 }, measured: { width: 180, height: 104 } },
    ];
    const edges = [
      { id: 'e1-2', source: '1', target: '2' },
      { id: 'e1-3', source: '1', target: '3' },
      { id: 'e2-4', source: '2', target: '4' },
      { id: 'e3-4', source: '3', target: '4' },
    ];

    const arranged = getLayoutedNodes(nodes, edges, {
      direction: 'TB',
      nodeWidth: 180,
      nodeHeight: 104,
      rankSep: 96,
      nodeSep: 64,
    });

    const byId = Object.fromEntries(arranged.map((n) => [n.id, n]));
    const n2Bottom = byId['2'].position.y + byId['2'].measured.height;
    const n4Top = byId['4'].position.y;
    assert.ok(
      n4Top >= n2Bottom + 96 - 1,
      `Expected node 4 top (${n4Top}) to sit cleanly below node 2 bottom (${n2Bottom})`
    );
  });

  it('ignores dangling edges referencing missing nodes', () => {
    const nodes = [
      { id: '1', position: { x: 0, y: 0 }, measured: { width: 180, height: 100 } },
      { id: '2', position: { x: 0, y: 0 }, measured: { width: 180, height: 100 } },
    ];
    const edges = [
      { id: 'e1-2', source: '1', target: '2' },
      { id: 'dangling', source: '1', target: 'missing' },
    ];

    const arranged = getLayoutedNodes(nodes, edges);
    assert.equal(arranged.length, 2);
    assert.ok(Number.isFinite(arranged[0].position.x));
    assert.ok(Number.isFinite(arranged[1].position.y));
  });

  it('computes bounds using measured node dimensions', () => {
    const bounds = getNodesBounds([
      { id: '1', position: { x: 10, y: 20 }, measured: { width: 200, height: 350 } },
    ]);
    assert.deepEqual(bounds, { minX: 10, maxX: 210, minY: 20, maxY: 370 });
  });
});
