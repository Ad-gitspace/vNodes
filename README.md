# vNodes

An infinite-canvas node-based flowchart and thought-mapping tool with a space-themed dark glassmorphism UI.

![React](https://img.shields.io/badge/React-19-61dafb?logo=react&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-7-646cff?logo=vite&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-green)

## Features

- **Infinite Canvas** — pan, zoom, and build without limits
- **Custom Nodes** — resizable, inline-editable, with macOS-style window controls
- **Path Highlighting** — BFS-powered path finding between any two nodes
- **Auto Arrange** — one-click dagre-based tree layout
- **Minimize/Collapse** — collapse a node and its entire sub-tree
- **Script Panel** — raw JSON editor for the graph, with smart state restoration
- **Import/Export** — save and load your flowcharts as `.json` files
- **Undo/Redo** — `Ctrl+Z` / `Ctrl+Y` with debounced snapshots
- **Context Menus** — right-click for node/canvas actions, `Ctrl+Right-Click` for instant node creation

## Quick Start

```bash
# Install dependencies
npm install

# Start dev server
npm run dev
```

## Deployment

Deployed automatically to **GitHub Pages** on push to `main` via GitHub Actions.

## Tech Stack

| Layer     | Technology            |
|-----------|-----------------------|
| Framework | React 19 (Vite)       |
| Canvas    | @xyflow/react         |
| Styling   | Vanilla CSS           |
| Icons     | lucide-react          |
| Layout    | dagre                 |
