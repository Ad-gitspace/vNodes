# vNodes — Project Context for AI Assistants

This document provides structural, architectural, and behavioral context for the **vNodes** codebase. Share it with any AI assistant to get them up to speed instantly.

## Overview

vNodes is an **infinite-canvas node-based flowchart and thought-mapping application** built with React Flow. It features a space-themed dark glassmorphism UI, interactive custom nodes (resizable, inline-editable, minimizable), and graph logic like BFS path highlighting, dagre auto-arrangement, and sub-tree collapse.

## Tech Stack

| Layer     | Technology                                  |
|-----------|---------------------------------------------|
| Framework | React 19 (Vite)                             |
| Canvas    | `@xyflow/react` (React Flow)                |
| Styling   | Vanilla CSS — `src/index.css`               |
| Icons     | `lucide-react`                              |
| Layout    | `dagre` (auto-arrange)                      |

No Tailwind. No TypeScript. No ESLint config checked in — keep it lean.

## File Structure

```
src/
├── App.jsx                 # Global state, ReactFlow provider, undo/redo, all canvas logic
├── index.css               # Dark theme, glassmorphism, React Flow overrides
├── main.jsx                # Entry point
├── components/
│   ├── CustomNode.jsx      # Interactive node (resize, inline-edit, minimize/maximize)
│   ├── ContextMenu.jsx     # Right-click menu (node + canvas context)
│   ├── Toolbar.jsx         # Top bar (Path Mode, Fullscreen, Arrange, Save/Load, Script)
│   ├── ScriptPanel.jsx     # JSON editor drawer for raw graph manipulation
│   └── ConfirmDialog.jsx   # Confirmation modal (Clear All)
└── utils/
    ├── graphHelpers.js     # BFS path finding, child extraction, ID generation
    └── layout.js           # Dagre integration for autoArrange
```

## Core Mechanisms

### Custom Nodes (`CustomNode.jsx`)
- **Resizing:** `NodeResizer` from React Flow.
- **Inline Editing:** `textarea` with isolated wheel scrolling (native `addEventListener`).
- **Minimize (`−` button):** Collapses to title bar (32px), hides descendants (`hidden: true`). Logic in `App.jsx` → `handleNodeMinimizeToggle`.
- **Roles:** `isRoot` removes top handle, `isFinal` removes bottom handle.

### Context Menu
- **Node right-click:** Add children (If/Else/Info), toggle Root/Final, delete.
- **Canvas right-click:** Add node, toggle minimap.
- **Ctrl + Right-Click:** Instant node spawn at cursor.

### Edge Dropping
Drag from a handle → drop on empty canvas → auto-creates a connected node.
- From **bottom (source):** child node below.
- From **top (target):** parent node above.

### Undo/Redo
- `useRef` history/future stacks (no re-render overhead).
- Debounced 400ms snapshots.
- `Ctrl+Z` / `Ctrl+Y` / `Ctrl+Shift+Z`. Disabled in `INPUT`/`TEXTAREA` focus.

### Path Selection Mode
Click node A → highlights descendants. Click node B → BFS path between A & B glows.

### Script Panel
JSON editor for `{ nodes, edges, viewport }`. `applyScriptData` handles smart restore (un-minimize restores `_savedHeight` and un-hides descendants).

## Architecture Rules

1. **Never override `transform`** on nodes/handles — React Flow owns those. Use `box-shadow` for hover effects.
2. **Textarea isolation:** `onMouseDown` → `stopPropagation()` (prevents drag). `onContextMenu` → `preventDefault()` only (custom menu still works).
3. **Node IDs:** Simple incremental strings (`"1"`, `"2"`, ...).

## Deployment

GitHub Pages via GitHub Actions. Push to `main` → builds with Vite → deploys to `username.github.io/vNodes/`.
