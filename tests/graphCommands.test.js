import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  GRAPH_TOOL_DEFINITIONS,
  MAX_GENERATED_NODES,
  serializeGraphOutline,
  executeGraphCommand,
  parseFallbackCommandBlocks,
  validateStylePatch,
  applyTemplate,
} from '../src/utils/graphCommands.js';

function makeStarterGraph() {
  const nodes = [
    {
      id: 'node_1',
      type: 'custom',
      position: { x: 200, y: 60 },
      width: 180,
      height: 104,
      style: { width: 180, height: 104 },
      data: { windowLabel: 'Start', label: 'Main entry point for the flow diagram', isGlowing: false },
    },
    {
      id: 'node_2',
      type: 'custom',
      position: { x: 80, y: 240 },
      width: 180,
      height: 104,
      style: { width: 180, height: 104 },
      data: { windowLabel: 'Branch A', label: 'Handles authenticated requests and session checks', isGlowing: false },
    },
    {
      id: 'node_3',
      type: 'custom',
      position: { x: 320, y: 240 },
      width: 180,
      height: 104,
      style: { width: 180, height: 104 },
      data: { windowLabel: 'Branch B', label: 'Handles anonymous visitor onboarding steps', isGlowing: false },
    },
  ];
  const edges = [
    { id: 'edge_node_1_node_2', source: 'node_1', target: 'node_2' },
    { id: 'edge_node_1_node_3', source: 'node_1', target: 'node_3' },
  ];
  return { nodes, edges };
}

describe('graphCommands pure command engine', () => {
  it('exposes complete tool definitions matching all supported commands', () => {
    const names = GRAPH_TOOL_DEFINITIONS.map((t) => t.function.name);
    assert.deepEqual(names, [
      'get_graph_outline',
      'read_node',
      'create_node',
      'insert_between',
      'update_node',
      'delete_node',
      'move_node',
      'connect_nodes',
      'disconnect_nodes',
      'auto_layout',
      'generate_tree',
      'expand_layer',
      'bulk_style_or_update',
      'duplicate_subtree',
    ]);
  });

  it('produces compact outlines significantly smaller than full JSON and enforces caps', () => {
    const { nodes, edges } = makeStarterGraph();
    const { outline, includedNodes, truncated } = serializeGraphOutline(nodes, edges);
    const fullJson = JSON.stringify({ nodes, edges });
    assert.equal(includedNodes, 3);
    assert.equal(truncated, false);
    assert.ok(outline.length < fullJson.length * 0.35, `Expected compact outline (${outline.length} vs ${fullJson.length})`);
    assert.match(outline, /node_1 "Start" \[c:node_2,node_3\]/);

    const capped = serializeGraphOutline(nodes, edges, { maxNodes: 2 });
    assert.equal(capped.includedNodes, 2);
    assert.equal(capped.truncated, true);
    assert.match(capped.outline, /1 more node omitted/);
  });

  it('reads a single node on demand and rejects missing IDs', () => {
    const state = makeStarterGraph();
    const okRes = executeGraphCommand('read_node', { nodeId: 'node_2' }, state);
    assert.equal(okRes.ok, true);
    assert.equal(okRes.mutated, false);
    assert.equal(okRes.data.title, 'Branch A');
    assert.deepEqual(okRes.data.parents, ['node_1']);

    const missRes = executeGraphCommand('read_node', { nodeId: 'node_99' }, state);
    assert.equal(missRes.ok, false);
    assert.match(missRes.error, /not found/i);
  });

  it('creates nodes as root or below parent without mutating input arrays and handles numeric IDs', () => {
    const state = {
      nodes: [
        {
          id: '1',
          type: 'custom',
          position: { x: 100, y: 100 },
          width: 180,
          height: 104,
          data: { windowLabel: 'Legacy Root', label: '', isGlowing: false },
        },
      ],
      edges: [],
    };
    const snapshotNodes = structuredClone(state.nodes);
    const snapshotEdges = structuredClone(state.edges);

    const created = executeGraphCommand(
      'create_node',
      {
        title: 'Child',
        content: 'Next step',
        parentId: '1',
        styleConfig: { color: 'blue', sizePreset: 'wide' },
      },
      state
    );
    assert.equal(created.ok, true);
    assert.equal(created.mutated, true);
    assert.equal(created.data.nodeId, 'node_2');
    assert.equal(created.nextNodes.length, 2);
    assert.equal(created.nextEdges.length, 1);
    assert.equal(created.nextEdges[0].source, '1');
    assert.equal(created.nextEdges[0].target, 'node_2');
    assert.deepEqual(created.nextNodes[1].data.styleConfig, { sizePreset: 'wide', color: 'blue' });

    // Input state must remain completely untouched
    assert.deepEqual(state.nodes, snapshotNodes);
    assert.deepEqual(state.edges, snapshotEdges);

    const root = executeGraphCommand(
      'create_node',
      { title: 'Independent' },
      { nodes: created.nextNodes, edges: created.nextEdges }
    );
    assert.equal(root.ok, true);
    assert.equal(root.data.insertMode, 'root');
    assert.equal(root.nextNodes.length, 3);
    assert.equal(root.nextEdges.length, 1);
  });

  it('splits an existing edge cleanly with insert_between and rejects missing edges', () => {
    const state = makeStarterGraph();
    const res = executeGraphCommand(
      'insert_between',
      { sourceId: 'node_1', targetId: 'node_2', title: 'Auth Check', content: 'Verify JWT' },
      state
    );
    assert.equal(res.ok, true);
    assert.equal(res.mutated, true);
    const midId = res.data.nodeId;
    assert.equal(res.nextEdges.some((e) => e.source === 'node_1' && e.target === 'node_2'), false);
    assert.equal(res.nextEdges.some((e) => e.source === 'node_1' && e.target === midId), true);
    assert.equal(res.nextEdges.some((e) => e.source === midId && e.target === 'node_2'), true);

    const bad = executeGraphCommand(
      'insert_between',
      { sourceId: 'node_2', targetId: 'node_3', title: 'Nope' },
      state
    );
    assert.equal(bad.ok, false);
    assert.match(bad.error, /No direct edge/i);
  });

  it('updates node text, sparse styleConfig, and minimized _savedHeight safely', () => {
    const state = makeStarterGraph();
    const styled = executeGraphCommand(
      'update_node',
      {
        nodeId: 'node_1',
        title: 'Entry',
        content: 'Updated body',
        styleConfig: { color: 'emerald', font: 'mono', sizePreset: 'default' },
      },
      state
    );
    assert.equal(styled.ok, true);
    assert.equal(styled.nextNodes[0].data.windowLabel, 'Entry');
    assert.equal(styled.nextNodes[0].data.label, 'Updated body');
    // Default sizePreset should be pruned from sparse styleConfig
    assert.deepEqual(styled.nextNodes[0].data.styleConfig, { color: 'emerald', font: 'mono' });

    const minimized = executeGraphCommand(
      'update_node',
      { nodeId: 'node_1', isMinimized: true },
      { nodes: styled.nextNodes, edges: styled.nextEdges }
    );
    assert.equal(minimized.ok, true);
    assert.equal(minimized.nextNodes[0].height, 32);
    assert.equal(minimized.nextNodes[0].data._savedHeight, 104);
    assert.equal(minimized.nextNodes[1].hidden, true);
    assert.equal(minimized.nextNodes[2].hidden, true);

    const expanded = executeGraphCommand(
      'update_node',
      { nodeId: 'node_1', isMinimized: false },
      { nodes: minimized.nextNodes, edges: minimized.nextEdges }
    );
    assert.equal(expanded.nextNodes[0].height, 104);
    assert.equal(expanded.nextNodes[1].hidden, false);
  });

  it('handles single vs cascade delete and keeps cycle-safe behavior', () => {
    const state = makeStarterGraph();
    const single = executeGraphCommand('delete_node', { nodeId: 'node_1', cascade: false }, state);
    assert.equal(single.ok, true);
    assert.deepEqual(
      single.nextNodes.map((n) => n.id),
      ['node_2', 'node_3']
    );
    assert.equal(single.nextEdges.length, 0);

    const cascade = executeGraphCommand('delete_node', { nodeId: 'node_1', cascade: true }, state);
    assert.equal(cascade.ok, true);
    assert.equal(cascade.nextNodes.length, 0);
    assert.equal(cascade.nextEdges.length, 0);
  });

  it('moves nodes by absolute coords, delta, and relative anchor', () => {
    const state = makeStarterGraph();
    const abs = executeGraphCommand('move_node', { nodeId: 'node_2', x: 50, y: 400 }, state);
    assert.deepEqual(abs.nextNodes[1].position, { x: 50, y: 400 });

    const rel = executeGraphCommand('move_node', { nodeId: 'node_2', dx: 20, dy: -10 }, { nodes: abs.nextNodes, edges: abs.nextEdges });
    assert.deepEqual(rel.nextNodes[1].position, { x: 70, y: 390 });

    const anchor = executeGraphCommand(
      'move_node',
      { nodeId: 'node_3', relativeToId: 'node_2', side: 'right', gap: 40 },
      { nodes: rel.nextNodes, edges: rel.nextEdges }
    );
    assert.deepEqual(anchor.nextNodes[2].position, { x: 290, y: 390 });
  });

  it('connects valid edges, rejects duplicates and cycles, and disconnects cleanly', () => {
    const state = makeStarterGraph();
    const valid = executeGraphCommand('connect_nodes', { sourceId: 'node_2', targetId: 'node_3' }, state);
    assert.equal(valid.ok, true);
    assert.equal(valid.nextEdges.length, 3);

    const dup = executeGraphCommand(
      'connect_nodes',
      { sourceId: 'node_2', targetId: 'node_3' },
      { nodes: valid.nextNodes, edges: valid.nextEdges }
    );
    assert.equal(dup.ok, false);
    assert.match(dup.error, /already exists/i);

    const indirectCycle = executeGraphCommand(
      'connect_nodes',
      { sourceId: 'node_3', targetId: 'node_1' },
      { nodes: valid.nextNodes, edges: valid.nextEdges }
    );
    assert.equal(indirectCycle.ok, false);
    assert.match(indirectCycle.error, /cycle/i);

    const disc = executeGraphCommand(
      'disconnect_nodes',
      { sourceId: 'node_2', targetId: 'node_3' },
      { nodes: valid.nextNodes, edges: valid.nextEdges }
    );
    assert.equal(disc.ok, true);
    assert.equal(disc.nextEdges.length, 2);
  });

  it('auto-arranges visible nodes while leaving hidden nodes intact', () => {
    const state = makeStarterGraph();
    const withHidden = {
      nodes: [
        ...state.nodes,
        {
          id: 'node_4',
          type: 'custom',
          hidden: true,
          position: { x: 999, y: 999 },
          width: 180,
          height: 104,
          data: { windowLabel: 'Hidden', label: '' },
        },
      ],
      edges: state.edges,
    };
    const laidOut = executeGraphCommand('auto_layout', { direction: 'LR' }, withHidden);
    assert.equal(laidOut.ok, true);
    assert.equal(laidOut.mutated, true);
    assert.deepEqual(laidOut.nextNodes[3].position, { x: 999, y: 999 });
    // In LR layout, parent X must be less than child X
    assert.ok(laidOut.nextNodes[0].position.x < laidOut.nextNodes[1].position.x);
  });

  it('validates styleConfig strictly and rejects malformed commands', () => {
    assert.equal(validateStylePatch({ color: 'neon-rainbow' }).ok, false);
    assert.equal(validateStylePatch({ extra: true }).ok, false);
    assert.equal(validateStylePatch({ fontSize: 16 }).value.fontSize, 16);
    assert.equal(validateStylePatch(null).value, null);

    const state = makeStarterGraph();
    assert.equal(executeGraphCommand('rm_rf', {}, state).ok, false);
    assert.equal(executeGraphCommand('create_node', { title: '' }, state).ok, false);
    assert.equal(executeGraphCommand('create_node', { title: 'X', insertMode: 'between', parentId: 'node_1' }, state).ok, false);
    assert.equal(executeGraphCommand('create_node', { title: 'X', id: 'bad id!' }, state).ok, false);
  });

  it('parses fenced vnodes-cmd fallback blocks, strips JSON from prose, and ignores unrelated json fences', () => {
    const text = [
      'I will add a new step.',
      '```vnodes-cmd',
      '[{"tool":"create_node","args":{"title":"Review","parentId":"node_1"}},{"tool":"bad_tool","args":{}}]',
      '```',
      'Here is an unrelated sample:',
      '```json',
      '{"tool":"delete_node","args":{"nodeId":"node_1","cascade":true}}',
      '```',
    ].join('\n');

    const parsed = parseFallbackCommandBlocks(text);
    assert.equal(parsed.hadBlock, true);
    assert.equal(parsed.commands.length, 1);
    assert.equal(parsed.commands[0].tool, 'create_node');
    assert.equal(parsed.errors.length, 1);
    assert.match(parsed.cleanedText, /I will add a new step\./);
    assert.doesNotMatch(parsed.cleanedText, /vnodes-cmd/);
    assert.match(parsed.cleanedText, /"delete_node"/); // unrelated json block preserved, not executed

    const broken = parseFallbackCommandBlocks('```vnodes-cmd\n{oops}\n```');
    assert.equal(broken.hadBlock, true);
    assert.equal(broken.commands.length, 0);
    assert.equal(broken.errors.length, 1);
  });

  it('rejects non-numeric null coercion, no-op style patches, and keeps nested minimized subtrees hidden', () => {
    const state = makeStarterGraph();
    assert.equal(executeGraphCommand('move_node', { nodeId: 'node_2', x: null }, state).ok, false);
    assert.equal(validateStylePatch({ fontSize: '' }).ok, false);
    const noopStyle = executeGraphCommand('update_node', { nodeId: 'node_1', styleConfig: {} }, state);
    assert.equal(noopStyle.ok, true);
    assert.equal(noopStyle.mutated, false);

    // Build node_1 -> node_2 -> node_4; minimize node_2, then minimize and expand node_1
    const withChild = executeGraphCommand(
      'create_node',
      { id: 'node_4', title: 'Grandchild', parentId: 'node_2' },
      state
    );
    const minChild = executeGraphCommand(
      'update_node',
      { nodeId: 'node_2', isMinimized: true },
      { nodes: withChild.nextNodes, edges: withChild.nextEdges }
    );
    const minRoot = executeGraphCommand(
      'update_node',
      { nodeId: 'node_1', isMinimized: true },
      { nodes: minChild.nextNodes, edges: minChild.nextEdges }
    );
    const expRoot = executeGraphCommand(
      'update_node',
      { nodeId: 'node_1', isMinimized: false },
      { nodes: minRoot.nextNodes, edges: minRoot.nextEdges }
    );
    const node2 = expRoot.nextNodes.find((n) => n.id === 'node_2');
    const node4 = expRoot.nextNodes.find((n) => n.id === 'node_4');
    assert.equal(node2.hidden, false);
    assert.equal(node4.hidden, true);
  });

  it('supports multi-parent, multi-child, and combined parentIds+childIds on create_node and marks root/leaf in outline', () => {
    const state = makeStarterGraph();
    const { outline } = serializeGraphOutline(state.nodes, state.edges);
    assert.match(outline, /node_1 "Start" \[c:node_2,node_3\] \{root\}/);
    assert.match(outline, /node_2 "Branch A" \[p:node_1\] \{leaf\}/);
    assert.match(outline, /node_3 "Branch B" \[p:node_1\] \{leaf\}/);

    // Connect both leaves into one Summary node in a single command
    const summary = executeGraphCommand(
      'create_node',
      {
        title: 'Summary',
        content: 'Merged leaves',
        parentIds: ['node_2', 'node_3'],
        styleConfig: { color: 'blue' },
      },
      state
    );
    assert.equal(summary.ok, true);
    const sumId = summary.data.nodeId;
    assert.equal(summary.nextEdges.some((e) => e.source === 'node_2' && e.target === sumId), true);
    assert.equal(summary.nextEdges.some((e) => e.source === 'node_3' && e.target === sumId), true);
    assert.equal(summary.nextEdges.some((e) => e.source === 'node_1' && e.target === sumId), false);
    const sumNode = summary.nextNodes.find((n) => n.id === sumId);
    assert.ok(sumNode.position.y > state.nodes[1].position.y);

    // Both parentIds and childIds splits direct parent->child edges cleanly
    const splitBoth = executeGraphCommand(
      'create_node',
      {
        title: 'Gate',
        parentIds: ['node_1'],
        childIds: ['node_2', 'node_3'],
      },
      state
    );
    assert.equal(splitBoth.ok, true);
    const gateId = splitBoth.data.nodeId;
    assert.equal(splitBoth.nextEdges.some((e) => e.source === 'node_1' && e.target === 'node_2'), false);
    assert.equal(splitBoth.nextEdges.some((e) => e.source === 'node_1' && e.target === 'node_3'), false);
    assert.equal(splitBoth.nextEdges.some((e) => e.source === 'node_1' && e.target === gateId), true);
    assert.equal(splitBoth.nextEdges.some((e) => e.source === gateId && e.target === 'node_2'), true);
    assert.equal(splitBoth.nextEdges.some((e) => e.source === gateId && e.target === 'node_3'), true);

    // Header/parent node created above existing children
    const wrapper = executeGraphCommand(
      'create_node',
      { title: 'Top Wrapper', childIds: ['node_2', 'node_3'] },
      state
    );
    assert.equal(wrapper.ok, true);
    const wrapNode = wrapper.nextNodes.find((n) => n.id === wrapper.data.nodeId);
    assert.ok(wrapNode.position.y < state.nodes[1].position.y);
  });

  it('generates a 10-layer binary tree (1,023 nodes, 1,022 edges) with zero overlaps and compact summary', () => {
    const res = executeGraphCommand(
      'generate_tree',
      {
        rootTitle: 'Origin',
        layers: 10,
        branchingFactor: 2,
        titlePattern: 'L{layer}-{index}',
        contentPattern: 'Node #{globalIndex} under {parentTitle}',
        perLayerColors: ['blue', 'teal', 'emerald'],
      },
      { nodes: [], edges: [] }
    );

    assert.equal(res.ok, true);
    assert.equal(res.mutated, true);
    assert.equal(res.nextNodes.length, 1023);
    assert.equal(res.nextEdges.length, 1022);
    assert.equal(res.data.leafCount, 512);
    assert.equal(res.data.layers, 10);
    assert.equal(res.nextNodes[0].data.windowLabel, 'Origin');
    assert.equal(res.nextNodes[0].data.styleConfig.color, 'blue');
    assert.equal(res.nextNodes[1].data.styleConfig.color, 'teal');
    assert.equal(res.nextNodes[1].data.label, 'Node #2 under Origin');
    // Summary must stay compact rather than listing 1,023 IDs
    assert.ok(res.summary.length < 160);

    // Check zero bounding-box overlaps across nodes sharing each Y row (O(N log N))
    const byY = new Map();
    for (const n of res.nextNodes) {
      if (!byY.has(n.position.y)) byY.set(n.position.y, []);
      byY.get(n.position.y).push(n);
    }
    assert.equal(byY.size, 10);
    const ys = Array.from(byY.keys()).sort((a, b) => a - b);
    for (let r = 0; r < ys.length - 1; r += 1) {
      assert.ok(ys[r + 1] - ys[r] >= 104, 'Layers must not overlap vertically');
    }
    for (const row of byY.values()) {
      row.sort((a, b) => a.position.x - b.position.x);
      for (let i = 0; i < row.length - 1; i += 1) {
        const rightEdge = row[i].position.x + (row[i].width || 180);
        assert.ok(row[i + 1].position.x > rightEdge, `Horizontal overlap between ${row[i].id} and ${row[i + 1].id}`);
      }
    }

    // Large outline must include compact layer summary
    const { outline } = serializeGraphOutline(res.nextNodes, res.nextEdges);
    assert.match(outline, /Layers: L1:1, L2:2/);
  });

  it('rejects extreme generate_tree requests above MAX_GENERATED_NODES with exact math', () => {
    const res = executeGraphCommand(
      'generate_tree',
      { layers: 100, branchingFactor: 2 },
      { nodes: [], edges: [] }
    );
    assert.equal(res.ok, false);
    assert.equal(res.mutated, false);
    assert.match(res.error, /1,267,650,600,228,229,401,496,703,205,375/);
    assert.match(res.error, new RegExp(MAX_GENERATED_NODES.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')));
  });

  it('supports expand_layer on leaves and explicit nodeIds with cap enforcement', () => {
    const base = makeStarterGraph();
    const expanded = executeGraphCommand(
      'expand_layer',
      {
        target: 'leaves',
        countPerNode: 2,
        titlePattern: '{parentTitle}.{index}',
        contentPattern: 'Layer {layer} child {globalIndex}',
        styleConfig: { color: 'amber' },
      },
      base
    );
    assert.equal(expanded.ok, true);
    assert.equal(expanded.data.parentCount, 2);
    assert.equal(expanded.data.createdNodes, 4);
    assert.equal(expanded.nextNodes.length, 7);
    assert.equal(expanded.nextEdges.length, 6);
    assert.equal(expanded.nextNodes[3].data.windowLabel, 'Branch A.1');
    assert.equal(expanded.nextNodes[3].data.styleConfig.color, 'amber');

    const explicit = executeGraphCommand(
      'expand_layer',
      { target: ['node_1'], countPerNode: 1, titlePattern: 'Extra {id}' },
      { nodes: expanded.nextNodes, edges: expanded.nextEdges }
    );
    assert.equal(explicit.ok, true);
    assert.equal(explicit.data.createdNodes, 1);

    // Expanding 200 nodes x 10 = 2,000 > MAX_GENERATED_NODES must fail cleanly
    const manyNodes = Array.from({ length: 200 }, (_, i) => ({
      id: `n_${i}`,
      type: 'custom',
      position: { x: i * 200, y: 0 },
      width: 180,
      height: 104,
      data: { windowLabel: `N${i}`, label: '' },
    }));
    const capped = executeGraphCommand(
      'expand_layer',
      { target: 'leaves', countPerNode: 10 },
      { nodes: manyNodes, edges: [] }
    );
    assert.equal(capped.ok, false);
    assert.match(capped.error, /2,000/);
  });

  it('supports bulk_style_or_update by layer, role, titlePrefix, and ids', () => {
    const tree = executeGraphCommand(
      'generate_tree',
      { rootTitle: 'Root', layers: 3, branchingFactor: 2, titlePattern: 'Item L{layer}-{index}' },
      { nodes: [], edges: [] }
    );

    const layer2 = executeGraphCommand(
      'bulk_style_or_update',
      {
        filter: { layer: 2 },
        styleConfig: { color: 'violet', sizePreset: 'compact' },
      },
      { nodes: tree.nextNodes, edges: tree.nextEdges }
    );
    assert.equal(layer2.ok, true);
    assert.equal(layer2.data.matchedCount, 2);
    assert.equal(layer2.data.updatedCount, 2);

    const leaves = executeGraphCommand(
      'bulk_style_or_update',
      {
        filter: { role: 'leaf', titlePrefix: 'Item L3' },
        contentPattern: 'Leaf #{index} ({id})',
        styleConfig: { color: 'emerald' },
      },
      { nodes: layer2.nextNodes, edges: layer2.nextEdges }
    );
    assert.equal(leaves.ok, true);
    assert.equal(leaves.data.matchedCount, 4);
    assert.equal(leaves.data.updatedCount, 4);
    assert.match(leaves.nextNodes[3].data.label, /^Leaf #1 \(/);

    const rootReset = executeGraphCommand(
      'bulk_style_or_update',
      {
        filter: { role: 'root' },
        titlePattern: 'Top Root',
      },
      { nodes: leaves.nextNodes, edges: leaves.nextEdges }
    );
    assert.equal(rootReset.data.matchedCount, 1);
    assert.equal(rootReset.nextNodes[0].data.windowLabel, 'Top Root');
  });

  it('expands random placeholders ({pick:...}, {rand:min-max}, consistent {fullName}/{gender}) across a 10-layer binary tree', () => {
    // Swapped bounds and inline pick
    const sample = applyTemplate('Dept: {pick:Core|Data|Ops}, Score: {rand:100-50}, Name: {fullName} ({gender})');
    assert.match(sample, /^Dept: (Core|Data|Ops), Score: \d+, Name: [A-Za-z]+ [A-Za-z]+ \((Male|Female)\)$/);
    const score = parseInt(sample.match(/Score: (\d+)/)[1], 10);
    assert.ok(score >= 50 && score <= 100);

    // 10-layer binary tree (1,023 nodes) with seeded random personas matching gender per node
    const res = executeGraphCommand(
      'generate_tree',
      {
        layers: 10,
        branchingFactor: 2,
        titlePattern: '{fullName}',
        contentPattern: 'Gender: {gender}, Age: {rand:18-65}, Role: {pick:Eng|PM|Design}',
        seed: 42,
      },
      { nodes: [], edges: [] }
    );
    assert.equal(res.ok, true);
    assert.equal(res.nextNodes.length, 1023);
    assert.equal(res.nextEdges.length, 1022);

    const maleFirst = new Set([
      'Liam', 'Noah', 'Oliver', 'Elijah', 'James', 'William',
      'Lucas', 'Henry', 'Mateo', 'Daniel', 'Arjun', 'Rohan',
      'Kabir', 'Ethan', 'Logan', 'Owen', 'Caleb', 'Nathan',
      'Samuel', 'Leo', 'Julian', 'Aaron', 'Omar', 'Kenji',
    ]);
    const femaleFirst = new Set([
      'Olivia', 'Emma', 'Ava', 'Sophia', 'Amelia', 'Mia',
      'Harper', 'Evelyn', 'Luna', 'Chloe', 'Aanya', 'Priya',
      'Meera', 'Maya', 'Nora', 'Elena', 'Grace', 'Hannah',
      'Zoe', 'Clara', 'Sora', 'Layla', 'Iris', 'Naomi',
    ]);

    let seenMale = 0;
    let seenFemale = 0;
    for (const node of res.nextNodes) {
      const first = node.data.windowLabel.split(' ')[0];
      const match = node.data.label.match(/^Gender: (Male|Female), Age: (\d+), Role: (Eng|PM|Design)$/);
      assert.ok(match, `Unexpected content: ${node.data.label}`);
      const gender = match[1];
      const age = parseInt(match[2], 10);
      assert.ok(age >= 18 && age <= 65);
      if (gender === 'Male') {
        seenMale += 1;
        assert.ok(maleFirst.has(first), `Male node got non-male name: ${first}`);
      } else {
        seenFemale += 1;
        assert.ok(femaleFirst.has(first), `Female node got non-female name: ${first}`);
      }
    }
    assert.ok(seenMale > 0 && seenFemale > 0);
  });

  it('executes duplicate_subtree macro tool immutably with multi-copy and cap enforcement', () => {
    const base = makeStarterGraph();
    const snapNodes = structuredClone(base.nodes);
    const snapEdges = structuredClone(base.edges);

    const dup = executeGraphCommand(
      'duplicate_subtree',
      { nodeId: 'node_1', count: 2, titleSuffix: ' Copy' },
      base
    );
    assert.equal(dup.ok, true);
    assert.equal(dup.mutated, true);
    assert.equal(dup.data.copies, 2);
    assert.equal(dup.data.clonedCount, 6);
    assert.equal(dup.data.clonedEdges, 4);
    assert.equal(dup.nextNodes.length, 9);
    assert.equal(dup.nextEdges.length, 6);
    assert.ok(dup.summary.length < 140);
    assert.deepEqual(base.nodes, snapNodes);
    assert.deepEqual(base.edges, snapEdges);

    // Exceeding MAX_GENERATED_NODES cap must reject cleanly
    const bigTree = executeGraphCommand('generate_tree', { layers: 9, branchingFactor: 2 }, { nodes: [], edges: [] });
    const rejected = executeGraphCommand(
      'duplicate_subtree',
      { nodeId: bigTree.data.rootId, count: 4 },
      { nodes: bigTree.nextNodes, edges: bigTree.nextEdges }
    );
    assert.equal(rejected.ok, false);
    assert.match(rejected.error, /exceeding cap/i);
  });
});
