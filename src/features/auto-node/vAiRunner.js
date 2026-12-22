/**
 * Bounded multi-step execution loop for v-Ai inside AutoNode.
 * Supports native OpenRouter tool calling plus seamless fallback to strict
 * fenced ```vnodes-cmd ... ``` JSON blocks for models without tool support.
 * Zero React dependencies so the loop is fully unit-testable.
 */

import {
  GRAPH_TOOL_DEFINITIONS,
  executeGraphCommand,
  serializeGraphOutline,
  parseFallbackCommandBlocks,
} from '../../utils/graphCommands.js';
import {
  DEFAULT_OPENROUTER_MODEL,
  streamChatCompletion,
  normalizeOpenRouterError,
  isToolUnsupportedError,
} from '../../services/openrouterClient.js';
import {
  MAX_TOOL_STEPS,
  buildVAiMessages,
  buildVAiSystemPrompt,
} from './vAiPrompt.js';

function isAbortError(err, signal) {
  return Boolean(
    signal?.aborted ||
      err?.name === 'AbortError' ||
      err?.name === 'RequestAbortedError' ||
      /aborted/i.test(String(err?.message || ''))
  );
}

function makeAbortError() {
  const err = new Error('Generation stopped by user.');
  err.name = 'AbortError';
  return err;
}

function canonicalizeValue(value) {
  if (Array.isArray(value)) return value.map(canonicalizeValue);
  if (value && typeof value === 'object') {
    return Object.keys(value)
      .sort()
      .reduce((acc, k) => {
        acc[k] = canonicalizeValue(value[k]);
        return acc;
      }, {});
  }
  return value;
}

function stableArgsKey(tool, args) {
  try {
    return `${tool}:${JSON.stringify(canonicalizeValue(args))}`;
  } catch {
    return `${tool}:${String(args)}`;
  }
}

function buildCompactToolPayload(execResult) {
  if (!execResult.ok) {
    return {
      ok: false,
      tool: execResult.tool,
      error: execResult.error,
    };
  }
  if (execResult.tool === 'get_graph_outline') {
    return {
      ok: true,
      outline: execResult.data?.outline || '',
      truncated: Boolean(execResult.data?.truncated),
    };
  }
  if (execResult.tool === 'read_node') {
    return {
      ok: true,
      node: execResult.data,
    };
  }
  return {
    ok: true,
    summary: execResult.summary,
    ...(execResult.data ? { data: execResult.data } : {}),
  };
}

function summarizeActions(actions) {
  const succeeded = actions.filter((a) => a.ok && a.mutated);
  const failed = actions.filter((a) => !a.ok);
  const parts = [];
  if (succeeded.length > 0) {
    parts.push(`Applied ${succeeded.length} graph change${succeeded.length === 1 ? '' : 's'}.`);
  }
  if (failed.length > 0) {
    parts.push(`${failed.length} action${failed.length === 1 ? '' : 's'} rejected: ${failed[0].error || failed[0].summary}`);
  }
  return parts.join(' ') || 'Done.';
}

/**
 * Convert a conversation containing native tool/toolCalls entries into
 * plain user/assistant messages so fallback models never reject role='tool'.
 */
function flattenMessagesForFallback(messages, graphOutline) {
  const flattened = [
    {
      role: 'system',
      content: buildVAiSystemPrompt({ graphOutline, useFallbackProtocol: true }),
    },
  ];
  const pendingToolResults = [];

  const flushToolResults = () => {
    if (pendingToolResults.length === 0) return;
    flattened.push({
      role: 'user',
      content: `[TOOL_RESULTS]\n${pendingToolResults.join('\n')}`,
    });
    pendingToolResults.length = 0;
  };

  for (let i = 1; i < messages.length; i += 1) {
    const msg = messages[i];
    if (msg.role === 'tool') {
      pendingToolResults.push(String(msg.content || ''));
      continue;
    }
    flushToolResults();
    if (msg.role === 'assistant') {
      const content = typeof msg.content === 'string' && msg.content.trim()
        ? msg.content.trim()
        : Array.isArray(msg.toolCalls) && msg.toolCalls.length > 0
          ? `Requested actions: ${msg.toolCalls.map((t) => t.function?.name).filter(Boolean).join(', ')}`
          : '';
      if (content) flattened.push({ role: 'assistant', content });
    } else if (msg.role === 'user') {
      flattened.push({ role: 'user', content: String(msg.content || '') });
    }
  }
  flushToolResults();
  return flattened;
}

/**
 * Execute a complete bounded v-Ai turn against the current graph state.
 * Never mutates input nodes/edges directly; emits incremental updates via onGraphUpdate.
 */
export async function runVAiTurn({
  apiKey,
  model = DEFAULT_OPENROUTER_MODEL,
  history = [],
  userMessage = '',
  nodes = [],
  edges = [],
  sessionId,
  maxSteps = MAX_TOOL_STEPS,
  reasoningEffort = 'low',
  preferFallback = false,
  signal,
  streamCompletion = streamChatCompletion,
  onProgress,
  onGraphUpdate,
  onFallbackActivated,
}) {
  const safeMaxSteps = Math.max(1, Math.min(12, Math.floor(Number(maxSteps) || MAX_TOOL_STEPS)));
  let workingNodes = Array.isArray(nodes) ? nodes : [];
  let workingEdges = Array.isArray(edges) ? edges : [];
  let useFallback = Boolean(preferFallback);
  let activeReasoningEffort = reasoningEffort || null;
  let didMutate = false;
  let stepsRun = 0;
  let combinedReasoning = '';
  let finalReply = '';
  const actions = [];
  const failedCounts = new Map();
  let usageAcc = {
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    reasoningTokens: 0,
    cost: null,
  };
  let hasUsage = false;

  const mergeUsage = (u) => {
    if (!u) return;
    hasUsage = true;
    usageAcc = {
      promptTokens: usageAcc.promptTokens + (u.promptTokens ?? 0),
      completionTokens: usageAcc.completionTokens + (u.completionTokens ?? 0),
      totalTokens: usageAcc.totalTokens + (u.totalTokens ?? 0),
      reasoningTokens: usageAcc.reasoningTokens + (u.reasoningTokens ?? 0),
      cost:
        u.cost !== null && u.cost !== undefined
          ? (usageAcc.cost ?? 0) + Number(u.cost)
          : usageAcc.cost,
    };
  };

  const makeAction = ({ tool, ok, summary, error = null, mutated = false }) => {
    const entry = {
      id: `act_${Date.now()}_${actions.length + 1}`,
      tool,
      ok,
      summary,
      error,
      mutated,
    };
    actions.push(entry);
    return entry;
  };

  const executeSingleCommand = (toolName, parsedArgs) => {
    const fingerprint = stableArgsKey(toolName, parsedArgs);
    const priorFails = failedCounts.get(fingerprint) || 0;
    if (priorFails >= 1) {
      const msg = `Stopped retrying identical failing call "${toolName}".`;
      const action = makeAction({
        tool: toolName,
        ok: false,
        summary: msg,
        error: msg,
        mutated: false,
      });
      return {
        exec: { ok: false, tool: toolName, summary: msg, error: msg, mutated: false, data: null },
        action,
        circuitTripped: true,
      };
    }

    const exec = executeGraphCommand(toolName, parsedArgs, {
      nodes: workingNodes,
      edges: workingEdges,
    });

    if (!exec.ok) {
      failedCounts.set(fingerprint, priorFails + 1);
    }
    if (exec.mutated) {
      workingNodes = exec.nextNodes;
      workingEdges = exec.nextEdges;
      didMutate = true;
    }

    const action = makeAction({
      tool: exec.tool,
      ok: exec.ok,
      summary: exec.summary,
      error: exec.error,
      mutated: exec.mutated,
    });

    if (exec.mutated) {
      onGraphUpdate?.(workingNodes, workingEdges, action);
    }

    return { exec, action, circuitTripped: false };
  };

  const initialOutline = serializeGraphOutline(workingNodes, workingEdges).outline;
  let conversation = buildVAiMessages({
    history,
    userMessage,
    graphOutline: initialOutline,
    useFallbackProtocol: useFallback,
  });

  try {
    for (let step = 1; step <= safeMaxSteps; step += 1) {
      if (signal?.aborted) throw makeAbortError();
      stepsRun = step;

      onProgress?.({
        phase: 'thinking',
        step,
        maxSteps: safeMaxSteps,
        partialReply: '',
        partialReasoning: combinedReasoning,
        actions: [...actions],
        usedFallback: useFallback,
      });

      const callModel = () =>
        streamCompletion({
          apiKey,
          model,
          messages: conversation,
          sessionId,
          signal,
          ...(activeReasoningEffort ? { reasoning: { effort: activeReasoningEffort } } : {}),
          ...(useFallback
            ? {}
            : {
                tools: GRAPH_TOOL_DEFINITIONS,
                toolChoice: 'auto',
                parallelToolCalls: true,
              }),
          onDelta: ({ content, reasoning, toolCallCount }) => {
            onProgress?.({
              phase: toolCallCount > 0 ? 'calling' : 'streaming',
              step,
              maxSteps: safeMaxSteps,
              partialReply: content,
              partialReasoning: [combinedReasoning, reasoning].filter(Boolean).join('\n'),
              actions: [...actions],
              usedFallback: useFallback,
            });
          },
        });

      let response;
      try {
        response = await callModel();
      } catch (err) {
        if (isAbortError(err, signal)) throw err;
        const msg = String(err?.data_?.error?.message || err?.body?.error?.message || err?.message || '');
        if (activeReasoningEffort && /reasoning|effort/i.test(msg) && (err?.statusCode === 400 || err?.status === 400)) {
          activeReasoningEffort = null;
          response = await callModel();
        } else if (!useFallback && isToolUnsupportedError(err)) {
          useFallback = true;
          onFallbackActivated?.(model);
          const freshOutline = serializeGraphOutline(workingNodes, workingEdges).outline;
          conversation = flattenMessagesForFallback(conversation, freshOutline);
          response = await callModel();
        } else {
          throw err;
        }
      }

      if (signal?.aborted) throw makeAbortError();

      if (response?.reasoning) {
        combinedReasoning = combinedReasoning
          ? `${combinedReasoning}\n${response.reasoning}`
          : response.reasoning;
      }
      mergeUsage(response?.usage);

      const nativeCalls = Array.isArray(response?.toolCalls) ? response.toolCalls : [];

      if (nativeCalls.length > 0) {
        conversation.push({
          role: 'assistant',
          content: response.content || null,
          toolCalls: nativeCalls,
          ...(Array.isArray(response.reasoningDetails) && response.reasoningDetails.length > 0
            ? { reasoningDetails: response.reasoningDetails }
            : {}),
        });

        let trippedCount = 0;
        for (const tc of nativeCalls) {
          if (signal?.aborted) throw makeAbortError();
          const toolName = tc?.function?.name || '';
          let parsedArgs;
          try {
            parsedArgs = tc?.function?.arguments ? JSON.parse(tc.function.arguments) : {};
          } catch (parseErr) {
            const errMsg = `Malformed JSON arguments for ${toolName}: ${parseErr.message}`;
            makeAction({
              tool: toolName || 'unknown',
              ok: false,
              summary: errMsg,
              error: errMsg,
              mutated: false,
            });
            conversation.push({
              role: 'tool',
              toolCallId: tc.id,
              content: JSON.stringify({ ok: false, error: errMsg }),
            });
            continue;
          }

          onProgress?.({
            phase: 'executing',
            step,
            maxSteps: safeMaxSteps,
            partialReply: '',
            partialReasoning: combinedReasoning,
            actions: [...actions],
            usedFallback: useFallback,
          });

          const { exec, circuitTripped } = executeSingleCommand(toolName, parsedArgs);
          if (circuitTripped) trippedCount += 1;

          conversation.push({
            role: 'tool',
            toolCallId: tc.id,
            content: JSON.stringify(buildCompactToolPayload(exec)),
          });
        }

        onProgress?.({
          phase: 'thinking',
          step,
          maxSteps: safeMaxSteps,
          partialReply: '',
          partialReasoning: combinedReasoning,
          actions: [...actions],
          usedFallback: useFallback,
        });

        if (trippedCount === nativeCalls.length) {
          finalReply = summarizeActions(actions);
          break;
        }
        continue;
      }

      // Check inline ```vnodes-cmd ... ``` fallback block in plain text output
      const parsedBlock = parseFallbackCommandBlocks(response?.content || '');
      if (parsedBlock.hadBlock) {
        if (!useFallback) {
          useFallback = true;
          onFallbackActivated?.(model);
          const freshOutline = serializeGraphOutline(workingNodes, workingEdges).outline;
          conversation = flattenMessagesForFallback(conversation, freshOutline);
        }
        const resultLines = [];
        let trippedCount = 0;

        for (const errText of parsedBlock.errors) {
          makeAction({
            tool: 'parse_command',
            ok: false,
            summary: errText,
            error: errText,
            mutated: false,
          });
          resultLines.push(`ERROR: ${errText}`);
        }

        for (const cmd of parsedBlock.commands) {
          if (signal?.aborted) throw makeAbortError();
          onProgress?.({
            phase: 'executing',
            step,
            maxSteps: safeMaxSteps,
            partialReply: parsedBlock.cleanedText,
            partialReasoning: combinedReasoning,
            actions: [...actions],
            usedFallback: true,
          });

          const { exec, circuitTripped } = executeSingleCommand(cmd.tool, cmd.args);
          if (circuitTripped) trippedCount += 1;
          resultLines.push(JSON.stringify(buildCompactToolPayload(exec)));
        }

        const allTripped =
          parsedBlock.commands.length > 0 && trippedCount === parsedBlock.commands.length;

        if (allTripped || step >= safeMaxSteps) {
          finalReply = parsedBlock.cleanedText || summarizeActions(actions);
          break;
        }

        conversation.push({ role: 'assistant', content: response.content || '' });
        conversation.push({
          role: 'user',
          content: `[TOOL_RESULTS]\n${resultLines.join('\n')}\n\nContinue with another vnodes-cmd block only if more edits are needed; otherwise write a concise plain-text summary for the user with no vnodes-cmd block.`,
        });
        continue;
      }

      // Terminal plain-text answer
      finalReply = String(response?.content || '').trim() || summarizeActions(actions);
      break;
    }

    if (!finalReply) {
      finalReply = `Reached the ${safeMaxSteps}-step limit. ${summarizeActions(actions)}`;
    }

    return {
      reply: finalReply,
      reasoning: combinedReasoning,
      actions,
      nextNodes: workingNodes,
      nextEdges: workingEdges,
      didMutate,
      usedFallback: useFallback,
      steps: stepsRun,
      usage: hasUsage ? usageAcc : null,
      aborted: false,
      error: null,
    };
  } catch (err) {
    const aborted = isAbortError(err, signal);
    return {
      reply: aborted
        ? actions.length > 0
          ? `Stopped by user after ${actions.filter((a) => a.ok && a.mutated).length} applied change(s).`
          : 'Stopped by user.'
        : finalReply,
      reasoning: combinedReasoning,
      actions,
      nextNodes: workingNodes,
      nextEdges: workingEdges,
      didMutate,
      usedFallback: useFallback,
      steps: stepsRun,
      usage: hasUsage ? usageAcc : null,
      aborted,
      error: aborted ? null : normalizeOpenRouterError(err),
    };
  }
}
