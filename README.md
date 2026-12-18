# vNodes

An infinite-canvas thought-mapping tool and branching AI chat workspace built with React Flow, dressed in a restrained dark-space glassmorphism UI.

![React](https://img.shields.io/badge/React-19-61dafb?logo=react&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-7-646cff?logo=vite&logoColor=white)
![OpenRouter](https://img.shields.io/badge/OpenRouter-BYOK-4da6ff)
![License](https://img.shields.io/badge/License-MIT-green)

vNodes has two completely separate hash-routed pages (`#/canvas` and `#/node-chat`) that never share DOM or React Flow instances:

- **Canvas (`#/canvas`)** — Manual flowchart and thought-mapping editor.
- **Node Chat (`#/node-chat`)** — Tree/DAG-based AI chat powered by OpenRouter where you can branch from any earlier turn, compare sibling paths, or merge branches back into one node.

## Features

### Node Chat (`#/node-chat`)
- **Branch from anywhere** — Extend from node 3 in a 20-node chain and the AI only sees `[1 -> 2 -> 3]`. Disconnected roots start fresh.
- **DAG branch merging** — Wire multiple branches into one synthesis node; ancestors are topologically ordered and deduplicated automatically with cycle protection.
- **Rich turn cards + Thread drawer** — Compact canvas nodes with Ask, collapsible Reasoning, streamed Response, and `+ Extend` / `+ Sibling` actions, paired with a toggleable linear **Branch Thread** side drawer.
- **BYOK OpenRouter streaming** — Uses `@openrouter/sdk` directly in the browser (no backend required) with `sessionStorage` keys by default, optional `localStorage` persistence, `AbortController` stop support, and `reasoningTokens` display.
- **Memory & token management** — Configurable context budget (`4k` / `8k` / `12k` / `24k` / Unlimited) that trims oldest ancestors first while preserving the system prompt and active turn.
- **Safe ancestor editing** — Editing a node with downstream branches lets you choose **Save & Regenerate Below**, **Save & Delete Below**, or **Save Text Only (Mark Stale)**.

Read the full walkthrough in [docs/NODE_CHAT.md](docs/NODE_CHAT.md).

### Canvas (`#/canvas`)
- **Infinite Canvas** — Pan, zoom, resize, and build freely.
- **Custom Nodes** — Inline-editable dark glass windows with minimize/maximize/close controls.
- **Path Highlighting** — BFS-powered shortest path tracing between two nodes.
- **Auto Arrange** — One-click `dagre` tree layout.
- **Script Panel** — Raw JSON editor matching the save/load schema.
- **Import / Export & Undo / Redo** — `.json` graph persistence and debounced `Ctrl+Z` / `Ctrl+Y`.

## Quick Start

```bash
# Install dependencies
npm install

# Start dev server
npm run dev

# Run unit tests
npm test

# Build for production
npm run build
```

## Privacy & Key Handling

- vNodes is 100% client-side. No backend stores your prompts or API keys.
- OpenRouter API keys stay in `sessionStorage` for the current tab by default (or `localStorage` only if you opt in) and are never included in exported JSON files.
- Conversation trees cache locally under `vnodes.nodeChat.graph.v1` in `localStorage`.

## Documentation

- [Node Chat Guide](docs/NODE_CHAT.md) — Models, memory & DAG merging, token calculation, streaming flow, ancestor editing, and file map.

## Deployment

Deployed automatically to **GitHub Pages** on push to `main` via GitHub Actions.

## Tech Stack

| Layer | Technology |
|---|---|
| Framework | React 19 (Vite 7) |
| Canvas | `@xyflow/react` |
| AI SDK | `@openrouter/sdk` |
| Layout | `dagre` |
| Icons | `lucide-react` |
| Styling | Vanilla CSS (`src/index.css`) |
| Tests | Node built-in test runner (`node --test`) |
