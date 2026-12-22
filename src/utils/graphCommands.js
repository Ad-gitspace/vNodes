/**
 * Pure, immutable, MCP-ready graph command engine for AutoNode (v-Ai).
 * Zero React, DOM, or browser dependencies so the exact same tool definitions
 * and executors can run in-browser via OpenRouter function calling or be
 * wrapped by a real MCP server adapter later.
 */

import {
  wouldCreateCycle,
  getNextNodeId,
  findNonOverlappingChildPosition,
} from './aiContext.js';
import {
  getCascadeDeleteIds,
  getDescendants,
  getParentIds,
  getChildIds,
  duplicateSubtree,
} from './graphHelpers.js';
import { getLayoutedNodes } from './layout.js';
import {
  SIZE_PRESETS,
  COLOR_PALETTE,
  FONT_OPTIONS,
  SHAPE_OPTIONS,
  OVERFLOW_OPTIONS,
  NODE_FONT_SIZE_MIN,
  NODE_FONT_SIZE_MAX,
  getSizePreset,
  clampNodeFontSize,
  applyStylePatch,
  pruneStyleConfig,
} from './nodeStyles.js';

const DEFAULT_NODE_W = 180;
const DEFAULT_NODE_H = 104;
const MINIMIZED_HEIGHT = 32;
const MAX_COMMANDS_PER_BLOCK = 16;
export const MAX_GENERATED_NODES = 1500;
const ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

const SIZE_IDS = new Set(SIZE_PRESETS.map((p) => p.id));
const COLOR_IDS = new Set(COLOR_PALETTE.map((c) => c.id));
const FONT_IDS = new Set(FONT_OPTIONS.map((f) => f.id));
const SHAPE_IDS = new Set(SHAPE_OPTIONS.map((s) => s.id));
const OVERFLOW_IDS = new Set(OVERFLOW_OPTIONS.map((o) => o.id));
const INSERT_MODES = new Set(['below', 'between', 'root']);
const MOVE_SIDES = new Set(['below', 'above', 'left', 'right']);

const STYLE_CONFIG_SCHEMA = {
  type: 'object',
  description: 'Optional visual styling matching vNodes CustomNode styleConfig.',
  properties: {
    sizePreset: { type: 'string', enum: SIZE_PRESETS.map((p) => p.id) },
    color: { type: 'string', enum: COLOR_PALETTE.map((c) => c.id) },
    font: { type: 'string', enum: FONT_OPTIONS.map((f) => f.id) },
    fontSize: {
      type: ['integer', 'null'],
      minimum: NODE_FONT_SIZE_MIN,
      maximum: NODE_FONT_SIZE_MAX,
    },
    shape: { type: 'string', enum: SHAPE_OPTIONS.map((s) => s.id) },
    overflow: { type: 'string', enum: OVERFLOW_OPTIONS.map((o) => o.id) },
  },
  additionalProperties: false,
};

/**
 * Standard JSON-Schema tool definitions compatible with both OpenRouter
 * Chat Completions function calling and MCP tool registration.
 */
export const GRAPH_TOOL_DEFINITIONS = [
  {
    type: 'function',
    function: {
      name: 'get_graph_outline',
      description: 'Return compact graph topology (IDs, titles, p:/c: links, {root}/{leaf} tags).',
      parameters: {
        type: 'object',
        properties: {
          includeSnippets: { type: 'boolean' },
          maxNodes: { type: 'integer', minimum: 1, maximum: 500 },
          maxChars: { type: 'integer', minimum: 200, maximum: 24000 },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_node',
      description: 'Read one node full title, content, styleConfig, parents, and children.',
      parameters: {
        type: 'object',
        properties: {
          nodeId: { type: 'string' },
        },
        required: ['nodeId'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_node',
      description:
        'Create a node with optional incoming parentIds (nodes pointing INTO it, e.g. leaves into a summary) and/or outgoing childIds (nodes it points TO). Edges flow parent->child. Supplying both splits any direct parent->child edges.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          title: { type: 'string', description: 'Window title bar.' },
          content: { type: 'string', description: 'Body text.' },
          upperLabel: { type: 'string' },
          parentId: { type: 'string', description: 'Single parent ID (alias for parentIds:[id]).' },
          childId: { type: 'string', description: 'Single child ID (alias for childIds:[id]).' },
          parentIds: {
            type: 'array',
            items: { type: 'string' },
            description: 'Nodes that connect INTO this new node (parent->new).',
          },
          childIds: {
            type: 'array',
            items: { type: 'string' },
            description: 'Nodes this new node connects TO (new->child).',
          },
          insertMode: {
            type: 'string',
            enum: ['below', 'between', 'root'],
          },
          isRoot: { type: 'boolean' },
          isFinal: { type: 'boolean' },
          position: {
            type: 'object',
            properties: {
              x: { type: 'number' },
              y: { type: 'number' },
            },
            required: ['x', 'y'],
            additionalProperties: false,
          },
          styleConfig: STYLE_CONFIG_SCHEMA,
        },
        required: ['title'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'insert_between',
      description: 'Split existing edge sourceId->targetId into sourceId->newNode->targetId.',
      parameters: {
        type: 'object',
        properties: {
          sourceId: { type: 'string' },
          targetId: { type: 'string' },
          id: { type: 'string' },
          title: { type: 'string' },
          content: { type: 'string' },
          styleConfig: STYLE_CONFIG_SCHEMA,
        },
        required: ['sourceId', 'targetId', 'title'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_node',
      description: 'Update only specified fields of an existing node (styleConfig: null resets style).',
      parameters: {
        type: 'object',
        properties: {
          nodeId: { type: 'string' },
          title: { type: 'string' },
          content: { type: 'string' },
          upperLabel: { type: ['string', 'null'] },
          isRoot: { type: 'boolean' },
          isFinal: { type: 'boolean' },
          isMinimized: { type: 'boolean' },
          styleConfig: {
            anyOf: [STYLE_CONFIG_SCHEMA, { type: 'null' }],
          },
        },
        required: ['nodeId'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_node',
      description: 'Delete a node (cascade:true removes full downstream subtree).',
      parameters: {
        type: 'object',
        properties: {
          nodeId: { type: 'string' },
          cascade: { type: 'boolean' },
        },
        required: ['nodeId'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'move_node',
      description: 'Move a node by x/y, dx/dy, or relativeToId + side (below|above|left|right).',
      parameters: {
        type: 'object',
        properties: {
          nodeId: { type: 'string' },
          x: { type: 'number' },
          y: { type: 'number' },
          dx: { type: 'number' },
          dy: { type: 'number' },
          relativeToId: { type: 'string' },
          side: { type: 'string', enum: ['below', 'above', 'left', 'right'] },
          gap: { type: 'number', minimum: 16, maximum: 600 },
        },
        required: ['nodeId'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'connect_nodes',
      description: 'Add directed edge sourceId->targetId (rejects duplicates and cycles).',
      parameters: {
        type: 'object',
        properties: {
          sourceId: { type: 'string' },
          targetId: { type: 'string' },
        },
        required: ['sourceId', 'targetId'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'disconnect_nodes',
      description: 'Remove directed edge sourceId->targetId.',
      parameters: {
        type: 'object',
        properties: {
          sourceId: { type: 'string' },
          targetId: { type: 'string' },
        },
        required: ['sourceId', 'targetId'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'auto_layout',
      description: 'Arrange visible nodes into a dagre tree (TB or LR).',
      parameters: {
        type: 'object',
        properties: {
          direction: { type: 'string', enum: ['TB', 'LR'] },
          rankSep: { type: 'integer', minimum: 24, maximum: 300 },
          nodeSep: { type: 'integer', minimum: 16, maximum: 240 },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'generate_tree',
      description:
        'Generate a multi-layer k-ary tree (chain=branchingFactor:1) in one O(N) call. Placeholders: {layer},{index},{globalIndex},{parentTitle},{id},{gender},{firstName},{lastName},{fullName},{pick:a|b|c},{rand:min-max}.',
      parameters: {
        type: 'object',
        properties: {
          rootId: { type: 'string', description: 'Optional existing node ID to grow from (layer 1).' },
          rootTitle: { type: 'string', description: 'Root node title when creating a new root.' },
          layers: { type: 'integer', minimum: 1, maximum: 200 },
          branchingFactor: { type: 'integer', minimum: 1, maximum: 20, description: 'Children per node (default 2).' },
          titlePattern: { type: 'string', description: 'Default "L{layer}-{index}".' },
          contentPattern: { type: 'string' },
          styleConfig: STYLE_CONFIG_SCHEMA,
          perLayerColors: {
            type: 'array',
            items: { type: 'string', enum: COLOR_PALETTE.map((c) => c.id) },
            description: 'Optional color cycle per layer (1-based).',
          },
          direction: { type: 'string', enum: ['TB', 'LR'] },
          maxNodes: { type: 'integer', minimum: 1, maximum: MAX_GENERATED_NODES },
          seed: { type: ['integer', 'string'], description: 'Optional seed for reproducible random placeholders.' },
        },
        required: ['layers'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'expand_layer',
      description:
        'Spawn countPerNode children under all current leaves ("leaves") or nodeIds[] in one O(N) call. Supports deterministic and random placeholders ({fullName},{gender},{pick:a|b},{rand:1-9}).',
      parameters: {
        type: 'object',
        properties: {
          target: {
            anyOf: [
              { type: 'string', enum: ['leaves'] },
              { type: 'array', items: { type: 'string' } },
            ],
            description: 'Defaults to "leaves".',
          },
          countPerNode: { type: 'integer', minimum: 1, maximum: 20, description: 'Children per target (default 2).' },
          titlePattern: { type: 'string' },
          contentPattern: { type: 'string' },
          styleConfig: STYLE_CONFIG_SCHEMA,
          seed: { type: ['integer', 'string'] },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'bulk_style_or_update',
      description:
        'Style or update all nodes matching filter (ids, 1-based layer, role root|leaf, titlePrefix) in one call. Supports deterministic and random placeholders.',
      parameters: {
        type: 'object',
        properties: {
          filter: {
            type: 'object',
            properties: {
              ids: { type: 'array', items: { type: 'string' } },
              layer: { type: 'integer', minimum: 1 },
              role: { type: 'string', enum: ['root', 'leaf'] },
              titlePrefix: { type: 'string' },
            },
            additionalProperties: false,
          },
          titlePattern: { type: 'string' },
          contentPattern: { type: 'string' },
          styleConfig: {
            anyOf: [STYLE_CONFIG_SCHEMA, { type: 'null' }],
          },
          seed: { type: ['integer', 'string'] },
        },
        required: ['filter'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'duplicate_subtree',
      description:
        'Clone a node and its entire downstream subtree (preserving internal edges) with collision-safe IDs and non-overlapping offset.',
      parameters: {
        type: 'object',
        properties: {
          nodeId: { type: 'string' },
          count: { type: 'integer', minimum: 1, maximum: 20, description: 'Number of copies (default 1).' },
          offsetX: { type: 'number' },
          offsetY: { type: 'number' },
          titleSuffix: { type: 'string' },
        },
        required: ['nodeId'],
        additionalProperties: false,
      },
    },
  },
];

export const VALID_COMMAND_NAMES = new Set(GRAPH_TOOL_DEFINITIONS.map((t) => t.function.name));

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function fail(tool, error, nodes, edges) {
  return {
    ok: false,
    tool,
    summary: `Failed ${tool}: ${error}`,
    error,
    mutated: false,
    nextNodes: nodes,
    nextEdges: edges,
    data: null,
  };
}

function ok(tool, summary, nextNodes, nextEdges, { mutated = false, data = null } = {}) {
  return {
    ok: true,
    tool,
    summary,
    error: null,
    mutated,
    nextNodes,
    nextEdges,
    data,
  };
}

function cleanSnippet(text, maxLen = 56) {
  const collapsed = String(text || '').replace(/\s+/g, ' ').trim();
  if (!collapsed) return '';
  if (collapsed.length <= maxLen) return collapsed;
  return `${collapsed.slice(0, Math.max(1, maxLen - 3))}...`;
}

function escapeQuoted(text) {
  return String(text || '').replace(/[\r\n]+/g, ' ').replace(/"/g, "'").trim();
}

function getNextEdgeId(sourceId, targetId, edges) {
  const base = `edge_${sourceId}_${targetId}`;
  const used = new Set(edges.map((e) => e.id));
  if (!used.has(base)) return base;
  let counter = 2;
  while (used.has(`${base}_${counter}`)) {
    counter += 1;
  }
  return `${base}_${counter}`;
}

function getNodeSize(node) {
  const width = Number(node?.measured?.width ?? node?.style?.width ?? node?.width);
  const height = Number(node?.measured?.height ?? node?.style?.height ?? node?.height);
  return {
    width: Number.isFinite(width) && width > 0 ? width : DEFAULT_NODE_W,
    height: Number.isFinite(height) && height > 0 ? height : DEFAULT_NODE_H,
  };
}

function resolveTitleArg(args) {
  if (typeof args.title === 'string') return args.title.trim();
  if (typeof args.windowLabel === 'string') return args.windowLabel.trim();
  return undefined;
}

function resolveContentArg(args) {
  if (typeof args.content === 'string') return args.content;
  if (typeof args.label === 'string') return args.label;
  return undefined;
}

/**
 * Validate and prune a partial styleConfig object against nodeStyles allowlists.
 * Accepts null to explicitly reset styles to defaults.
 */
export function validateStylePatch(raw) {
  if (raw === undefined) return { ok: true, value: undefined };
  if (raw === null) return { ok: true, value: null };
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'styleConfig must be an object or null.' };
  }

  const patch = {};
  const allowedKeys = ['sizePreset', 'color', 'font', 'fontSize', 'shape', 'overflow'];
  for (const key of Object.keys(raw)) {
    if (!allowedKeys.includes(key)) {
      return { ok: false, error: `Unknown styleConfig property "${key}".` };
    }
  }

  if (raw.sizePreset !== undefined) {
    if (!SIZE_IDS.has(raw.sizePreset)) {
      return { ok: false, error: `Invalid sizePreset "${raw.sizePreset}".` };
    }
    patch.sizePreset = raw.sizePreset;
  }
  if (raw.color !== undefined) {
    if (!COLOR_IDS.has(raw.color)) {
      return { ok: false, error: `Invalid color "${raw.color}".` };
    }
    patch.color = raw.color;
  }
  if (raw.font !== undefined) {
    if (!FONT_IDS.has(raw.font)) {
      return { ok: false, error: `Invalid font "${raw.font}".` };
    }
    patch.font = raw.font;
  }
  if (raw.shape !== undefined) {
    if (!SHAPE_IDS.has(raw.shape)) {
      return { ok: false, error: `Invalid shape "${raw.shape}".` };
    }
    patch.shape = raw.shape;
  }
  if (raw.overflow !== undefined) {
    if (!OVERFLOW_IDS.has(raw.overflow)) {
      return { ok: false, error: `Invalid overflow "${raw.overflow}".` };
    }
    patch.overflow = raw.overflow;
  }
  if (Object.prototype.hasOwnProperty.call(raw, 'fontSize')) {
    if (raw.fontSize === null) {
      patch.fontSize = null;
    } else if (!isFiniteNumber(raw.fontSize)) {
      return { ok: false, error: 'fontSize must be a finite number or null.' };
    } else {
      patch.fontSize = clampNodeFontSize(raw.fontSize);
    }
  }

  return { ok: true, value: patch };
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function collectExpandableDescendantIds(rootId, nodeById, edges) {
  const childrenById = new Map();
  for (const edge of edges) {
    if (!childrenById.has(edge.source)) childrenById.set(edge.source, []);
    childrenById.get(edge.source).push(edge.target);
  }
  const result = new Set();
  const stack = [...(childrenById.get(rootId) || [])];
  while (stack.length > 0) {
    const id = stack.pop();
    if (id === rootId || result.has(id)) continue;
    const child = nodeById.get(id);
    if (!child) continue;
    result.add(id);
    // Do not un-hide grandchildren beneath a child that is still minimized
    if (child.data?.isLocallyMinimized) continue;
    for (const nextId of childrenById.get(id) || []) {
      if (!result.has(nextId)) stack.push(nextId);
    }
  }
  return result;
}

function resolveNodeIdArg(rawId, nodes) {
  if (typeof rawId !== 'string' || !rawId.trim()) {
    return { ok: false, error: 'Node ID must be a non-empty string.' };
  }
  const id = rawId.trim();
  if (!ID_PATTERN.test(id)) {
    return {
      ok: false,
      error: `Invalid node ID "${id}". Use 1-64 chars of letters, digits, "_", or "-".`,
    };
  }
  if (nodes.some((n) => n.id === id)) {
    return { ok: false, error: `Node ID "${id}" already exists.` };
  }
  return { ok: true, value: id };
}

function findRootPosition(nodes, width, height) {
  if (nodes.length === 0) {
    return { x: 260, y: 80 };
  }
  let maxRight = -Infinity;
  let minY = Infinity;
  for (const n of nodes) {
    if (n.hidden) continue;
    const size = getNodeSize(n);
    const nx = n.position?.x ?? 0;
    const ny = n.position?.y ?? 0;
    maxRight = Math.max(maxRight, nx + size.width);
    minY = Math.min(minY, ny);
  }
  if (!Number.isFinite(maxRight) || !Number.isFinite(minY)) {
    return { x: 260, y: 80 };
  }
  return { x: Math.round(maxRight + 72), y: Math.round(minY) };
}

function buildNewNode({ id, title, content, upperLabel, position, isRoot, isFinal, stylePatch }) {
  const baseSize =
    stylePatch && stylePatch.sizePreset
      ? getSizePreset(stylePatch.sizePreset)
      : { width: DEFAULT_NODE_W, height: DEFAULT_NODE_H };

  let node = {
    id,
    type: 'custom',
    position: {
      x: Math.round(position.x),
      y: Math.round(position.y),
    },
    width: baseSize.width,
    height: baseSize.height,
    style: { width: baseSize.width, height: baseSize.height },
    data: {
      windowLabel: title || 'New Node',
      label: content ?? '',
      isGlowing: false,
      ...(upperLabel ? { upperLabel } : {}),
      ...(isRoot ? { isRoot: true } : {}),
      ...(isFinal ? { isFinal: true } : {}),
    },
  };

  if (stylePatch && Object.keys(stylePatch).length > 0) {
    node = applyStylePatch(node, stylePatch, {
      fallbackWidth: DEFAULT_NODE_W,
      fallbackHeight: DEFAULT_NODE_H,
    });
  }

  return node;
}

function formatBigIntWithCommas(val) {
  return val.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function computeExpectedTreeNodes(layers, branchingFactor) {
  const L = BigInt(layers);
  const k = BigInt(branchingFactor);
  if (k === 1n) return L;
  return (k ** L - 1n) / (k - 1n);
}

const FIRST_NAMES_MALE = [
  'Liam', 'Noah', 'Oliver', 'Elijah', 'James', 'William',
  'Lucas', 'Henry', 'Mateo', 'Daniel', 'Arjun', 'Rohan',
  'Kabir', 'Ethan', 'Logan', 'Owen', 'Caleb', 'Nathan',
  'Samuel', 'Leo', 'Julian', 'Aaron', 'Omar', 'Kenji',
];

const FIRST_NAMES_FEMALE = [
  'Olivia', 'Emma', 'Ava', 'Sophia', 'Amelia', 'Mia',
  'Harper', 'Evelyn', 'Luna', 'Chloe', 'Aanya', 'Priya',
  'Meera', 'Maya', 'Nora', 'Elena', 'Grace', 'Hannah',
  'Zoe', 'Clara', 'Sora', 'Layla', 'Iris', 'Naomi',
];

const LAST_NAMES = [
  'Patel', 'Sharma', 'Smith', 'Johnson', 'Williams', 'Brown',
  'Jones', 'Garcia', 'Miller', 'Davis', 'Martinez', 'Lee',
  'Kim', 'Chen', 'Wang', 'Tanaka', 'Sato', 'Wilson',
  'Anderson', 'Taylor', 'Thomas', 'Moore', 'Martin', 'White',
  'Harris', 'Clark', 'Lewis', 'Walker', 'Hall', 'Young',
];

function hashSeed(rawSeed) {
  if (typeof rawSeed === 'number' && Number.isFinite(rawSeed)) {
    return rawSeed >>> 0;
  }
  const str = String(rawSeed);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function createRng(seed) {
  if (seed === undefined || seed === null || seed === '') {
    return Math.random;
  }
  let state = hashSeed(seed);
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function resolvePersona(rng) {
  const gender = rng() < 0.5 ? 'Male' : 'Female';
  const pool = gender === 'Male' ? FIRST_NAMES_MALE : FIRST_NAMES_FEMALE;
  const firstName = pool[Math.floor(rng() * pool.length)];
  const lastName = LAST_NAMES[Math.floor(rng() * LAST_NAMES.length)];
  return {
    gender,
    firstName,
    lastName,
    fullName: `${firstName} ${lastName}`,
  };
}

function createNodeTemplateVars(baseVars, rng = Math.random) {
  return {
    ...baseVars,
    ...resolvePersona(rng),
  };
}

/**
 * Expand deterministic and inline random placeholders per node.
 * Keeps {gender}, {firstName}, {lastName}, and {fullName} mutually consistent
 * within a single node when callers pass createNodeTemplateVars(...).
 */
export function applyTemplate(pattern, vars = {}, rng = Math.random) {
  if (typeof pattern !== 'string') return '';
  let cachedPersona = null;
  const getPersona = () => {
    if (!cachedPersona) {
      cachedPersona = resolvePersona(rng);
    }
    return cachedPersona;
  };

  return pattern.replace(/\{([^{}]+)\}/g, (fullMatch, token) => {
    if (token === 'layer' || token === 'index' || token === 'globalIndex' || token === 'parentTitle' || token === 'id') {
      return vars[token] !== undefined && vars[token] !== null ? String(vars[token]) : '';
    }
    if (token === 'gender' || token === 'firstName' || token === 'lastName' || token === 'fullName') {
      if (typeof vars[token] === 'string' && vars[token].length > 0) {
        return vars[token];
      }
      return getPersona()[token];
    }
    if (token.startsWith('pick:')) {
      const options = token
        .slice(5)
        .split('|')
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      if (options.length === 0) return '';
      return options[Math.floor(rng() * options.length)];
    }
    if (token.startsWith('rand:')) {
      const match = token.slice(5).trim().match(/^(-?\d+)\s*-\s*(-?\d+)$/);
      if (!match) return fullMatch;
      let a = parseInt(match[1], 10);
      let b = parseInt(match[2], 10);
      if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) return fullMatch;
      if (a > b) [a, b] = [b, a];
      const span = b - a + 1;
      if (!Number.isFinite(span) || span <= 0) return String(a);
      return String(Math.floor(rng() * span) + a);
    }
    return fullMatch;
  });
}

function createIdAllocator(existingNodes, prefix = 'node_') {
  let maxNum = 0;
  const used = new Set();
  for (const n of existingNodes) {
    if (!n?.id) continue;
    const idStr = String(n.id);
    used.add(idStr);
    const match = idStr.match(/^(?:node_)?(\d+)$/);
    if (match) {
      maxNum = Math.max(maxNum, parseInt(match[1], 10));
    }
  }
  let nextNum = maxNum + 1;
  return () => {
    while (used.has(`${prefix}${nextNum}`) || used.has(String(nextNum))) {
      nextNum += 1;
    }
    const id = `${prefix}${nextNum}`;
    used.add(id);
    nextNum += 1;
    return id;
  };
}

/**
 * Compute 1-based BFS depth layers from all zero-in-degree roots (cycle-safe).
 */
export function computeNodeLayers(nodes = [], edges = []) {
  const nodeIds = new Set(nodes.map((n) => n.id));
  const inDegree = new Map();
  const childrenById = new Map();
  for (const id of nodeIds) {
    inDegree.set(id, 0);
    childrenById.set(id, []);
  }
  for (const edge of edges) {
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) continue;
    childrenById.get(edge.source).push(edge.target);
    inDegree.set(edge.target, (inDegree.get(edge.target) || 0) + 1);
  }

  const layerById = new Map();
  const queue = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) {
      layerById.set(id, 1);
      queue.push(id);
    }
  }

  let head = 0;
  while (head < queue.length) {
    const curr = queue[head];
    head += 1;
    const nextLayer = (layerById.get(curr) || 1) + 1;
    for (const childId of childrenById.get(curr) || []) {
      if (!layerById.has(childId)) {
        layerById.set(childId, nextLayer);
        queue.push(childId);
      }
    }
  }

  // Fallback for disconnected cyclic components
  for (const id of nodeIds) {
    if (!layerById.has(id)) layerById.set(id, 1);
  }

  return layerById;
}

/**
 * Serialize graph topology into a token-lean outline for LLM prompts.
 * Example line: node_2 "Branch A" [p:node_1 c:node_4] {leaf,blue,wide} "Short snippet..."
 */
export function serializeGraphOutline(
  nodes = [],
  edges = [],
  { includeSnippets = true, maxNodes = 120, maxChars = 6000 } = {}
) {
  const safeMaxNodes = Math.max(1, Math.min(500, Math.floor(Number(maxNodes) || 120)));
  const safeMaxChars = Math.max(200, Math.min(24000, Math.floor(Number(maxChars) || 6000)));

  const header = `# Graph: ${nodes.length} nodes, ${edges.length} edges`;
  if (nodes.length === 0) {
    return {
      outline: `${header}\n(empty)`,
      nodeCount: 0,
      edgeCount: edges.length,
      includedNodes: 0,
      truncated: false,
    };
  }

  const parentsById = new Map();
  const childrenById = new Map();
  for (const edge of edges) {
    if (!edge?.source || !edge?.target) continue;
    if (!childrenById.has(edge.source)) childrenById.set(edge.source, []);
    childrenById.get(edge.source).push(edge.target);
    if (!parentsById.has(edge.target)) parentsById.set(edge.target, []);
    parentsById.get(edge.target).push(edge.source);
  }

  const lines = [header];
  let charCount = header.length;

  // For large graphs, emit a compact per-layer distribution summary first
  if (nodes.length > 40) {
    const layerMap = computeNodeLayers(nodes, edges);
    const counts = new Map();
    for (const layer of layerMap.values()) {
      counts.set(layer, (counts.get(layer) || 0) + 1);
    }
    const layerSummary = Array.from(counts.entries())
      .sort((a, b) => a[0] - b[0])
      .slice(0, 24)
      .map(([l, c]) => `L${l}:${c}`)
      .join(', ');
    const summaryLine = `Layers: ${layerSummary}`;
    lines.push(summaryLine);
    charCount += 1 + summaryLine.length;
  }

  let includedNodes = 0;
  let truncated = false;

  for (let i = 0; i < nodes.length; i += 1) {
    if (i >= safeMaxNodes) {
      truncated = true;
      break;
    }

    const n = nodes[i];
    const title = escapeQuoted(n.data?.windowLabel || 'Untitled');
    const parents = parentsById.get(n.id) || [];
    const children = childrenById.get(n.id) || [];

    const relParts = [];
    if (parents.length > 0) relParts.push(`p:${parents.join(',')}`);
    if (children.length > 0) relParts.push(`c:${children.join(',')}`);

    const flags = [];
    const sparseStyle = pruneStyleConfig(n.data?.styleConfig);
    if (sparseStyle) {
      for (const [k, v] of Object.entries(sparseStyle)) {
        flags.push(k === 'fontSize' ? `${v}px` : String(v));
      }
    }
    if (n.data?.isRoot || parents.length === 0) flags.push('root');
    if (n.data?.isFinal || children.length === 0) flags.push('leaf');
    if (n.data?.isLocallyMinimized) flags.push('min');
    if (n.hidden) flags.push('hidden');
    if (n.data?.upperLabel) flags.push(`tag:${escapeQuoted(n.data.upperLabel)}`);

    const parts = [`${n.id} "${title}"`];
    if (relParts.length > 0) parts.push(`[${relParts.join(' ')}]`);
    if (flags.length > 0) parts.push(`{${flags.join(',')}}`);
    if (includeSnippets) {
      const snippet = cleanSnippet(n.data?.label, 52);
      if (snippet) parts.push(`"${escapeQuoted(snippet)}"`);
    }

    const line = parts.join(' ');
    const nextLength = charCount + 1 + line.length;
    if (nextLength > safeMaxChars - 48) {
      truncated = true;
      break;
    }

    lines.push(line);
    charCount = nextLength;
    includedNodes += 1;
  }

  if (truncated) {
    const remaining = nodes.length - includedNodes;
    lines.push(`... (${remaining} more node${remaining === 1 ? '' : 's'} omitted)`);
  }

  return {
    outline: lines.join('\n'),
    nodeCount: nodes.length,
    edgeCount: edges.length,
    includedNodes,
    truncated,
  };
}

/**
 * Pure immutable executor for a single graph command.
 */
export function executeGraphCommand(rawName, rawArgs, state = {}) {
  const tool = typeof rawName === 'string' ? rawName.trim() : '';
  const nodes = Array.isArray(state.nodes) ? state.nodes : [];
  const edges = Array.isArray(state.edges) ? state.edges : [];

  if (!VALID_COMMAND_NAMES.has(tool)) {
    return fail(tool || 'unknown', `Unknown command "${tool}".`, nodes, edges);
  }

  const args = rawArgs === undefined || rawArgs === null ? {} : rawArgs;
  if (!isPlainObject(args)) {
    return fail(tool, 'Command arguments must be a JSON object.', nodes, edges);
  }

  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  switch (tool) {
    case 'get_graph_outline': {
      const result = serializeGraphOutline(nodes, edges, {
        includeSnippets: args.includeSnippets !== false,
        maxNodes: args.maxNodes,
        maxChars: args.maxChars,
      });
      return ok(
        tool,
        `Read graph outline (${result.includedNodes}/${result.nodeCount} nodes, ${result.edgeCount} edges)`,
        nodes,
        edges,
        { mutated: false, data: result }
      );
    }

    case 'read_node': {
      const nodeId = typeof args.nodeId === 'string' ? args.nodeId.trim() : '';
      if (!nodeId) return fail(tool, 'Missing required parameter "nodeId".', nodes, edges);
      const target = nodeById.get(nodeId);
      if (!target) return fail(tool, `Node "${nodeId}" not found.`, nodes, edges);

      const data = {
        id: target.id,
        title: target.data?.windowLabel || '',
        content: target.data?.label || '',
        upperLabel: target.data?.upperLabel || null,
        isRoot: Boolean(target.data?.isRoot),
        isFinal: Boolean(target.data?.isFinal),
        isMinimized: Boolean(target.data?.isLocallyMinimized),
        hidden: Boolean(target.hidden),
        styleConfig: pruneStyleConfig(target.data?.styleConfig) || null,
        position: {
          x: Math.round(target.position?.x ?? 0),
          y: Math.round(target.position?.y ?? 0),
        },
        size: getNodeSize(target),
        parents: getParentIds(target.id, edges),
        children: getChildIds(target.id, edges),
      };
      return ok(tool, `Read node ${nodeId} ("${cleanSnippet(data.title, 28) || nodeId}")`, nodes, edges, {
        mutated: false,
        data,
      });
    }

    case 'create_node': {
      const title = resolveTitleArg(args);
      if (!title) return fail(tool, 'Missing required non-empty parameter "title".', nodes, edges);

      const content = resolveContentArg(args) ?? '';
      const upperLabel = typeof args.upperLabel === 'string' && args.upperLabel.trim() ? args.upperLabel.trim() : undefined;

      // Normalize both singular (parentId/childId) and array (parentIds/childIds) connectors
      const rawParentIds = [];
      if (typeof args.parentId === 'string' && args.parentId.trim()) {
        rawParentIds.push(args.parentId.trim());
      }
      if (args.parentIds !== undefined) {
        if (!Array.isArray(args.parentIds)) {
          return fail(tool, '"parentIds" must be an array of node IDs.', nodes, edges);
        }
        for (const id of args.parentIds) {
          if (typeof id !== 'string' || !id.trim()) {
            return fail(tool, 'Each entry in "parentIds" must be a non-empty string.', nodes, edges);
          }
          rawParentIds.push(id.trim());
        }
      }
      const rawChildIds = [];
      if (typeof args.childId === 'string' && args.childId.trim()) {
        rawChildIds.push(args.childId.trim());
      }
      if (args.childIds !== undefined) {
        if (!Array.isArray(args.childIds)) {
          return fail(tool, '"childIds" must be an array of node IDs.', nodes, edges);
        }
        for (const id of args.childIds) {
          if (typeof id !== 'string' || !id.trim()) {
            return fail(tool, 'Each entry in "childIds" must be a non-empty string.', nodes, edges);
          }
          rawChildIds.push(id.trim());
        }
      }

      const parentIds = Array.from(new Set(rawParentIds));
      const childIds = Array.from(new Set(rawChildIds));
      const parentSet = new Set(parentIds);

      let insertMode = args.insertMode;
      if (insertMode === undefined || insertMode === null) {
        insertMode =
          parentIds.length > 0 && childIds.length > 0
            ? 'between'
            : parentIds.length > 0 || childIds.length > 0
              ? 'below'
              : 'root';
      }
      if (!INSERT_MODES.has(insertMode)) {
        return fail(tool, `Invalid insertMode "${insertMode}". Use "below", "between", or "root".`, nodes, edges);
      }

      if (insertMode === 'between' && (parentIds.length === 0 || childIds.length === 0)) {
        return fail(tool, 'insertMode "between" requires both parentId(s) and childId(s).', nodes, edges);
      }

      const effectiveParentIds = insertMode === 'root' ? [] : parentIds;
      const effectiveChildIds = insertMode === 'root' ? [] : childIds;

      for (const pid of effectiveParentIds) {
        if (!nodeById.has(pid)) {
          return fail(tool, `Parent node "${pid}" not found.`, nodes, edges);
        }
      }
      for (const cid of effectiveChildIds) {
        if (!nodeById.has(cid)) {
          return fail(tool, `Child node "${cid}" not found.`, nodes, edges);
        }
        if (parentSet.has(cid) && effectiveParentIds.includes(cid)) {
          return fail(tool, `Cannot connect "${cid}" as both parent and child of the new node.`, nodes, edges);
        }
      }

      const styleResult = validateStylePatch(args.styleConfig);
      if (!styleResult.ok) return fail(tool, styleResult.error, nodes, edges);
      const stylePatch = styleResult.value === null ? undefined : styleResult.value;

      let newId;
      if (args.id !== undefined && args.id !== null && String(args.id).trim() !== '') {
        const idCheck = resolveNodeIdArg(String(args.id), nodes);
        if (!idCheck.ok) return fail(tool, idCheck.error, nodes, edges);
        newId = idCheck.value;
      } else {
        newId = getNextNodeId(nodes, 'node_');
      }

      const presetSize =
        stylePatch && stylePatch.sizePreset
          ? getSizePreset(stylePatch.sizePreset)
          : { width: DEFAULT_NODE_W, height: DEFAULT_NODE_H };

      let position;
      if (args.position !== undefined) {
        if (
          !isPlainObject(args.position) ||
          !isFiniteNumber(args.position.x) ||
          !isFiniteNumber(args.position.y)
        ) {
          return fail(tool, 'position must have finite numeric x and y.', nodes, edges);
        }
        position = { x: args.position.x, y: args.position.y };
      } else if (effectiveParentIds.length > 0 && effectiveChildIds.length > 0) {
        const allAnchors = [...effectiveParentIds, ...effectiveChildIds].map((id) => nodeById.get(id));
        const avgX =
          allAnchors.reduce((sum, n) => sum + (n.position?.x ?? 0) + getNodeSize(n).width / 2, 0) /
          allAnchors.length;
        const maxParentBottom = Math.max(
          ...effectiveParentIds.map((id) => {
            const p = nodeById.get(id);
            return (p.position?.y ?? 0) + getNodeSize(p).height;
          })
        );
        const minChildTop = Math.min(
          ...effectiveChildIds.map((id) => nodeById.get(id).position?.y ?? 0)
        );
        position = {
          x: avgX - presetSize.width / 2,
          y: (maxParentBottom + minChildTop) / 2 - presetSize.height / 2,
        };
      } else if (effectiveParentIds.length > 1) {
        // Merge/summary node centered below all incoming parents
        const parents = effectiveParentIds.map((id) => nodeById.get(id));
        const avgCenterX =
          parents.reduce((sum, p) => sum + (p.position?.x ?? 0) + getNodeSize(p).width / 2, 0) /
          parents.length;
        const maxBottomY = Math.max(
          ...parents.map((p) => (p.position?.y ?? 0) + getNodeSize(p).height)
        );
        position = {
          x: avgCenterX - presetSize.width / 2,
          y: maxBottomY + 72,
        };
      } else if (effectiveParentIds.length === 1) {
        const parentNode = nodeById.get(effectiveParentIds[0]);
        position = findNonOverlappingChildPosition(parentNode, nodes, edges, {
          nodeWidth: presetSize.width,
          nodeHeight: presetSize.height,
          verticalGap: 72,
          horizontalGap: 48,
        });
      } else if (effectiveChildIds.length > 0) {
        // Header/parent node centered above its outgoing children
        const children = effectiveChildIds.map((id) => nodeById.get(id));
        const avgCenterX =
          children.reduce((sum, c) => sum + (c.position?.x ?? 0) + getNodeSize(c).width / 2, 0) /
          children.length;
        const minTopY = Math.min(...children.map((c) => c.position?.y ?? 0));
        position = {
          x: avgCenterX - presetSize.width / 2,
          y: minTopY - presetSize.height - 72,
        };
      } else {
        position = findRootPosition(nodes, presetSize.width, presetSize.height);
      }

      // Remove direct p->c edges being split; reject any new cycle created by p->new->c
      let workingEdges = edges;
      if (effectiveParentIds.length > 0 && effectiveChildIds.length > 0) {
        const pSet = new Set(effectiveParentIds);
        const cSet = new Set(effectiveChildIds);
        workingEdges = edges.filter((e) => !(pSet.has(e.source) && cSet.has(e.target)));

        for (const pid of effectiveParentIds) {
          for (const cid of effectiveChildIds) {
            if (wouldCreateCycle(pid, cid, workingEdges)) {
              return fail(
                tool,
                `Connecting ${pid} -> ${newId} -> ${cid} would create a cycle.`,
                nodes,
                edges
              );
            }
          }
        }
      }

      const newNode = buildNewNode({
        id: newId,
        title,
        content,
        upperLabel,
        position,
        isRoot: Boolean(args.isRoot),
        isFinal: Boolean(args.isFinal),
        stylePatch,
      });

      const nextNodes = [...nodes, newNode];
      const nextEdges = [...workingEdges];

      for (const pid of effectiveParentIds) {
        nextEdges.push({
          id: getNextEdgeId(pid, newId, nextEdges),
          source: pid,
          target: newId,
        });
      }
      for (const cid of effectiveChildIds) {
        nextEdges.push({
          id: getNextEdgeId(newId, cid, nextEdges),
          source: newId,
          target: cid,
        });
      }

      let summary;
      if (effectiveParentIds.length > 0 && effectiveChildIds.length > 0) {
        summary = `Created ${newId} ("${title}") between ${effectiveParentIds.join(', ')} and ${effectiveChildIds.join(', ')}`;
      } else if (effectiveParentIds.length > 0) {
        summary = `Created ${newId} ("${title}") below ${effectiveParentIds.join(', ')}`;
      } else if (effectiveChildIds.length > 0) {
        summary = `Created ${newId} ("${title}") above ${effectiveChildIds.join(', ')}`;
      } else {
        summary = `Created root ${newId} ("${title}")`;
      }

      return ok(tool, summary, nextNodes, nextEdges, {
        mutated: true,
        data: {
          nodeId: newId,
          insertMode: effectiveParentIds.length > 0 && effectiveChildIds.length > 0 ? 'between' : insertMode,
          title,
          parentId: effectiveParentIds[0] || null,
          childId: effectiveChildIds[0] || null,
          parentIds: effectiveParentIds,
          childIds: effectiveChildIds,
        },
      });
    }

    case 'insert_between': {
      const sourceId = typeof args.sourceId === 'string' ? args.sourceId.trim() : '';
      const targetId = typeof args.targetId === 'string' ? args.targetId.trim() : '';
      const title = resolveTitleArg(args);

      if (!sourceId || !targetId) {
        return fail(tool, 'Both "sourceId" and "targetId" are required.', nodes, edges);
      }
      if (!title) {
        return fail(tool, 'Missing required non-empty parameter "title".', nodes, edges);
      }
      if (!nodeById.has(sourceId)) {
        return fail(tool, `Source node "${sourceId}" not found.`, nodes, edges);
      }
      if (!nodeById.has(targetId)) {
        return fail(tool, `Target node "${targetId}" not found.`, nodes, edges);
      }
      const edgeExists = edges.some((e) => e.source === sourceId && e.target === targetId);
      if (!edgeExists) {
        return fail(tool, `No direct edge exists from "${sourceId}" to "${targetId}".`, nodes, edges);
      }

      return executeGraphCommand(
        'create_node',
        {
          id: args.id,
          title,
          content: resolveContentArg(args),
          parentId: sourceId,
          childId: targetId,
          insertMode: 'between',
          styleConfig: args.styleConfig,
        },
        { nodes, edges }
      );
    }

    case 'update_node': {
      const nodeId = typeof args.nodeId === 'string' ? args.nodeId.trim() : '';
      if (!nodeId) return fail(tool, 'Missing required parameter "nodeId".', nodes, edges);
      const target = nodeById.get(nodeId);
      if (!target) return fail(tool, `Node "${nodeId}" not found.`, nodes, edges);

      const hasStyle = Object.prototype.hasOwnProperty.call(args, 'styleConfig');
      const styleResult = hasStyle ? validateStylePatch(args.styleConfig) : { ok: true, value: undefined };
      if (!styleResult.ok) return fail(tool, styleResult.error, nodes, edges);

      const title = resolveTitleArg(args);
      const content = resolveContentArg(args);
      const hasUpper = Object.prototype.hasOwnProperty.call(args, 'upperLabel');
      const hasRoot = typeof args.isRoot === 'boolean';
      const hasFinal = typeof args.isFinal === 'boolean';
      const hasMin = typeof args.isMinimized === 'boolean';

      const changedFields = [];
      let updatedNode = {
        ...target,
        data: { ...target.data },
        style: target.style ? { ...target.style } : undefined,
      };

      if (title !== undefined && title !== target.data?.windowLabel) {
        updatedNode.data.windowLabel = title || 'Untitled';
        changedFields.push('title');
      }
      if (content !== undefined && content !== target.data?.label) {
        updatedNode.data.label = content;
        changedFields.push('content');
      }
      if (hasUpper) {
        if (args.upperLabel === null || (typeof args.upperLabel === 'string' && args.upperLabel.trim() === '')) {
          if (updatedNode.data.upperLabel !== undefined) {
            delete updatedNode.data.upperLabel;
            changedFields.push('upperLabel');
          }
        } else if (typeof args.upperLabel === 'string') {
          const nextUpper = args.upperLabel.trim();
          if (nextUpper !== target.data?.upperLabel) {
            updatedNode.data.upperLabel = nextUpper;
            changedFields.push('upperLabel');
          }
        }
      }
      if (hasRoot && Boolean(target.data?.isRoot) !== args.isRoot) {
        updatedNode.data.isRoot = args.isRoot;
        changedFields.push('isRoot');
      }
      if (hasFinal && Boolean(target.data?.isFinal) !== args.isFinal) {
        updatedNode.data.isFinal = args.isFinal;
        changedFields.push('isFinal');
      }

      if (hasStyle && (styleResult.value === null || Object.keys(styleResult.value).length > 0)) {
        const prevSparse = JSON.stringify(pruneStyleConfig(updatedNode.data?.styleConfig) || null);
        const styledNode = applyStylePatch(updatedNode, styleResult.value, {
          fallbackWidth: DEFAULT_NODE_W,
          fallbackHeight: DEFAULT_NODE_H,
        });
        const nextSparse = JSON.stringify(pruneStyleConfig(styledNode.data?.styleConfig) || null);
        if (prevSparse !== nextSparse) {
          updatedNode = styledNode;
          changedFields.push(styleResult.value === null ? 'style(reset)' : 'style');
        }
      }

      let hiddenMap = null;
      if (hasMin && Boolean(updatedNode.data?.isLocallyMinimized) !== args.isMinimized) {
        const currentH =
          updatedNode.style?.height ??
          updatedNode.height ??
          updatedNode.data?._savedHeight ??
          DEFAULT_NODE_H;
        const savedH = updatedNode.data?._savedHeight ?? currentH;
        const nextH = args.isMinimized ? MINIMIZED_HEIGHT : savedH;
        updatedNode = {
          ...updatedNode,
          height: nextH,
          style: { ...(updatedNode.style || {}), height: nextH },
          data: {
            ...updatedNode.data,
            isLocallyMinimized: args.isMinimized,
            _savedHeight: args.isMinimized ? currentH : savedH,
          },
        };
        const descendants = args.isMinimized
          ? new Set(getDescendants(nodeId, edges))
          : collectExpandableDescendantIds(nodeId, nodeById, edges);
        if (descendants.size > 0) {
          hiddenMap = descendants;
        }
        changedFields.push(args.isMinimized ? 'minimized' : 'expanded');
      }

      if (changedFields.length === 0) {
        return ok(tool, `No changes applied to ${nodeId}`, nodes, edges, {
          mutated: false,
          data: { nodeId, changedFields: [] },
        });
      }

      const nextNodes = nodes.map((n) => {
        if (n.id === nodeId) return updatedNode;
        if (hiddenMap && hiddenMap.has(n.id)) {
          return { ...n, hidden: args.isMinimized };
        }
        return n;
      });

      return ok(
        tool,
        `Updated ${nodeId} (${changedFields.join(', ')})`,
        nextNodes,
        edges,
        { mutated: true, data: { nodeId, changedFields } }
      );
    }

    case 'delete_node': {
      const nodeId = typeof args.nodeId === 'string' ? args.nodeId.trim() : '';
      if (!nodeId) return fail(tool, 'Missing required parameter "nodeId".', nodes, edges);
      if (!nodeById.has(nodeId)) return fail(tool, `Node "${nodeId}" not found.`, nodes, edges);

      const cascade = Boolean(args.cascade);
      const deleteSet = cascade
        ? new Set([nodeId, ...getDescendants(nodeId, edges)])
        : getCascadeDeleteIds([nodeId], nodes, edges);

      const nextNodes = nodes.filter((n) => !deleteSet.has(n.id));
      const nextEdges = edges.filter((e) => !deleteSet.has(e.source) && !deleteSet.has(e.target));
      const deletedIds = Array.from(deleteSet);

      const summary =
        deletedIds.length === 1
          ? `Deleted node ${nodeId}`
          : `Deleted ${nodeId} and ${deletedIds.length - 1} descendant${deletedIds.length - 1 === 1 ? '' : 's'}`;

      return ok(tool, summary, nextNodes, nextEdges, {
        mutated: true,
        data: { deletedIds, cascade },
      });
    }

    case 'move_node': {
      const nodeId = typeof args.nodeId === 'string' ? args.nodeId.trim() : '';
      if (!nodeId) return fail(tool, 'Missing required parameter "nodeId".', nodes, edges);
      const target = nodeById.get(nodeId);
      if (!target) return fail(tool, `Node "${nodeId}" not found.`, nodes, edges);

      const currX = target.position?.x ?? 0;
      const currY = target.position?.y ?? 0;
      let nextX = currX;
      let nextY = currY;

      if (typeof args.relativeToId === 'string' && args.relativeToId.trim()) {
        const anchorId = args.relativeToId.trim();
        const anchor = nodeById.get(anchorId);
        if (!anchor) return fail(tool, `Anchor node "${anchorId}" not found.`, nodes, edges);
        const side = args.side || 'below';
        if (!MOVE_SIDES.has(side)) {
          return fail(tool, `Invalid side "${side}". Use "below", "above", "left", or "right".`, nodes, edges);
        }
        const gap = isFiniteNumber(args.gap) ? Math.max(16, Math.min(600, args.gap)) : 64;
        const anchorSize = getNodeSize(anchor);
        const targetSize = getNodeSize(target);
        const ax = anchor.position?.x ?? 0;
        const ay = anchor.position?.y ?? 0;

        if (side === 'below') {
          nextX = ax;
          nextY = ay + anchorSize.height + gap;
        } else if (side === 'above') {
          nextX = ax;
          nextY = ay - targetSize.height - gap;
        } else if (side === 'right') {
          nextX = ax + anchorSize.width + gap;
          nextY = ay;
        } else {
          nextX = ax - targetSize.width - gap;
          nextY = ay;
        }
      } else if (args.x !== undefined || args.y !== undefined) {
        if (args.x !== undefined && !isFiniteNumber(args.x)) {
          return fail(tool, 'x must be a finite number.', nodes, edges);
        }
        if (args.y !== undefined && !isFiniteNumber(args.y)) {
          return fail(tool, 'y must be a finite number.', nodes, edges);
        }
        nextX = args.x !== undefined ? args.x : currX;
        nextY = args.y !== undefined ? args.y : currY;
      } else if (args.dx !== undefined || args.dy !== undefined) {
        if (args.dx !== undefined && !isFiniteNumber(args.dx)) {
          return fail(tool, 'dx must be a finite number.', nodes, edges);
        }
        if (args.dy !== undefined && !isFiniteNumber(args.dy)) {
          return fail(tool, 'dy must be a finite number.', nodes, edges);
        }
        nextX = currX + (args.dx !== undefined ? args.dx : 0);
        nextY = currY + (args.dy !== undefined ? args.dy : 0);
      } else {
        return fail(tool, 'Provide x/y, dx/dy, or relativeToId (+ optional side).', nodes, edges);
      }

      nextX = Math.round(nextX);
      nextY = Math.round(nextY);
      const nextNodes = nodes.map((n) =>
        n.id === nodeId ? { ...n, position: { x: nextX, y: nextY } } : n
      );

      return ok(tool, `Moved ${nodeId} to (${nextX}, ${nextY})`, nextNodes, edges, {
        mutated: true,
        data: { nodeId, position: { x: nextX, y: nextY } },
      });
    }

    case 'connect_nodes': {
      const sourceId = typeof args.sourceId === 'string' ? args.sourceId.trim() : '';
      const targetId = typeof args.targetId === 'string' ? args.targetId.trim() : '';
      if (!sourceId || !targetId) {
        return fail(tool, 'Both "sourceId" and "targetId" are required.', nodes, edges);
      }
      if (!nodeById.has(sourceId)) {
        return fail(tool, `Source node "${sourceId}" not found.`, nodes, edges);
      }
      if (!nodeById.has(targetId)) {
        return fail(tool, `Target node "${targetId}" not found.`, nodes, edges);
      }
      if (edges.some((e) => e.source === sourceId && e.target === targetId)) {
        return fail(tool, `Edge ${sourceId} -> ${targetId} already exists.`, nodes, edges);
      }
      if (wouldCreateCycle(sourceId, targetId, edges)) {
        return fail(
          tool,
          `Rejected cycle: connecting ${sourceId} -> ${targetId} would create a loop.`,
          nodes,
          edges
        );
      }

      const newEdge = {
        id: getNextEdgeId(sourceId, targetId, edges),
        source: sourceId,
        target: targetId,
      };
      return ok(tool, `Connected ${sourceId} -> ${targetId}`, nodes, [...edges, newEdge], {
        mutated: true,
        data: { edgeId: newEdge.id, sourceId, targetId },
      });
    }

    case 'disconnect_nodes': {
      const sourceId = typeof args.sourceId === 'string' ? args.sourceId.trim() : '';
      const targetId = typeof args.targetId === 'string' ? args.targetId.trim() : '';
      if (!sourceId || !targetId) {
        return fail(tool, 'Both "sourceId" and "targetId" are required.', nodes, edges);
      }
      const nextEdges = edges.filter((e) => !(e.source === sourceId && e.target === targetId));
      if (nextEdges.length === edges.length) {
        return fail(tool, `No edge found from "${sourceId}" to "${targetId}".`, nodes, edges);
      }
      return ok(tool, `Disconnected ${sourceId} -> ${targetId}`, nodes, nextEdges, {
        mutated: true,
        data: { sourceId, targetId },
      });
    }

    case 'auto_layout': {
      const direction = args.direction === 'LR' ? 'LR' : 'TB';
      const rankSep = isFiniteNumber(args.rankSep)
        ? Math.max(24, Math.min(300, Math.round(args.rankSep)))
        : 96;
      const nodeSep = isFiniteNumber(args.nodeSep)
        ? Math.max(16, Math.min(240, Math.round(args.nodeSep)))
        : 64;

      const visibleNodes = nodes.filter((n) => !n.hidden);
      if (visibleNodes.length === 0) {
        return ok(tool, 'No visible nodes to arrange', nodes, edges, {
          mutated: false,
          data: { direction, count: 0 },
        });
      }

      const layoutedVisible = getLayoutedNodes(visibleNodes, edges, {
        direction,
        nodeWidth: DEFAULT_NODE_W,
        nodeHeight: DEFAULT_NODE_H,
        rankSep,
        nodeSep,
      });
      const layoutedById = new Map(layoutedVisible.map((n) => [n.id, n]));
      const nextNodes = nodes.map((n) => {
        const moved = layoutedById.get(n.id);
        return moved
          ? {
              ...n,
              position: {
                x: Math.round(moved.position.x),
                y: Math.round(moved.position.y),
              },
            }
          : n;
      });

      return ok(
        tool,
        `Auto-arranged ${visibleNodes.length} node${visibleNodes.length === 1 ? '' : 's'} (${direction})`,
        nextNodes,
        edges,
        { mutated: true, data: { direction, count: visibleNodes.length } }
      );
    }

    case 'generate_tree': {
      if (!isFiniteNumber(args.layers) || args.layers < 1 || !Number.isInteger(args.layers)) {
        return fail(tool, '"layers" must be a positive integer.', nodes, edges);
      }
      const layers = args.layers;
      const branchingFactor =
        args.branchingFactor === undefined ? 2 : args.branchingFactor;
      if (
        !isFiniteNumber(branchingFactor) ||
        !Number.isInteger(branchingFactor) ||
        branchingFactor < 1 ||
        branchingFactor > 20
      ) {
        return fail(tool, '"branchingFactor" must be an integer between 1 and 20.', nodes, edges);
      }

      const direction = args.direction === 'LR' ? 'LR' : 'TB';
      const maxNodesCap = isFiniteNumber(args.maxNodes)
        ? Math.max(1, Math.min(MAX_GENERATED_NODES, Math.floor(args.maxNodes)))
        : MAX_GENERATED_NODES;

      let existingRoot = null;
      if (typeof args.rootId === 'string' && args.rootId.trim()) {
        existingRoot = nodeById.get(args.rootId.trim()) || null;
        if (!existingRoot) {
          return fail(tool, `Root node "${args.rootId.trim()}" not found.`, nodes, edges);
        }
      }

      const totalTreeNodes = computeExpectedTreeNodes(layers, branchingFactor);
      const newNodesNeeded = existingRoot ? totalTreeNodes - 1n : totalTreeNodes;
      if (newNodesNeeded > BigInt(maxNodesCap)) {
        return fail(
          tool,
          `Requested ${layers}-layer tree (branching ${branchingFactor}) needs ${formatBigIntWithCommas(newNodesNeeded)} new nodes (${formatBigIntWithCommas(totalTreeNodes)} total), exceeding cap of ${formatBigIntWithCommas(maxNodesCap)}.`,
          nodes,
          edges
        );
      }

      const styleResult = validateStylePatch(args.styleConfig);
      if (!styleResult.ok) return fail(tool, styleResult.error, nodes, edges);
      const baseStylePatch = styleResult.value === null ? undefined : styleResult.value;

      let perLayerColors = null;
      if (args.perLayerColors !== undefined) {
        if (!Array.isArray(args.perLayerColors) || args.perLayerColors.length === 0) {
          return fail(tool, '"perLayerColors" must be a non-empty array of valid color IDs.', nodes, edges);
        }
        for (const color of args.perLayerColors) {
          if (!COLOR_IDS.has(color)) {
            return fail(tool, `Invalid color "${color}" in perLayerColors.`, nodes, edges);
          }
        }
        perLayerColors = args.perLayerColors;
      }

      const titlePattern =
        typeof args.titlePattern === 'string' && args.titlePattern.trim()
          ? args.titlePattern
          : 'L{layer}-{index}';
      const contentPattern =
        typeof args.contentPattern === 'string' ? args.contentPattern : '';

      const presetSize =
        baseStylePatch && baseStylePatch.sizePreset
          ? getSizePreset(baseStylePatch.sizePreset)
          : { width: DEFAULT_NODE_W, height: DEFAULT_NODE_H };
      const nodeW = presetSize.width;
      const nodeH = presetSize.height;
      const crossSize = direction === 'TB' ? nodeW : nodeH;
      const mainSize = direction === 'TB' ? nodeH : nodeW;
      const crossGap = 40;
      const mainGap = 88;
      const crossPitch = crossSize + crossGap;
      const mainPitch = mainSize + mainGap;

      const leafCount = Number(BigInt(branchingFactor) ** BigInt(layers - 1));
      const totalCrossSpan = leafCount * crossPitch - crossGap;

      let originCross;
      let originMain;
      if (existingRoot) {
        const rSize = getNodeSize(existingRoot);
        const rCenterCross =
          direction === 'TB'
            ? (existingRoot.position?.x ?? 0) + rSize.width / 2
            : (existingRoot.position?.y ?? 0) + rSize.height / 2;
        originCross = rCenterCross - totalCrossSpan / 2;
        originMain =
          direction === 'TB'
            ? (existingRoot.position?.y ?? 0) + rSize.height + mainGap - mainPitch
            : (existingRoot.position?.x ?? 0) + rSize.width + mainGap - mainPitch;
      } else {
        const rootPos = findRootPosition(nodes, nodeW, nodeH);
        originCross = direction === 'TB' ? rootPos.x : rootPos.y;
        originMain = direction === 'TB' ? rootPos.y : rootPos.x;
      }

      const allocId = createIdAllocator(nodes, 'node_');
      const rng = createRng(args.seed);
      const createdNodes = [];
      const createdEdges = [];
      let globalIndex = 0;

      // Track only the previous layer for strict O(N) memory and speed
      let prevLayer = [];
      const buildLayerStyle = (layer) => {
        if (!perLayerColors && !baseStylePatch) return undefined;
        const patch = { ...(baseStylePatch || {}) };
        if (perLayerColors) {
          patch.color = perLayerColors[(layer - 1) % perLayerColors.length];
        }
        return patch;
      };

      let effectiveRootId = existingRoot ? existingRoot.id : null;

      for (let layer = 1; layer <= layers; layer += 1) {
        const count = Math.pow(branchingFactor, layer - 1);
        const span = Math.pow(branchingFactor, layers - layer);
        const currentLayer = [];
        const layerStyle = buildLayerStyle(layer);

        for (let i = 0; i < count; i += 1) {
          if (layer === 1 && existingRoot) {
            currentLayer.push({
              id: existingRoot.id,
              title: existingRoot.data?.windowLabel || existingRoot.id,
            });
            continue;
          }

          globalIndex += 1;
          const id = allocId();
          const parentInfo = layer > 1 ? prevLayer[Math.floor(i / branchingFactor)] : null;
          const parentTitle = parentInfo ? parentInfo.title : '';
          const vars = createNodeTemplateVars(
            {
              layer,
              index: i + 1,
              globalIndex,
              parentTitle,
              id,
            },
            rng
          );

          const title =
            layer === 1 && typeof args.rootTitle === 'string' && args.rootTitle.trim()
              ? applyTemplate(args.rootTitle.trim(), vars, rng)
              : applyTemplate(titlePattern, vars, rng) || id;
          const content = contentPattern ? applyTemplate(contentPattern, vars, rng) : '';

          const centerCross =
            originCross + (i * span + (span - 1) / 2) * crossPitch + crossSize / 2;
          const posMain = originMain + (layer - 1) * mainPitch;
          const position =
            direction === 'TB'
              ? { x: centerCross - nodeW / 2, y: posMain }
              : { x: posMain, y: centerCross - nodeH / 2 };

          const newNode = buildNewNode({
            id,
            title,
            content,
            position,
            isRoot: layer === 1 && !existingRoot,
            stylePatch: layerStyle,
          });
          createdNodes.push(newNode);
          currentLayer.push({ id, title });

          if (layer === 1) effectiveRootId = id;
          if (parentInfo) {
            createdEdges.push({
              id: `edge_${parentInfo.id}_${id}`,
              source: parentInfo.id,
              target: id,
            });
          }
        }
        prevLayer = currentLayer;
      }

      if (createdNodes.length === 0) {
        return ok(tool, 'No new nodes generated (1-layer tree attached to existing root).', nodes, edges, {
          mutated: false,
          data: { rootId: effectiveRootId, createdNodes: 0, createdEdges: 0, layers, leafCount: 1 },
        });
      }

      const nextNodes = [...nodes, ...createdNodes];
      const nextEdges = [...edges, ...createdEdges];
      const summary = `Generated ${layers}-layer tree (branching ${branchingFactor}): +${createdNodes.length} nodes, +${createdEdges.length} edges (${leafCount} leaves, root ${effectiveRootId})`;

      return ok(tool, summary, nextNodes, nextEdges, {
        mutated: true,
        data: {
          rootId: effectiveRootId,
          createdNodes: createdNodes.length,
          createdEdges: createdEdges.length,
          layers,
          branchingFactor,
          leafCount,
          direction,
        },
      });
    }

    case 'expand_layer': {
      if (nodes.length === 0) {
        return fail(tool, 'Graph is empty; nothing to expand.', nodes, edges);
      }

      const countPerNode = args.countPerNode === undefined ? 2 : args.countPerNode;
      if (
        !isFiniteNumber(countPerNode) ||
        !Number.isInteger(countPerNode) ||
        countPerNode < 1 ||
        countPerNode > 20
      ) {
        return fail(tool, '"countPerNode" must be an integer between 1 and 20.', nodes, edges);
      }

      const targetSpec = args.target === undefined ? 'leaves' : args.target;
      let targetNodes = [];
      if (targetSpec === 'leaves') {
        const hasOutgoing = new Set(edges.map((e) => e.source));
        targetNodes = nodes.filter((n) => !n.hidden && !hasOutgoing.has(n.id));
      } else if (Array.isArray(targetSpec)) {
        const seen = new Set();
        for (const rawId of targetSpec) {
          if (typeof rawId !== 'string' || !rawId.trim()) {
            return fail(tool, 'Each target ID must be a non-empty string.', nodes, edges);
          }
          const id = rawId.trim();
          const node = nodeById.get(id);
          if (!node) return fail(tool, `Target node "${id}" not found.`, nodes, edges);
          if (!seen.has(id)) {
            seen.add(id);
            targetNodes.push(node);
          }
        }
      } else {
        return fail(tool, '"target" must be "leaves" or an array of node IDs.', nodes, edges);
      }

      if (targetNodes.length === 0) {
        return fail(tool, 'No matching target nodes found to expand.', nodes, edges);
      }

      const toCreate = targetNodes.length * countPerNode;
      if (toCreate > MAX_GENERATED_NODES) {
        return fail(
          tool,
          `Expanding ${targetNodes.length} nodes by ${countPerNode} needs ${formatBigIntWithCommas(BigInt(toCreate))} new nodes, exceeding cap of ${formatBigIntWithCommas(BigInt(MAX_GENERATED_NODES))}.`,
          nodes,
          edges
        );
      }

      const styleResult = validateStylePatch(args.styleConfig);
      if (!styleResult.ok) return fail(tool, styleResult.error, nodes, edges);
      const stylePatch = styleResult.value === null ? undefined : styleResult.value;

      const titlePattern =
        typeof args.titlePattern === 'string' && args.titlePattern.trim()
          ? args.titlePattern
          : 'L{layer}-{index}';
      const contentPattern =
        typeof args.contentPattern === 'string' ? args.contentPattern : '';

      const layerById = computeNodeLayers(nodes, edges);
      const presetSize =
        stylePatch && stylePatch.sizePreset
          ? getSizePreset(stylePatch.sizePreset)
          : { width: DEFAULT_NODE_W, height: DEFAULT_NODE_H };
      const nodeW = presetSize.width;
      const nodeH = presetSize.height;
      const hGap = 36;
      const vGap = 88;
      const pitchX = nodeW + hGap;

      // Sort targets left-to-right and sweep once for zero horizontal overlaps
      const sortedTargets = [...targetNodes].sort(
        (a, b) => (a.position?.x ?? 0) - (b.position?.x ?? 0)
      );
      const maxParentBottomY = Math.max(
        ...sortedTargets.map((n) => (n.position?.y ?? 0) + getNodeSize(n).height)
      );
      const avgParentCenterX =
        sortedTargets.reduce(
          (sum, n) => sum + (n.position?.x ?? 0) + getNodeSize(n).width / 2,
          0
        ) / sortedTargets.length;
      const totalRowSpan = toCreate * pitchX - hGap;
      const rowStartX = avgParentCenterX - totalRowSpan / 2;
      const rowY = maxParentBottomY + vGap;

      const allocId = createIdAllocator(nodes, 'node_');
      const rng = createRng(args.seed);
      const createdNodes = [];
      const createdEdges = [];
      const edgeIds = new Set(edges.map((e) => e.id));
      let globalIndex = 0;

      for (const parent of sortedTargets) {
        const nextLayer = (layerById.get(parent.id) || 1) + 1;
        const parentTitle = parent.data?.windowLabel || parent.id;
        for (let k = 0; k < countPerNode; k += 1) {
          globalIndex += 1;
          const id = allocId();
          const vars = createNodeTemplateVars(
            {
              layer: nextLayer,
              index: k + 1,
              globalIndex,
              parentTitle,
              id,
            },
            rng
          );
          const title = applyTemplate(titlePattern, vars, rng) || id;
          const content = contentPattern ? applyTemplate(contentPattern, vars, rng) : '';
          const x = rowStartX + (globalIndex - 1) * pitchX;

          createdNodes.push(
            buildNewNode({
              id,
              title,
              content,
              position: { x, y: rowY },
              stylePatch,
            })
          );

          let edgeId = `edge_${parent.id}_${id}`;
          if (edgeIds.has(edgeId)) edgeId = getNextEdgeId(parent.id, id, [...edges, ...createdEdges]);
          edgeIds.add(edgeId);
          createdEdges.push({ id: edgeId, source: parent.id, target: id });
        }
      }

      const nextNodes = [...nodes, ...createdNodes];
      const nextEdges = [...edges, ...createdEdges];
      const summary = `Expanded ${sortedTargets.length} node${sortedTargets.length === 1 ? '' : 's'} by ${countPerNode}: +${createdNodes.length} nodes, +${createdEdges.length} edges`;

      return ok(tool, summary, nextNodes, nextEdges, {
        mutated: true,
        data: {
          parentCount: sortedTargets.length,
          countPerNode,
          createdNodes: createdNodes.length,
          createdEdges: createdEdges.length,
        },
      });
    }

    case 'bulk_style_or_update': {
      if (!isPlainObject(args.filter)) {
        return fail(tool, 'Missing required object parameter "filter".', nodes, edges);
      }
      const filter = args.filter;
      const hasIds = Array.isArray(filter.ids);
      const idFilterSet = hasIds ? new Set(filter.ids.map((id) => String(id).trim())) : null;
      const hasLayer = filter.layer !== undefined;
      if (hasLayer && (!isFiniteNumber(filter.layer) || !Number.isInteger(filter.layer) || filter.layer < 1)) {
        return fail(tool, '"filter.layer" must be a positive integer.', nodes, edges);
      }
      const hasRole = filter.role !== undefined;
      if (hasRole && filter.role !== 'root' && filter.role !== 'leaf') {
        return fail(tool, '"filter.role" must be "root" or "leaf".', nodes, edges);
      }
      const hasPrefix = typeof filter.titlePrefix === 'string' && filter.titlePrefix.length > 0;

      const hasStyle = Object.prototype.hasOwnProperty.call(args, 'styleConfig');
      const styleResult = hasStyle ? validateStylePatch(args.styleConfig) : { ok: true, value: undefined };
      if (!styleResult.ok) return fail(tool, styleResult.error, nodes, edges);

      const hasTitlePattern = typeof args.titlePattern === 'string';
      const hasContentPattern = typeof args.contentPattern === 'string';
      if (!hasStyle && !hasTitlePattern && !hasContentPattern) {
        return fail(tool, 'Provide at least one of styleConfig, titlePattern, or contentPattern.', nodes, edges);
      }

      const hasIncoming = new Set(edges.map((e) => e.target));
      const hasOutgoing = new Set(edges.map((e) => e.source));
      const layerById = hasLayer || hasTitlePattern || hasContentPattern ? computeNodeLayers(nodes, edges) : null;

      const rng = createRng(args.seed);
      let matchedCount = 0;
      let updatedCount = 0;
      const nextNodes = nodes.map((n) => {
        if (idFilterSet && !idFilterSet.has(n.id)) return n;
        if (hasLayer && layerById.get(n.id) !== filter.layer) return n;
        if (hasRole === true) {
          if (filter.role === 'root' && hasIncoming.has(n.id)) return n;
          if (filter.role === 'leaf' && hasOutgoing.has(n.id)) return n;
        }
        if (hasPrefix && !String(n.data?.windowLabel || '').startsWith(filter.titlePrefix)) return n;

        matchedCount += 1;
        const vars = createNodeTemplateVars(
          {
            layer: layerById ? layerById.get(n.id) || 1 : 1,
            index: matchedCount,
            globalIndex: matchedCount,
            parentTitle: '',
            id: n.id,
          },
          rng
        );

        let updated = {
          ...n,
          data: { ...n.data },
          style: n.style ? { ...n.style } : undefined,
        };
        let changed = false;

        if (hasTitlePattern) {
          const nextTitle = applyTemplate(args.titlePattern, vars, rng).trim();
          if (nextTitle && nextTitle !== n.data?.windowLabel) {
            updated.data.windowLabel = nextTitle;
            changed = true;
          }
        }
        if (hasContentPattern) {
          const nextContent = applyTemplate(args.contentPattern, vars, rng);
          if (nextContent !== n.data?.label) {
            updated.data.label = nextContent;
            changed = true;
          }
        }
        if (hasStyle && (styleResult.value === null || Object.keys(styleResult.value).length > 0)) {
          const prevSparse = JSON.stringify(pruneStyleConfig(updated.data?.styleConfig) || null);
          const styled = applyStylePatch(updated, styleResult.value, {
            fallbackWidth: DEFAULT_NODE_W,
            fallbackHeight: DEFAULT_NODE_H,
          });
          const nextSparse = JSON.stringify(pruneStyleConfig(styled.data?.styleConfig) || null);
          if (prevSparse !== nextSparse) {
            updated = styled;
            changed = true;
          }
        }

        if (changed) {
          updatedCount += 1;
          return updated;
        }
        return n;
      });

      return ok(
        tool,
        matchedCount === 0
          ? 'No nodes matched filter'
          : `Updated ${updatedCount}/${matchedCount} matching node${matchedCount === 1 ? '' : 's'}`,
        updatedCount > 0 ? nextNodes : nodes,
        edges,
        {
          mutated: updatedCount > 0,
          data: { matchedCount, updatedCount },
        }
      );
    }

    case 'duplicate_subtree': {
      const nodeId = typeof args.nodeId === 'string' ? args.nodeId.trim() : '';
      if (!nodeId) return fail(tool, 'Missing required parameter "nodeId".', nodes, edges);
      if (!nodeById.has(nodeId)) return fail(tool, `Node "${nodeId}" not found.`, nodes, edges);

      const count = args.count === undefined ? 1 : args.count;
      if (!isFiniteNumber(count) || !Number.isInteger(count) || count < 1 || count > 20) {
        return fail(tool, '"count" must be an integer between 1 and 20.', nodes, edges);
      }

      const subtreeSize = new Set([nodeId, ...getDescendants(nodeId, edges)]).size;
      const totalToClone = subtreeSize * count;
      if (totalToClone > MAX_GENERATED_NODES) {
        return fail(
          tool,
          `Duplicating ${subtreeSize} node(s) x ${count} requires ${formatBigIntWithCommas(BigInt(totalToClone))} nodes, exceeding cap of ${formatBigIntWithCommas(BigInt(MAX_GENERATED_NODES))}.`,
          nodes,
          edges
        );
      }

      const titleSuffix = typeof args.titleSuffix === 'string' ? args.titleSuffix : '';
      const hasOffsetX = isFiniteNumber(args.offsetX);
      const hasOffsetY = isFiniteNumber(args.offsetY);

      let workingNodes = nodes;
      let workingEdges = edges;
      const newRootIds = [];
      let totalClonedNodes = 0;
      let totalClonedEdges = 0;

      for (let c = 0; c < count; c += 1) {
        const res = duplicateSubtree(workingNodes, workingEdges, nodeId, {
          idPrefix: 'node_',
          gapX: 64,
          offsetX: hasOffsetX ? args.offsetX * (c + 1) : undefined,
          offsetY: hasOffsetY ? args.offsetY * (c + 1) : undefined,
          titleSuffix: count > 1 && titleSuffix ? `${titleSuffix} ${c + 1}` : titleSuffix,
          maxNodes: MAX_GENERATED_NODES,
        });
        if (!res.ok) return fail(tool, res.error, nodes, edges);
        workingNodes = res.nextNodes;
        workingEdges = res.nextEdges;
        newRootIds.push(res.rootMap[nodeId]);
        totalClonedNodes += res.clonedNodes.length;
        totalClonedEdges += res.clonedEdges.length;
      }

      const summary =
        count === 1
          ? `Duplicated ${nodeId} (${totalClonedNodes} node${totalClonedNodes === 1 ? '' : 's'}, ${totalClonedEdges} edge${totalClonedEdges === 1 ? '' : 's'}) -> new root ${newRootIds[0]}`
          : `Duplicated ${nodeId} x${count} (+${totalClonedNodes} nodes, +${totalClonedEdges} edges; first root ${newRootIds[0]})`;

      return ok(tool, summary, workingNodes, workingEdges, {
        mutated: true,
        data: {
          sourceRootId: nodeId,
          newRootId: newRootIds[0],
          copies: count,
          clonedCount: totalClonedNodes,
          clonedEdges: totalClonedEdges,
        },
      });
    }

    default:
      return fail(tool, `Unsupported command "${tool}".`, nodes, edges);
  }
}

const FALLBACK_BLOCK_REGEX = /```(?:vnodes-cmd|vnodes-command|vnodes)\s*([\s\S]*?)```/gi;

/**
 * Strictly parse fenced ```vnodes-cmd ... ``` JSON blocks emitted by models
 * without native tool calling. Leaves unrelated code blocks untouched.
 *
 * Accepts either a single command object { tool, args } or an array of them.
 */
export function parseFallbackCommandBlocks(text = '') {
  const input = typeof text === 'string' ? text : '';
  const commands = [];
  const errors = [];
  let hadBlock = false;

  const cleanedText = input
    .replace(FALLBACK_BLOCK_REGEX, (_, rawJson) => {
      hadBlock = true;
      let parsed;
      try {
        parsed = JSON.parse(rawJson.trim());
      } catch (err) {
        errors.push(`Malformed vnodes-cmd JSON block: ${err.message}`);
        return '';
      }

      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        if (commands.length >= MAX_COMMANDS_PER_BLOCK) {
          errors.push(`Exceeded max ${MAX_COMMANDS_PER_BLOCK} commands in one block.`);
          break;
        }
        if (!isPlainObject(item)) {
          errors.push('Each vnodes-cmd entry must be a JSON object.');
          continue;
        }
        const rawTool = item.tool ?? item.name ?? item.command;
        if (typeof rawTool !== 'string' || !VALID_COMMAND_NAMES.has(rawTool.trim())) {
          errors.push(`Unknown or missing command "${String(rawTool ?? '')}".`);
          continue;
        }
        const rawArgs = item.args ?? item.arguments ?? item.params ?? {};
        if (!isPlainObject(rawArgs)) {
          errors.push(`Arguments for "${rawTool}" must be a JSON object.`);
          continue;
        }
        commands.push({
          tool: rawTool.trim(),
          args: rawArgs,
        });
      }
      return '';
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { commands, errors, cleanedText, hadBlock };
}
