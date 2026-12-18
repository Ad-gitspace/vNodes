/**
 * Pure DAG context traversal, cycle detection, and API memory budget utilities
 * for Node Chat. Zero React dependencies.
 */

const DEFAULT_NODE_W = 340;
const DEFAULT_NODE_H = 230;

/**
 * Estimate token count conservatively from text (~4 chars/token + framing).
 * @param {string} text
 * @returns {number}
 */
export function estimateTokens(text) {
  if (!text || typeof text !== 'string') return 0;
  return Math.ceil(text.length / 4);
}

/**
 * Generate the next safe node ID above the highest numeric suffix in existing nodes.
 * Supports both plain numeric IDs ("1", "2") and prefixed IDs ("node_1", "node_2").
 * @param {Array} nodes
 * @param {string} [prefix='node_']
 * @returns {string}
 */
export function getNextNodeId(nodes = [], prefix = 'node_') {
  let maxNum = 0;
  const existingIds = new Set();

  for (const node of nodes) {
    if (!node?.id) continue;
    existingIds.add(String(node.id));
    const match = String(node.id).match(/^(?:node_)?(\d+)$/);
    if (match) {
      maxNum = Math.max(maxNum, parseInt(match[1], 10));
    }
  }

  let candidate = maxNum + 1;
  while (existingIds.has(`${prefix}${candidate}`) || existingIds.has(String(candidate))) {
    candidate += 1;
  }
  return `${prefix}${candidate}`;
}

/**
 * Check whether adding edge sourceId -> targetId would introduce a directed cycle.
 * @param {string} sourceId
 * @param {string} targetId
 * @param {Array} edges
 * @returns {boolean}
 */
export function wouldCreateCycle(sourceId, targetId, edges = []) {
  if (!sourceId || !targetId) return false;
  if (sourceId === targetId) return true;

  const adj = new Map();
  for (const edge of edges) {
    if (!edge?.source || !edge?.target) continue;
    if (!adj.has(edge.source)) adj.set(edge.source, []);
    adj.get(edge.source).push(edge.target);
  }

  // If sourceId is already reachable from targetId, adding sourceId -> targetId closes a loop.
  const stack = [targetId];
  const visited = new Set();
  while (stack.length > 0) {
    const curr = stack.pop();
    if (curr === sourceId) return true;
    if (visited.has(curr)) continue;
    visited.add(curr);
    const next = adj.get(curr) || [];
    for (const childId of next) {
      if (!visited.has(childId)) stack.push(childId);
    }
  }

  return false;
}

function compareNodesVisualOrder(a, b, indexMap) {
  const ay = a?.position?.y ?? 0;
  const by = b?.position?.y ?? 0;
  if (Math.abs(ay - by) > 24) return ay - by;

  const ax = a?.position?.x ?? 0;
  const bx = b?.position?.x ?? 0;
  if (ax !== bx) return ax - bx;

  return (indexMap.get(a.id) ?? 0) - (indexMap.get(b.id) ?? 0);
}

/**
 * Topologically sort a subset of nodes using edges whose endpoints lie inside subsetIds.
 * Ties break deterministically by visual top-to-bottom, left-to-right position.
 * @param {Set<string>} subsetIds
 * @param {Array} nodes
 * @param {Array} edges
 * @returns {Array}
 */
function topoSortSubset(subsetIds, nodes, edges) {
  const nodeMap = new Map();
  const indexMap = new Map();
  nodes.forEach((n, idx) => {
    if (subsetIds.has(n.id)) {
      nodeMap.set(n.id, n);
      indexMap.set(n.id, idx);
    }
  });

  const inDegree = new Map();
  const adj = new Map();
  for (const id of nodeMap.keys()) {
    inDegree.set(id, 0);
    adj.set(id, []);
  }

  const seenEdges = new Set();
  for (const edge of edges) {
    if (!subsetIds.has(edge.source) || !subsetIds.has(edge.target)) continue;
    if (edge.source === edge.target) continue;
    const key = `${edge.source}->${edge.target}`;
    if (seenEdges.has(key)) continue;
    seenEdges.add(key);

    adj.get(edge.source).push(edge.target);
    inDegree.set(edge.target, (inDegree.get(edge.target) || 0) + 1);
  }

  const ready = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) ready.push(nodeMap.get(id));
  }
  ready.sort((a, b) => compareNodesVisualOrder(a, b, indexMap));

  const ordered = [];
  const placed = new Set();

  while (ready.length > 0) {
    const curr = ready.shift();
    if (!curr || placed.has(curr.id)) continue;
    placed.add(curr.id);
    ordered.push(curr);

    for (const nextId of adj.get(curr.id) || []) {
      const nextDeg = inDegree.get(nextId) - 1;
      inDegree.set(nextId, nextDeg);
      if (nextDeg === 0) {
        ready.push(nodeMap.get(nextId));
        ready.sort((a, b) => compareNodesVisualOrder(a, b, indexMap));
      }
    }
  }

  // Fallback for malformed cyclic imports: append remaining nodes deterministically.
  if (ordered.length < nodeMap.size) {
    const remaining = [];
    for (const [id, node] of nodeMap.entries()) {
      if (!placed.has(id)) remaining.push(node);
    }
    remaining.sort((a, b) => compareNodesVisualOrder(a, b, indexMap));
    ordered.push(...remaining);
  }

  return ordered;
}

/**
 * Collect all upstream ancestors of nodeId in deterministic causal (topological) order.
 * Supports single-root trees, disconnected fresh starts (returns []), and multi-parent DAG merges.
 *
 * @param {string} nodeId
 * @param {Array} nodes
 * @param {Array} edges
 * @returns {{
 *   ancestors: Array,
 *   ancestorIds: Set<string>,
 *   highlightNodeIds: Set<string>,
 *   highlightEdgeIds: Set<string>,
 *   directParentCount: number,
 *   isMerged: boolean
 * }}
 */
export function getAncestorContext(nodeId, nodes = [], edges = []) {
  const empty = {
    ancestors: [],
    ancestorIds: new Set(),
    highlightNodeIds: new Set(nodeId ? [nodeId] : []),
    highlightEdgeIds: new Set(),
    directParentCount: 0,
    isMerged: false,
  };
  if (!nodeId) return empty;

  const nodeExists = nodes.some((n) => n.id === nodeId);
  if (!nodeExists) return empty;

  const parentsMap = new Map();
  for (const edge of edges) {
    if (!edge?.source || !edge?.target) continue;
    if (!parentsMap.has(edge.target)) parentsMap.set(edge.target, []);
    parentsMap.get(edge.target).push(edge);
  }

  const directParents = parentsMap.get(nodeId) || [];
  const ancestorIds = new Set();
  const highlightEdgeIds = new Set();
  const queue = [];

  for (const edge of directParents) {
    if (edge.source !== nodeId) {
      highlightEdgeIds.add(edge.id);
      if (!ancestorIds.has(edge.source)) {
        ancestorIds.add(edge.source);
        queue.push(edge.source);
      }
    }
  }

  while (queue.length > 0) {
    const curr = queue.shift();
    const incoming = parentsMap.get(curr) || [];
    for (const edge of incoming) {
      if (edge.source === curr || edge.source === nodeId) continue;
      highlightEdgeIds.add(edge.id);
      if (!ancestorIds.has(edge.source)) {
        ancestorIds.add(edge.source);
        queue.push(edge.source);
      }
    }
  }

  const ancestors = topoSortSubset(ancestorIds, nodes, edges);
  const highlightNodeIds = new Set(ancestorIds);
  highlightNodeIds.add(nodeId);

  const hasMultiParentAncestor = ancestors.some(
    (n) => (parentsMap.get(n.id)?.length || 0) > 1
  );

  return {
    ancestors,
    ancestorIds,
    highlightNodeIds,
    highlightEdgeIds,
    directParentCount: directParents.length,
    isMerged: directParents.length > 1 || hasMultiParentAncestor,
  };
}

/**
 * Collect all downstream descendant nodes in topological execution order (parents before children).
 * @param {string} rootNodeId
 * @param {Array} nodes
 * @param {Array} edges
 * @returns {Array}
 */
export function getDownstreamTopological(rootNodeId, nodes = [], edges = []) {
  if (!rootNodeId) return [];

  const childrenMap = new Map();
  for (const edge of edges) {
    if (!edge?.source || !edge?.target) continue;
    if (!childrenMap.has(edge.source)) childrenMap.set(edge.source, []);
    childrenMap.get(edge.source).push(edge.target);
  }

  const descendantIds = new Set();
  const queue = [...(childrenMap.get(rootNodeId) || [])];
  while (queue.length > 0) {
    const curr = queue.shift();
    if (curr === rootNodeId || descendantIds.has(curr)) continue;
    descendantIds.add(curr);
    for (const childId of childrenMap.get(curr) || []) {
      if (!descendantIds.has(childId)) queue.push(childId);
    }
  }

  if (descendantIds.size === 0) return [];
  return topoSortSubset(descendantIds, nodes, edges);
}

/**
 * Build OpenRouter-compatible `messages[]` for a target node with API memory management.
 * Guarantees valid role alternation and respects `maxContextTokens` / `maxAncestorTurns`.
 *
 * @param {Object} params
 * @param {Object} params.targetNode
 * @param {Array} params.nodes
 * @param {Array} params.edges
 * @param {string} [params.systemPrompt='']
 * @param {number} [params.maxContextTokens=12000] - 0 or Infinity disables token cap
 * @param {number|null} [params.maxAncestorTurns=null] - null disables turn count cap
 * @param {number} [params.reserveOutputTokens=1024]
 * @returns {{
 *   messages: Array<{role: string, content: string}>,
 *   stats: {
 *     totalAncestors: number,
 *     includedAncestors: number,
 *     droppedAncestors: number,
 *     estimatedTokens: number,
 *     budgetTokens: number,
 *     truncated: boolean,
 *     isMerged: boolean,
 *     directParentCount: number,
 *     includedNodeIds: Array<string>
 *   }
 * }}
 */
export function buildChatMessages({
  targetNode,
  nodes = [],
  edges = [],
  systemPrompt = '',
  maxContextTokens = 12000,
  maxAncestorTurns = null,
  reserveOutputTokens = 1024,
}) {
  if (!targetNode) {
    return {
      messages: [],
      stats: {
        totalAncestors: 0,
        includedAncestors: 0,
        droppedAncestors: 0,
        estimatedTokens: 0,
        budgetTokens: maxContextTokens,
        truncated: false,
        isMerged: false,
        directParentCount: 0,
        includedNodeIds: [],
      },
    };
  }

  const ctx = getAncestorContext(targetNode.id, nodes, edges);
  const currentPrompt = String(targetNode.data?.prompt ?? '').trim();

  // Separate system-kind ancestor nodes from conversational turns
  const systemParts = [];
  if (systemPrompt && systemPrompt.trim()) {
    systemParts.push(systemPrompt.trim());
  }

  const turnEntries = [];
  for (const anc of ctx.ancestors) {
    const kind = anc.data?.nodeKind || 'chat';
    const ask = String(anc.data?.prompt ?? '').trim();
    const reply = String(anc.data?.response ?? '').trim();
    const title = String(anc.data?.windowLabel ?? anc.id).trim();

    if (kind === 'system') {
      const sysBody = ask || reply;
      if (sysBody) systemParts.push(sysBody);
      continue;
    }

    if (!ask && !reply) continue;

    turnEntries.push({
      nodeId: anc.id,
      title,
      ask,
      reply,
    });
  }

  if (ctx.isMerged && turnEntries.length > 1) {
    systemParts.push(
      'Context includes multiple merged conversation branches arranged in dependency order. Synthesize all upstream branches when answering.'
    );
  }

  const effectiveBudget =
    maxContextTokens && Number.isFinite(maxContextTokens) && maxContextTokens > 0
      ? Math.max(256, maxContextTokens - Math.max(0, reserveOutputTokens))
      : Infinity;

  const systemText = systemParts.join('\n\n');
  let usedTokens =
    (systemText ? estimateTokens(systemText) + 4 : 0) +
    (currentPrompt ? estimateTokens(currentPrompt) + 4 : 0);

  // Enforce optional turn cap (keep most recent turns)
  const turnCap =
    maxAncestorTurns != null && maxAncestorTurns >= 0 ? maxAncestorTurns : Infinity;

  // Walk newest -> oldest so recent context survives under memory limits
  const keptReversed = [];
  for (let i = turnEntries.length - 1; i >= 0; i -= 1) {
    if (keptReversed.length >= turnCap) break;

    const entry = turnEntries[i];
    const userMsg = entry.ask || `[Context from ${entry.title}]`;
    const assistantMsg = entry.reply;
    const entryTokens =
      estimateTokens(userMsg) + 4 + (assistantMsg ? estimateTokens(assistantMsg) + 4 : 0);

    if (usedTokens + entryTokens > effectiveBudget) {
      // Stop adding older ancestors once token ceiling is reached
      break;
    }

    usedTokens += entryTokens;
    keptReversed.push({
      ...entry,
      userMsg,
      assistantMsg,
    });
  }

  const keptTurns = keptReversed.reverse();
  const droppedAncestors = turnEntries.length - keptTurns.length;

  // Assemble messages while guaranteeing strict user/assistant alternation
  const rawMessages = [];
  if (systemText) {
    rawMessages.push({ role: 'system', content: systemText });
  }

  for (const turn of keptTurns) {
    const labelPrefix = ctx.isMerged ? `[Branch: ${turn.title}]\n` : '';
    rawMessages.push({
      role: 'user',
      content: `${labelPrefix}${turn.userMsg}`,
    });
    if (turn.assistantMsg) {
      rawMessages.push({
        role: 'assistant',
        content: turn.assistantMsg,
      });
    }
  }

  if (currentPrompt) {
    rawMessages.push({ role: 'user', content: currentPrompt });
  }

  // Merge adjacent same-role non-system messages (e.g., if an intermediate node had ask without reply)
  const messages = [];
  for (const msg of rawMessages) {
    const prev = messages[messages.length - 1];
    if (prev && prev.role === msg.role && msg.role !== 'system') {
      prev.content = `${prev.content}\n\n${msg.content}`;
    } else {
      messages.push({ ...msg });
    }
  }

  const totalEstimatedTokens = messages.reduce(
    (sum, m) => sum + estimateTokens(m.content) + 4,
    0
  );

  return {
    messages,
    stats: {
      totalAncestors: turnEntries.length,
      includedAncestors: keptTurns.length,
      droppedAncestors,
      estimatedTokens: totalEstimatedTokens,
      budgetTokens: Number.isFinite(maxContextTokens) ? maxContextTokens : 0,
      truncated: droppedAncestors > 0,
      isMerged: ctx.isMerged,
      directParentCount: ctx.directParentCount,
      includedNodeIds: keptTurns.map((t) => t.nodeId),
    },
  };
}

/**
 * Find a non-overlapping canvas position for a new child node below parentNode.
 * Prevents extending from an upper node (e.g. Node 3) from landing on top of existing sibling subtrees.
 *
 * @param {Object} parentNode
 * @param {Array} existingNodes
 * @param {Array} edges
 * @param {{ nodeWidth?: number, nodeHeight?: number, verticalGap?: number, horizontalGap?: number }} [opts]
 * @returns {{ x: number, y: number }}
 */
export function findNonOverlappingChildPosition(
  parentNode,
  existingNodes = [],
  edges = [],
  opts = {}
) {
  const nodeW = opts.nodeWidth ?? DEFAULT_NODE_W;
  const nodeH = opts.nodeHeight ?? DEFAULT_NODE_H;
  const vGap = opts.verticalGap ?? 68;
  const hGap = opts.horizontalGap ?? 44;

  const parentW = parentNode?.measured?.width ?? parentNode?.width ?? parentNode?.style?.width ?? nodeW;
  const parentH = parentNode?.measured?.height ?? parentNode?.height ?? parentNode?.style?.height ?? nodeH;
  const parentCenterX = (parentNode?.position?.x ?? 0) + parentW / 2;
  const targetY = (parentNode?.position?.y ?? 0) + parentH + vGap;

  const existingChildrenCount = edges.filter((e) => e.source === parentNode?.id).length;
  const preferredCenterX =
    existingChildrenCount === 0
      ? parentCenterX
      : parentCenterX + (existingChildrenCount % 2 === 1 ? 1 : -1) * Math.ceil(existingChildrenCount / 2) * (nodeW + hGap);

  const rectsOverlap = (x, y) => {
    const pad = 20;
    return existingNodes.some((n) => {
      if (n.hidden) return false;
      const nw = n.measured?.width ?? n.width ?? n.style?.width ?? nodeW;
      const nh = n.measured?.height ?? n.height ?? n.style?.height ?? nodeH;
      const nx = n.position?.x ?? 0;
      const ny = n.position?.y ?? 0;
      return (
        x < nx + nw + pad &&
        x + nodeW + pad > nx &&
        y < ny + nh + pad &&
        y + nodeH + pad > ny
      );
    });
  };

  // Spiral outward horizontally from preferred X until a collision-free slot is found
  const baseX = preferredCenterX - nodeW / 2;
  const stepX = nodeW + hGap;
  for (let ring = 0; ring <= 24; ring += 1) {
    const offsets = ring === 0 ? [0] : [ring * stepX, -ring * stepX];
    for (const dx of offsets) {
      const candidateX = Math.round(baseX + dx);
      if (!rectsOverlap(candidateX, targetY)) {
        return { x: candidateX, y: Math.round(targetY) };
      }
    }
  }

  return { x: Math.round(baseX), y: Math.round(targetY + nodeH + vGap) };
}
