# Features

Feature modules for vNodes live here. Each product tab or self-contained workspace capability gets its own directory:

- `node-chat/` — Upcoming node-embedded AI chat & branching memory workspace (in progress).

Guidelines:
- Keep pure graph/context utilities in `src/utils/` (zero React dependencies).
- Keep shared canvas primitives in `src/components/`.
- Export each feature's public entry point from `index.js`.
