# AutoNode (`v-Ai`) Architecture & Engineering Spec

Status: Approved for implementation in this repository.
Scope: Zero-backend React 19 + Vite browser app using `@xyflow/react`, `dagre`, `lucide-react`, and `@openrouter/sdk` (`^1.5.259`).

## 1. MCP Server vs. Client-Side Tool Calling

### Decision
Execute graph mutations in-browser via a pure JavaScript command module (`src/utils/graphCommands.js`) driven by OpenRouter's Chat Completions `tools` / function-calling API, with a strict fenced-block JSON fallback for `:free` models that lack native tool-calling support. Do **not** build a stdio/HTTP MCP server in this app.

### Rationale
- vNodes is strictly zero-backend: BYOK OpenRouter keys live only in browser `sessionStorage` (or opt-in `localStorage`) and requests go directly from the browser to OpenRouter. Browsers cannot spawn local stdio processes or bind MCP servers without introducing a companion backend daemon.
- Keeping every command, schema definition (`GRAPH_TOOL_DEFINITIONS`), validator, and immutable executor inside `src/utils/graphCommands.js` with zero React/DOM dependencies makes the command layer MCP-ready. Wrapping the exact same module in `@modelcontextprotocol/sdk` later requires only a thin transport adapter (~40 lines) with zero logic duplication.

### Token Math (Single Node Insertion on a 25-Node Graph)
Assumption: 1 token ≈ 4 characters (`estimateTokens` in `src/utils/aiContext.js`).

| Approach | Input | Output | Total | Risk |
|---|---|---|---|---|
| Full React Flow JSON rewrite (25 nodes × ~550 chars + 24 edges × ~80 chars) | ~3,918 tokens | ~4,050 tokens | ~7,968 tokens | High: truncation, dropped nodes, corrupted IDs/styles |
| Compact outline + delta command (`25 × ~60 chars` + 1 `create_node` call `~80 chars`) | ~375 tokens | ~20 tokens | ~395 tokens | Low: schema-validated atomic mutation |

Result: **~95% token reduction** on a 25-node graph (even higher at 50+ nodes), while preserving every untouched node, edge, style config, and coordinate verbatim.

## 2. Fallback Strategy for OpenRouter `:free` Models

Verified directly against `node_modules/@openrouter/sdk` v1.5.259 type definitions and runtime Zod serializers (`chatRequestToJSON`, `chatStreamDeltaFromJSON`):
- Outbound `chatRequest` uses camelCase keys:
  - `tools: [{ type: 'function', function: { name, description, parameters } }]`
  - `toolChoice: 'auto'`
  - `parallelToolCalls: true`
  - Assistant continuation messages: `{ role: 'assistant', content: string | null, toolCalls: [{ id, type: 'function', function: { name, arguments } }], reasoning?, reasoningDetails? }`
  - Tool result messages: `{ role: 'tool', toolCallId: string, content: string }` (serialized outbound to `tool_call_id`).
- Inbound `chunk.choices[0].delta.toolCalls` is `Array<{ index: number, id?: string, type?: 'function', function?: { name?: string, arguments?: string } }>`. Deltas are accumulated per `index` by `accumulateStreamToolCalls` and finalized by `finalizeStreamToolCalls` in `src/services/openrouterClient.js`.

### Dual-Mode Fallback
1. **Tool-unsupported HTTP fallback:** If OpenRouter returns HTTP 400/404 indicating a model/endpoint does not support tools or function calling, `vAiRunner.js` caches that model slug in a session fallback set and immediately retries the turn without `tools`/`toolChoice`, injecting the compact fenced-block grammar (` ```vnodes-cmd ... ``` `).
2. **Inline text command fallback:** Even when `tools` is accepted, if a `:free` model writes a fenced ` ```vnodes-cmd ... ``` ` block in `content` instead of native `delta.toolCalls`, `parseFallbackCommandBlocks` extracts and strictly validates those commands, strips raw JSON blocks from the visible assistant reply, executes the commands, and feeds back a compact `[TOOL_RESULTS]` summary message.
3. Unmarked generic JSON code blocks are never executed, so explanatory code snippets stay safe prose.

## 3. Pure-JS Graph Command Protocol (`src/utils/graphCommands.js`)

All executors are immutable (never mutate input `nodes` or `edges`), reuse `wouldCreateCycle` and `getNextNodeId` from `src/utils/aiContext.js`, `getCascadeDeleteIds` and `getDescendants` from `src/utils/graphHelpers.js`, `getLayoutedNodes` from `src/utils/layout.js`, and `applyStylePatch` / `pruneStyleConfig` from `src/utils/nodeStyles.js`.

Every executor returns:
```js
{
  ok: boolean,
  tool: string,
  summary: string,      // Compact human-readable activity log entry
  error: string | null,
  mutated: boolean,
  nextNodes: Array,
  nextEdges: Array,
  data: Object | null,  // Optional structured payload returned to v-Ai
}
```

Note on field mapping: In tool schemas, `title` maps to `node.data.windowLabel` and `content` maps to `node.data.label` so models never confuse a card's title bar with its body text (explicit `windowLabel` / `label` keys are also accepted if `title` / `content` are omitted).

| Command | Key Arguments | Validation & Behavior |
|---|---|---|
| `get_graph_outline` | `includeSnippets?`, `maxNodes?`, `maxChars?` | Returns compact topology lines (`id "Title" [p:... c:...] [styles] "snippet..."`) with node/char caps. |
| `read_node` | `nodeId` | Fetches full `title`, `content`, `upperLabel`, role flags, minimized state, `styleConfig`, position, parents, and children for one node. |
| `create_node` | `id?`, `title`, `content?`, `upperLabel?`, `parentId?`, `childId?`, `insertMode?: 'below' \| 'between' \| 'root'`, `styleConfig?`, `position?`, `isRoot?`, `isFinal?` | Generates collision-safe `node_N` ID above max existing numeric suffix if `id` is omitted; validates `styleConfig`; computes non-overlapping placement; supports edge splitting when `insertMode === 'between'`. |
| `insert_between` | `sourceId`, `targetId`, `id?`, `title`, `content?`, `styleConfig?` | Strictly requires an existing edge `sourceId -> targetId`, replaces it with `sourceId -> newId -> targetId`, and positions the new node near the midpoint. |
| `update_node` | `nodeId`, `title?`, `content?`, `upperLabel?`, `isRoot?`, `isFinal?`, `isMinimized?`, `styleConfig?` | Partial update; `styleConfig: null` resets to defaults; preserves `_savedHeight` and hides/shows descendants when toggling `isMinimized`. |
| `delete_node` | `nodeId`, `cascade?: boolean` | `cascade: true` removes full cycle-safe downstream subtree; `cascade: false` delegates to `getCascadeDeleteIds` (matches Canvas behavior). |
| `move_node` | `nodeId`, `x?`, `y?`, `dx?`, `dy?`, `relativeToId?`, `side?: 'below' \| 'above' \| 'left' \| 'right'`, `gap?` | Supports absolute positioning, relative nudge, or placement beside a target node. |
| `connect_nodes` | `sourceId`, `targetId` | Rejects missing endpoints, duplicate edges, and cycles via `wouldCreateCycle`. |
| `disconnect_nodes` | `sourceId`, `targetId` | Removes existing edge `sourceId -> targetId`; rejects cleanly if absent. |
| `auto_layout` | `direction?: 'TB' \| 'LR'`, `rankSep?`, `nodeSep?` | Runs `dagre` layout over visible nodes while preserving hidden collapsed node coordinates. |

## 4. `v-Ai` Identity, Skill Prompt & Session Memory (`src/features/auto-node/vAiPrompt.js`)

- Versioned persona (`VAI_PROMPT_VERSION = '1.0.0'`) instructs the model to identify strictly as **v-Ai**, the built-in graph assistant of vNodes — never as the underlying API provider or model slug.
- Injects a compact live graph outline snapshot into the transient system message of each user turn so simple requests finish in 1 model call instead of burning an extra discovery round-trip.
- Loop guardrails inside `src/features/auto-node/vAiRunner.js`:
  - `MAX_TOOL_STEPS = 8` per user turn.
  - `AbortController` checked before every API call and every command execution.
  - Repeated-error circuit breaker halts if the exact same failing command + args is emitted twice in one turn.
- Separate persistent memory key: `localStorage['vnodes.autoNode.memory.v1']`, strictly capped (`MAX_MEMORY_MESSAGES = 30`, `MAX_MEMORY_CHARS = 18000`) and completely excluded from exported `.json` graph files.

## 5. Navigation Redesign, 3rd Tab UI & Undo/Redo Architecture

### Rethinking Top-Left Navigation (`src/components/ProductTabs.jsx`)
Adding a 3rd inline tab to `.product-tabs` pushes its width past ~460px, crowding the centered Canvas `Toolbar` and Node Chat's right HUD bar — and does not scale to future workspaces.

Solution: replace the growing horizontal tab strip with a **compact Workspace Switcher dropdown**:
- Fixed ~195–220px footprint regardless of whether vNodes has 2, 3, or 10 workspaces (~100px narrower than the previous 2-tab bar).
- Shows `vNodes | [icon] Active Workspace [badge?] [ChevronDown] | [Sun/Moon]`.
- Keeps the `.product-tabs` class name so `Toolbar.jsx` 2D AABB collision and `header-right` snapping benefit automatically with zero toolbar changes.
- Dropdown lists every workspace (`Canvas`, `Node Chat`, `AutoNode`) with icon, badge, one-line description, active checkmark, and `Alt+1` / `Alt+2` / `Alt+3` hints.
- Full keyboard support (`ArrowUp`, `ArrowDown`, `Home`, `End`, `Enter`, `Escape`) and ordered directional slide transitions (`canvas: 0 <-> node-chat: 1 <-> auto-node: 2`).

### AutoNode Workspace (`#/auto-node`)
- Uses an isolated graph persisted in `localStorage['vnodes.autoNode.graph.v1']` using the exact same `CustomNode` (`type: 'custom'`) visual schema (`label`, `windowLabel`, `styleConfig`, `isRoot`, `isFinal`, `isLocallyMinimized`, `_savedHeight`, `{ nodes, edges, viewport }`).
- Includes one-click **Send to Canvas** and **Pull from Canvas** bridge actions (with confirmation when replacing non-empty boards) so `v-Ai` never silently overwrites manual Canvas work.
- Layout: live React Flow canvas on the left (clear of top-left `.product-tabs`) + docked right-hand `v-Ai` chat panel (`390px` desktop, collapsible drawer on `<= 900px`).
- Compact inline **Command Activity Log** inside each `v-Ai` message summarizes applied edits (`Created node_4 below node_1`) without raw JSON walls by default.
- **Atomic Turn-Level Undo/Redo**: history snapshots are suppressed throughout an active `v-Ai` run; exactly one snapshot is committed upon completion (or abort after partial mutations), so a single `Ctrl+Z` reverses an entire multi-node AI turn cleanly.
- Reuses `src/services/apiKeyStore.js` and `ApiKeyModal`; zero hardcoded keys and zero keys in exported `.json`.

## 6. File Map & Verification Plan

### New Files
- `docs/AUTO_NODE_SPEC.md`
- `src/utils/graphCommands.js`
- `src/features/auto-node/vAiPrompt.js`
- `src/features/auto-node/vAiRunner.js`
- `src/features/auto-node/AutoNodeChatPanel.jsx`
- `src/features/auto-node/AutoNodeWorkspace.jsx`
- `src/features/auto-node/index.js`
- `tests/graphCommands.test.js`
- `tests/vAiRunner.test.js`

### Modified Files
- `src/services/openrouterClient.js` (optional `tools`/`toolChoice`/`parallelToolCalls` + stream tool-call accumulator helpers)
- `src/utils/canvasShared.js` (add `.product-switcher-menu`, `.an-sidebar`, `.an-chat-composer` to editable selector)
- `src/components/ProductTabs.jsx` (compact Workspace Switcher dropdown)
- `src/App.jsx` (`#/auto-node` route, 3-way directional slide, `Alt+1/2/3`, Canvas bridge callbacks)
- `src/index.css` (Dark/Light tokens for `.product-switcher-*` and `.an-*` + responsive + reduced motion)
- `tests/services.test.js` (stream tool-call accumulator tests)
- `docs/HANDOFF.md` (completed AutoNode documentation)

### Verification
- `npm test` (existing 33 tests + new `graphCommands`, `vAiRunner`, and `services` tool-call tests)
- `npm run build` (clean Vite production build)
- Independent code review audit checking `GEMINI.md` rules (zero emojis, Dark/Light tokens, no node/handle `transform` overrides, zero secrets in source or JSON export)
