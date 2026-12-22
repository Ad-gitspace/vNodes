/**
 * ============================================
 * GRAPH HELPER UTILITIES
 * Functions for traversing and analyzing the
 * node graph - especially for recursive
 * path selection
 * ============================================
 */

/**
 * Recursively finds ALL descendant nodes from a starting node
 * 
 * HOW THE RECURSIVE ALGORITHM WORKS:
 * ───────────────────────────────────
 * 
 * Imagine you have this tree:
 * 
 *        A (start)
 *       / \
 *      B   C
 *     /   / \
 *    D   E   F
 * 
 * When you call getDescendants('A', edges):
 * 
 * 1. We look for all edges where A is the source
 *    → Found: A→B and A→C
 *    → Children of A: [B, C]
 * 
 * 2. Now we RECURSIVELY call getDescendants for each child:
 *    
 *    getDescendants('B', edges):
 *    → Found: B→D, children: [D]
 *    → getDescendants('D', edges) returns [] (no children)
 *    → Returns [D]
 *    
 *    getDescendants('C', edges):
 *    → Found: C→E and C→F, children: [E, F]
 *    → getDescendants('E', edges) returns []
 *    → getDescendants('F', edges) returns []
 *    → Returns [E, F]
 * 
 * 3. Final result: [B, C, D, E, F] - all descendants!
 * 
 * The 'visited' Set prevents infinite loops if there are cycles:
 * If A→B→C→A (a cycle), we would get stuck forever.
 * But once we visit A, we add it to 'visited' and skip it next time.
 * 
 * @param {string} nodeId - The starting node ID
 * @param {Array} edges - All edges in the graph
 * @param {Set} visited - Tracks visited nodes (prevents infinite loops)
 * @returns {Array} - Array of all descendant node IDs
 */
export function getDescendants(nodeId, edges, visited = new Set()) {
    // STEP 1: Check if we've already visited this node
    // This prevents infinite loops in graphs with cycles
    if (visited.has(nodeId)) {
        return [];
    }

    // Mark this node as visited
    visited.add(nodeId);

    // STEP 2: Find all edges where this node is the SOURCE
    // These edges point to this node's children
    const childEdges = edges.filter((edge) => edge.source === nodeId);

    // STEP 3: Extract the child node IDs from those edges
    const childIds = childEdges.map((edge) => edge.target);

    // STEP 4: For each child, recursively find THEIR descendants
    // Then combine everything into one array
    let allDescendants = [...childIds];

    for (const childId of childIds) {
        // Get all descendants of this child
        const grandchildren = getDescendants(childId, edges, visited);
        // Add them to our results
        allDescendants = [...allDescendants, ...grandchildren];
    }

    return allDescendants;
}

/**
 * Find all edges that connect the selected nodes
 * 
 * This is used to highlight the "path" edges when
 * a node and its descendants are selected
 * 
 * @param {Array} selectedNodeIds - Array of selected node IDs
 * @param {Array} edges - All edges in the graph
 * @returns {Array} - Edge IDs that connect selected nodes
 */
export function getConnectedEdgeIds(selectedNodeIds, edges) {
    // Create a Set for O(1) lookup performance
    const selectedSet = new Set(selectedNodeIds);

    // An edge is "connected" if BOTH its source AND target
    // are in the selected nodes set
    const connectedEdges = edges.filter((edge) => {
        return selectedSet.has(edge.source) && selectedSet.has(edge.target);
    });

    // Return just the IDs
    return connectedEdges.map((edge) => edge.id);
}

/**
 * Generate a unique ID for new nodes
 * Uses timestamp + random string for uniqueness
 * 
 * @returns {string} - Unique node ID
 */
export function generateNodeId() {
    return `node_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
}

/**
 * Calculate position for a new child node
 * Places it below and slightly offset from the parent
 * 
 * @param {Object} parentNode - The parent node object
 * @param {Array} existingNodes - All existing nodes (to avoid overlap)
 * @param {number} childIndex - Which child this is (0, 1, 2...)
 * @returns {Object} - Position { x, y }
 */
export function calculateChildPosition(parentNode, existingNodes, childIndex = 0) {
    // Basic positioning: below parent, offset horizontally
    const verticalGap = 120;
    const horizontalOffset = 150;

    // Start position based on parent
    const baseX = parentNode.position.x;
    const baseY = parentNode.position.y + (parentNode.height || 80) + verticalGap;

    // Offset based on child index (-1, 0, 1 pattern for 3 children)
    const offsetX = (childIndex - 0.5) * horizontalOffset;

    return {
        x: baseX + offsetX,
        y: baseY,
    };
}

/**
 * Find parent nodes of a given node
 * (Nodes that have edges pointing TO this node)
 * 
 * @param {string} nodeId - Node to find parents of
 * @param {Array} edges - All edges
 * @returns {Array} - Parent node IDs
 */
export function getParentIds(nodeId, edges) {
    return edges
        .filter((edge) => edge.target === nodeId)
        .map((edge) => edge.source);
}

/**
 * Find child nodes of a given node
 * (Nodes that this node has edges pointing to)
 * 
 * @param {string} nodeId - Node to find children of
 * @param {Array} edges - All edges
 * @returns {Array} - Child node IDs
 */
export function getChildIds(nodeId, edges) {
    return edges
        .filter((edge) => edge.source === nodeId)
        .map((edge) => edge.target);
}

/**
 * Find the shortest directed path between two nodes using BFS
 * @param {string} sourceId - Starting node ID
 * @param {string} targetId - Destination node ID
 * @param {Array} edges - All edges in graph
 * @returns {Array|null} Array of node IDs forming path, or null if no path
 */
export function findPathBFS(sourceId, targetId, edges) {
    if (sourceId === targetId) return [sourceId];

    // Create an adjacency list from edges
    const adj = {};
    for (const edge of edges) {
        if (!adj[edge.source]) adj[edge.source] = [];
        adj[edge.source].push(edge.target);
    }

    // Queue stores paths: [node1, node2, ...]
    const queue = [[sourceId]];
    const visited = new Set([sourceId]);

    while (queue.length > 0) {
        const path = queue.shift();
        const node = path[path.length - 1];

        if (node === targetId) {
            return path;
        }

        const neighbors = adj[node] || [];
        for (const neighbor of neighbors) {
            if (!visited.has(neighbor)) {
                visited.add(neighbor);
                queue.push([...path, neighbor]);
            }
        }
    }

    return null; // No path found
}

/**
 * Compute the full set of node IDs to delete atomically.
 *
 * Cascade rule:
 * - If a deleted node has `data.isLocallyMinimized === true`, cascade through
 *   ALL downstream descendants reachable via outgoing edges (cycle-safe via Set).
 * - If a deleted node is NOT minimized, keep existing behavior for visible
 *   children (do not traverse into children where `hidden !== true`); only
 *   cascade into outgoing children that are already `hidden === true` and
 *   their downstream subtrees.
 *
 * @param {string|string[]} targetNodeIds - Node ID(s) requested for deletion
 * @param {Array} nodes - Current nodes array
 * @param {Array} edges - Current edges array
 * @returns {Set<string>} Set of all node IDs to remove
 */
export function getCascadeDeleteIds(targetNodeIds, nodes, edges) {
    const targets = Array.isArray(targetNodeIds) ? targetNodeIds : [targetNodeIds];
    const nodeById = new Map(nodes.map((n) => [n.id, n]));
    const outgoing = new Map();

    for (const edge of edges) {
        if (!outgoing.has(edge.source)) {
            outgoing.set(edge.source, []);
        }
        outgoing.get(edge.source).push(edge.target);
    }

    const deleteSet = new Set();
    const visitedForce = new Set();
    const queue = [];

    for (const id of targets) {
        const node = nodeById.get(id);
        if (!node || deleteSet.has(id)) continue;
        const forceCascade = Boolean(node.data?.isLocallyMinimized);
        deleteSet.add(id);
        if (forceCascade) visitedForce.add(id);
        queue.push({ id, forceCascade });
    }

    while (queue.length > 0) {
        const { id, forceCascade } = queue.shift();
        const children = outgoing.get(id);
        if (!children) continue;

        for (const childId of children) {
            const childNode = nodeById.get(childId);
            if (!childNode) continue;

            const shouldCascadeChild = forceCascade || childNode.hidden === true;
            if (!shouldCascadeChild) continue;

            if (!deleteSet.has(childId)) {
                deleteSet.add(childId);
                visitedForce.add(childId);
                queue.push({ id: childId, forceCascade: true });
            } else if (!visitedForce.has(childId)) {
                // Node was initially queued as non-minimized target, then reached
                // again via a minimized/hidden ancestor cascade path.
                visitedForce.add(childId);
                queue.push({ id: childId, forceCascade: true });
            }
        }
    }

    return deleteSet;
}

function safeClone(value) {
    if (typeof structuredClone === 'function') {
        try {
            return structuredClone(value);
        } catch {
            // Fall through to JSON clone if value contains non-cloneable fields
        }
    }
    return JSON.parse(JSON.stringify(value));
}

function getNodeBox(node, fallbackW = 180, fallbackH = 104) {
    const rawW = node?.measured?.width ?? node?.style?.width ?? node?.width;
    const rawH = node?.measured?.height ?? node?.style?.height ?? node?.height;
    const width = Number.isFinite(Number(rawW)) && Number(rawW) > 0 ? Number(rawW) : fallbackW;
    const height = Number.isFinite(Number(rawH)) && Number(rawH) > 0 ? Number(rawH) : fallbackH;
    return {
        x: Number.isFinite(Number(node?.position?.x)) ? Number(node.position.x) : 0,
        y: Number.isFinite(Number(node?.position?.y)) ? Number(node.position.y) : 0,
        width,
        height,
    };
}

/**
 * Pure immutable subtree duplicator shared by Canvas, AutoNode, Node Chat, and v-Ai.
 * Collects rootNodeIds plus all downstream descendants (cycle-safe), remaps IDs and
 * internal edges, deep-clones data/style/styleConfig, and shifts the clone cleanly
 * to avoid overlapping existing visible nodes.
 */
export function duplicateSubtree(
    nodes = [],
    edges = [],
    rootNodeIds,
    {
        idPrefix = 'node_',
        gapX = 64,
        offsetX,
        offsetY,
        titleSuffix = '',
        maxNodes = 1500,
    } = {}
) {
    const nodeById = new Map(nodes.map((n) => [n.id, n]));
    const rawRoots = Array.isArray(rootNodeIds) ? rootNodeIds : [rootNodeIds];
    const roots = [];
    const rootSet = new Set();

    for (const id of rawRoots) {
        if (!id || rootSet.has(id) || !nodeById.has(id)) continue;
        rootSet.add(id);
        roots.push(id);
    }

    if (roots.length === 0) {
        return {
            ok: false,
            error: 'No valid node(s) found to duplicate.',
            nextNodes: nodes,
            nextEdges: edges,
            clonedNodes: [],
            clonedEdges: [],
            idMap: {},
            rootMap: {},
        };
    }

    // Collect roots and all downstream descendants (cycle-safe)
    const cloneSet = new Set();
    for (const rootId of roots) {
        cloneSet.add(rootId);
        const descendants = getDescendants(rootId, edges);
        for (const descId of descendants) {
            if (nodeById.has(descId)) cloneSet.add(descId);
        }
    }

    if (cloneSet.size > maxNodes) {
        return {
            ok: false,
            error: `Cannot duplicate ${cloneSet.size} nodes; exceeds safety cap of ${maxNodes}.`,
            nextNodes: nodes,
            nextEdges: edges,
            clonedNodes: [],
            clonedEdges: [],
            idMap: {},
            rootMap: {},
        };
    }

    // Compute collision-safe incremental numeric suffix above all existing node IDs
    let maxNum = 0;
    const usedIds = new Set();
    for (const n of nodes) {
        if (!n?.id) continue;
        const idStr = String(n.id);
        usedIds.add(idStr);
        const match = idStr.match(/^(?:node_)?(\d+)$/);
        if (match) {
            maxNum = Math.max(maxNum, parseInt(match[1], 10));
        }
    }

    let nextNum = maxNum + 1;
    const allocId = () => {
        while (usedIds.has(`${idPrefix}${nextNum}`) || usedIds.has(String(nextNum))) {
            nextNum += 1;
        }
        const candidate = `${idPrefix}${nextNum}`;
        usedIds.add(candidate);
        nextNum += 1;
        return candidate;
    };

    const originalNodes = nodes.filter((n) => cloneSet.has(n.id));
    const idMap = {};
    for (const orig of originalNodes) {
        idMap[orig.id] = allocId();
    }
    const rootMap = {};
    for (const rootId of roots) {
        rootMap[rootId] = idMap[rootId];
    }

    // Compute bounding box of the original subtree
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const orig of originalNodes) {
        const box = getNodeBox(orig);
        minX = Math.min(minX, box.x);
        minY = Math.min(minY, box.y);
        maxX = Math.max(maxX, box.x + box.width);
        maxY = Math.max(maxY, box.y + box.height);
    }

    const boxW = Math.max(0, maxX - minX);
    const boxH = Math.max(0, maxY - minY);
    const hasExplicitOffset =
        (typeof offsetX === 'number' && Number.isFinite(offsetX)) ||
        (typeof offsetY === 'number' && Number.isFinite(offsetY));

    let dx;
    let dy;
    if (hasExplicitOffset) {
        dx = typeof offsetX === 'number' && Number.isFinite(offsetX) ? offsetX : 0;
        dy = typeof offsetY === 'number' && Number.isFinite(offsetY) ? offsetY : 0;
    } else {
        const safeGap = typeof gapX === 'number' && Number.isFinite(gapX) ? Math.max(24, gapX) : 64;
        dx = boxW + safeGap;
        dy = 0;

        // Avoid overlapping any existing visible nodes by jumping past blockers horizontally
        const existingBoxes = nodes
            .filter((n) => !n.hidden)
            .map((n) => getNodeBox(n));
        for (let attempt = 0; attempt < 200; attempt += 1) {
            const cMinX = minX + dx;
            const cMaxX = cMinX + boxW;
            const cMinY = minY + dy;
            const cMaxY = cMinY + boxH;
            let blockerMaxRight = -Infinity;
            for (const b of existingBoxes) {
                const overlap =
                    cMinX < b.x + b.width + 16 &&
                    cMaxX + 16 > b.x &&
                    cMinY < b.y + b.height + 16 &&
                    cMaxY + 16 > b.y;
                if (overlap) {
                    blockerMaxRight = Math.max(blockerMaxRight, b.x + b.width);
                }
            }
            if (!Number.isFinite(blockerMaxRight)) break;
            dx = blockerMaxRight + safeGap - minX;
        }
    }

    const clonedNodes = originalNodes.map((orig) => {
        const newId = idMap[orig.id];
        const clonedData = safeClone(orig.data || {});
        clonedData.isGlowing = false;
        if (titleSuffix && rootSet.has(orig.id) && typeof clonedData.windowLabel === 'string') {
            clonedData.windowLabel = `${clonedData.windowLabel}${titleSuffix}`;
        }

        const clonedStyle = orig.style ? safeClone(orig.style) : undefined;
        const posX = Math.round((Number(orig.position?.x) || 0) + dx);
        const posY = Math.round((Number(orig.position?.y) || 0) + dy);

        return {
            ...orig,
            id: newId,
            position: { x: posX, y: posY },
            selected: rootSet.has(orig.id),
            ...(clonedStyle ? { style: clonedStyle } : {}),
            data: clonedData,
        };
    });

    const usedEdgeIds = new Set(edges.map((e) => e.id));
    const clonedEdges = [];
    for (const edge of edges) {
        if (!cloneSet.has(edge.source) || !cloneSet.has(edge.target)) continue;
        const newSource = idMap[edge.source];
        const newTarget = idMap[edge.target];
        let newEdgeId = `edge_${newSource}_${newTarget}`;
        if (usedEdgeIds.has(newEdgeId)) {
            let suffix = 2;
            while (usedEdgeIds.has(`${newEdgeId}_${suffix}`)) {
                suffix += 1;
            }
            newEdgeId = `${newEdgeId}_${suffix}`;
        }
        usedEdgeIds.add(newEdgeId);

        const cleanedClass =
            typeof edge.className === 'string'
                ? edge.className
                      .split(/\s+/)
                      .filter((c) => c && c !== 'glowing')
                      .join(' ')
                : undefined;

        clonedEdges.push({
            ...edge,
            id: newEdgeId,
            source: newSource,
            target: newTarget,
            selected: false,
            ...(cleanedClass !== undefined ? { className: cleanedClass } : {}),
        });
    }

    const clearedOriginals = nodes.map((n) => (n.selected ? { ...n, selected: false } : n));
    const nextNodes = [...clearedOriginals, ...clonedNodes];
    const nextEdges = [...edges, ...clonedEdges];

    return {
        ok: true,
        error: null,
        nextNodes,
        nextEdges,
        clonedNodes,
        clonedEdges,
        idMap,
        rootMap,
    };
}
