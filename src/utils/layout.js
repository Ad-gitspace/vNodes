/**
 * ============================================
 * LAYOUT UTILITIES
 * Uses dagre library to auto-arrange nodes
 * in a clean tree structure
 * ============================================
 */

import dagre from 'dagre';

/**
 * Resolves a node's rendered width and height with priority:
 * React Flow v12 measured dimensions -> explicit numeric style -> node width/height -> fallback.
 */
export function getNodeDimensions(node, fallbackWidth = 180, fallbackHeight = 80) {
    const rawWidth =
        node?.measured?.width ??
        (typeof node?.style?.width === 'number' ? node.style.width : undefined) ??
        node?.width;
    const rawHeight =
        node?.measured?.height ??
        (typeof node?.style?.height === 'number' ? node.style.height : undefined) ??
        node?.height;

    const width = Number(rawWidth);
    const height = Number(rawHeight);

    return {
        width: Number.isFinite(width) && width > 0 ? width : fallbackWidth,
        height: Number.isFinite(height) && height > 0 ? height : fallbackHeight,
    };
}

/**
 * Automatically arranges nodes in a tree layout using dagre
 * 
 * HOW IT WORKS:
 * 1. Create a new directed graph
 * 2. Add all nodes to the graph with their actual measured dimensions
 * 3. Add all valid edges (connections) to the graph
 * 4. Run dagre's layout algorithm
 * 5. Extract the new positions and return updated nodes
 * 
 * @param {Array} nodes - Array of React Flow nodes
 * @param {Array} edges - Array of React Flow edges
 * @param {Object} options - Layout options
 * @returns {Array} - Nodes with updated positions
 */
export function getLayoutedNodes(nodes, edges, options = {}) {
    // Default configuration for the layout
    const {
        direction = 'TB',  // TB = top-to-bottom, LR = left-to-right
        nodeWidth = 180,   // Default node width for spacing
        nodeHeight = 80,   // Default node height for spacing
        rankSep = 80,      // Vertical spacing between ranks (levels)
        nodeSep = 50,      // Horizontal spacing between nodes
    } = options;

    // Create a new dagre graph
    const dagreGraph = new dagre.graphlib.Graph();

    // Set graph properties
    // setDefaultEdgeLabel is required by dagre
    dagreGraph.setDefaultEdgeLabel(() => ({}));

    // Configure the graph layout
    dagreGraph.setGraph({
        rankdir: direction,  // Direction of the layout
        ranksep: rankSep,    // Space between ranks
        nodesep: nodeSep,    // Space between nodes in same rank
        marginx: 50,         // Left/right margin
        marginy: 50,         // Top/bottom margin
    });

    const nodeIds = new Set();
    const dimsById = new Map();

    // Add all nodes to the dagre graph with their real rendered dimensions
    nodes.forEach((node) => {
        const dims = getNodeDimensions(node, nodeWidth, nodeHeight);
        nodeIds.add(node.id);
        dimsById.set(node.id, dims);
        dagreGraph.setNode(node.id, { width: dims.width, height: dims.height });
    });

    // Add only edges whose endpoints both exist in the node set
    edges.forEach((edge) => {
        if (nodeIds.has(edge.source) && nodeIds.has(edge.target)) {
            dagreGraph.setEdge(edge.source, edge.target);
        }
    });

    // Run the dagre layout algorithm
    // This calculates optimal positions for all nodes
    dagre.layout(dagreGraph);

    // Extract the new positions and create updated nodes
    const layoutedNodes = nodes.map((node) => {
        // Get the node's position from dagre
        const nodeWithPosition = dagreGraph.node(node.id);
        if (!nodeWithPosition) return node;

        // dagre gives us center positions, but React Flow uses top-left
        // So we need to offset by half the actual width/height used in layout
        const { width, height } = dimsById.get(node.id);

        return {
            ...node,
            position: {
                x: nodeWithPosition.x - width / 2,
                y: nodeWithPosition.y - height / 2,
            },
        };
    });

    return layoutedNodes;
}

/**
 * Get the bounds of all nodes
 * Useful for fitting the view after auto-arrange
 * 
 * @param {Array} nodes - Array of nodes
 * @returns {Object} - Bounding box { minX, maxX, minY, maxY }
 */
export function getNodesBounds(nodes) {
    if (nodes.length === 0) {
        return { minX: 0, maxX: 0, minY: 0, maxY: 0 };
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    nodes.forEach((node) => {
        const { width, height } = getNodeDimensions(node, 180, 80);

        minX = Math.min(minX, node.position.x);
        maxX = Math.max(maxX, node.position.x + width);
        minY = Math.min(minY, node.position.y);
        maxY = Math.max(maxY, node.position.y + height);
    });

    return { minX, maxX, minY, maxY };
}
