/**
 * Versioned v-Ai persona, command skill prompt, fallback grammar, and
 * separate localStorage memory store for AutoNode.
 * Zero React dependencies; never stores or touches API keys.
 */

export const VAI_PROMPT_VERSION = '1.3.0';
export const VAI_MEMORY_STORAGE_KEY = 'vnodes.autoNode.memory.v1';
export const MAX_TOOL_STEPS = 8;
export const MAX_MEMORY_MESSAGES = 30;
export const MAX_MEMORY_CHARS = 18000;

const FALLBACK_GRAMMAR = `
Fallback syntax (emit only if native tools unavailable):
\`\`\`vnodes-cmd
[{"tool":"create_node","args":{"title":"Summary","parentIds":["node_2","node_3"],"styleConfig":{"color":"blue"}}}]
\`\`\`
Tools: get_graph_outline, read_node{nodeId}, create_node{title,content?,parentIds?,childIds?,styleConfig?}, insert_between{sourceId,targetId,title,content?}, update_node{nodeId,title?,content?,styleConfig?}, delete_node{nodeId,cascade?}, move_node{nodeId,x?,y?,dx?,dy?,relativeToId?,side?}, connect_nodes{sourceId,targetId}, disconnect_nodes{sourceId,targetId}, auto_layout{direction?}, generate_tree{layers,branchingFactor?,rootId?,rootTitle?,titlePattern?,contentPattern?,styleConfig?,perLayerColors?,direction?,seed?}, expand_layer{target?:"leaves"|nodeIds[],countPerNode?,titlePattern?,contentPattern?,styleConfig?,seed?}, bulk_style_or_update{filter:{ids?,layer?,role?:"root"|"leaf",titlePrefix?},titlePattern?,contentPattern?,styleConfig?,seed?}, duplicate_subtree{nodeId,count?,offsetX?,offsetY?,titleSuffix?}.
After [TOOL_RESULTS], reply briefly in plain text without vnodes-cmd unless more edits are needed.
`.trim();

/**
 * Build the versioned, token-lean system prompt for v-Ai.
 */
export function buildVAiSystemPrompt({
  graphOutline = '',
  useFallbackProtocol = false,
} = {}) {
  const sections = [
    `You are v-Ai (v${VAI_PROMPT_VERSION}), vNodes' built-in graph assistant. Always identify strictly as v-Ai; never name OpenRouter, any API provider, or any model slug.`,
    [
      'Rules (edges flow parent->child):',
      '- Repetitive/multi-layer graphs: ALWAYS use generate_tree (chain=branchingFactor:1), expand_layer, bulk_style_or_update, or duplicate_subtree in ONE call — never loop create_node.',
      '- Placeholders (consistent per node): {layer},{index},{globalIndex},{parentTitle},{id},{gender},{firstName},{lastName},{fullName},{pick:a|b|c},{rand:min-max}. Example: titlePattern:"{fullName}", contentPattern:"Gender: {gender}, Age: {rand:18-65}".',
      '- One-call linking: create_node accepts parentIds (incoming, parent->new) AND/OR childIds (outgoing, new->child).',
      '- "connect A,B into X" or "summary of leaves" => create_node with parentIds:["A","B"] (leaves above X).',
      '- "put X above A,B" => create_node with childIds:["A","B"].',
      '- "insert X between A and B" => insert_between{sourceId:"A",targetId:"B",title:"X"}.',
      '- title = header bar; content = body text. Never dump graph JSON; zero emojis.',
      '- Styles: sizePreset(compact|default|wide|tall), color(default|slate|blue|teal|emerald|amber|rose|violet), font(sans|serif|mono), fontSize(10..24|null), shape(rounded|sharp|pill-header|chamfer), overflow(scrollable|auto).',
      '- Reply briefly after editing.',
    ].join('\n'),
    graphOutline
      ? `Graph ({root}=no parents, {leaf}=no children):\n${graphOutline}`
      : 'Graph:\n# Graph: 0 nodes, 0 edges\n(empty)',
  ];

  if (useFallbackProtocol) {
    sections.push(FALLBACK_GRAMMAR);
  }

  return sections.join('\n\n');
}

/**
 * Trim conversation memory to stay safely within localStorage and token budgets.
 * Strips oversized payloads while retaining compact action summaries.
 */
export function trimVAiMemory(messages = []) {
  if (!Array.isArray(messages)) return [];

  const sanitized = messages
    .filter(
      (msg) =>
        msg &&
        (msg.role === 'user' || msg.role === 'assistant') &&
        typeof msg.content === 'string'
    )
    .map((msg) => {
      const compactActions = Array.isArray(msg.actions)
        ? msg.actions.slice(0, 24).map((a) => ({
            id: a.id,
            ok: Boolean(a.ok),
            tool: String(a.tool || ''),
            summary: String(a.summary || '').slice(0, 180),
            error: a.error ? String(a.error).slice(0, 180) : null,
            mutated: Boolean(a.mutated),
          }))
        : undefined;

      return {
        id: msg.id || `msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        role: msg.role,
        content: msg.content.slice(0, 4000),
        ...(compactActions && compactActions.length > 0 ? { actions: compactActions } : {}),
        ...(typeof msg.reasoning === 'string' && msg.reasoning.trim()
          ? { reasoning: msg.reasoning.slice(0, 1200) }
          : {}),
        ...(msg.aborted ? { aborted: true } : {}),
        ...(msg.error ? { error: String(msg.error).slice(0, 300) } : {}),
        ...(msg.usedFallback ? { usedFallback: true } : {}),
        timestamp: Number.isFinite(msg.timestamp) ? msg.timestamp : Date.now(),
      };
    });

  const limitedCount = sanitized.slice(-MAX_MEMORY_MESSAGES);
  const kept = [];
  let charTotal = 0;

  for (let i = limitedCount.length - 1; i >= 0; i -= 1) {
    const item = limitedCount[i];
    const approxChars =
      item.content.length +
      (item.reasoning ? item.reasoning.length : 0) +
      (item.error ? item.error.length : 0) +
      (item.actions ? item.actions.reduce((s, a) => s + a.summary.length, 0) : 0);
    if (kept.length > 0 && charTotal + approxChars > MAX_MEMORY_CHARS) {
      break;
    }
    kept.push(item);
    charTotal += approxChars;
  }

  const ordered = kept.reverse();
  while (ordered.length > 1 && ordered[0].role !== 'user') {
    ordered.shift();
  }
  return ordered;
}

/**
 * Assemble OpenRouter chat messages for one v-Ai turn.
 */
export function buildVAiMessages({
  history = [],
  userMessage = '',
  graphOutline = '',
  useFallbackProtocol = false,
  maxHistoryTurns = 14,
} = {}) {
  const systemText = buildVAiSystemPrompt({ graphOutline, useFallbackProtocol });
  const messages = [{ role: 'system', content: systemText }];

  const rawTurns = [];
  const recent = Array.isArray(history) ? history.slice(-maxHistoryTurns) : [];
  for (const entry of recent) {
    if (!entry || (entry.role !== 'user' && entry.role !== 'assistant')) continue;
    const baseText = String(entry.content || '').trim();
    if (!baseText && !(entry.actions?.length > 0)) continue;

    if (entry.role === 'assistant') {
      const appliedSummaries = Array.isArray(entry.actions)
        ? entry.actions
            .filter((a) => a.ok && a.mutated)
            .slice(0, 6)
            .map((a) => a.summary)
        : [];
      const actionNote = appliedSummaries.length > 0 ? `\n[Applied: ${appliedSummaries.join('; ')}]` : '';
      const content = `${baseText}${actionNote}`.trim();
      if (content) rawTurns.push({ role: 'assistant', content });
    } else {
      rawTurns.push({ role: 'user', content: baseText });
    }
  }

  const cleanUser = String(userMessage || '').trim();
  if (cleanUser) {
    rawTurns.push({ role: 'user', content: cleanUser });
  }

  // Drop orphan leading assistant turns and merge adjacent same-role turns
  while (rawTurns.length > 1 && rawTurns[0].role === 'assistant') {
    rawTurns.shift();
  }
  for (const turn of rawTurns) {
    const prev = messages[messages.length - 1];
    if (prev && prev.role === turn.role && turn.role !== 'system') {
      prev.content = `${prev.content}\n\n${turn.content}`;
    } else {
      messages.push(turn);
    }
  }

  return messages;
}

function getLocalStorage() {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadVAiMemory() {
  try {
    const raw = getLocalStorage()?.getItem(VAI_MEMORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return trimVAiMemory(Array.isArray(parsed?.messages) ? parsed.messages : []);
  } catch {
    return [];
  }
}

export function saveVAiMemory(messages) {
  try {
    const trimmed = trimVAiMemory(messages);
    getLocalStorage()?.setItem(
      VAI_MEMORY_STORAGE_KEY,
      JSON.stringify({ version: VAI_PROMPT_VERSION, messages: trimmed })
    );
    return trimmed;
  } catch {
    return trimVAiMemory(messages);
  }
}

export function clearVAiMemory() {
  try {
    getLocalStorage()?.removeItem(VAI_MEMORY_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}
