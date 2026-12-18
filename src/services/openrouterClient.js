/**
 * Browser-safe OpenRouter streaming client built on @openrouter/sdk.
 * Handles chunk streaming, reasoning delta extraction, reasoningTokens usage,
 * AbortController cancellation, and normalized error messages.
 */

import { OpenRouter } from '@openrouter/sdk';

export const DEFAULT_OPENROUTER_MODEL = 'liquid/lfm-3-1.7b:free';

export const OPENROUTER_PRESET_MODELS = [
  {
    id: 'liquid/lfm-3-1.7b:free',
    label: 'Liquid LFM 3 1.7B (Free)',
    hint: 'Fast free model with reasoning tokens',
  },
  {
    id: 'openrouter/free',
    label: 'OpenRouter Free Router',
    hint: 'Auto-routes across available free models',
  },
  {
    id: 'deepseek/deepseek-r1-0528:free',
    label: 'DeepSeek R1 (Free)',
    hint: 'Deep step-by-step reasoning',
  },
  {
    id: 'google/gemma-3-27b-it:free',
    label: 'Gemma 3 27B (Free)',
    hint: 'Balanced instruction & coding',
  },
  {
    id: 'openai/gpt-4o-mini',
    label: 'GPT-4o mini',
    hint: 'Low-cost fast general model',
  },
  {
    id: 'anthropic/claude-sonnet-4',
    label: 'Claude Sonnet 4',
    hint: 'High-accuracy synthesis & code',
  },
];

/**
 * Extract readable reasoning text from a streaming choice delta.
 * @param {Object} delta
 * @returns {string}
 */
export function extractReasoningDelta(delta) {
  if (!delta) return '';
  if (typeof delta.reasoning === 'string' && delta.reasoning.length > 0) {
    return delta.reasoning;
  }
  if (Array.isArray(delta.reasoningDetails)) {
    return delta.reasoningDetails
      .map((item) => {
        if (!item || typeof item !== 'object') return '';
        if (typeof item.text === 'string') return item.text;
        if (typeof item.summary === 'string') return item.summary;
        return '';
      })
      .filter(Boolean)
      .join('');
  }
  return '';
}

/**
 * Map SDK / HTTP / stream errors into concise user-facing explanations.
 * @param {unknown} err
 * @returns {string}
 */
export function normalizeOpenRouterError(err) {
  if (!err) return 'Request failed with an unknown error.';

  const statusCode = err.statusCode ?? err.status ?? err.code;
  const rawMessage =
    err.data_?.error?.message ||
    err.body?.error?.message ||
    err.message ||
    String(err);

  if (
    err.name === 'AbortError' ||
    err.name === 'RequestAbortedError' ||
    /aborted/i.test(rawMessage)
  ) {
    return 'Generation stopped by user.';
  }

  if (statusCode === 401 || /unauthorized|invalid.*key|no auth credentials/i.test(rawMessage)) {
    return 'Invalid or expired OpenRouter API key. Update your session key and retry.';
  }
  if (statusCode === 402 || /insufficient credits|payment required/i.test(rawMessage)) {
    return 'OpenRouter credits exhausted for this key or model. Try a :free model or add credits.';
  }
  if (statusCode === 429 || /rate limit|too many requests/i.test(rawMessage)) {
    return 'OpenRouter rate limit reached. Wait a few seconds or switch models.';
  }
  if (statusCode === 404 || /no endpoints found|model.*not found/i.test(rawMessage)) {
    return `Selected model is unavailable on OpenRouter (${rawMessage}).`;
  }

  return rawMessage;
}

/**
 * Stream a chat completion from OpenRouter.
 *
 * @param {Object} params
 * @param {string} params.apiKey
 * @param {string} [params.model]
 * @param {Array<{role: string, content: string}>} params.messages
 * @param {string} [params.sessionId]
 * @param {number} [params.maxCompletionTokens]
 * @param {number} [params.temperature]
 * @param {AbortSignal} [params.signal]
 * @param {(update: {
 *   content: string,
 *   reasoning: string,
 *   contentDelta: string,
 *   reasoningDelta: string,
 *   usage: Object | null
 * }) => void} [params.onDelta]
 * @returns {Promise<{
 *   content: string,
 *   reasoning: string,
 *   model: string,
 *   usage: {
 *     promptTokens: number,
 *     completionTokens: number,
 *     totalTokens: number,
 *     reasoningTokens: number,
 *     cost: number | null
 *   } | null
 * }>}
 */
export async function streamChatCompletion({
  apiKey,
  model = DEFAULT_OPENROUTER_MODEL,
  messages,
  sessionId,
  maxCompletionTokens,
  temperature,
  signal,
  onDelta,
}) {
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey) {
    throw new Error('OpenRouter API key is required for this session.');
  }
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new Error('Cannot send an empty prompt.');
  }

  const openrouter = new OpenRouter({
    apiKey: cleanKey,
    appTitle: 'vNodes',
    httpReferer:
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : undefined,
  });

  const chatRequest = {
    model: model || DEFAULT_OPENROUTER_MODEL,
    messages,
    stream: true,
    ...(sessionId ? { sessionId } : {}),
    ...(maxCompletionTokens ? { maxCompletionTokens } : {}),
    ...(temperature !== undefined && temperature !== null ? { temperature } : {}),
  };

  let content = '';
  let reasoning = '';
  let resolvedModel = chatRequest.model;
  let usage = null;

  const stream = await openrouter.chat.send(
    { chatRequest },
    signal ? { signal } : undefined
  );

  try {
    for await (const chunk of stream) {
      if (signal?.aborted) {
        await stream.cancel?.('aborted');
        const abortErr = new Error('Request aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      }

      if (chunk?.error) {
        const chunkErr = new Error(chunk.error.message || 'Upstream provider stream error');
        chunkErr.code = chunk.error.code;
        throw chunkErr;
      }

      if (chunk?.model) {
        resolvedModel = chunk.model;
      }

      const delta = chunk?.choices?.[0]?.delta;
      const contentDelta = typeof delta?.content === 'string' ? delta.content : '';
      const reasoningDelta = extractReasoningDelta(delta);
      const refusalDelta = typeof delta?.refusal === 'string' ? delta.refusal : '';

      if (contentDelta) content += contentDelta;
      if (refusalDelta && !contentDelta) content += refusalDelta;
      if (reasoningDelta) reasoning += reasoningDelta;

      if (chunk?.usage) {
        usage = {
          promptTokens: chunk.usage.promptTokens ?? 0,
          completionTokens: chunk.usage.completionTokens ?? 0,
          totalTokens: chunk.usage.totalTokens ?? 0,
          reasoningTokens:
            chunk.usage.completionTokensDetails?.reasoningTokens ?? 0,
          cost: chunk.usage.cost ?? null,
        };
      }

      if (contentDelta || reasoningDelta || refusalDelta || chunk?.usage) {
        onDelta?.({
          content,
          reasoning,
          contentDelta: contentDelta || refusalDelta,
          reasoningDelta,
          usage,
        });
      }
    }
  } catch (err) {
    if (signal?.aborted && err?.name !== 'AbortError' && err?.name !== 'RequestAbortedError') {
      const abortErr = new Error('Request aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    throw err;
  }

  return {
    content,
    reasoning,
    model: resolvedModel,
    usage,
  };
}
