import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  VAI_MEMORY_STORAGE_KEY,
  buildVAiSystemPrompt,
  buildVAiMessages,
  trimVAiMemory,
  loadVAiMemory,
  saveVAiMemory,
  clearVAiMemory,
} from '../src/features/auto-node/vAiPrompt.js';
import { runVAiTurn } from '../src/features/auto-node/vAiRunner.js';

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
}

describe('vAiPrompt and vAiRunner', () => {
  beforeEach(() => {
    globalThis.window = {
      localStorage: createMemoryStorage(),
      sessionStorage: createMemoryStorage(),
    };
  });

  it('enforces v-Ai identity and keeps memory separate and bounded', () => {
    const sys = buildVAiSystemPrompt({ graphOutline: '# Graph: 1 nodes, 0 edges\nnode_1 "Root"' });
    assert.match(sys, /You are v-Ai/);
    assert.match(sys, /never name OpenRouter/i);
    assert.match(sys, /node_1 "Root"/);

    const longHistory = Array.from({ length: 40 }, (_, i) => ({
      id: `m_${i}`,
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `msg ${i} ${'x'.repeat(200)}`,
    }));
    const saved = saveVAiMemory(longHistory);
    assert.ok(saved.length <= 30);
    assert.equal(saved[0].role, 'user');
    assert.ok(globalThis.window.localStorage.getItem(VAI_MEMORY_STORAGE_KEY));
    assert.equal(loadVAiMemory().length, saved.length);

    clearVAiMemory();
    assert.deepEqual(loadVAiMemory(), []);
    assert.equal(trimVAiMemory([{ role: 'assistant', content: 'orphan' }, { role: 'user', content: 'hi' }])[0].role, 'user');

    const msgs = buildVAiMessages({
      history: [
        { role: 'user', content: 'Build node 2' },
        { role: 'assistant', content: 'Built.', actions: [{ ok: true, mutated: true, summary: 'Created node_2' }] },
      ],
      userMessage: 'Add another',
      graphOutline: '# Graph: 2 nodes, 1 edges',
    });
    assert.equal(msgs[0].role, 'system');
    assert.equal(msgs[1].content, 'Build node 2');
    assert.match(msgs[2].content, /Created node_2/);
    assert.equal(msgs[3].content, 'Add another');

    const orphanMsgs = buildVAiMessages({
      history: [{ role: 'assistant', content: 'Orphan.' }],
      userMessage: 'Hello',
    });
    assert.equal(orphanMsgs.length, 2);
    assert.equal(orphanMsgs[1].role, 'user');
  });

  it('runs a multi-step native tool-calling loop and preserves toolCallId + reasoningDetails', async () => {
    const calls = [];
    const mockStream = async (req) => {
      calls.push(req);
      if (calls.length === 1) {
        return {
          content: '',
          reasoning: 'Plan root then child.',
          reasoningDetails: [{ type: 'reasoning.text', text: 'Plan root then child.' }],
          toolCalls: [
            {
              id: 'tc_1',
              type: 'function',
              function: { name: 'create_node', arguments: JSON.stringify({ title: 'Root' }) },
            },
          ],
          usage: { promptTokens: 50, completionTokens: 20, totalTokens: 70, reasoningTokens: 5, cost: 0 },
        };
      }
      if (calls.length === 2) {
        const toolMsg = req.messages.find((m) => m.role === 'tool');
        assert.equal(toolMsg.toolCallId, 'tc_1');
        assert.ok(req.messages.some((m) => m.role === 'assistant' && m.reasoningDetails?.length === 1));
        return {
          content: '',
          reasoning: '',
          reasoningDetails: [],
          toolCalls: [
            {
              id: 'tc_2',
              type: 'function',
              function: { name: 'create_node', arguments: JSON.stringify({ title: 'Child', parentId: 'node_1' }) },
            },
          ],
          usage: { promptTokens: 60, completionTokens: 20, totalTokens: 80, reasoningTokens: 0, cost: 0 },
        };
      }
      return {
        content: 'Created Root and linked Child below it.',
        reasoning: '',
        reasoningDetails: [],
        toolCalls: [],
        usage: { promptTokens: 70, completionTokens: 12, totalTokens: 82, reasoningTokens: 0, cost: 0 },
      };
    };

    const updates = [];
    const result = await runVAiTurn({
      apiKey: 'sk-test',
      model: 'mock/model',
      userMessage: 'Create Root with Child',
      nodes: [],
      edges: [],
      streamCompletion: mockStream,
      onGraphUpdate: (n, e, action) => updates.push({ nodeCount: n.length, edgeCount: e.length, action }),
    });

    assert.equal(result.error, null);
    assert.equal(result.aborted, false);
    assert.equal(result.didMutate, true);
    assert.equal(result.usedFallback, false);
    assert.equal(result.nextNodes.length, 2);
    assert.equal(result.nextEdges.length, 1);
    assert.equal(updates.length, 2);
    assert.equal(result.steps, 3);
    assert.equal(result.usage.totalTokens, 232);
    assert.match(result.reply, /Created Root/);
  });

  it('automatically falls back to vnodes-cmd blocks when a model rejects native tools', async () => {
    let callIdx = 0;
    let fallbackNotified = false;
    const mockStream = async (req) => {
      callIdx += 1;
      if (callIdx === 1) {
        assert.ok(Array.isArray(req.tools) && req.tools.length > 0);
        const err = new Error('No endpoints found that support tool use');
        err.statusCode = 404;
        throw err;
      }
      assert.equal(req.tools, undefined);
      if (callIdx === 2) {
        return {
          content: '```vnodes-cmd\n[{"tool":"create_node","args":{"title":"Fallback Node"}}]\n```',
          reasoning: '',
          toolCalls: [],
          usage: null,
        };
      }
      return {
        content: 'Added Fallback Node.',
        reasoning: '',
        toolCalls: [],
        usage: null,
      };
    };

    const result = await runVAiTurn({
      apiKey: 'sk-test',
      model: 'free/no-tools:free',
      userMessage: 'Add a node',
      nodes: [],
      edges: [],
      streamCompletion: mockStream,
      onFallbackActivated: () => {
        fallbackNotified = true;
      },
    });

    assert.equal(fallbackNotified, true);
    assert.equal(result.usedFallback, true);
    assert.equal(result.error, null);
    assert.equal(result.nextNodes.length, 1);
    assert.equal(result.nextNodes[0].data.windowLabel, 'Fallback Node');
    assert.equal(result.reply, 'Added Fallback Node.');
  });

  it('stops on maxSteps and trips circuit breaker on repeated identical failures', async () => {
    let count = 0;
    const mockStream = async () => {
      count += 1;
      return {
        content: '',
        reasoning: '',
        toolCalls: [
          {
            id: `bad_${count}`,
            type: 'function',
            function: { name: 'connect_nodes', arguments: JSON.stringify({ sourceId: 'missing', targetId: 'node_1' }) },
          },
        ],
        usage: null,
      };
    };

    const result = await runVAiTurn({
      apiKey: 'sk-test',
      model: 'mock/loop',
      userMessage: 'Connect missing',
      nodes: [{ id: 'node_1', type: 'custom', position: { x: 0, y: 0 }, data: { windowLabel: 'A', label: '' } }],
      edges: [],
      maxSteps: 6,
      streamCompletion: mockStream,
    });

    assert.equal(result.didMutate, false);
    assert.equal(result.steps, 2); // 1 failure + 1 circuit breaker trip
    assert.ok(result.actions.some((a) => /Stopped retrying/.test(a.summary)));
  });

  it('respects AbortSignal mid-turn and preserves partial mutations cleanly', async () => {
    const controller = new AbortController();
    let step = 0;
    const mockStream = async () => {
      step += 1;
      if (step === 1) {
        return {
          content: '',
          reasoning: '',
          toolCalls: [
            {
              id: 'tc_1',
              type: 'function',
              function: { name: 'create_node', arguments: JSON.stringify({ title: 'Kept' }) },
            },
          ],
          usage: null,
        };
      }
      controller.abort();
      const err = new Error('aborted');
      err.name = 'AbortError';
      throw err;
    };

    const result = await runVAiTurn({
      apiKey: 'sk-test',
      model: 'mock/abort',
      userMessage: 'Build stuff',
      nodes: [],
      edges: [],
      signal: controller.signal,
      streamCompletion: mockStream,
    });

    assert.equal(result.aborted, true);
    assert.equal(result.error, null);
    assert.equal(result.didMutate, true);
    assert.equal(result.nextNodes.length, 1);
    assert.equal(result.nextNodes[0].data.windowLabel, 'Kept');
  });

  it('flattens history and notifies fallback when inline vnodes-cmd appears after native tool call', async () => {
    let callIdx = 0;
    let fallbackNotified = false;
    const mockStream = async (req) => {
      callIdx += 1;
      if (callIdx === 1) {
        return {
          content: '',
          reasoning: '',
          toolCalls: [
            {
              id: 'tc_init',
              type: 'function',
              function: { name: 'create_node', arguments: JSON.stringify({ title: 'First' }) },
            },
          ],
          usage: null,
        };
      }
      if (callIdx === 2) {
        return {
          content: '```vnodes-cmd\n[{"tool":"create_node","args":{"title":"Second","parentId":"node_1"}}]\n```',
          reasoning: '',
          toolCalls: [],
          usage: null,
        };
      }
      assert.equal(req.tools, undefined);
      assert.ok(req.messages.every((m) => m.role !== 'tool'));
      assert.match(req.messages[0].content, /Fallback Command Format/);
      return {
        content: 'Created First and Second.',
        reasoning: '',
        toolCalls: [],
        usage: null,
      };
    };

    const result = await runVAiTurn({
      apiKey: 'sk-test',
      model: 'openrouter/free',
      userMessage: 'Build two nodes',
      nodes: [],
      edges: [],
      streamCompletion: mockStream,
      onFallbackActivated: () => {
        fallbackNotified = true;
      },
    });

    assert.equal(fallbackNotified, true);
    assert.equal(result.usedFallback, true);
    assert.equal(result.nextNodes.length, 2);
    assert.equal(result.nextEdges.length, 1);
  });

  it('passes reasoning effort and retries cleanly if provider rejects reasoning param', async () => {
    const seen = [];
    const mockStream = async (req) => {
      seen.push(req.reasoning);
      if (seen.length === 1) {
        const err = new Error('Unknown parameter: reasoning');
        err.statusCode = 400;
        throw err;
      }
      return { content: 'Ready.', reasoning: '', toolCalls: [], usage: null };
    };

    const result = await runVAiTurn({
      apiKey: 'sk-test',
      model: 'mock/no-reasoning',
      userMessage: 'Hi',
      nodes: [],
      edges: [],
      reasoningEffort: 'low',
      streamCompletion: mockStream,
    });

    assert.deepEqual(seen, [{ effort: 'low' }, undefined]);
    assert.equal(result.error, null);
    assert.equal(result.reply, 'Ready.');
  });
});
