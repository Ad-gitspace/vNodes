# vNodes — Engineering & Design Contract

This document provides structural, architectural, and behavioral context for the **vNodes** codebase. Follow every rule strictly.

## Overview
vNodes is an infinite-canvas node-based thought-mapping and multi-model branching AI workspace built with React Flow. Users can create manual nodes or branch AI conversations from any node using any supported model while preserving graph-aware ancestor memory.

## Tech Stack
- Framework: React 19 (Vite)
- Canvas: `@xyflow/react`
- Styling: Vanilla CSS (`src/index.css`) — No Tailwind
- Icons: `lucide-react`
- Layout: `dagre`
- Language: Plain JavaScript (No TypeScript, keep it lean)

## Strict Visual & Copy Rules
1. **ZERO EMOJIS ANYWHERE:** Never put emojis in JSX, CSS, tooltips, placeholders, error messages, button labels, or code comments.
2. **Restrained Dark & Light Aesthetic:** Support both Dark (default) and Light themes via semantic `--vnodes-*` CSS custom properties in `src/index.css` (`[data-theme="dark"]` / `[data-theme="light"]`, persisted in `localStorage` under `vnodes.theme`). Keep both themes clean and intentional — crisp 1px low-opacity borders, subtle glass translucency, WCAG-readable text hierarchy, and zero neon rainbow gradients or heavy outer glow shadows.
3. **UI Icons vs. Custom Graphics:** Use `lucide-react` for standard UI icons only.
4. **IMAGE ASSET HANDOFF RULE:** Whenever a feature needs a logo, brand mark, empty-state illustration, or custom visual, DO NOT use emojis, ASCII art, or complex inline SVGs. Instead, wire a clean placeholder `<img src="/assets/<name>.png" alt="..." />` and STOP to output a brief titled `IMAGE_ASSET_NEEDED` specifying:
   - File path (`public/assets/<name>.png`)
   - Dimensions and aspect ratio
   - Minimalist dark-space visual prompt so the developer can generate the asset.

## Existing Architecture Rules (DO NOT BREAK)
1. **Never override `transform`** on nodes or handles — React Flow owns those. Use `box-shadow` or `border-color` for hover states.
2. **Textarea isolation:** `onMouseDown` -> `stopPropagation()` (prevents drag). `onContextMenu` -> `preventDefault()` only (keeps custom right-click menu working).
3. **Node IDs:** Keep backward compatibility with incremental string IDs (`"1"`, `"2"`, ...) in `graphHelpers.js`; always compute the next ID safely above the max existing numeric ID.
4. **Minimize & ScriptPanel compatibility:** Keep `hidden: true`, `_savedHeight`, and `{ nodes, edges, viewport }` JSON schema working cleanly with any new optional node fields.

## AI & Streaming Guardrails
1. **Pure Graph Utilities:** Keep cycle detection and ancestor memory traversal in `src/utils/aiContext.js` with zero React dependencies.
2. **Streaming & Undo/Redo:** Never push undo/redo history snapshots on every streamed token. Suppress snapshots while a node is streaming and push one snapshot upon stream completion or abort.
3. **No Hardcoded Secrets:** Never hardcode API keys in source files. Read user BYOK keys from `localStorage` only.
4. **Small Diffs Only:** Never refactor unrelated components during a task. If a task touches more than 3 files, list the exact files and plan before editing.