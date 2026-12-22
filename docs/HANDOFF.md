# vNodes Handoff (Post-Phase 2: Theme, Polish & Motion)

## Completed
Pending git commit (all changes are uncommitted in the working tree).

### Phase 1 (Canvas Foundations)
1. **Edge-snapping draggable toolbar with 2D tab-bar collision** (`src/components/Toolbar.jsx`)
   - Snaps to nearest viewport edge (`left`, `right`, `top`, `bottom`) or directly beside `.product-tabs` right edge (`header-right`).
   - 2D AABB collision against `.product-tabs` (`EDGE_MARGIN = 12`, `HEADER_CLEARANCE = 8`) so the toolbar slides beside the tab bar without hitting a full-width top wall.
   - Re-clamps on resize/collapse; flips tooltips upward when docked to `bottom` (`.toolbar--dock-bottom`).
2. **Cascade delete for minimized/collapsed nodes** (`src/utils/graphHelpers.js`, `src/App.jsx`, `src/components/CustomNode.jsx`)
   - `getCascadeDeleteIds` cascades full downstream subtree when `isLocallyMinimized === true`, and only cascades into `hidden === true` children otherwise.
   - Atomic single-snapshot Undo/Redo across all 3 Canvas delete paths (`ContextMenu`, close button via `nodeDelete` event, `Delete` key via `handleNodesChange`).
3. **Shared React Flow config & keyboard shortcuts** (`src/utils/canvasShared.js`)
   - `SHARED_REACT_FLOW_PROPS` (trackpad-first `panOnScroll`, `panOnScrollMode: 'free'`, `zoomOnScroll: false`, `zoomOnPinch: true`, `zoomActivationKeyCode: ['Control', 'Meta']`, `proOptions: { hideAttribution: true }`) applied to both Canvas and Node Chat.
   - `handleCanvasKeyboardShortcut` + `selectAllVisibleNodes` + `isEditableElement` applied to both Canvas and Node Chat (`Ctrl/Cmd+A`, `Ctrl/Cmd+Z`, `Ctrl/Cmd+Y`, `Ctrl/Cmd+Shift+Z`).
   - `nowheel` added to scrollable areas in `CustomNode.jsx` and `ChatNode.jsx`.

### Phase 2 (Dark & Light Theme, Maximized Node, Motion)
1. **Complete Dark & Light theme system** (`index.html`, `src/index.css`, `src/App.jsx`, `src/components/ProductTabs.jsx`, `GEMINI.md`)
   - Persisted in `localStorage` under key `vnodes.theme` (`'dark'` default, `'light'`).
   - Flash-free inline `<script>` in `index.html` sets `document.documentElement.dataset.theme` before first paint.
   - Compact `Sun` / `Moon` toggle button (`lucide-react`) added inside `.product-tabs`.
   - Zero hard-coded colors remain in `src/**/*.js` / `src/**/*.jsx`; only 4 intentional contrast-locked values remain outside CSS token blocks (dark tooltip surface border/ink and `#ffffff` on solid red danger buttons).
   - Refined Light mode to matte drafting-paper gray-slate canvas (`#e7ebf0`, dots `rgba(15, 23, 42, 0.18)`) with crisp `#ffffff`/`#fcfcfd` cards, `#f3f5f8` node title bars, `#64748b` placeholder ink, softened window dots with subtle neutral rings, and tighter low-spread shadows. Dark mode was left unchanged.
   - Updated `GEMINI.md` visual rule to document restrained Dark and Light themes.
2. **Polished maximized node modal & icon review** (`src/App.jsx`, `src/components/CustomNode.jsx`, `src/index.css`)
   - Replaced harsh red close circle with cohesive header strip, `NODE` pill, subtle bordered `Minimize2` (restore) and `X` buttons, footer hint with character count, click-outside and `Escape` close, and themed scrollbars.
   - Replaced non-functional Tailwind-like `NodeResizer` class names in `CustomNode.jsx` with `.node-resizer-line` and `.node-resizer-handle`.
   - Replaced inline colors in `ConfirmDialog.jsx`, `ContextMenu.jsx`, `App.jsx`, and `NodeChatWorkspace.jsx` with theme tokens/classes.
   - No custom artwork/brand mark warranted, so no `IMAGE_ASSET_NEEDED` handoff was triggered.
3. **Node Chat top-bar slide** (`src/features/node-chat/NodeChatWorkspace.jsx`, `src/index.css`)
   - Uses `--nc-drawer-width: 400px` and measured `--nc-thread-btn-width`. When the Branch Thread drawer opens on desktop (`> 960px`), `.nc-hud-bar--shifted` translates left by `drawerWidth - threadBtnWidth - 12px`, removing the hidden `Thread` pill's dead space so `Set Key` ends neatly `12px` left of the drawer's left border on the exact same `320ms cubic-bezier(0.22, 1, 0.36, 1)` curve as the morph.
   - On `<= 960px`, HUD stays clamped within the viewport while the drawer overlays from the right.
4. **True `Thread` pill -> Drawer geometry morph** (`src/features/node-chat/NodeChatWorkspace.jsx`, `src/features/node-chat/ThreadDrawer.jsx`, `src/features/node-chat/ChatNode.jsx`, `src/index.css`)
   - Animates real `top`, `right`, `width`, `height`, `border-radius`, `background-color`, `border-width`, `border-color`, and `box-shadow` (no `scaleX`/`scaleY` distortion) over `320ms cubic-bezier(0.22, 1, 0.36, 1)`.
   - Opens from either the top-bar `Thread` pill or any `ChatNode` card button; closing via `X` or `Esc` always contracts back into the top-bar `Thread` pill rect.
   - Sequences `.nc-drawer-pill-ghost` and `.nc-drawer-inner` opacity so the pill label exits in the first `80ms`, drawer body fades/settles in over the final ~55%, and on close body fades out in `90ms` before the shell contracts and hands off seamlessly to the real `Thread` button (`visibility: hidden` while morphing/open so `Set Key` never jumps).
5. **Directional tab transition & sliding active highlight** (`src/components/ProductTabs.jsx`, `src/App.jsx`, `src/index.css`)
   - `.product-tab-indicator` slides horizontally via measured `translateX` and `width`.
   - Canvas -> Node Chat slides incoming from right / outgoing to left; Node Chat -> Canvas reverses.
   - Only one React Flow instance remains mounted once the `280ms` transition settles.
   - `NodeChatWorkspace` receives `isActive={activePage === 'node-chat'}` and aborts in-flight streams immediately when leaving the tab or on unmount.
   - `@media (prefers-reduced-motion: reduce)` disables tab, indicator, HUD shift, modal, and drawer animations.

## Theme Token Map (`src/index.css`)
- **Theme storage key:** `localStorage['vnodes.theme']` (`'dark'` | `'light'`, default `'dark'`).
- **Font scale storage key & CSS variable (shared across all tabs):**
  - Global: `localStorage['vnodes.fontScale']` -> `--vnodes-font-scale` on `<html>` (range `0.85` to `1.40`, step `0.05`, default `1`). Controlled by one single `FontScaleControl` inside `.product-tabs` (next to the `Sun`/`Moon` theme toggle) and bootstrapped inline in `index.html` so Canvas, Node Chat, and any future tab automatically inherit it with zero flash.
- **Optional `node.data.styleConfig` schema (AutoNode / `v-Ai` compatible):**
  ```json
  {
    "sizePreset": "compact | default | wide | tall",
    "color": "default | slate | blue | teal | emerald | amber | rose | violet",
    "font": "sans | serif | mono",
    "fontSize": "10..24 (optional integer px; omitted when Auto)",
    "shape": "rounded | sharp | pill-header | chamfer",
    "overflow": "scrollable | auto"
  }
  ```
  - Sparse storage: default keys are pruned; if all fields are default, `node.data.styleConfig` is omitted. Legacy nodes without `styleConfig` normalize safely via `normalizeStyleConfig()` in `src/utils/nodeStyles.js`.
  - Size presets: `compact` (`148x78`), `default` (`180x104`), `wide` (`280x112`), `tall` (`200x200`). Applying a preset to a minimized node updates `data._savedHeight` while keeping it collapsed at `32px`.
  - Shape clipping (`chamfer`, `pill-header`) applies to `.custom-node-surface` inside `.custom-node` so outer React Flow `<Handle>` elements stay unclipped and aligned.
- **Attribute:** `document.documentElement.getAttribute('data-theme')`
- **Canvas & Grid:** `--vnodes-canvas-bg`, `--vnodes-dot-color`
- **Surfaces:** `--vnodes-surface`, `--vnodes-surface-solid`, `--vnodes-surface-elevated`, `--vnodes-surface-header`, `--vnodes-surface-subtle`, `--vnodes-surface-hover`, `--vnodes-surface-active`, `--vnodes-node-bg`, `--vnodes-node-titlebar`, `--vnodes-tooltip-bg`, `--vnodes-backdrop`, `--vnodes-backdrop-strong`
- **Borders:** `--vnodes-border`, `--vnodes-border-subtle`, `--vnodes-border-strong`, `--vnodes-node-border`, `--vnodes-node-border-hover`
- **Text:** `--vnodes-text-primary`, `--vnodes-text`, `--vnodes-text-hover`, `--vnodes-text-secondary`, `--vnodes-text-muted`, `--vnodes-text-faint`, `--vnodes-text-code`
- **Accent & Graph:** `--vnodes-accent`, `--vnodes-accent-text`, `--vnodes-accent-soft`, `--vnodes-accent-soft-hover`, `--vnodes-accent-border`, `--vnodes-accent-border-strong`, `--vnodes-edge`, `--vnodes-edge-glow`, `--vnodes-edge-glow-shadow`, `--vnodes-handle-core`, `--vnodes-selection-bg`, `--vnodes-selection-border`
- **Status:** `--vnodes-success`, `--vnodes-success-bg`, `--vnodes-success-border`, `--vnodes-success-text`, `--vnodes-warning`, `--vnodes-warning-bg`, `--vnodes-warning-border`, `--vnodes-warning-text`, `--vnodes-danger`, `--vnodes-danger-solid`, `--vnodes-danger-solid-hover`, `--vnodes-danger-bg`, `--vnodes-danger-border`, `--vnodes-danger-text`
- **Chrome:** `--vnodes-win-min`, `--vnodes-win-max`, `--vnodes-win-close`, `--vnodes-win-icon`, `--vnodes-minimap-bg`, `--vnodes-minimap-mask`, `--vnodes-minimap-node`, `--vnodes-scrollbar-thumb`, `--vnodes-scrollbar-thumb-hover`, `--vnodes-shadow-sm`, `--vnodes-shadow-md`, `--vnodes-shadow-lg`, `--vnodes-shadow-node`, `--vnodes-radius-sm`, `--vnodes-radius-md`, `--vnodes-radius-lg`, `--vnodes-blur`

## Files Modified / Added
- `GEMINI.md` — documented Dark & Light theme rules.
- `index.html` — flash-free inline `data-theme` bootstrap script.
- `src/index.css` — full Dark/Light token system, component retheming, maximized modal polish, tab indicator, directional page transitions, HUD shift, Thread drawer morph, and reduced-motion rules.
- `src/App.jsx` — theme state & persistence, directional tab transition router, polished maximized modal (`Escape` + `Minimize2`/`X`), themed edge/background/minimap props.
- `src/components/ProductTabs.jsx` — sliding `.product-tab-indicator` and `Sun`/`Moon` theme toggle.
- `src/components/CustomNode.jsx` — `.node-resizer-line` / `.node-resizer-handle` classes.
- `src/components/ConfirmDialog.jsx` — `.confirm-warning-icon`.
- `src/components/ContextMenu.jsx` — added `Edit Style` action for nodes and `.context-menu-item--danger`.
- `src/utils/nodeStyles.js` — pure font-scale and `styleConfig` schema helpers (`normalizeStyleConfig`, `pruneStyleConfig`, `getSharedStyleConfig`, `applyStylePatch`, `clampFontScale`).
- `src/components/FontScaleControl.jsx` — compact reusable font-scale popover used by Canvas `Toolbar.jsx` and Node Chat `NodeChatWorkspace.jsx`.
- `src/components/NodeStylePopover.jsx` — reusable 5-control node style popover used by Master Edit (`Toolbar`) and Individual Node Edit (`ContextMenu -> Edit Style`).
- `tests/nodeStyles.test.js` — 5 unit tests covering font-scale clamping, legacy normalization, sparse pruning, mixed multi-select state, and size/overflow/minimized transitions.
- `src/features/node-chat/ChatNode.jsx` — passes clicked button `originRect` to `onOpenThread`.
- `src/features/node-chat/ThreadDrawer.jsx` — morph props (`phase`, `originRect`), `Escape` handler, animated `X` close button.
- `src/features/node-chat/NodeChatWorkspace.jsx` — `drawerState` morph lifecycle, `threadBtnRef`, `isActive` stream abort guard, HUD/popover shift classes, themed edge/background/minimap props.
- `src/utils/graphHelpers.js`, `src/utils/canvasShared.js`, `src/components/Toolbar.jsx`, `tests/graphHelpers.test.js`, `tests/canvasShared.test.js` (from Phase 1).
- Untouched: `src/utils/aiContext.js`, `src/services/openrouterClient.js`, `src/services/apiKeyStore.js`.

## Notes & Gotchas for Chat 3
- **React Flow transform rule:** Keep all page/drawer/modal `transform` rules strictly on outer chrome (`.page-transition-pane`, `.nc-drawer`, `.nc-hud-bar`, `.max-modal-container`). Never apply `transform` transitions to `.react-flow__node` or `.react-flow__handle`.
- **Light mode `<MiniMap>` / `<Background>`:** Both use CSS variables (`var(--vnodes-dot-color)`, `var(--vnodes-minimap-node)`, `var(--vnodes-minimap-mask)`) passed as SVG props so theme switches take effect immediately without React Flow re-mounting.
- **Drawer width coupling:** `--nc-drawer-width` in `.nc-workspace` (`400px`) must stay in sync with the `Math.min(400, window.innerWidth * 0.92)` calculation inside `ThreadDrawer.jsx` if you ever resize the drawer.
- **Rapid tab switching:** `commitPageChange` clears any previous `transitionTimerRef` before starting a new transition so the outgoing pane always unmounts cleanly.
- **Node Chat memoization opportunity:** `renderedNodes` in `NodeChatWorkspace.jsx` still calls `buildChatMessages(...)` for every node when selection changes — good future optimization if trees grow large.
- **Pre-existing history quirk:** `App.jsx` history `useEffect` watches `[nodes, edges]`, so selection-only updates (`Ctrl+A`) record a debounced snapshot.

## Phase 3: AutoNode (`v-Ai`) & Compact Workspace Switcher
1. **Top-left workspace switcher redesign** (`src/components/ProductTabs.jsx`, `src/App.jsx`, `src/index.css`)
   - Replaced the growing inline tab strip with a compact dropdown switcher (`WORKSPACES` array: `Canvas`, `Node Chat`, `AutoNode`) inside `.product-tabs`, keeping a fixed narrow footprint as workspaces scale.
   - Keeps `.product-tabs` class intact so `Toolbar.jsx` 2D collision and `header-right` snapping benefit automatically.
   - Full keyboard navigation (`ArrowUp`/`ArrowDown`/`Home`/`End`/`Enter`/`Tab`/`Escape`), `aria-controls` listbox wiring, and `Alt+1` / `Alt+2` / `Alt+3` quick workspace switching.
   - Ordered directional slide transitions across all 3 workspaces (`canvas: 0 <-> node-chat: 1 <-> auto-node: 2`) with `isActive` guards on `FlowEditor`, `NodeChatWorkspace`, and `AutoNodeWorkspace`.
2. **Pure-JS MCP-ready graph command engine** (`src/utils/graphCommands.js`, `docs/AUTO_NODE_SPEC.md`)
   - Exposes `GRAPH_TOOL_DEFINITIONS`, `serializeGraphOutline`, `validateStylePatch`, `executeGraphCommand`, and `parseFallbackCommandBlocks` with zero React/DOM dependencies.
   - Implements all 10 commands: `get_graph_outline`, `read_node`, `create_node` (`below`/`between`/`root`), `insert_between`, `update_node` (sparse `styleConfig`, minimized `_savedHeight`, nested minimize preservation), `delete_node` (single/cascade), `move_node` (absolute/delta/relativeToId), `connect_nodes` (cycle-guarded via `wouldCreateCycle`), `disconnect_nodes`, and `auto_layout`.
   - Strict numeric validation (`typeof v === 'number' && Number.isFinite(v)`), immutable state returns, and safe fenced `vnodes-cmd` fallback parsing (leaves generic `json` fences untouched).
3. **`v-Ai` persona, runner & OpenRouter tool streaming** (`src/services/openrouterClient.js`, `src/features/auto-node/vAiPrompt.js`, `src/features/auto-node/vAiRunner.js`)
   - Extended `streamChatCompletion` backwards-compatibly with optional `tools`, `toolChoice`, `parallelToolCalls`, `accumulateStreamToolCalls`, `finalizeStreamToolCalls`, and `isToolUnsupportedError` (verified against `@openrouter/sdk` v1.5.259 types and runtime Zod serializers).
   - `vAiPrompt.js` enforces strict `v-Ai` persona (`VAI_PROMPT_VERSION = '1.0.0'`), injects compact live outlines, enforces user-first/alternating history, and persists bounded memory separately from graph JSON.
   - `vAiRunner.js` runs a bounded multi-step loop (`MAX_TOOL_STEPS = 8`), supports dual-mode fallback (HTTP tool-unsupported retry and inline `vnodes-cmd` block flattening), `AbortController` cancellation, and a circuit breaker halting exact repeated failing calls.
4. **AutoNode workspace UI** (`src/features/auto-node/AutoNodeWorkspace.jsx`, `src/features/auto-node/AutoNodeChatPanel.jsx`, `src/features/auto-node/index.js`)
   - Isolated board using `CustomNode` (`type: 'custom'`) with `Pull` and `Send to Canvas` bridge callbacks, full manual editing parity, collapsible right-hand `v-Ai` side panel, compact inline action logs, Dark/Light `--vnodes-*` tokens, and responsive narrow-viewport rules.
   - Locks manual canvas edits during active `v-Ai` turns so concurrent drags/deletes cannot race with `onGraphUpdate`; suppresses snapshots during runs and commits exactly one undo/redo snapshot per mutating `v-Ai` turn (zero duplicate snapshots on non-mutating turns).
   - Flushes graph and chat memory to `localStorage` on tab switch/unmount so partial mutations or aborted turns are never lost.
   - Fixed duplicate `__custom__` select option value, `Escape` overlay conflict, glowing state leak on `Pull`, and floating popover clamping against canvas pane width.

### New Storage Keys
- `localStorage['vnodes.autoNode.graph.v1']` — AutoNode graph `{ nodes, edges, viewport }` (zero chat history, zero API keys).
- `localStorage['vnodes.autoNode.settings.v1']` — AutoNode selected model `{ model }`.
- `localStorage['vnodes.autoNode.memory.v1']` — Bounded `v-Ai` chat memory (excluded from exported `.json`).
- API keys continue to use `src/services/apiKeyStore.js` (`vnodes.openrouter.apiKey.session` / `.local`).

### Verification (Phase 3)
- Static scan across all 16 new/modified files: 0 emojis, 0 hardcoded `sk-or-v1-` secrets.
- `npm test`: **53/53 passing** across 8 suites (`tests/graphCommands.test.js`: 13 tests, `tests/vAiRunner.test.js`: 6 tests, `tests/services.test.js`: 6 tests, `tests/canvasShared.test.js`: 4 tests, plus existing suites).
- `npm run build`: clean Vite production bundle (`dist/assets/index-CR6-7xZF.css`, `dist/assets/index-D7eVkD7n.js`).
- Independent review audit ran and all 1 Critical + 8 Medium findings were resolved and re-verified.
- Note: Live browser E2E testing with a real OpenRouter API key was not executed in this session (requires your BYOK key and manual QA).

## Phase 4: Procedural Macros, Random Placeholders, Duplicate Subtree & Help Workspace
1. **Procedural macro-tools & random template placeholders** (`src/utils/graphCommands.js`, `src/features/auto-node/vAiPrompt.js`)
   - `MAX_GENERATED_NODES = 1500` and exported `computeNodeLayers(nodes, edges)` (cycle-safe 1-based BFS depth helper).
   - Added `generate_tree` (O(N) closed-form layout, `BigInt` overflow-safe cap math, `perLayerColors`, `direction: TB|LR`, `rootId`), `expand_layer` (`leaves` or `nodeIds[]`), `bulk_style_or_update` (`ids`, `layer`, `role: root|leaf`, `titlePrefix`), and `duplicate_subtree` (`nodeId`, `count`, `offsetX`, `offsetY`, `titleSuffix`).
   - Upgraded exported `applyTemplate` with inline `{pick:a|b|c}`, `{rand:min-max}` (safe against swapped bounds), and per-node consistent curated persona pools (`{gender}`, `{firstName}`, `{lastName}`, `{fullName}`), plus optional deterministic `seed`.
   - `vAiPrompt.js` bumped to `v1.3.0` with compact macro & placeholder instructions and `Fast`/`Smart` reasoning effort (`reasoningEffort: 'low'` default).
   - Live status badge in `AutoNodeChatPanel.jsx` shows `Thinking...` for plain questions and `Step N` / `Applying step N` (without `/8`) once tool calls execute; `AutoNodeWorkspace.jsx` enables `onlyRenderVisibleElements={true}` for smooth 1,000+ node graphs.
2. **Duplicate Subtree (`Shift+D` + `ContextMenu` + `v-Ai`)** (`src/utils/graphHelpers.js`, `src/utils/canvasShared.js`, `src/components/ContextMenu.jsx`, `src/App.jsx`, `src/features/auto-node/AutoNodeWorkspace.jsx`, `src/features/node-chat/NodeChatWorkspace.jsx`)
   - Pure immutable `duplicateSubtree` collects target(s) plus downstream descendants (cycle-safe), remaps IDs strictly above max existing numeric suffix, remaps internal edges, clears `isGlowing`/glowing classes, shifts bounding box right without overlapping existing nodes, and enforces `maxNodes`.
   - Extended `handleCanvasKeyboardShortcut` with `Shift+D` (guarded by `isEditableElement` and `isBlocked`).
   - Added `Duplicate Branch` to `ContextMenu.jsx` and wired atomic single-snapshot duplication into Canvas and AutoNode (locked during active `v-Ai` runs), plus safe `Shift+D` in Node Chat (resets cloned status to `'idle'` and strips `_actions`/`_memoryStats`/`error`).
3. **Editorial Help / Readit Workspace (`#/help`)** (`src/features/help/helpContent.js`, `src/features/help/HelpWorkspace.jsx`, `src/features/help/index.js`, `src/components/ProductTabs.jsx`, `src/App.jsx`, `src/index.css`)
   - Added 4th workspace entry (`Help`, `BookOpen`, `Alt+4`) to `WORKSPACES` inside the compact fixed-width dropdown switcher (`Alt+1..4`).
   - Built pure-data `helpContent.js` (7 sections: Overview, Canvas, Node Chat, AutoNode & `v-Ai`, Macros & Random Data, Shortcuts table, Workflows) rendered in a `~720px` editorial layout with sticky left TOC (collapsing on `<= 960px`), one-click Copy Prompt buttons, workspace jump links, Dark/Light `--vnodes-*` tokens, and `prefers-reduced-motion` support.

### Verification (Phase 4)
- Static scan across all 17 new/modified files: `Static scan issues: 0` (zero emojis, zero hardcoded `sk-or-v1-` secrets).
- `npm test`: **63/63 passing** across 9 suites (including 1,023-node 10-layer binary tree overlap + seeded gender-consistent persona checks, `duplicate_subtree`, `duplicateSubtree`, and `Shift+D` shortcut tests).
- `npm run build`: clean Vite production bundle (`dist/assets/index-Dq3s9H9B.css` 98.91 kB, `dist/assets/index-BDZoOfLd.js` 1,751.98 kB).
