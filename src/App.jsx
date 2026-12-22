/**
 * ============================================
 * STAR-MAP FLOW EDITOR - MAIN APPLICATION
 * 
 * An infinite canvas flow editor with:
 * - Space theme (black background, white dots)
 * - Custom resizable nodes with dynamic text
 * - Recursive path selection with glow effects
 * - Context menus for adding/deleting nodes
 * - Auto-arrange using dagre
 * - Import/Export JSON functionality
 * ============================================
 */

import { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  useNodesState,
  useEdgesState,
  addEdge,
  useReactFlow,
  ReactFlowProvider,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { X, Plus, Minimize2 } from 'lucide-react';

// Custom components
import CustomNode from './components/CustomNode';
import Toolbar from './components/Toolbar';
import ProductTabs, { WORKSPACES } from './components/ProductTabs';
import ContextMenu from './components/ContextMenu';
import ConfirmDialog from './components/ConfirmDialog';
import ScriptPanel from './components/ScriptPanel';
import NodeStylePopover from './components/NodeStylePopover';
import { NodeChatWorkspace } from './features/node-chat';
import { AutoNodeWorkspace } from './features/auto-node';
import { HelpWorkspace } from './features/help';

// Utilities
import { getLayoutedNodes } from './utils/layout';
import {
  generateNodeId,
  getChildIds,
  findPathBFS,
  getDescendants,
  getCascadeDeleteIds,
  duplicateSubtree,
} from './utils/graphHelpers';
import {
  SHARED_REACT_FLOW_PROPS,
  selectAllVisibleNodes,
  handleCanvasKeyboardShortcut,
  isEditableElement,
} from './utils/canvasShared';
import {
  getSharedStyleConfig,
  applyStylePatch,
} from './utils/nodeStyles';

/**
 * Define custom node types
 * This tells React Flow to use our CustomNode component
 * for nodes with type: 'custom'
 */
const nodeTypes = {
  custom: CustomNode,
};

/**
 * Initial nodes to show when app first loads
 * These demonstrate the basic structure
 */
// Default node dimensions — tweak here to affect all new nodes
const NODE_W = 160;
const NODE_H = 90;

const initialNodes = [
  {
    id: 'node_1',
    type: 'custom',
    position: { x: 300, y: 60 },
    data: { label: '', windowLabel: 'Node 1', isGlowing: false },
    width: NODE_W,
    height: NODE_H,
  },
  {
    id: 'node_2',
    type: 'custom',
    position: { x: 60, y: 240 },
    data: { label: '', windowLabel: 'Node 2', isGlowing: false },
    width: NODE_W,
    height: NODE_H,
  },
  {
    id: 'node_3',
    type: 'custom',
    position: { x: 540, y: 240 },
    data: { label: '', windowLabel: 'Node 3', isGlowing: false },
    width: NODE_W,
    height: NODE_H,
  },
];

/**
 * Initial edges connecting the nodes
 */
const initialEdges = [
  { id: 'edge_1_2', source: 'node_1', target: 'node_2' },
  { id: 'edge_1_3', source: 'node_1', target: 'node_3' },
];

/**
 * FlowEditor - The main canvas component
 * Wrapped in ReactFlowProvider for access to React Flow instance
 */
function FlowEditor({ savedStateRef, isActive = true }) {
  // ═══════════════════════════════════════════
  // STATE MANAGEMENT
  // ═══════════════════════════════════════════

  // Nodes and edges state (React Flow hooks, restored across page switches)
  const [nodes, setNodes, onNodesChange] = useNodesState(
    savedStateRef?.current?.nodes ?? initialNodes
  );
  const [edges, setEdges, onEdgesChange] = useEdgesState(
    savedStateRef?.current?.edges ?? initialEdges
  );

  // UI state
  const [isPathMode, setIsPathMode] = useState(false);        // Path selection mode toggle
  const [isFullscreen, setIsFullscreen] = useState(false);    // Fullscreen state
  const [showConfirmDialog, setShowConfirmDialog] = useState(false);  // Clear all dialog
  const [showMiniMap, setShowMiniMap] = useState(false);      // Minimap toggle
  const [showScriptPanel, setShowScriptPanel] = useState(false); // Script editor panel
  const [showMasterEdit, setShowMasterEdit] = useState(false);
  const [nodeStyleEditor, setNodeStyleEditor] = useState(null); // { nodeId, x, y } | null

  // Context menu state
  const [contextMenu, setContextMenu] = useState(null);
  // Format: { x: number, y: number, nodeId: string | null }

  // Maximize modal state
  const [maximizedNode, setMaximizedNode] = useState(null);

  // Selected nodes in path mode
  const [pathSourceNode, setPathSourceNode] = useState(null);

  // React Flow instance for programmatic control
  const reactFlowInstance = useReactFlow();
  const reactFlowWrapper = useRef(null);

  const selectedNodes = useMemo(
    () => nodes.filter((n) => n.selected && !n.hidden),
    [nodes]
  );
  const selectedIds = useMemo(
    () => selectedNodes.map((n) => n.id),
    [selectedNodes]
  );
  const masterStyleValue = useMemo(
    () => getSharedStyleConfig(selectedNodes),
    [selectedNodes]
  );
  const individualStyleNode = useMemo(
    () => (nodeStyleEditor ? nodes.find((n) => n.id === nodeStyleEditor.nodeId) || null : null),
    [nodes, nodeStyleEditor]
  );
  const individualStyleValue = useMemo(
    () => (individualStyleNode ? getSharedStyleConfig([individualStyleNode]) : null),
    [individualStyleNode]
  );

  // Synchronous refs so atomic delete and edge-change guards never read stale state
  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  nodesRef.current = nodes;
  edgesRef.current = edges;

  // ═══════════════════════════════════════════
  // UNDO / REDO HISTORY
  // ═══════════════════════════════════════════

  // History + future stacks stored in refs — no re-render cost
  const historyStack = useRef([{
    nodes: (savedStateRef?.current?.nodes ?? initialNodes).map(n => ({ ...n })),
    edges: (savedStateRef?.current?.edges ?? initialEdges).map(e => ({ ...e })),
  }]);
  const futureStack = useRef([]);
  // Flag to suppress snapshot after undo/redo restores state or atomic delete commits one
  const isUndoRedo = useRef(false);
  const isHistoryDirty = useRef(false);
  const hasInitializedHistory = useRef(false);
  const snapshotTimer = useRef(null);

  // Debounced snapshot: waits 400ms after last change before saving
  // This prevents every drag frame / keystroke from creating a history entry
  useEffect(() => {
    if (!hasInitializedHistory.current) {
      hasInitializedHistory.current = true;
      return;
    }
    if (isUndoRedo.current) {
      isUndoRedo.current = false; // Reset flag, skip this snapshot
      isHistoryDirty.current = false;
      return;
    }
    isHistoryDirty.current = true;
    clearTimeout(snapshotTimer.current);
    snapshotTimer.current = setTimeout(() => {
      const snapshot = {
        nodes: nodes.map(n => ({ ...n })),
        edges: edges.map(e => ({ ...e })),
      };
      historyStack.current = [
        ...historyStack.current.slice(-49), // Max 50 entries
        snapshot,
      ];
      futureStack.current = []; // New action clears redo stack
      isHistoryDirty.current = false;
    }, 400);
    return () => clearTimeout(snapshotTimer.current);
  }, [nodes, edges]);

  const undo = useCallback(() => {
    if (historyStack.current.length <= 1) return; // Nothing to undo
    clearTimeout(snapshotTimer.current);
    isHistoryDirty.current = false;
    const current = historyStack.current[historyStack.current.length - 1];
    const prev = historyStack.current[historyStack.current.length - 2];
    // Move current state to future, step back to prev
    futureStack.current = [current, ...futureStack.current];
    historyStack.current = historyStack.current.slice(0, -1);
    isUndoRedo.current = true;
    setNodes(prev.nodes);
    setEdges(prev.edges);
  }, [setNodes, setEdges]);

  const redo = useCallback(() => {
    if (futureStack.current.length === 0) return; // Nothing to redo
    clearTimeout(snapshotTimer.current);
    isHistoryDirty.current = false;
    const next = futureStack.current[0];
    historyStack.current = [...historyStack.current, next];
    futureStack.current = futureStack.current.slice(1);
    isUndoRedo.current = true;
    setNodes(next.nodes);
    setEdges(next.edges);
  }, [setNodes, setEdges]);

  // Preserve Canvas state across page navigation without keeping both pages mounted
  useEffect(() => {
    if (!savedStateRef) return;
    savedStateRef.current = {
      nodes,
      edges,
      viewport: savedStateRef.current?.viewport || null,
    };
  }, [nodes, edges, savedStateRef]);

  useEffect(() => {
    const vp = savedStateRef?.current?.viewport;
    if (vp) {
      setTimeout(() => {
        reactFlowInstance.setViewport(vp, { duration: 0 });
      }, 20);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const duplicateNodesAtomic = useCallback(
    (nodeIds) => {
      const currentNodes = nodesRef.current;
      const currentEdges = edgesRef.current;
      const res = duplicateSubtree(currentNodes, currentEdges, nodeIds, {
        idPrefix: 'node_',
        gapX: 64,
      });
      if (!res.ok) return;

      clearTimeout(snapshotTimer.current);
      if (isHistoryDirty.current) {
        historyStack.current = [
          ...historyStack.current.slice(-49),
          {
            nodes: currentNodes.map((n) => ({ ...n })),
            edges: currentEdges.map((e) => ({ ...e })),
          },
        ];
      }
      historyStack.current = [
        ...historyStack.current.slice(-49),
        {
          nodes: res.nextNodes.map((n) => ({ ...n })),
          edges: res.nextEdges.map((e) => ({ ...e })),
        },
      ];
      futureStack.current = [];
      isHistoryDirty.current = false;
      isUndoRedo.current = true;

      nodesRef.current = res.nextNodes;
      edgesRef.current = res.nextEdges;
      setNodes(res.nextNodes);
      setEdges(res.nextEdges);
    },
    [setNodes, setEdges]
  );

  // Keyboard shortcuts for undo / redo / select all / duplicate subtree
  useEffect(() => {
    const handleKeyDown = (e) => {
      handleCanvasKeyboardShortcut(e, {
        isActive,
        undo,
        redo,
        onSelectAll: () => setNodes(selectAllVisibleNodes),
        onDuplicate: () => {
          const ids = nodesRef.current.filter((n) => n.selected && !n.hidden).map((n) => n.id);
          if (ids.length > 0) duplicateNodesAtomic(ids);
        },
        isBlocked: Boolean(showScriptPanel || maximizedNode || showConfirmDialog),
      });
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isActive, undo, redo, setNodes, duplicateNodesAtomic, showScriptPanel, maximizedNode, showConfirmDialog]);

  // ═══════════════════════════════════════════
  // FULLSCREEN HANDLING
  // ═══════════════════════════════════════════

  /**
   * Toggle browser fullscreen mode
   */
  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen();
      setIsFullscreen(true);
    } else {
      document.exitFullscreen();
      setIsFullscreen(false);
    }
  }, []);

  // Close maximized node modal on Escape
  useEffect(() => {
    if (!maximizedNode) return;
    const handleEsc = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setMaximizedNode(null);
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [maximizedNode]);

  // Listen for fullscreen changes (e.g., user presses Escape)
  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  /**
   * Atomically delete one or more nodes, cascading through hidden/collapsed
   * subtrees (see getCascadeDeleteIds in graphHelpers.js) and committing a
   * single undo/redo snapshot.
   */
  const deleteNodesAtomic = useCallback(
    (nodeIds) => {
      const currentNodes = nodesRef.current;
      const currentEdges = edgesRef.current;
      const deleteSet = getCascadeDeleteIds(nodeIds, currentNodes, currentEdges);
      if (deleteSet.size === 0) return;

      const nextNodes = currentNodes.filter((n) => !deleteSet.has(n.id));
      const nextEdges = currentEdges.filter(
        (e) => !deleteSet.has(e.source) && !deleteSet.has(e.target)
      );

      clearTimeout(snapshotTimer.current);
      if (isHistoryDirty.current) {
        historyStack.current = [
          ...historyStack.current.slice(-49),
          {
            nodes: currentNodes.map((n) => ({ ...n })),
            edges: currentEdges.map((e) => ({ ...e })),
          },
        ];
      }
      historyStack.current = [
        ...historyStack.current.slice(-49),
        {
          nodes: nextNodes.map((n) => ({ ...n })),
          edges: nextEdges.map((e) => ({ ...e })),
        },
      ];
      futureStack.current = [];
      isHistoryDirty.current = false;
      isUndoRedo.current = true;

      nodesRef.current = nextNodes;
      edgesRef.current = nextEdges;
      setNodes(nextNodes);
      setEdges(nextEdges);
      setPathSourceNode((prev) => (prev && deleteSet.has(prev) ? null : prev));
      setMaximizedNode((prev) => (prev && deleteSet.has(prev.id) ? null : prev));
    },
    [setNodes, setEdges]
  );

  // Listen for maximize, minimize & delete events from inner nodes (active workspace only)
  useEffect(() => {
    if (!isActive) return;

    const handleNodeMaximize = (e) => {
      const nodeHtmlId = e.detail.nodeId;
      const fullNodeData = nodes.find(n => n.id === nodeHtmlId);
      if (fullNodeData) setMaximizedNode(fullNodeData);
    };

    const handleNodeMinimizeToggle = (e) => {
      const { nodeId, isMinimized } = e.detail;
      const TITLE_H = 32; // height of the title bar only

      // Collect all descendant node IDs to hide/show
      const descendantIds = getDescendants(nodeId, edges);

      setNodes((nds) => nds.map((n) => {
        // ── Parent node: collapse to title bar or restore ──────────────────
        if (n.id === nodeId) {
          const currentH = n.style?.height ?? n.height ?? NODE_H;
          // Save height before first minimize so we can restore it exactly
          const savedH = n.data._savedHeight ?? currentH;
          const newH = isMinimized ? TITLE_H : savedH;

          return {
            ...n,
            data: {
              ...n.data,
              isLocallyMinimized: isMinimized,
              // Persist saved height so restoring works even after remount
              _savedHeight: isMinimized ? currentH : savedH,
            },
            height: newH,
            style: { ...n.style, height: newH },
          };
        }

        // ── Descendants: simply hide or show ──────────────────────────────
        if (descendantIds.includes(n.id)) {
          return { ...n, hidden: isMinimized };
        }

        return n;
      }));
    };

    const handleNodeDelete = (e) => {
      const nodeId = e.detail?.nodeId;
      if (nodeId) deleteNodesAtomic([nodeId]);
    };

    window.addEventListener('nodeMaximize', handleNodeMaximize);
    window.addEventListener('nodeMinimizeToggle', handleNodeMinimizeToggle);
    window.addEventListener('nodeDelete', handleNodeDelete);
    return () => {
      window.removeEventListener('nodeMaximize', handleNodeMaximize);
      window.removeEventListener('nodeMinimizeToggle', handleNodeMinimizeToggle);
      window.removeEventListener('nodeDelete', handleNodeDelete);
    };
  }, [isActive, nodes, edges, setNodes, deleteNodesAtomic]);

  // ═══════════════════════════════════════════
  // CONNECTION HANDLING
  // ═══════════════════════════════════════════

  /**
   * Handle new edge connections
   * Called when user drags from one handle to another
   */
  const onConnect = useCallback(
    (params) => {
      // Create a unique ID for the new edge
      const newEdge = {
        ...params,
        id: `edge_${params.source}_${params.target}`,
      };
      setEdges((eds) => addEdge(newEdge, eds));
    },
    [setEdges]
  );

  // ═══════════════════════════════════════════
  // PATH MODE SELECTION LOGIC
  // ═══════════════════════════════════════════

  /**
   * Handle node click in path mode
   * 
   * When path mode is ON and user clicks a node:
   * 1. Find all descendants recursively
   * 2. Update node data to show glow effect
   * 3. Mark edges in the path for glow effect
   */
  const onNodeClick = useCallback(
    (event, node) => {
      // Only process if path mode is active
      if (!isPathMode) return;

      if (!pathSourceNode) {
        // First click - set source node
        setPathSourceNode(node.id);

        setNodes((nds) =>
          nds.map((n) => ({
            ...n,
            data: { ...n.data, isGlowing: n.id === node.id }
          }))
        );
        setEdges((eds) => eds.map((e) => ({ ...e, className: '' })));
      } else {
        // Second click - find path
        const path = findPathBFS(pathSourceNode, node.id, edges);

        if (path) {
          // We only highlight edges directly on the path, not all connected edges
          const pathEdges = new Set();
          for (let i = 0; i < path.length - 1; i++) {
            const s = path[i];
            const t = path[i + 1];
            const edge = edges.find(e => e.source === s && e.target === t);
            if (edge) pathEdges.add(edge.id);
          }

          setNodes((nds) =>
            nds.map((n) => ({
              ...n,
              data: { ...n.data, isGlowing: path.includes(n.id) }
            }))
          );

          setEdges((eds) =>
            eds.map((e) => ({
              ...e,
              className: pathEdges.has(e.id) ? 'glowing' : ''
            }))
          );
        } else {
          // No path found, hold the newly clicked node as the source
          setPathSourceNode(node.id);
          setNodes((nds) =>
            nds.map((n) => ({
              ...n,
              data: { ...n.data, isGlowing: n.id === node.id }
            }))
          );
          setEdges((eds) => eds.map((e) => ({ ...e, className: '' })));
        }

        // Reset pathSourceNode so they can select a new path
        setPathSourceNode(null);
      }
    },
    [isPathMode, pathSourceNode, edges, setNodes, setEdges]
  );

  /**
   * Toggle path selection mode
   * When turning OFF, clear all glow effects
   */
  const togglePathMode = useCallback(() => {
    setIsPathMode((prev) => {
      if (prev) {
        // Turning OFF - clear all glows
        setNodes((nds) =>
          nds.map((n) => ({
            ...n,
            data: { ...n.data, isGlowing: false },
          }))
        );
        setEdges((eds) =>
          eds.map((e) => ({ ...e, className: '' }))
        );
        setPathSourceNode(null);
      }
      return !prev;
    });
  }, [setNodes, setEdges]);

  // ═══════════════════════════════════════════
  // CONTEXT MENU HANDLING
  // ═══════════════════════════════════════════

  /**
   * Handle right-click on a node
   */
  const onNodeContextMenu = useCallback((event, node) => {
    event.preventDefault();

    // Compute topology so ContextMenu can show/hide role options
    const hasParent = edges.some((e) => e.target === node.id);
    const hasChild = edges.some((e) => e.source === node.id);

    setContextMenu({
      x: event.clientX,
      y: event.clientY,
      nodeId: node.id,
      hasParent,
      hasChild,
      isRoot: !!node.data.isRoot,
      isFinal: !!node.data.isFinal,
    });
  }, [edges]);

  /**
   * Handle right-click on the canvas (not on a node)
   * React Flow fires this only for true pane clicks (not drags), so it's reliable.
   */
  const onPaneContextMenu = useCallback((event) => {
    event.preventDefault();
    if (event.ctrlKey) return;
    setContextMenu({ x: event.clientX, y: event.clientY, nodeId: null });
  }, []);

  /**
   * Close the context menu
   */
  const closeContextMenu = useCallback(() => {
    setContextMenu(null);
  }, []);

  /**
   * Toggle isRoot on a node — removes/restores the top (target) handle
   */
  const toggleRootNode = useCallback((nodeId) => {
    setNodes((nds) => nds.map((n) =>
      n.id === nodeId ? { ...n, data: { ...n.data, isRoot: !n.data.isRoot } } : n
    ));
  }, [setNodes]);

  /**
   * Toggle isFinal on a node — removes/restores the bottom (source) handle
   */
  const toggleFinalNode = useCallback((nodeId) => {
    setNodes((nds) => nds.map((n) =>
      n.id === nodeId ? { ...n, data: { ...n.data, isFinal: !n.data.isFinal } } : n
    ));
  }, [setNodes]);

  /**
   * Add a child node to an existing node
   * 
   * @param {string} parentId - ID of the parent node
   * @param {string} type - Type label ('If', 'Else', 'Info')
   */
  const addChildNode = useCallback(
    (parentId, type) => {
      // Find the parent node to get its position
      const parentNode = nodes.find((n) => n.id === parentId);
      if (!parentNode) return;

      // Count existing children to offset position
      const existingChildren = getChildIds(parentId, edges);
      const childIndex = existingChildren.length;

      // Calculate position for new node
      const offsetX = (childIndex - existingChildren.length / 2) * 180;

      const currentZoom = reactFlowInstance.getZoom() || 1;

      // Name the child node based on its type (If, Else, etc.)
      const childLabel = type || 'Node';

      const newNodeId = generateNodeId();
      const newNode = {
        id: newNodeId,
        type: 'custom',
        position: {
          x: parentNode.position.x + offsetX,
          y: parentNode.position.y + NODE_H + 60,
        },
        data: {
          label: '',
          upperLabel: type,
          windowLabel: childLabel,
          isGlowing: false,
        },
        width: NODE_W,
        height: NODE_H,
        style: { width: NODE_W, height: NODE_H },
      };

      // Create edge connecting parent to new child
      const newEdge = {
        id: `edge_${parentId}_${newNode.id}`,
        source: parentId,
        target: newNode.id,
      };

      setNodes((nds) => [...nds, newNode]);
      setEdges((eds) => [...eds, newEdge]);
    },
    [nodes, edges, setNodes, setEdges, reactFlowInstance]
  );

  /**
   * Add a new standalone node on the canvas
   * 
   * @param {number} screenX - Screen X position (from click)
   * @param {number} screenY - Screen Y position (from click)
   */
  const addNodeOnCanvas = useCallback(
    (screenX, screenY) => {
      // Convert screen position to flow position
      const position = reactFlowInstance.screenToFlowPosition({
        x: screenX,
        y: screenY,
      });

      // Auto-name: find the highest existing "Node N" number and increment
      const newNodeId = generateNodeId();
      setNodes((nds) => {
        const maxNum = nds.reduce((max, n) => {
          const match = (n.data.windowLabel || '').match(/^Node (\d+)$/);
          return match ? Math.max(max, parseInt(match[1], 10)) : max;
        }, 0);
        const autoLabel = `Node ${maxNum + 1}`;

        const newNode = {
          id: newNodeId,
          type: 'custom',
          position,
          data: {
            label: '',
            windowLabel: autoLabel,
            isGlowing: false,
          },
          width: NODE_W,
          height: NODE_H,
          style: { width: NODE_W, height: NODE_H },
        };
        return [...nds, newNode];
      });
    },
    [reactFlowInstance, setNodes]
  );

  /**
   * Add a new standalone node centered in the current viewport
   */
  const addNodeAtCenter = useCallback(() => {
    const rect = reactFlowWrapper.current?.getBoundingClientRect();
    const centerX = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
    const centerY = rect ? rect.top + rect.height / 2 : window.innerHeight / 2;
    const rawPos = reactFlowInstance.screenToFlowPosition({ x: centerX, y: centerY });
    const basePos = {
      x: rawPos.x - NODE_W / 2,
      y: rawPos.y - NODE_H / 2,
    };

    const newNodeId = generateNodeId();
    setNodes((nds) => {
      // Cascade slightly if a node already occupies this spot
      let pos = { ...basePos };
      let step = 0;
      while (
        step < 12 &&
        nds.some((n) => Math.abs(n.position.x - pos.x) < 24 && Math.abs(n.position.y - pos.y) < 24)
      ) {
        step += 1;
        pos = { x: basePos.x + step * 24, y: basePos.y + step * 24 };
      }

      const maxNum = nds.reduce((max, n) => {
        const match = (n.data.windowLabel || '').match(/^Node (\d+)$/);
        return match ? Math.max(max, parseInt(match[1], 10)) : max;
      }, 0);
      const autoLabel = `Node ${maxNum + 1}`;

      const newNode = {
        id: newNodeId,
        type: 'custom',
        position: pos,
        data: {
          label: '',
          windowLabel: autoLabel,
          isGlowing: false,
        },
        width: NODE_W,
        height: NODE_H,
        style: { width: NODE_W, height: NODE_H },
      };
      return [...nds, newNode];
    });
  }, [reactFlowInstance, setNodes]);

  // Intercept React Flow Delete-key removals so cascade delete stays atomic
  const handleNodesChange = useCallback(
    (changes) => {
      const removeIds = changes
        .filter((c) => c.type === 'remove')
        .map((c) => c.id);

      if (removeIds.length > 0) {
        const otherChanges = changes.filter((c) => c.type !== 'remove');
        if (otherChanges.length > 0) {
          onNodesChange(otherChanges);
        }
        deleteNodesAtomic(removeIds);
        return;
      }

      onNodesChange(changes);
    },
    [onNodesChange, deleteNodesAtomic]
  );

  // Skip redundant remove changes for edges already purged by deleteNodesAtomic
  const handleEdgesChange = useCallback(
    (changes) => {
      const filtered = changes.filter(
        (c) => c.type !== 'remove' || edgesRef.current.some((e) => e.id === c.id)
      );
      if (filtered.length === 0) return;
      onEdgesChange(filtered);
    },
    [onEdgesChange]
  );

  /**
   * Delete a node and any cascaded hidden/collapsed subtree + connected edges
   *
   * @param {string} nodeId - ID of node to delete
   */
  const deleteNode = useCallback(
    (nodeId) => {
      deleteNodesAtomic([nodeId]);
    },
    [deleteNodesAtomic]
  );

  /**
   * Apply a styleConfig patch (or null to reset) to target node IDs.
   * Commits one clean history snapshot via the existing 400ms debounce
   * (flushing dirty pre-edit state only when necessary) so rapid tweaks
   * never flood the Undo/Redo stack.
   */
  const applyStyleToNodes = useCallback(
    (targetIds, patch) => {
      if (!Array.isArray(targetIds) || targetIds.length === 0) return;
      const targetSet = new Set(targetIds);
      setNodes((nds) =>
        nds.map((n) =>
          targetSet.has(n.id)
            ? applyStylePatch(n, patch, { fallbackWidth: NODE_W, fallbackHeight: NODE_H })
            : n
        )
      );
    },
    [setNodes]
  );

  const openIndividualStyleEditor = useCallback((nodeId, coords) => {
    setShowMasterEdit(false);
    const maxW = 286;
    const maxH = 520;
    const x = Math.min(Math.max(12, coords?.x ?? 120), Math.max(12, window.innerWidth - maxW));
    const y = Math.min(Math.max(62, coords?.y ?? 120), Math.max(62, window.innerHeight - maxH));
    setNodeStyleEditor({ nodeId, x, y });
  }, []);

  const setWindowLabel = useCallback((nodeId) => {
    const labelText = window.prompt("Enter Window Label text:");
    if (labelText !== null) {
      setNodes((nds) => nds.map((n) => {
        if (n.id === nodeId) {
          return {
            ...n,
            data: { ...n.data, windowLabel: labelText }
          };
        }
        return n;
      }));
    }
  }, [setNodes]);

  const setWindowTitle = useCallback((nodeId) => {
    const titleText = window.prompt("Enter Node Title text:");
    if (titleText !== null) {
      setNodes((nds) => nds.map((n) => {
        if (n.id === nodeId) {
          return {
            ...n,
            data: { ...n.data, titleLabel: titleText }
          };
        }
        return n;
      }));
    }
  }, [setNodes]);

  const toggleMinimap = useCallback(() => {
    setShowMiniMap((prev) => !prev);
  }, []);

  // ═══════════════════════════════════════════
  // AUTO-ARRANGE (DAGRE LAYOUT)
  // ═══════════════════════════════════════════

  /**
   * Automatically arrange nodes using dagre algorithm
   * Uses live unscaled DOM / measured dimensions so expanded or styled nodes never overlap
   */
  const autoArrange = useCallback(() => {
    const liveNodes = reactFlowInstance.getNodes();
    const sourceNodes = liveNodes.length > 0 ? liveNodes : nodes;
    if (sourceNodes.length === 0) return;

    const wrapperEl = reactFlowWrapper.current;
    const nodesWithLiveSizes = sourceNodes.map((node) => {
      if (node.hidden) return node;
      let domWidth;
      let domHeight;
      if (wrapperEl) {
        const escapedId = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
          ? CSS.escape(String(node.id))
          : String(node.id).replace(/"/g, '\\"');
        const el = wrapperEl.querySelector(`.react-flow__node[data-id="${escapedId}"]`);
        if (el && el.offsetWidth > 0 && el.offsetHeight > 0) {
          domWidth = el.offsetWidth;
          domHeight = el.offsetHeight;
        }
      }
      if (domWidth && domHeight) {
        return {
          ...node,
          measured: { ...(node.measured || {}), width: domWidth, height: domHeight },
        };
      }
      return node;
    });

    // Get new positions from dagre using true rendered node sizes
    const layoutedNodes = getLayoutedNodes(nodesWithLiveSizes, edges, {
      direction: 'TB',  // Top to bottom
      nodeWidth: NODE_W,
      nodeHeight: NODE_H,
      rankSep: 96,      // Vertical spacing
      nodeSep: 64,      // Horizontal spacing
    });

    // Update nodes with new positions
    setNodes(layoutedNodes);

    // Wait a bit then fit the view to show all nodes
    setTimeout(() => {
      reactFlowInstance.fitView({ padding: 0.2, duration: 500 });
    }, 50);
  }, [nodes, edges, setNodes, reactFlowInstance]);

  // ═══════════════════════════════════════════
  // IMPORT / EXPORT
  // ═══════════════════════════════════════════

  /**
   * Export current graph to JSON file
   * 
   * HOW EXPORT WORKS:
   * 1. Get current nodes and edges arrays
   * 2. Get current viewport (pan/zoom position)
   * 3. Combine into a single object
   * 4. Convert to JSON string
   * 5. Create a Blob (binary data)
   * 6. Create a download link
   * 7. Programmatically click the link to trigger download
   * 8. Clean up the temporary link
   */
  const handleExport = useCallback(() => {
    // Collect all data to save
    const exportData = {
      // Nodes array with all their properties
      nodes: nodes,
      // Edges array with connections
      edges: edges,
      // Viewport so we can restore the exact view
      viewport: reactFlowInstance.getViewport(),
      // Metadata for the file
      exportedAt: new Date().toISOString(),
      version: '1.0',
    };

    // Convert to formatted JSON string
    const jsonString = JSON.stringify(exportData, null, 2);

    // Create a Blob (Binary Large Object) from the JSON
    const blob = new Blob([jsonString], { type: 'application/json' });

    // Create a temporary URL for the blob
    const url = URL.createObjectURL(blob);

    // Create a temporary <a> element to trigger download
    const link = document.createElement('a');
    link.href = url;
    link.download = `flow-export-${Date.now()}.json`;

    // Add to document, click, then remove
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    // Clean up the blob URL
    URL.revokeObjectURL(url);
  }, [nodes, edges, reactFlowInstance]);

  /**
   * Import graph from JSON data
   * 
   * HOW IMPORT WORKS:
   * 1. Receive parsed JSON data from file input
   * 2. Validate that nodes and edges exist
   * 3. Set the nodes state (replaces current nodes)
   * 4. Set the edges state (replaces current edges)
   * 5. If viewport was saved, restore pan/zoom position
   * 
   * @param {Object} data - Parsed JSON data
   */
  const handleImport = useCallback(
    (data) => {
      // Validate the data structure
      if (!data.nodes || !data.edges) {
        console.error('Invalid import data: missing nodes or edges');
        alert('Invalid file format. Expected nodes and edges arrays.');
        return;
      }

      // Replace current nodes and edges
      setNodes(data.nodes);
      setEdges(data.edges);

      // Restore viewport if it was saved
      if (data.viewport) {
        // Small delay to ensure nodes are rendered first
        setTimeout(() => {
          reactFlowInstance.setViewport(data.viewport, { duration: 500 });
        }, 100);
      } else {
        // Otherwise, fit view to show all imported nodes
        setTimeout(() => {
          reactFlowInstance.fitView({ padding: 0.2, duration: 500 });
        }, 100);
      }
    },
    [setNodes, setEdges, reactFlowInstance]
  );

  // ═══════════════════════════════════════════
  // CLEAR ALL
  // ═══════════════════════════════════════════

  /**
   * Show confirmation dialog for clearing all nodes
   */
  const handleClearAll = useCallback(() => {
    setShowConfirmDialog(true);
  }, []);

  /**
   * Confirm clear - delete all nodes and edges
   */
  const confirmClear = useCallback(() => {
    setNodes([]);
    setEdges([]);
    setPathSourceNode(null);
    setShowConfirmDialog(false);
  }, [setNodes, setEdges]);

  /**
   * Cancel clear - close dialog without deleting
   */
  const cancelClear = useCallback(() => {
    setShowConfirmDialog(false);
  }, []);

  /**
   * Auto-create a node + edge when an edge is dropped on empty canvas
   * Fires when user drags from a handle and releases on empty space
   */
  const onConnectEnd = useCallback(
    (event, connectionState) => {
      // Only trigger when drop didn't land on a valid handle
      if (connectionState?.isValid) return;

      const fromNodeId = connectionState?.fromNode?.id;
      if (!fromNodeId) return;

      // Get drop screen coords (supports both mouse and touch)
      const { clientX, clientY } =
        'changedTouches' in event ? event.changedTouches[0] : event;

      const position = reactFlowInstance.screenToFlowPosition({ x: clientX, y: clientY });
      const newNodeId = generateNodeId();

      setNodes((nds) => {
        const maxNum = nds.reduce((max, n) => {
          const match = (n.data.windowLabel || '').match(/^Node (\d+)$/);
          return match ? Math.max(max, parseInt(match[1], 10)) : max;
        }, 0);
        const autoLabel = `Node ${maxNum + 1}`;
        const newNode = {
          id: newNodeId,
          type: 'custom',
          position,
          data: { label: '', windowLabel: autoLabel, isGlowing: false },
          width: NODE_W,
          height: NODE_H,
          style: { width: NODE_W, height: NODE_H },
        };
        return [...nds, newNode];
      });

      setEdges((eds) => {
        // If the drag started from the TOP (target) handle, the new node should
        // be the PARENT — so the edge goes: newNode → existingNode.
        // If from the BOTTOM (source) handle, new node is the CHILD: existingNode → newNode.
        const draggedFromTarget = connectionState?.fromHandle?.type === 'target';

        const edgeSource = draggedFromTarget ? newNodeId : fromNodeId;
        const edgeTarget = draggedFromTarget ? fromNodeId : newNodeId;

        return [
          ...eds,
          {
            id: `edge_${edgeSource}_${edgeTarget}`,
            source: edgeSource,
            target: edgeTarget,
          },
        ];
      });
    },
    [reactFlowInstance, setNodes, setEdges]
  );

  /**
   * Apply raw JSON data from ScriptPanel with smart post-processing.
   * Handles the minimize/restore state machine automatically so that
   * editing isLocallyMinimized in JSON produces correct visual results.
   */
  const applyScriptData = useCallback((data) => {
    const newEdges = data.edges ? [...data.edges] : edges;
    let processedNodes = data.nodes ? [...data.nodes] : nodes;

    if (data.nodes) {
      // Detect nodes being un-minimized (isLocallyMinimized: true → false)
      const unminimizing = data.nodes.filter((newN) => {
        const oldN = nodes.find((o) => o.id === newN.id);
        return oldN?.data?.isLocallyMinimized && !newN?.data?.isLocallyMinimized;
      });

      unminimizing.forEach((unminN) => {
        // Restore the saved height, or fall back to NODE_H
        const restoredH = unminN.data?._savedHeight ?? NODE_H;
        const descIds = getDescendants(unminN.id, newEdges);

        processedNodes = processedNodes.map((n) => {
          if (n.id === unminN.id) {
            return {
              ...n,
              height: restoredH,
              style: { ...n.style, height: restoredH },
              data: { ...n.data, isLocallyMinimized: false },
            };
          }
          // Un-hide all descendants
          if (descIds.includes(n.id)) {
            return { ...n, hidden: false };
          }
          return n;
        });
      });
    }

    setNodes(processedNodes);
    if (data.edges) setEdges(newEdges);
    if (data.viewport) reactFlowInstance.setViewport(data.viewport);
  }, [nodes, edges, setNodes, setEdges, reactFlowInstance]);

  // ═══════════════════════════════════════════
  // RENDER
  // ═══════════════════════════════════════════

  return (
    <div
      className="canvas-root"
      style={{
        width: '100%',
        height: '100%',
        position: 'relative',
      }}
      ref={reactFlowWrapper}
      onContextMenu={(e) => {
        e.preventDefault();
        // Ctrl + right-click anywhere = create a new node at cursor position
        if (e.ctrlKey) {
          addNodeOnCanvas(e.clientX, e.clientY);
        }
        // Plain right-click: canvas menu handled by ReactFlow onPaneContextMenu
      }}
    >
      {/* Main React Flow Canvas */}
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={handleNodesChange}
        onEdgesChange={handleEdgesChange}
        onConnect={onConnect}
        onConnectEnd={onConnectEnd}
        onNodeClick={onNodeClick}
        onNodeContextMenu={onNodeContextMenu}
        onPaneContextMenu={onPaneContextMenu}
        onMoveEnd={(_, viewport) => {
          if (savedStateRef) {
            savedStateRef.current = {
              nodes,
              edges,
              viewport,
            };
          }
        }}
        nodeTypes={nodeTypes}
        fitView={!savedStateRef?.current?.viewport}
        fitViewOptions={{ padding: 1, minZoom: 0.1, maxZoom: 1 }}
        // Customize default edge appearance
        defaultEdgeOptions={{
          style: { stroke: 'var(--vnodes-edge)', strokeWidth: 2 },
          type: 'default',
          pathOptions: { curvature: 0.5 },
        }}
        // Zoom range — expanded so start zoom is in the middle
        minZoom={0.1}
        maxZoom={8}
        // Removed snapToGrid — was causing sudden jumps on resize/drag
        nodeDragThreshold={1}
        {...SHARED_REACT_FLOW_PROPS}
      >
        {/* Dots background */}
        <Background
          variant="dots"
          gap={20}
          size={1}
          color="var(--vnodes-dot-color)"
        />

        {/* Zoom controls in bottom-left */}
        <Controls showInteractive={false} />

        {/* Minimap in bottom-right */}
        {showMiniMap && (
          <MiniMap
            nodeColor="var(--vnodes-minimap-node)"
            maskColor="var(--vnodes-minimap-mask)"
          />
        )}
      </ReactFlow>

      {/* Empty Canvas Prompt */}
      {nodes.length === 0 && (
        <div className="empty-canvas-overlay">
          <div className="empty-canvas-card">
            <span className="empty-canvas-label">EMPTY GRAPH</span>
            <p className="empty-canvas-text">
              No nodes on the canvas. Create a root node or right-click anywhere on the grid.
            </p>
            <button
              type="button"
              className="empty-canvas-btn"
              onClick={addNodeAtCenter}
            >
              <Plus size={15} />
              <span>Create Node</span>
            </button>
            <div className="empty-canvas-hints">
              <span><kbd>Right-Click</kbd> Menu</span>
              <span><kbd>Ctrl</kbd> + <kbd>Right-Click</kbd> Quick Spawn</span>
            </div>
          </div>
        </div>
      )}

      {/* Draggable / Collapsible Canvas Toolbar */}
      <Toolbar
        isPathMode={isPathMode}
        onTogglePathMode={togglePathMode}
        isFullscreen={isFullscreen}
        onToggleFullscreen={toggleFullscreen}
        onAutoArrange={autoArrange}
        onExport={handleExport}
        onImport={handleImport}
        onClearAll={handleClearAll}
        onOpenScript={() => setShowScriptPanel(true)}
        onAddNode={addNodeAtCenter}
        nodeCount={nodes.length}
        selectedCount={selectedIds.length}
        isMasterEditOpen={showMasterEdit}
        onToggleMasterEdit={() => {
          setNodeStyleEditor(null);
          setShowMasterEdit((prev) => !prev);
        }}
      />

      {/* Master Edit Popover (applies to all selected nodes) */}
      {showMasterEdit && (
        <NodeStylePopover
          className="style-popover--master"
          title="Master Edit"
          subtitle={
            selectedIds.length > 0
              ? `${selectedIds.length} selected`
              : '0 selected'
          }
          value={masterStyleValue}
          disabled={selectedIds.length === 0}
          emptyMessage="Select one or more nodes (click, drag-box, or Ctrl+A) to edit them together."
          onChange={(patch) => applyStyleToNodes(selectedIds, patch)}
          onReset={() => applyStyleToNodes(selectedIds, null)}
          onClose={() => setShowMasterEdit(false)}
          ignoreSelector=".toolbar-btn--master-edit"
        />
      )}

      {/* Individual Node Edit Popover (opened from node context menu) */}
      {nodeStyleEditor && individualStyleNode && (
        <NodeStylePopover
          className="style-popover--floating"
          style={{ left: `${nodeStyleEditor.x}px`, top: `${nodeStyleEditor.y}px` }}
          title="Edit Node"
          subtitle={individualStyleNode.data?.windowLabel || individualStyleNode.id}
          value={individualStyleValue}
          onChange={(patch) => applyStyleToNodes([individualStyleNode.id], patch)}
          onReset={() => applyStyleToNodes([individualStyleNode.id], null)}
          onClose={() => setNodeStyleEditor(null)}
        />
      )}

      {/* Context Menu (shown on right-click) */}
      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          nodeId={contextMenu.nodeId}
          hasParent={contextMenu.hasParent}
          hasChild={contextMenu.hasChild}
          isRoot={contextMenu.isRoot}
          isFinal={contextMenu.isFinal}
          onAddChild={addChildNode}
          onDelete={deleteNode}
          onAddNode={addNodeOnCanvas}
          onToggleMinimap={toggleMinimap}
          showMiniMap={showMiniMap}
          onMakeRoot={toggleRootNode}
          onMakeFinal={toggleFinalNode}
          onEditStyle={openIndividualStyleEditor}
          onDuplicate={(id) => duplicateNodesAtomic([id])}
          onClose={closeContextMenu}
        />
      )}

      {/* Maximized Node Modal */}
      {maximizedNode && (
        <div
          className="max-modal-overlay"
          onClick={() => setMaximizedNode(null)}
        >
          <div
            className="max-modal-container"
            role="dialog"
            aria-modal="true"
            aria-label={maximizedNode.data.windowLabel || 'Maximized node'}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Title Bar */}
            <div className="max-modal-titlebar">
              <span className="max-modal-badge">NODE</span>
              <input
                className="max-title-input"
                value={maximizedNode.data.windowLabel || ''}
                placeholder="Node title..."
                onChange={(e) => {
                  const val = e.target.value;
                  setMaximizedNode((prev) => ({ ...prev, data: { ...prev.data, windowLabel: val } }));
                  setNodes((nds) => nds.map((n) =>
                    n.id === maximizedNode.id ? { ...n, data: { ...n.data, windowLabel: val } } : n
                  ));
                }}
              />
              <div className="max-modal-actions">
                <button
                  type="button"
                  className="max-modal-btn"
                  onClick={() => setMaximizedNode(null)}
                  title="Restore to canvas (Esc)"
                  aria-label="Restore node to canvas"
                >
                  <Minimize2 size={14} />
                </button>
                <button
                  type="button"
                  className="max-modal-btn max-modal-btn--close"
                  onClick={() => setMaximizedNode(null)}
                  title="Close (Esc)"
                  aria-label="Close maximized node"
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            {/* Content Area */}
            <div className="max-modal-body">
              <textarea
                className="max-content-textarea"
                value={maximizedNode.data.label || ''}
                placeholder="Write node content..."
                onChange={(e) => {
                  const val = e.target.value;
                  setMaximizedNode((prev) => ({ ...prev, data: { ...prev.data, label: val } }));
                  setNodes((nds) => nds.map((n) =>
                    n.id === maximizedNode.id ? { ...n, data: { ...n.data, label: val } } : n
                  ));
                }}
              />
            </div>

            <div className="max-modal-footer">
              <span>Press Esc or click outside to return to canvas</span>
              <span>{(maximizedNode.data.label || '').length} chars</span>
            </div>
          </div>
        </div>
      )}

      {/* ═══════════════ SCRIPT PANEL ═══════════════ */}
      {showScriptPanel && (
        <ScriptPanel
          nodes={nodes}
          edges={edges}
          viewport={reactFlowInstance.getViewport()}
          onApply={applyScriptData}
          onClose={() => setShowScriptPanel(false)}
        />
      )}

      {/* Confirm Dialog (for Clear All) */}
      {showConfirmDialog && (
        <ConfirmDialog
          title="Clear All Nodes"
          message="Delete all nodes and edges from the current canvas? You can still undo with Ctrl+Z."
          onConfirm={confirmClear}
          onCancel={cancelClear}
          confirmText="Yes, Clear All"
          cancelText="Cancel"
        />
      )}
    </div>
  );
}

const THEME_STORAGE_KEY = 'vnodes.theme';
const TAB_TRANSITION_MS = 280;

function getInitialTheme() {
  if (typeof window === 'undefined') return 'dark';
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return stored === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

const WORKSPACE_ORDER = WORKSPACES.map((w) => w.id);

function normalizePageId(pageId) {
  return WORKSPACE_ORDER.includes(pageId) ? pageId : 'canvas';
}

function getPageIndex(pageId) {
  const idx = WORKSPACE_ORDER.indexOf(normalizePageId(pageId));
  return idx >= 0 ? idx : 0;
}

function getPageFromHash() {
  if (typeof window === 'undefined') return 'canvas';
  const match = WORKSPACES.find((w) => w.hash === window.location.hash);
  return match ? match.id : 'canvas';
}

function prefersReducedMotion() {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * App - Root page router separating Canvas (#/canvas), Node Chat (#/node-chat),
 * and AutoNode (#/auto-node). Performs ordered directional slide transitions
 * and keeps only one React Flow instance mounted once transitions settle.
 */
export default function App() {
  const [theme, setTheme] = useState(getInitialTheme);
  const [routeState, setRouteState] = useState(() => ({
    current: getPageFromHash(),
    outgoing: null,
    direction: 'forward',
    animating: false,
  }));
  const activePage = routeState.current;
  const canvasStateRef = useRef(null);
  const transitionTimerRef = useRef(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage quota errors
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const commitPageChange = useCallback((nextPage) => {
    const normalized = normalizePageId(nextPage);
    setRouteState((prev) => {
      if (prev.current === normalized) return prev;
      clearTimeout(transitionTimerRef.current);

      const direction =
        getPageIndex(normalized) >= getPageIndex(prev.current) ? 'forward' : 'back';

      if (prefersReducedMotion()) {
        return {
          current: normalized,
          outgoing: null,
          direction,
          animating: false,
        };
      }

      transitionTimerRef.current = setTimeout(() => {
        setRouteState((curr) => ({
          ...curr,
          outgoing: null,
          animating: false,
        }));
      }, TAB_TRANSITION_MS);

      return {
        current: normalized,
        outgoing: prev.current,
        direction,
        animating: true,
      };
    });
  }, []);

  useEffect(() => {
    const onHashChange = () => commitPageChange(getPageFromHash());
    window.addEventListener('hashchange', onHashChange);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
      clearTimeout(transitionTimerRef.current);
    };
  }, [commitPageChange]);

  const navigateToPage = useCallback(
    (page) => {
      const normalized = normalizePageId(page);
      const targetWorkspace = WORKSPACES.find((w) => w.id === normalized);
      const targetHash = targetWorkspace ? targetWorkspace.hash : '#/canvas';
      if (window.location.hash !== targetHash) {
        window.location.hash = targetHash;
      }
      commitPageChange(normalized);
    },
    [commitPageChange]
  );

  // Quick workspace switching via Alt+1 / Alt+2 / Alt+3
  useEffect(() => {
    const onKeyDown = (e) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const target = document.activeElement;
      const inSwitcherMenu =
        typeof target?.closest === 'function' && Boolean(target.closest('.product-switcher-menu'));
      if (!inSwitcherMenu && (isEditableElement(target) || isEditableElement(e.target))) return;
      const num = parseInt(e.key, 10);
      if (!Number.isInteger(num) || num < 1 || num > WORKSPACES.length) return;
      e.preventDefault();
      navigateToPage(WORKSPACES[num - 1].id);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [navigateToPage]);

  const getCanvasSnapshot = useCallback(() => {
    if (canvasStateRef.current && Array.isArray(canvasStateRef.current.nodes)) {
      return canvasStateRef.current;
    }
    return {
      nodes: initialNodes,
      edges: initialEdges,
      viewport: null,
    };
  }, []);

  const handleSendToCanvas = useCallback(
    (snapshot) => {
      if (!snapshot || !Array.isArray(snapshot.nodes) || !Array.isArray(snapshot.edges)) {
        return;
      }
      canvasStateRef.current = {
        nodes: snapshot.nodes.map((n) => ({
          ...n,
          type: 'custom',
          selected: false,
          data: { ...n.data, isGlowing: false },
        })),
        edges: snapshot.edges.map((e) => ({ ...e })),
        viewport: snapshot.viewport || null,
      };
      navigateToPage('canvas');
    },
    [navigateToPage]
  );

  const renderPage = (page, isActive) => {
    if (page === 'canvas') {
      return (
        <ReactFlowProvider>
          <FlowEditor savedStateRef={canvasStateRef} isActive={isActive} />
        </ReactFlowProvider>
      );
    }
    if (page === 'auto-node') {
      return (
        <AutoNodeWorkspace
          isActive={isActive}
          getCanvasSnapshot={getCanvasSnapshot}
          onSendToCanvas={handleSendToCanvas}
        />
      );
    }
    if (page === 'help') {
      return <HelpWorkspace onNavigate={navigateToPage} />;
    }
    return (
      <NodeChatWorkspace
        isActive={isActive}
        onBackToCanvas={() => navigateToPage('canvas')}
      />
    );
  };

  const { current, outgoing, direction, animating } = routeState;

  return (
    <div className="app-shell">
      <ProductTabs
        activeProduct={activePage}
        onSelectProduct={navigateToPage}
        theme={theme}
        onToggleTheme={toggleTheme}
      />

      <div className="page-transition-stage">
        {outgoing && animating && (
          <div
            key={outgoing}
            className={`page-transition-pane page-transition-pane--out-${direction}`}
            aria-hidden="true"
          >
            {renderPage(outgoing, false)}
          </div>
        )}
        <div
          key={current}
          className={`page-transition-pane ${
            animating ? `page-transition-pane--in-${direction}` : ''
          }`}
        >
          {renderPage(current, true)}
        </div>
      </div>
    </div>
  );
}
