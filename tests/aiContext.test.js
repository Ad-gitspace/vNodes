import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  wouldCreateCycle,
  getAncestorContext,
  getDownstreamTopological,
  buildChatMessages,
  getNextNodeId,
  findNonOverlappingChildPosition,
} from '../src/utils/aiContext.js';

function makeChatNode(id, { prompt = '', response = '', x = 0, y = 0, nodeKind = 'chat' } = {}) {
  return {
    id,
    type: 'chat',
    position: { x, y },
    width: 340,
    height: 230,
    data: {
      windowLabel: `Node ${id}`,
      nodeKind,
      prompt,
      response,
      status: response ? 'done' : 'idle',
    },
  };
}

describe('aiContext graph memory engine', () => {
  it('isolates branch memory when branching from node 3 in a 20-node linear chain', () => {
    const nodes = [];
    const edges = [];

    for (let i = 1; i <= 20; i += 1) {
      nodes.push(
        makeChatNode(`node_${i}`, {
          prompt: `Question ${i}`,
          response: `Answer ${i}`,
          x: 0,
          y: i * 300,
        })
      );
      if (i > 1) {
        edges.push({
          id: `edge_${i - 1}_${i}`,
          source: `node_${i - 1}`,
          target: `node_${i}`,
        });
      }
    }

    // Branch from node_3 to node_21
    const branchNode = makeChatNode('node_21', {
      prompt: 'Alternate path from step 3',
      response: '',
      x: 400,
      y: 1200,
    });
    nodes.push(branchNode);
    edges.push({ id: 'edge_3_21', source: 'node_3', target: 'node_21' });

    const { messages, stats } = buildChatMessages({
      targetNode: branchNode,
      nodes,
      edges,
      maxContextTokens: 0,
    });

    assert.equal(stats.totalAncestors, 3);
    assert.equal(stats.includedAncestors, 3);
    assert.deepEqual(stats.includedNodeIds, ['node_1', 'node_2', 'node_3']);
    assert.equal(messages.length, 7); // 3 user + 3 assistant + 1 current user
    assert.equal(messages[0].content, 'Question 1');
    assert.equal(messages[5].content, 'Answer 3');
    assert.equal(messages[6].content, 'Alternate path from step 3');

    // Confirm nodes 4..20 are completely excluded
    const serialized = JSON.stringify(messages);
    assert.equal(serialized.includes('Question 4'), false);
    assert.equal(serialized.includes('Answer 20'), false);
  });

  it('gives disconnected nodes a fresh start memory', () => {
    const n1 = makeChatNode('node_1', { prompt: 'Old ask', response: 'Old reply', y: 0 });
    const fresh = makeChatNode('node_2', { prompt: 'Fresh start ask', response: '', x: 500, y: 0 });

    const { messages, stats } = buildChatMessages({
      targetNode: fresh,
      nodes: [n1, fresh],
      edges: [],
    });

    assert.equal(stats.totalAncestors, 0);
    assert.deepEqual(messages, [{ role: 'user', content: 'Fresh start ask' }]);
  });

  it('merges multi-parent DAG branches in causal topological order without duplicating shared root', () => {
    const n1 = makeChatNode('node_1', { prompt: 'Compare Rust vs Go', response: 'Initial overview', x: 200, y: 0 });
    const n2a = makeChatNode('node_2', { prompt: 'List Pros', response: 'Pros list', x: 0, y: 300 });
    const n2b = makeChatNode('node_3', { prompt: 'List Cons', response: 'Cons list', x: 400, y: 300 });
    const n3 = makeChatNode('node_4', { prompt: 'Synthesize decision', response: '', x: 200, y: 600 });

    const nodes = [n1, n2a, n2b, n3];
    const edges = [
      { id: 'e1', source: 'node_1', target: 'node_2' },
      { id: 'e2', source: 'node_1', target: 'node_3' },
      { id: 'e3', source: 'node_2', target: 'node_4' },
      { id: 'e4', source: 'node_3', target: 'node_4' },
    ];

    const { messages, stats } = buildChatMessages({
      targetNode: n3,
      nodes,
      edges,
    });

    assert.equal(stats.isMerged, true);
    assert.equal(stats.directParentCount, 2);
    assert.deepEqual(stats.includedNodeIds, ['node_1', 'node_2', 'node_3']);
    // Shared root appears only once, followed by 2a, 2b, and current prompt
    assert.equal(messages[0].role, 'system');
    assert.match(messages[1].content, /Compare Rust vs Go/);
    assert.match(messages[3].content, /List Pros/);
    assert.match(messages[5].content, /List Cons/);
    assert.equal(messages[7].content, 'Synthesize decision');
  });

  it('detects direct and indirect cycles before connecting edges', () => {
    const edges = [
      { id: 'e1', source: 'node_1', target: 'node_2' },
      { id: 'e2', source: 'node_2', target: 'node_3' },
    ];

    assert.equal(wouldCreateCycle('node_1', 'node_1', edges), true);
    assert.equal(wouldCreateCycle('node_3', 'node_1', edges), true);
    assert.equal(wouldCreateCycle('node_3', 'node_2', edges), true);
    assert.equal(wouldCreateCycle('node_1', 'node_3', edges), false);
    assert.equal(wouldCreateCycle('node_2', 'node_4', edges), false);
  });

  it('trims oldest ancestors first when API memory token budget is tight', () => {
    const longText = 'x'.repeat(800); // ~200 tokens each
    const n1 = makeChatNode('node_1', { prompt: `Turn1 ${longText}`, response: `Reply1 ${longText}`, y: 0 });
    const n2 = makeChatNode('node_2', { prompt: `Turn2 ${longText}`, response: `Reply2 ${longText}`, y: 300 });
    const n3 = makeChatNode('node_3', { prompt: 'Latest follow-up', response: '', y: 600 });

    const { messages, stats } = buildChatMessages({
      targetNode: n3,
      nodes: [n1, n2, n3],
      edges: [
        { id: 'e1', source: 'node_1', target: 'node_2' },
        { id: 'e2', source: 'node_2', target: 'node_3' },
      ],
      maxContextTokens: 800,
      reserveOutputTokens: 250,
    });

    assert.equal(stats.truncated, true);
    assert.equal(stats.droppedAncestors, 1);
    assert.deepEqual(stats.includedNodeIds, ['node_2']);
    assert.equal(messages.some((m) => m.content.includes('Turn1')), false);
    assert.equal(messages.some((m) => m.content.includes('Turn2')), true);
  });

  it('returns downstream subtree in topological order for cascade regeneration', () => {
    const n1 = makeChatNode('node_1', { y: 0 });
    const n2 = makeChatNode('node_2', { x: 0, y: 300 });
    const n3 = makeChatNode('node_3', { x: 400, y: 300 });
    const n4 = makeChatNode('node_4', { x: 200, y: 600 });

    const downstream = getDownstreamTopological(
      'node_1',
      [n4, n3, n2, n1], // intentionally unsorted input
      [
        { id: 'e1', source: 'node_1', target: 'node_2' },
        { id: 'e2', source: 'node_1', target: 'node_3' },
        { id: 'e3', source: 'node_2', target: 'node_4' },
        { id: 'e4', source: 'node_3', target: 'node_4' },
      ]
    );

    const ids = downstream.map((n) => n.id);
    assert.equal(ids.indexOf('node_4') > ids.indexOf('node_2'), true);
    assert.equal(ids.indexOf('node_4') > ids.indexOf('node_3'), true);
  });

  it('generates collision-safe IDs and non-overlapping branch positions', () => {
    const nodes = [
      makeChatNode('node_1', { x: 100, y: 0 }),
      makeChatNode('node_2', { x: 100, y: 300 }),
      makeChatNode('15', { x: 500, y: 300 }),
    ];
    assert.equal(getNextNodeId(nodes), 'node_16');

    const pos = findNonOverlappingChildPosition(
      nodes[0],
      nodes,
      [{ id: 'e1', source: 'node_1', target: 'node_2' }]
    );
    // Must not land on node_2 (x=100, y=300)
    assert.equal(Math.abs(pos.x - 100) >= 340, true);
  });

  it('keeps strict user/assistant alternation when an intermediate node lacks a response and folds system nodes', () => {
    const sys = makeChatNode('node_1', { prompt: 'Be concise.', response: '', nodeKind: 'system', y: 0 });
    const n2 = makeChatNode('node_2', { prompt: 'Draft premise', response: '', y: 200 });
    const n3 = makeChatNode('node_3', { prompt: 'Final question', response: '', y: 400 });

    const { messages } = buildChatMessages({
      targetNode: n3,
      nodes: [sys, n2, n3],
      edges: [
        { id: 'e1', source: 'node_1', target: 'node_2' },
        { id: 'e2', source: 'node_2', target: 'node_3' },
      ],
    });

    assert.equal(messages.length, 2);
    assert.equal(messages[0].role, 'system');
    assert.equal(messages[0].content, 'Be concise.');
    assert.equal(messages[1].role, 'user');
    assert.match(messages[1].content, /Draft premise/);
    assert.match(messages[1].content, /Final question/);
  });
});
