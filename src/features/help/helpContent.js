/**
 * Pure editorial content module for the Help / Readit workspace (#/help).
 * Add, edit, or reorder sections here like blog posts with zero JSX changes.
 */

export const HELP_META = {
  eyebrow: 'VNODES GUIDE',
  title: 'Think in Graphs. Build at Speed.',
  subtitle:
    'A calm, zero-backend workspace combining manual thought-mapping, branching multi-model conversations, and procedural graph generation via v-Ai.',
  readTime: '4 min read',
  version: 'v2.0',
};

export const HELP_SECTIONS = [
  {
    id: 'overview',
    label: 'Overview',
    heading: 'Overview & Philosophy',
    lead: 'Linear chat threads force branching ideas into a single scroll. vNodes turns notes and AI conversations into directed acyclic graphs you own completely.',
    paragraphs: [
      'Every workspace runs entirely inside your browser with zero backend server. Your API keys stay in sessionStorage by default (with opt-in localStorage persistence) and are never included in exported JSON files or sent anywhere except directly to OpenRouter.',
      'All boards use plain JSON structures ({ nodes, edges, viewport }), so you can version, back up, edit in the Script panel, or transfer graphs between AutoNode and Canvas cleanly.',
    ],
    highlights: [
      {
        title: 'Zero-Backend Privacy',
        body: 'BYOK OpenRouter keys stay strictly in your browser. Exporting a graph never exports keys or chat memory.',
      },
      {
        title: 'Portable JSON Schema',
        body: 'Every node, connection, styleConfig, and viewport coordinate serializes cleanly for backup or direct editing.',
      },
      {
        title: 'Dual Theme & Motion',
        body: 'Switch Dark and Light themes from the top-left switcher; reduced-motion preferences are respected globally.',
      },
    ],
  },
  {
    id: 'canvas',
    label: 'Canvas',
    heading: 'Canvas Workspace',
    lead: 'Your manual thought-mapping board for diagrams, study outlines, architectures, and quick visual drafts.',
    bullets: [
      'Right-click any blank area to add a node or toggle the minimap. Hold Ctrl and right-click for quick spawning.',
      'Drag from any handle into empty space to spawn and connect a new child (or parent when dragging from a top handle).',
      'Right-click a node to add If/Else/Info children, toggle Root/Final roles, duplicate the entire downstream branch (Shift+D), edit visual styling, or delete.',
      'Path Mode highlights the shortest directed route between any two clicked nodes.',
      'Select one or many nodes (drag-box or Ctrl+A) and open Master Edit in the toolbar to adjust size preset, color, font, font size, shape, and overflow mode together.',
      'Minimize collapses a node to its title bar and hides downstream children while preserving _savedHeight. Deleting a minimized node cascades atomically in one Ctrl+Z step.',
      'Script opens the live JSON editor drawer so you can inspect or paste graph data directly.',
    ],
    action: { label: 'Open Canvas', target: 'canvas' },
  },
  {
    id: 'node-chat',
    label: 'Node Chat',
    heading: 'Node Chat Workspace',
    lead: 'Branch multi-model OpenRouter conversations from any turn without polluting sibling threads.',
    bullets: [
      'Each node inherits causal ancestor memory strictly from its upstream path. Branching from turn 3 never leaks turns 4 through 20 from another branch.',
      'Connecting multiple parent branches into one node synthesizes all upstream contexts in topological order without duplicating shared roots.',
      'Start a disconnected root node anytime for a fresh zero-memory conversation on the same infinite canvas.',
      'Editing an ancestor that already has replies opens the Ancestor Edit dialog: regenerate downstream sequentially, delete below, or flag downstream nodes as stale.',
      'Open the Thread side drawer from the top bar or any node card to read and continue the active branch linearly.',
      'Undo/Redo snapshots are suppressed during live streaming so history stays clean.',
    ],
    action: { label: 'Open Node Chat', target: 'node-chat' },
  },
  {
    id: 'auto-node',
    label: 'AutoNode & v-Ai',
    heading: 'AutoNode & v-Ai Assistant',
    lead: 'Instead of rewriting thousands of JSON tokens per edit, v-Ai inspects a compact outline and emits small validated graph commands.',
    paragraphs: [
      'On a 25-node graph, rewriting full React Flow JSON takes roughly 8,000 tokens per single edit and risks dropping untouched nodes. Sending a compact outline tagged with {root} and {leaf} plus one delta command takes under 400 tokens and never corrupts existing nodes.',
      'v-Ai runs natively on OpenRouter function calling and falls back automatically to strict fenced vnodes-cmd JSON blocks when a free model rejects native tools. Each mutating v-Ai turn commits exactly one Undo/Redo snapshot, so a single Ctrl+Z reverses the entire AI batch cleanly.',
    ],
    bullets: [
      'Fast vs. Smart toggle: Fast defaults to low reasoning effort for quicker, cheaper graph edits. Switch to Smart when planning complex structures.',
      'Active-run protection: Manual node edits lock gently while v-Ai applies steps so concurrent drags never race with AI updates.',
      'Bridge actions: Pull copies your current Canvas board into AutoNode; Send to Canvas transfers your finished AutoNode graph back.',
      'Separate memory: v-Ai conversation memory stays in localStorage separately from exported graph JSON.',
    ],
    action: { label: 'Open AutoNode', target: 'auto-node' },
  },
  {
    id: 'macros',
    label: 'Macros & Random Data',
    heading: 'Procedural Generation & Macros',
    lead: 'Build 1,000+ node trees, expand entire layers, restyle subsets, or clone subtrees in a single tool call with zero extra token loops.',
    bullets: [
      'generate_tree — builds a k-ary tree (or linear chain when branchingFactor is 1) using O(N) closed-form layout up to 1,500 nodes per call. Supports perLayerColors and TB/LR directions.',
      'expand_layer — adds K children beneath every existing leaf or a specified list of node IDs in one non-overlapping horizontal sweep.',
      'bulk_style_or_update — updates or restyles nodes matching ids, 1-based layer, role (root or leaf), or titlePrefix in one pass.',
      'duplicate_subtree — clones any node and its entire downstream branch, preserving internal edges with collision-safe IDs and clean offsets.',
      'Deterministic placeholders: {layer}, {index}, {globalIndex}, {parentTitle}, {id}.',
      'Random placeholders (resolved consistently per node): {gender}, {firstName}, {lastName}, {fullName}, {pick:a|b|c}, {rand:min-max}.',
    ],
    prompts: [
      {
        label: '10-layer binary tree with random people (1,023 nodes)',
        text: 'Build a 10-layer binary tree where each node has 2 children, with random full names as titles and description containing matching gender and random age between 18 and 65.',
      },
      {
        label: 'Multi-parent summary below leaves',
        text: 'Add a blue Summary node and connect the existing leaf nodes into it.',
      },
      {
        label: 'Styled layer-colored architecture tree',
        text: 'Generate a 4-layer tree with branching factor 3, root titled "Platform", colored blue, teal, emerald, and slate per layer.',
      },
      {
        label: 'Bulk highlight all leaves',
        text: 'Restyle every leaf node to emerald with compact size and add content "Status: {pick:Ready|Pending|Blocked}".',
      },
      {
        label: 'Clone a subtree side by side',
        text: 'Duplicate the subtree rooted at node_2 twice with title suffix " Copy".',
      },
    ],
  },
  {
    id: 'shortcuts',
    label: 'Shortcuts',
    heading: 'Keyboard & Trackpad Shortcuts',
    lead: 'Designed for trackpad-first navigation and fast keyboard-driven editing across all workspaces.',
    table: {
      columns: ['Shortcut', 'Action', 'Scope'],
      rows: [
        ['Alt + 1 / 2 / 3 / 4', 'Switch between Canvas, Node Chat, AutoNode, and Help', 'Global'],
        ['Shift + D', 'Duplicate selected node(s) and full downstream branch', 'Canvas, AutoNode, Node Chat'],
        ['Ctrl / Cmd + A', 'Select all visible nodes', 'Canvas, AutoNode, Node Chat'],
        ['Ctrl / Cmd + Z', 'Undo last edit (or entire v-Ai turn in one step)', 'Canvas, AutoNode, Node Chat'],
        ['Ctrl / Cmd + Y or Shift + Z', 'Redo', 'Canvas, AutoNode, Node Chat'],
        ['Delete', 'Delete selected node(s) (cascades minimized subtrees)', 'Canvas, AutoNode'],
        ['Ctrl / Cmd + Right-Click', 'Quick-spawn a new node at cursor', 'Canvas, Node Chat'],
        ['Two-finger scroll', 'Free pan across the infinite canvas', 'Canvas, AutoNode, Node Chat'],
        ['Pinch or Ctrl / Cmd + Scroll', 'Zoom in and out', 'Canvas, AutoNode, Node Chat'],
        ['Esc', 'Close modals, menus, or stop an active v-Ai turn', 'Global'],
      ],
    },
  },
  {
    id: 'workflows',
    label: 'Workflows',
    heading: 'Potential & Example Workflows',
    lead: 'Where graph thinking outperforms linear documents and chat windows.',
    highlights: [
      {
        title: 'Prompt Comparison Lab',
        body: 'In Node Chat, branch two sibling turns from the same context using different models, compare answers side by side, then merge both into a synthesis node.',
      },
      {
        title: 'System & Decision Trees',
        body: 'Draft core flow in AutoNode with v-Ai, pull into Canvas for manual tuning, duplicate branches with Shift+D for variant scenarios, and export JSON to version control.',
      },
      {
        title: 'Large Dataset Prototypes',
        body: 'Use generate_tree with {fullName}, {gender}, {pick:...}, and {rand:...} to spin up 1,000+ node org charts, test trees, or mock datasets instantaneously.',
      },
      {
        title: 'Research & Study Maps',
        body: 'Keep high-level concepts collapsed with minimize while drilling deep into one branch, expanding only the section you are studying.',
      },
    ],
  },
];
