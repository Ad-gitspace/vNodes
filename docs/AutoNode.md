<!-- This is a new feature, so a new tab as well -->

THIS IS WHAT I THOUGHT:
This is 3rd feature -> The ai is in the side controlling the nodes creation and management.
You can make a mcp type technology to save tokens. Like the jsons being tough to edit if it's become long. First think of the mcp is better and research. What i am thinking is like a a program hits with create node with id and parent id or child id to be insert, either in between or below. So the ai i am using have just to say that small things. Similar for deletes or moves and joints disjoints.

I think you should make it seperate and the services of AI has pre existance training skill to do that. The Ai also pre trains to call itself a v-Ai, instead the api through which it gets called. Prepare a pre existing memory and skill that goes to the api and prepare it so that the chat in the process have that infos



SO THE PLAN GIVEN BY AI IS THIS:
{
    <role>
You are a staff AI systems architect designing vNodes' 3rd workspace tab (`AutoNode` / `v-Ai`) inside a zero-backend React + Vite browser app.
</role>

<context>
- First read `gemini.md`, `docs/HANDOFF.md`, `package.json`, `src/utils/aiContext.js`, `src/services/openrouterClient.js`, `src/services/apiKeyStore.js`, and `src/utils/graphHelpers.js`.
- Check the actual installed `@openrouter/sdk` package types/exports in `node_modules/@openrouter/sdk` (do NOT guess SDK parameter shapes).
- Storage remains pure client-side JSON / `localStorage`. Zero backend server.
</context>

<task>
Do NOT write any implementation code yet. Produce a concise, concrete engineering spec saved to `docs/AUTO_NODE_SPEC.md` for my review, then stop.
</task>

<spec_requirements>
Cover these 6 sections concisely and concretely:

1. **MCP Server vs. Client-Side Tool Calling (Decision & Tradeoff Analysis):**
   - Evaluate building a real MCP server (stdio/HTTP host) vs. executing lightweight pure-JS graph commands in the browser via OpenRouter's `tools` / function-calling API.
   - Show the token math comparing "send/rewrite full graph JSON" vs. "send compact graph outline + emit tiny delta commands".
   - Explain how keeping all graph actions inside a pure JS module lets us wrap the exact same functions in a real MCP server later if desired.

2. **Fallback Strategy for Free Models:**
   - Because not every OpenRouter `:free` model reliably emits structured `tool_calls` (and models rotate), inspect `@openrouter/sdk` to confirm exact streaming `tools` / `delta.toolCalls` handling, AND design a clean strict-JSON command-block fallback parser with schema validation so `v-Ai` works even on models without native function calling.

3. **Pure-JS Graph Command Protocol (`src/utils/graphCommands.js`):**
   - Define exact minimal argument schemas, validation rules, cycle checks (reusing `wouldCreateCycle`), and `{ ok, summary, error, mutated }` return objects for:
     - `get_graph_outline` (returns compact topology only — IDs, short title/snippet, parent/child IDs, style flags — NO bloated full text unless requested)
     - `read_node` (fetches one node's full text + metadata on demand)
     - `create_node` (id optional/auto, label/content, optional `parentId`, optional `childId`, optional `styleConfig`, optional `insertMode`: `'below' | 'between' | 'root'`)
     - `insert_between` (splits an existing edge `sourceId -> targetId` by inserting a new node in between cleanly)
     - `update_node` (content, label, and optional `styleConfig` matching `docs/HANDOFF.md`)
     - `delete_node` (option for single node vs cascade subtree)
     - `move_node` (reposition coordinates or run targeted re-layout)
     - `connect_nodes` / `disconnect_nodes` (join and disjoint edges, strictly guarded by cycle detection)
     - `auto_layout` (optional dagre re-arrange)

4. **`v-Ai` Identity, Skill Prompt & Session Memory Module (`src/features/auto-node/vAiPrompt.js`):**
   - Separate, versioned system persona + pre-loaded skill/rules prompt telling the model to identify itself strictly as **v-Ai** (the built-in graph assistant of vNodes), not the underlying API provider or model slug.
   - Include compact command grammar/rules, token-saving behavior ("emit minimal commands; never dump full graph JSON"), and loop guardrails (max tool steps per user turn, e.g., 6–8, plus explicit `AbortController` cancel).
   - Define lightweight persistent conversation memory for the `v-Ai` side chat (kept separate from the graph JSON, capped/trimmed safely for `localStorage`).

5. **3rd Tab UI & Undo/Redo Architecture:**
   - Route: `#/auto-node` (3rd adjacent tab alongside Canvas and Node Chat; reuse existing Dark/Light tokens, font scale, and directional tab slide animation from Chat 2).
   - Layout: Split workspace with the `v-Ai` side chat panel controlling a live visual node canvas (confirm whether it edits the `#/canvas` graph or maintains its own isolated board with one-click Send-to-Canvas / Export JSON — recommend the cleanest approach and explain briefly).
   - Reuse `src/services/apiKeyStore.js` (zero hardcoded keys, never exported in `.json`).
   - Show a compact command-activity log per `v-Ai` turn (e.g., `Created node 7 -> linked below 3`) with ONE Undo/Redo snapshot committed per completed `v-Ai` turn so `Ctrl+Z` reverses an entire multi-command AI turn cleanly.

6. **Exact Phase 5 File Map & Verification Plan:**
   - Exact new files, exact existing files to modify (keep minimal), and exact Node unit tests to add in `tests/`.
</spec_requirements>

<constraints>
- Follow `gemini.md` strictly: ZERO emojis anywhere.
- Write `docs/AUTO_NODE_SPEC.md` only; do NOT modify any source files in this chat.
</constraints>







<role>
You are a senior full-stack React engineer implementing the approved `docs/AUTO_NODE_SPEC.md` using the Gravitas plan-first workflow.
</role>

<context>
- First read `gemini.md`, `docs/HANDOFF.md`, and `docs/AUTO_NODE_SPEC.md`.
- Stick strictly to the approved spec, our JSON-only persistence, existing Dark/Light CSS tokens, font scaling, tab slide animations, `apiKeyStore.js`, and `wouldCreateCycle`.
</context>

<workflow>
Execute cleanly in 2 internal verified steps (no skipping tests):

**Before coding:** Briefly confirm the exact file list from `docs/AUTO_NODE_SPEC.md` and wait for my approval if anything differs from the approved spec.

**Step 1 — Pure Command Engine & Unit Tests (No React UI yet):**
- Create `src/utils/graphCommands.js` (zero React dependencies) implementing:
  - Compact graph outline serializer (IDs, short truncated titles/snippets, parent/child edge topology only — minimal tokens).
  - Command validators and pure executors for every approved command (`get_graph_outline`, `read_node`, `create_node` below/between/root, `insert_between`, `update_node`, `delete_node` single/cascade, `move_node`, `connect_nodes`, `disconnect_nodes`, `auto_layout`).
  - Cycle guard reusing `wouldCreateCycle` from `src/utils/aiContext.js` and safe ID generation reusing `src/utils/graphHelpers.js`.
  - Clean `{ ok, summary, error, nextNodes, nextEdges }` return shape without mutating input arrays in place.
  - Strict JSON command-block parser/validator for non-tool-calling model fallback.
- Add unit tests in `tests/graphCommands.test.js` covering outline compactness, create below, insert_between splitting an edge, update with `styleConfig`, cascade delete, connect valid, connect cycle rejection, disconnect, and malformed command rejection.
- Run `npm test` — confirm 100% pass before moving to Step 2.

**Step 2 — `v-Ai` Service Layer & 3rd Tab UI:**
- Create `src/features/auto-node/vAiPrompt.js` containing the versioned `v-Ai` identity prompt, command skill instructions, compact memory formatting, and anti-hallucination rules (identifies strictly as `v-Ai`, never as the underlying API model/provider name).
- Create `src/features/auto-node/vAiRunner.js` implementing the bounded multi-step command loop (native OpenRouter tool calling + approved fallback parser, max step limit, `AbortController` cancel, reusing `src/services/apiKeyStore.js`, normalizing 401/402/404/429/abort errors).
- Create `src/features/auto-node/AutoNodeWorkspace.jsx` (and small modular subcomponents if needed) with:
  - Side `v-Ai` chat panel + live React Flow canvas using existing Dark/Light tokens, font scale, zoom control styling, trackpad pan, `Ctrl+A`, and `proOptions={{ hideAttribution: true }}`.
  - Compact inline command log showing each applied node action (no raw JSON walls by default).
  - One single Undo/Redo snapshot committed per completed `v-Ai` turn so `Ctrl+Z` reverts an entire AI edit batch cleanly.
  - Clean `Stop` button wired to `AbortController`, plus abort on tab unmount.
  - Model picker & BYOK key reuse (`ApiKeyModal` flow matching Node Chat).
- Wire the `#/auto-node` 3rd tab into `src/App.jsx` with the existing sliding active-tab highlight and directional left/right transition across all 3 tabs (Canvas <-> Node Chat <-> AutoNode).
</workflow>

<constraints>
- Follow `gemini.md` strictly: ZERO emojis anywhere; `lucide-react` icons only.
- If a custom `v-Ai` emblem/avatar/icon is needed, place an `<img src="/assets/v-ai-mark.png" alt="v-Ai" />` placeholder and emit an `IMAGE_ASSET_NEEDED` brief (path, dimensions/aspect ratio, Dark+Light prompt) instead of emojis or complex inline SVGs.
- NEVER override `transform` on React Flow nodes or handles.
- NEVER hardcode API keys or include API keys in exported JSON.
- Do NOT break existing `#/canvas` or `#/node-chat` behavior or `src/utils/aiContext.js`.
</constraints>

<verification>
1. Run `npm test` and `npm run build` until both pass cleanly.
2. Update `docs/HANDOFF.md` with the completed AutoNode architecture, new storage keys (if any), and test counts.
3. Give me a concise manual QA checklist: ask `v-Ai` "Who are you?" (must answer as `v-Ai`), create a 4-node branching tree, insert a node between two existing nodes, disconnect/reconnect two nodes, try asking for a cycle (must reject gracefully), press `Ctrl+Z` (reverts entire AI turn in one step), switch Light/Dark mode, test tab slide across all 3 tabs, and verify `.json` export contains zero API keys.
</verification>
}