# Node Chat Guide

This is the practical guide to how **Node Chat** works inside vNodes — how to use it day to day, which models it supports, how memory and tokens are actually calculated under the hood, and what happens behind the scenes when you branch, merge, or edit an older turn.

No buzzwords, just how the system behaves.

---

## Why Node Chat Exists

Normal AI chat is linear. You ask something, get a reply, ask 15 more follow-ups, and suddenly the context is full of tangents you tried 20 minutes ago. If you want to go back to turn 3 and try a different idea, you either scroll up and destroy the rest of the thread or open a brand-new chat and lose turns 1–3.

Node Chat turns the conversation into a directed graph (a tree or DAG):

```text
          [1. Root]
              |
         [2. Setup]
              |
        [3. Core Idea]
         /          \
   [4. Old path]   [5. New branch]
        |               |
   [6. Dead end]   [6b. Deeper dive]
```

When you run node `5`, the model only sees `[1 -> 2 -> 3 -> 5]`. Nodes `4` and `6` are completely ignored. You can explore multiple directions side by side without polluting each other's memory.

---

## How to Use It

1. **Open Node Chat**
   Switch to **Node Chat** in the top-left tab bar (or visit `#/node-chat`). It runs as a completely separate page from the flowchart `Canvas` (`#/canvas`), so their nodes and styles never collide.

2. **Add your OpenRouter API key**
   Click **Set Key** in the top-right bar — or just write a prompt and hit **Send**. If no key is loaded, a modal opens automatically and resumes your send right after you save it.
   - Default: **Session only** (`sessionStorage`) — cleared automatically when the tab closes.
   - Optional: check **Remember key in this browser** (`localStorage`) if you want it kept across reloads.
   - Click **Clear Key** inside the modal anytime to wipe both.
   - Keys are never written to exported JSON files and go directly from your browser to `openrouter.ai`. There is no backend server.

3. **Write and send your first turn**
   Click inside the starter **Root** card's `ASK` box, type a question, and press `Ctrl+Enter` (or click **Send**).

4. **Branch from any point**
   - Click **Extend** on any node to spawn a connected child turn right below it. It inherits that node's model and computes a collision-free position so it does not land on top of existing branches.
   - Click **Sibling** on any non-root node to spawn a parallel branch wired to the exact same parent(s) — handy for comparing two prompts or two models side by side.
   - Drag from a node's bottom handle onto empty space to drop a new connected child anywhere on the canvas.
   - Drag from one node's bottom handle to another node's top handle to **merge** two branches into one synthesis node.

5. **Use the Branch Thread drawer for long answers**
   Click the **Thread** button in the top-right bar (or the drawer icon inside any node's title bar). It opens a clean linear reader showing the exact ancestor chain leading into the selected node, its estimated memory size, and a **Branch & Send** composer at the bottom.

6. **Keyboard shortcuts & housekeeping**
   - `Ctrl+Enter`: Send prompt (on a node) or Branch & Send (in the Thread drawer).
   - `Ctrl+Z` / `Ctrl+Y`: Undo / Redo (automatically paused while streaming so token chunks do not flood history).
   - `Ctrl+Right-Click` on empty space: Spawn a fresh root node (zero prior memory).
   - **Auto Arrange**: Runs `dagre` top-to-bottom layout using each card's actual measured height.
   - **Export / Import JSON**: Saves and reloads `{ nodes, edges, viewport }` (API keys excluded).

---

## Models You Can Use

Node Chat uses the official `@openrouter/sdk` directly in the browser (`openrouter.chat.send` with `stream: true`).

The default model is `liquid/lfm-3-1.7b:free`. You can switch models from the top-right **Model** picker, which updates the default model and the currently selected node:

| Model ID | Good For |
|---|---|
| `liquid/lfm-3-1.7b:free` | Fast free default; reports reasoning tokens |
| `openrouter/free` | Auto-routing across available free OpenRouter models |
| `deepseek/deepseek-r1-0528:free` | Deep step-by-step reasoning tasks |
| `google/gemma-3-27b-it:free` | Balanced instruction following and coding |
| `openai/gpt-4o-mini` | Fast, low-cost general work |
| `anthropic/claude-sonnet-4` | High-accuracy synthesis and code |

Need a different model? Select **Custom model ID...** in the dropdown and enter any valid OpenRouter slug (`provider/model-name`).

---

## How Memory Works Behind the Scenes

All graph traversal lives in `src/utils/aiContext.js` as pure JavaScript (zero React dependencies).

### 1. Zero duplicate storage
Each node only stores **its own** turn:
- `prompt` (what you asked)
- `response` (what the model replied)
- `reasoning` (thinking text, if the model emits it)
- `usage` (token counts returned by OpenRouter)

It does **not** copy ancestor history onto every node. When you click **Send**, the app reconstructs the conversation on the fly by walking upward along incoming edges. That keeps browser RAM and `localStorage` cache small even on large trees.

### 2. Three memory shapes
- **Fresh start (0 incoming edges):** Empty memory. The model only receives your workspace system prompt (if set) and this node's prompt.
- **Linear branch (1 parent):** Walks up to the root and sends turns in order: `[user 1, assistant 1, user 2, assistant 2, ..., current user]`.
- **Merged DAG node (2+ parents):** Collects every unique upstream ancestor, removes duplicates (a shared root is only included once), and runs a deterministic topological sort (Kahn's algorithm, ties broken top-to-bottom then left-to-right).

```text
       [1. Compare Go vs Rust]
          /               \
   [2A. Pros]         [2B. Cons]
          \               /
         [3. Final Decision]
```

Node `3` receives:
1. A brief system note telling the model that multiple upstream branches were merged in dependency order.
2. `[1]`, `[2A]`, `[2B]` in causal order (with branch labels so the model can tell them apart).
3. Node `3`'s own prompt.

### 3. Cycle protection
Every manual edge connection runs `wouldCreateCycle(sourceId, targetId, edges)`. If wiring two nodes would create a loop (`A -> B -> A`), the connection is blocked and a toast explains why.

### 4. Strict role alternation & system nodes
Some model providers reject consecutive `user` messages or non-standard roles. If an intermediate node has a prompt but no assistant response yet (for example, you stopped it or left it as a note), `buildChatMessages` merges adjacent `user` turns cleanly so the request stays valid across providers. Any ancestor marked with `nodeKind: 'system'` is folded into the `system` message instead of a chat turn.

---

## How Tokens & Context Budgeting Work

There are two numbers you will see in the UI:

### 1. Local estimate (before sending)
Running a full tokenizer in the browser for every model family would be heavy and inconsistent across providers, so `estimateTokens(text)` uses a fast, conservative heuristic:

```js
Math.ceil(text.length / 4)
```

Plus `+4` framing tokens per message to account for role/header overhead. This powers the live pill on every node (e.g., `3 anc (412t)`) and in the Thread drawer.

### 2. Real API usage (after streaming finishes)
OpenRouter sends exact usage stats on the final streaming chunk. When present, Node Chat saves and displays:
- `promptTokens`
- `completionTokens`
- `totalTokens`
- `reasoningTokens` (from `chunk.usage.completionTokensDetails?.reasoningTokens`)
- `cost` (when returned by OpenRouter)

### 3. Context budget trimming
Click the **Memory** pill in the top-right bar to configure:
- **Max Ancestor Context Budget:** `4,000`, `8,000`, `12,000` (default), `24,000`, or `Unlimited` (`0`).
- **Workspace System Prompt:** Optional instruction prepended to every branch.

When enforcing a budget, `aiContext.js` reserves `1,024` tokens for the model's reply (`effectiveBudget = maxContextTokens - 1024`), always keeps the **system prompt** and the **current node's prompt**, and walks ancestors from **newest to oldest**. Once the budget is full, the oldest ancestor turns are dropped first and the Thread drawer shows how many turns were trimmed (`N trimmed`).

---

## The Thread & Streaming Process

When a generation runs (`runNodeGeneration` in `NodeChatWorkspace.jsx`):

1. Validates an API key exists (otherwise opens `ApiKeyModal` and resumes after saving).
2. Calls `buildChatMessages(...)` to assemble `messages[]` and memory stats.
3. Creates a fresh `AbortController` and stores it in `abortControllersRef` keyed by `nodeId` (so multiple sibling branches can stream concurrently).
4. Sends `openrouter.chat.send({ chatRequest }, { signal })` with a `sessionId` for sticky provider routing and prompt cache locality.
5. For every streamed chunk:
   - Appends `choices[0].delta.content` (or `delta.refusal` if content is empty).
   - Extracts thinking text from `delta.reasoning` or `delta.reasoningDetails` (`text` / `summary`).
   - Captures `chunk.usage` (including `reasoningTokens`) when it arrives.
   - Auto-scrolls the node's response pane and suppresses undo/redo snapshots while streaming.
6. On finish, abort, or error:
   - Sets node status to `done`, `aborted`, or `error` (with human-readable messages for `401`, `402`, `429`, `404`, and aborts).
   - Removes the `AbortController` and pushes **one** clean undo/redo snapshot.

Clicking **Stop** cancels the stream via `AbortController`. Switching away from `#/node-chat` also aborts any in-flight requests cleanly on unmount.

---

## Editing an Ancestor Node

If you edit the prompt on a node that already has downstream children, Node Chat does **not** silently overwrite or wipe your tree. It opens the **Ancestor Node Edited** modal with three explicit options:

1. **Save & Regenerate Below (`N` nodes)**
   Saves your edit, runs `getDownstreamTopological` so parents always finish before children, and sequentially regenerates the whole dependent subtree using the updated memory. Warns that this consumes API tokens and shows a top banner with **Stop Cascade**.
2. **Save & Delete Below (`N` nodes)**
   Removes all dependent downstream nodes and edges, then regenerates only the edited node cleanly.
3. **Save Text Only (Mark Downstream Stale)**
   Updates the prompt text with zero API calls and zero deletions. Downstream nodes are marked with an amber **stale** badge so you can refresh them later if you want.

---

## Local Storage & Page Isolation

- **`#/canvas`** and **`#/node-chat`** are routed via URL hash and conditionally mounted in `src/App.jsx`. Only one React Flow instance exists in the DOM at a time, so styles and nodes never bleed across tabs.
- `Canvas` preserves its `{ nodes, edges, viewport }` in memory (`canvasStateRef`) while you visit `Node Chat`.
- `Node Chat` auto-saves its graph, viewport, and settings to `localStorage` under `vnodes.nodeChat.graph.v1` (with any interrupted `streaming` status reset to `aborted` on reload).
- API keys live separately under `vnodes.openrouter.apiKey.session` (default) or `vnodes.openrouter.apiKey.local` (opt-in).

---

## File Map & Commands

| Path | Responsibility |
|---|---|
| `src/utils/aiContext.js` | Pure DAG traversal, cycle guard, topological merge, token estimate, budget trimming, collision-free positioning |
| `src/services/apiKeyStore.js` | Session-first `sessionStorage` / opt-in `localStorage` key storage and masking |
| `src/services/openrouterClient.js` | `@openrouter/sdk` streaming wrapper, reasoning extraction, error normalization |
| `src/features/node-chat/ChatNode.jsx` | Turn card UI (Ask, collapsible Reasoning, Response, action rail) |
| `src/features/node-chat/ThreadDrawer.jsx` | Side drawer linear reader and quick Branch & Send composer |
| `src/features/node-chat/ApiKeyModal.jsx` | Key entry, reveal toggle, remember option, clear button |
| `src/features/node-chat/AncestorEditModal.jsx` | Cascade regenerate vs delete below vs mark stale modal |
| `src/features/node-chat/NodeChatWorkspace.jsx` | Workspace state, streaming map, cascade queue, undo/redo, JSON export/import |

```bash
npm run dev      # Start local dev server
npm test         # Run unit tests (aiContext + apiKeyStore + openrouterClient)
npm run build    # Build production bundle into dist/
```
