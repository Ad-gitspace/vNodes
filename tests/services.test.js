import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  getStoredApiKey,
  saveApiKey,
  clearApiKey,
  maskApiKey,
} from '../src/services/apiKeyStore.js';
import {
  extractReasoningDelta,
  normalizeOpenRouterError,
  accumulateStreamToolCalls,
  finalizeStreamToolCalls,
  isToolUnsupportedError,
} from '../src/services/openrouterClient.js';

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
}

describe('apiKeyStore and openrouterClient helpers', () => {
  beforeEach(() => {
    globalThis.window = {
      sessionStorage: createMemoryStorage(),
      localStorage: createMemoryStorage(),
    };
  });

  it('stores key in sessionStorage by default and clears localStorage', () => {
    saveApiKey('sk-or-v1-secret-123456', { rememberInBrowser: false });
    assert.deepEqual(getStoredApiKey(), {
      apiKey: 'sk-or-v1-secret-123456',
      storageMode: 'session',
    });
    assert.equal(globalThis.window.localStorage.getItem('vnodes.openrouter.apiKey.local'), null);
  });

  it('persists key in localStorage when rememberInBrowser is enabled', () => {
    saveApiKey('sk-or-v1-remember-9999', { rememberInBrowser: true });
    assert.deepEqual(getStoredApiKey(), {
      apiKey: 'sk-or-v1-remember-9999',
      storageMode: 'local',
    });
    clearApiKey();
    assert.deepEqual(getStoredApiKey(), { apiKey: '', storageMode: 'none' });
  });

  it('masks API keys safely for UI badges', () => {
    assert.equal(maskApiKey('sk-or-v1-1234567890abcd'), 'sk-or-v1...abcd');
    assert.equal(maskApiKey(''), '');
  });

  it('extracts reasoning deltas from both string and reasoningDetails arrays', () => {
    assert.equal(extractReasoningDelta({ reasoning: 'step 1 ' }), 'step 1 ');
    assert.equal(
      extractReasoningDelta({
        reasoningDetails: [{ type: 'reasoning.text', text: 'thought A' }],
      }),
      'thought A'
    );
  });

  it('normalizes OpenRouter HTTP errors and user aborts cleanly', () => {
    const abortErr = new Error('aborted');
    abortErr.name = 'AbortError';
    assert.equal(normalizeOpenRouterError(abortErr), 'Generation stopped by user.');

    const authErr = new Error('Unauthorized');
    authErr.statusCode = 401;
    assert.match(normalizeOpenRouterError(authErr), /Invalid or expired OpenRouter API key/);
  });

  it('accumulates streamed tool-call fragments and detects tool-unsupported errors', () => {
    const map = new Map();
    accumulateStreamToolCalls(map, [
      { index: 0, id: 'tc_a', type: 'function', function: { name: 'create_node', arguments: '{"tit' } },
    ]);
    accumulateStreamToolCalls(map, [
      { index: 0, function: { arguments: 'le":"Hello"}' } },
      { index: 1, id: '', type: 'function', function: { name: 'auto_layout', arguments: '' } },
    ]);

    const calls = finalizeStreamToolCalls(map);
    assert.deepEqual(calls, [
      { id: 'tc_a', type: 'function', function: { name: 'create_node', arguments: '{"title":"Hello"}' } },
      { id: 'call_2', type: 'function', function: { name: 'auto_layout', arguments: '{}' } },
    ]);

    const noToolErr = new Error('No endpoints found that support tool use');
    noToolErr.statusCode = 404;
    assert.equal(isToolUnsupportedError(noToolErr), true);

    const unrelated404 = new Error('Model not found');
    unrelated404.statusCode = 404;
    assert.equal(isToolUnsupportedError(unrelated404), false);
  });
});
