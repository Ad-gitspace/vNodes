import { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  ReactFlowProvider,
  useNodesState,
  useEdgesState,
  useReactFlow,
  addEdge,
} from '@xyflow/react';
import {
  Plus,
  Undo2,
  Redo2,
  GitBranch,
  Palette,
  Map as MapIcon,
  Download,
  Upload,
  Code2,
  Trash2,
  PanelRightOpen,
  ArrowUpRight,
  ArrowDownToLine,
  Minimize2,
  X,
  AlertCircle,
} from 'lucide-react';

import CustomNode from '../../components/CustomNode';
import ContextMenu from '../../components/ContextMenu';
import ConfirmDialog from '../../components/ConfirmDialog';
import ScriptPanel from '../../components/ScriptPanel';
import NodeStylePopover from '../../components/NodeStylePopover';
import ApiKeyModal from '../node-chat/ApiKeyModal';
import AutoNodeChatPanel from './AutoNodeChatPanel';

import { getLayoutedNodes } from '../../utils/layout';
import {
  getChildIds,
  getDescendants,
  getCascadeDeleteIds,
  duplicateSubtree,
} from '../../utils/graphHelpers';
import { wouldCreateCycle, getNextNodeId } from '../../utils/aiContext';
import {
  SHARED_REACT_FLOW_PROPS,
  selectAllVisibleNodes,
  handleCanvasKeyboardShortcut,
} from '../../utils/canvasShared';
import { getSharedStyleConfig, applyStylePatch } from '../../utils/nodeStyles';
import {
  getStoredApiKey,
  saveApiKey,
  clearApiKey,
} from '../../services/apiKeyStore';
import { DEFAULT_OPENROUTER_MODEL } from '../../services/openrouterClient';
import { loadVAiMemory, saveVAiMemory, clearVAiMemory } from './vAiPrompt';
import { runVAiTurn } from './vAiRunner';

const GRAPH_CACHE_KEY = 'vnodes.autoNode.graph.v1';
const SETTINGS_CACHE_KEY = 'vnodes.autoNode.settings.v1';
const NODE_W = 180;
const NODE_H = 104;

const nodeTypes = {
  custom: CustomNode,
};

function createStarterGraph() {
  return {
    nodes: [
      {
        id: 'node_1',
        type: 'custom',
        position: { x: 260, y: 80 },
        width: NODE_W,
        height: NODE_H,
        style: { width: NODE_W, height: NODE_H },
        data: {
          windowLabel: 'Start',
          label: 'Describe a flowchart to v-Ai on the right to build or modify this board.',
          isGlowing: false,
        },
      },
    ],
    edges: [],
    viewport: null,
  };
}

function sanitizeExportNodes(nodes) {
  return nodes.map((n) => ({
    ...n,
    type: 'custom',
    selected: false,
    data: {
      ...n.data,
      isGlowing: false,
    },
  }));
}

function sanitizeExportEdges(edges) {
  return edges.map((e) => {
    if (!e?.className) return e;
    const cleaned = e.className
      .split(/\s+/)
      .filter((cls) => cls && cls !== 'glowing')
      .join(' ');
    return { ...e, className: cleaned };
  });
}

function collectExpandableDescendantIds(rootId, nodes, edges) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const childrenById = new Map();
  for (const edge of edges) {
    if (!childrenById.has(edge.source)) childrenById.set(edge.source, []);
    childrenById.get(edge.source).push(edge.target);
  }
  const result = new Set();
  const stack = [...(childrenById.get(rootId) || [])];
  while (stack.length > 0) {
    const id = stack.pop();
    if (id === rootId || result.has(id)) continue;
    const child = byId.get(id);
    if (!child) continue;
    result.add(id);
    if (child.data?.isLocallyMinimized) continue;
    for (const nextId of childrenById.get(id) || []) {
      if (!result.has(nextId)) stack.push(nextId);
    }
  }
  return result;
}

function persistGraphToStorage(nodes, edges, viewport) {
  try {
    const payload = {
      nodes: sanitizeExportNodes(nodes),
      edges: sanitizeExportEdges(edges),
      viewport: viewport || null,
    };
    window.localStorage.setItem(GRAPH_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

function loadCachedGraph() {
  try {
    const raw = window.localStorage.getItem(GRAPH_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed?.nodes) || !Array.isArray(parsed?.edges)) {
      return null;
    }
    return {
      nodes: parsed.nodes.map((n) => ({ ...n, type: 'custom' })),
      edges: parsed.edges,
      viewport: parsed.viewport || null,
    };
  } catch {
    return null;
  }
}

function loadCachedSettings() {
  try {
    const raw = window.localStorage.getItem(SETTINGS_CACHE_KEY);
    if (!raw) return { model: DEFAULT_OPENROUTER_MODEL, reasoningEffort: 'low' };
    const parsed = JSON.parse(raw);
    return {
      model:
        typeof parsed?.model === 'string' && parsed.model.trim()
          ? parsed.model.trim()
          : DEFAULT_OPENROUTER_MODEL,
      reasoningEffort: parsed?.reasoningEffort === 'medium' ? 'medium' : 'low',
    };
  } catch {
    return { model: DEFAULT_OPENROUTER_MODEL, reasoningEffort: 'low' };
  }
}

function AutoNodeWorkspaceInner({ isActive, getCanvasSnapshot, onSendToCanvas }) {
  const cachedGraph = useMemo(() => loadCachedGraph(), []);
  const starter = useMemo(() => cachedGraph || createStarterGraph(), [cachedGraph]);

  const [nodes, setNodes, onNodesChange] = useNodesState(starter.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(starter.edges);

  const initialSettings = useMemo(() => loadCachedSettings(), []);
  const [messages, setMessages] = useState(() => loadVAiMemory());
  const [model, setModel] = useState(initialSettings.model);
  const [reasoningEffort, setReasoningEffort] = useState(initialSettings.reasoningEffort);
  const [fallbackModels, setFallbackModels] = useState(() => new Set());
  const [isPanelOpen, setIsPanelOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth > 900 : true
  );
  const [isAgentRunning, setIsAgentRunning] = useState(false);
  const [agentProgress, setAgentProgress] = useState(null);

  const [keyState, setKeyState] = useState(() => getStoredApiKey());
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [keyModalReason, setKeyModalReason] = useState('');

  const [showMiniMap, setShowMiniMap] = useState(false);
  const [showScriptPanel, setShowScriptPanel] = useState(false);
  const [showMasterEdit, setShowMasterEdit] = useState(false);
  const [nodeStyleEditor, setNodeStyleEditor] = useState(null);
  const [contextMenu, setContextMenu] = useState(null);
  const [maximizedNode, setMaximizedNode] = useState(null);
  const [confirmState, setConfirmState] = useState(null);
  const [toast, setToast] = useState(null);

  const reactFlowInstance = useReactFlow();
  const wrapperRef = useRef(null);
  const fileInputRef = useRef(null);
  const abortControllerRef = useRef(null);
  const pendingPromptRef = useRef(null);
  const toastTimerRef = useRef(null);
  const timersRef = useRef([]);
  const isMountedRef = useRef(true);
  const wasAgentRunningRef = useRef(false);
  const lastViewportRef = useRef(cachedGraph?.viewport || null);
  const sessionIdRef = useRef(`vnodes_autonode_${Date.now()}`);

  const scheduleTimer = useCallback((fn, ms) => {
    const id = setTimeout(() => {
      timersRef.current = timersRef.current.filter((t) => t !== id);
      fn();
    }, ms);
    timersRef.current.push(id);
    return id;
  }, []);

  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  const messagesRef = useRef(messages);
  nodesRef.current = nodes;
  edgesRef.current = edges;
  messagesRef.current = messages;

  // Undo / Redo — suppressed completely during v-Ai runs; commits ONE snapshot per AI turn
  const historyRef = useRef([
    {
      nodes: starter.nodes.map((n) => ({ ...n })),
      edges: starter.edges.map((e) => ({ ...e })),
    },
  ]);
  const futureRef = useRef([]);
  const isUndoRedoRef = useRef(false);
  const isHistoryDirtyRef = useRef(false);
  const hasInitHistoryRef = useRef(false);
  const snapshotTimerRef = useRef(null);
  const [historyTick, setHistoryTick] = useState(0);

  const showToast = useCallback((message, kind = 'info') => {
    clearTimeout(toastTimerRef.current);
    setToast({ message, kind });
    toastTimerRef.current = setTimeout(() => setToast(null), 3600);
  }, []);

  const commitNodesAndEdgesNow = useCallback(
    (nextNodes, nextEdges) => {
      nodesRef.current = nextNodes;
      edgesRef.current = nextEdges;
      setNodes(nextNodes);
      setEdges(nextEdges);
    },
    [setNodes, setEdges]
  );

  const pushSnapshot = useCallback((snapNodes, snapEdges) => {
    historyRef.current = [
      ...historyRef.current.slice(-49),
      {
        nodes: snapNodes.map((n) => ({ ...n })),
        edges: snapEdges.map((e) => ({ ...e })),
      },
    ];
    futureRef.current = [];
    isHistoryDirtyRef.current = false;
    setHistoryTick((t) => t + 1);
  }, []);

  const flushDirtyHistory = useCallback(() => {
    if (!isHistoryDirtyRef.current) return;
    clearTimeout(snapshotTimerRef.current);
    pushSnapshot(nodesRef.current, edgesRef.current);
  }, [pushSnapshot]);

  useEffect(() => {
    if (!hasInitHistoryRef.current) {
      hasInitHistoryRef.current = true;
      return;
    }
    if (isAgentRunning) {
      wasAgentRunningRef.current = true;
      return;
    }
    if (wasAgentRunningRef.current) {
      wasAgentRunningRef.current = false;
      isHistoryDirtyRef.current = false;
      isUndoRedoRef.current = false;
      return;
    }
    if (isUndoRedoRef.current) {
      isUndoRedoRef.current = false;
      isHistoryDirtyRef.current = false;
      return;
    }

    isHistoryDirtyRef.current = true;
    clearTimeout(snapshotTimerRef.current);
    snapshotTimerRef.current = setTimeout(() => {
      pushSnapshot(nodesRef.current, edgesRef.current);
    }, 400);

    return () => clearTimeout(snapshotTimerRef.current);
  }, [nodes, edges, isAgentRunning, pushSnapshot]);

  const undo = useCallback(() => {
    if (isAgentRunning || historyRef.current.length <= 1) return;
    clearTimeout(snapshotTimerRef.current);
    isHistoryDirtyRef.current = false;
    const current = historyRef.current[historyRef.current.length - 1];
    const prev = historyRef.current[historyRef.current.length - 2];
    futureRef.current = [current, ...futureRef.current];
    historyRef.current = historyRef.current.slice(0, -1);
    isUndoRedoRef.current = true;
    commitNodesAndEdgesNow(prev.nodes, prev.edges);
    setHistoryTick((t) => t + 1);
  }, [isAgentRunning, commitNodesAndEdgesNow]);

  const redo = useCallback(() => {
    if (isAgentRunning || futureRef.current.length === 0) return;
    clearTimeout(snapshotTimerRef.current);
    isHistoryDirtyRef.current = false;
    const next = futureRef.current[0];
    historyRef.current = [...historyRef.current, next];
    futureRef.current = futureRef.current.slice(1);
    isUndoRedoRef.current = true;
    commitNodesAndEdgesNow(next.nodes, next.edges);
    setHistoryTick((t) => t + 1);
  }, [isAgentRunning, commitNodesAndEdgesNow]);

  // Persist graph separately from memory and API keys
  useEffect(() => {
    if (isAgentRunning) return;
    const timer = setTimeout(() => {
      const vp = reactFlowInstance.getViewport();
      lastViewportRef.current = vp;
      persistGraphToStorage(nodes, edges, vp);
    }, 500);
    return () => clearTimeout(timer);
  }, [nodes, edges, isAgentRunning, reactFlowInstance]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        SETTINGS_CACHE_KEY,
        JSON.stringify({ model, reasoningEffort })
      );
    } catch {
      // Ignore storage errors
    }
  }, [model, reasoningEffort]);

  useEffect(() => {
    saveVAiMemory(messages);
  }, [messages]);

  useEffect(() => {
    if (cachedGraph?.viewport) {
      scheduleTimer(() => {
        reactFlowInstance.setViewport(cachedGraph.viewport, { duration: 0 });
      }, 60);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Abort active v-Ai turn immediately when leaving tab or unmounting
  useEffect(() => {
    if (!isActive) {
      abortControllerRef.current?.abort();
    }
  }, [isActive]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      abortControllerRef.current?.abort();
      clearTimeout(toastTimerRef.current);
      clearTimeout(snapshotTimerRef.current);
      timersRef.current.forEach((id) => clearTimeout(id));
      timersRef.current = [];
      persistGraphToStorage(nodesRef.current, edgesRef.current, lastViewportRef.current);
    };
  }, []);

  const duplicateNodesAtomic = useCallback(
    (nodeIds) => {
      if (isAgentRunning) return;
      const currentNodes = nodesRef.current;
      const currentEdges = edgesRef.current;
      const res = duplicateSubtree(currentNodes, currentEdges, nodeIds, {
        idPrefix: 'node_',
        gapX: 64,
      });
      if (!res.ok) {
        showToast(res.error || 'Could not duplicate branch.', 'warn');
        return;
      }

      clearTimeout(snapshotTimerRef.current);
      if (isHistoryDirtyRef.current) {
        pushSnapshot(currentNodes, currentEdges);
      }
      pushSnapshot(res.nextNodes, res.nextEdges);
      isUndoRedoRef.current = true;
      commitNodesAndEdgesNow(res.nextNodes, res.nextEdges);
      showToast(
        `Duplicated ${res.clonedNodes.length} node${res.clonedNodes.length === 1 ? '' : 's'}.`,
        'info'
      );
    },
    [isAgentRunning, pushSnapshot, commitNodesAndEdgesNow, showToast]
  );

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e) => {
      const hasOverlayOpen = Boolean(
        showScriptPanel ||
          maximizedNode ||
          confirmState ||
          showKeyModal ||
          showMasterEdit ||
          nodeStyleEditor
      );
      if (e.key === 'Escape' && !e.defaultPrevented && isAgentRunning && isActive && !hasOverlayOpen) {
        abortControllerRef.current?.abort();
        return;
      }
      handleCanvasKeyboardShortcut(e, {
        isActive,
        undo,
        redo,
        onSelectAll: () => {
          if (isAgentRunning) return;
          setNodes(selectAllVisibleNodes);
        },
        onDuplicate: () => {
          if (isAgentRunning) return;
          const ids = nodesRef.current.filter((n) => n.selected && !n.hidden).map((n) => n.id);
          if (ids.length > 0) duplicateNodesAtomic(ids);
        },
        isBlocked: hasOverlayOpen || isAgentRunning,
      });
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    isActive,
    isAgentRunning,
    undo,
    redo,
    setNodes,
    duplicateNodesAtomic,
    showScriptPanel,
    maximizedNode,
    confirmState,
    showKeyModal,
    showMasterEdit,
    nodeStyleEditor,
  ]);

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

  const deleteNodesAtomic = useCallback(
    (nodeIds) => {
      if (isAgentRunning) return;
      const currentNodes = nodesRef.current;
      const currentEdges = edgesRef.current;
      const deleteSet = getCascadeDeleteIds(nodeIds, currentNodes, currentEdges);
      if (deleteSet.size === 0) return;

      const nextNodes = currentNodes.filter((n) => !deleteSet.has(n.id));
      const nextEdges = currentEdges.filter(
        (e) => !deleteSet.has(e.source) && !deleteSet.has(e.target)
      );

      clearTimeout(snapshotTimerRef.current);
      if (isHistoryDirtyRef.current) {
        pushSnapshot(currentNodes, currentEdges);
      }
      pushSnapshot(nextNodes, nextEdges);
      isUndoRedoRef.current = true;
      commitNodesAndEdgesNow(nextNodes, nextEdges);
      setMaximizedNode((prev) => (prev && deleteSet.has(prev.id) ? null : prev));
    },
    [isAgentRunning, pushSnapshot, commitNodesAndEdgesNow]
  );

  // React to CustomNode window events only while AutoNode is the active page and unlocked
  useEffect(() => {
    if (!isActive || isAgentRunning) return;

    const handleMaximize = (e) => {
      const target = nodesRef.current.find((n) => n.id === e.detail?.nodeId);
      if (target) setMaximizedNode(target);
    };

    const handleMinimizeToggle = (e) => {
      const { nodeId, isMinimized } = e.detail || {};
      if (!nodeId) return;
      const TITLE_H = 32;
      const descendantSet = isMinimized
        ? new Set(getDescendants(nodeId, edgesRef.current))
        : collectExpandableDescendantIds(nodeId, nodesRef.current, edgesRef.current);
      setNodes((nds) =>
        nds.map((n) => {
          if (n.id === nodeId) {
            const currH = n.style?.height ?? n.height ?? n.data?._savedHeight ?? NODE_H;
            const savedH = n.data?._savedHeight ?? currH;
            const nextH = isMinimized ? TITLE_H : savedH;
            return {
              ...n,
              height: nextH,
              style: { ...n.style, height: nextH },
              data: {
                ...n.data,
                isLocallyMinimized: isMinimized,
                _savedHeight: isMinimized ? currH : savedH,
              },
            };
          }
          if (descendantSet.has(n.id)) {
            return { ...n, hidden: isMinimized };
          }
          return n;
        })
      );
    };

    const handleDelete = (e) => {
      const nodeId = e.detail?.nodeId;
      if (nodeId) deleteNodesAtomic([nodeId]);
    };

    window.addEventListener('nodeMaximize', handleMaximize);
    window.addEventListener('nodeMinimizeToggle', handleMinimizeToggle);
    window.addEventListener('nodeDelete', handleDelete);
    return () => {
      window.removeEventListener('nodeMaximize', handleMaximize);
      window.removeEventListener('nodeMinimizeToggle', handleMinimizeToggle);
      window.removeEventListener('nodeDelete', handleDelete);
    };
  }, [isActive, isAgentRunning, setNodes, deleteNodesAtomic]);

  const handleNodesChange = useCallback(
    (changes) => {
      if (isAgentRunning) return;
      const removeIds = changes.filter((c) => c.type === 'remove').map((c) => c.id);
      if (removeIds.length > 0) {
        const rest = changes.filter((c) => c.type !== 'remove');
        if (rest.length > 0) onNodesChange(rest);
        deleteNodesAtomic(removeIds);
        return;
      }
      onNodesChange(changes);
    },
    [isAgentRunning, onNodesChange, deleteNodesAtomic]
  );

  const handleEdgesChange = useCallback(
    (changes) => {
      if (isAgentRunning) return;
      const filtered = changes.filter(
        (c) => c.type !== 'remove' || edgesRef.current.some((e) => e.id === c.id)
      );
      if (filtered.length === 0) return;
      onEdgesChange(filtered);
    },
    [isAgentRunning, onEdgesChange]
  );

  const onConnect = useCallback(
    (params) => {
      if (isAgentRunning) return;
      if (wouldCreateCycle(params.source, params.target, edgesRef.current)) {
        showToast('Cannot create a cycle in AutoNode.', 'warn');
        return;
      }
      if (edgesRef.current.some((e) => e.source === params.source && e.target === params.target)) {
        return;
      }
      const newEdge = { ...params, id: `edge_${params.source}_${params.target}` };
      setEdges((eds) => addEdge(newEdge, eds));
    },
    [isAgentRunning, setEdges, showToast]
  );

  const onConnectEnd = useCallback(
    (event, connectionState) => {
      if (isAgentRunning) return;
      if (connectionState?.isValid) return;
      const fromNodeId = connectionState?.fromNode?.id;
      if (!fromNodeId) return;

      const { clientX, clientY } =
        'changedTouches' in event ? event.changedTouches[0] : event;
      const position = reactFlowInstance.screenToFlowPosition({ x: clientX, y: clientY });
      const newId = getNextNodeId(nodesRef.current, 'node_');
      const num = newId.replace(/^node_/, '');
      const draggedFromTarget = connectionState?.fromHandle?.type === 'target';
      const edgeSource = draggedFromTarget ? newId : fromNodeId;
      const edgeTarget = draggedFromTarget ? fromNodeId : newId;

      setNodes((nds) => [
        ...nds,
        {
          id: newId,
          type: 'custom',
          position,
          width: NODE_W,
          height: NODE_H,
          style: { width: NODE_W, height: NODE_H },
          data: { windowLabel: `Node ${num}`, label: '', isGlowing: false },
        },
      ]);
      setEdges((eds) => [
        ...eds,
        { id: `edge_${edgeSource}_${edgeTarget}`, source: edgeSource, target: edgeTarget },
      ]);
    },
    [reactFlowInstance, setNodes, setEdges]
  );

  const addNodeAtCenter = useCallback(() => {
    const rect = wrapperRef.current?.getBoundingClientRect();
    const cx = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
    const cy = rect ? rect.top + rect.height / 2 : window.innerHeight / 2;
    const rawPos = reactFlowInstance.screenToFlowPosition({ x: cx, y: cy });
    const newId = getNextNodeId(nodesRef.current, 'node_');
    const num = newId.replace(/^node_/, '');
    setNodes((nds) => [
      ...nds,
      {
        id: newId,
        type: 'custom',
        position: { x: rawPos.x - NODE_W / 2, y: rawPos.y - NODE_H / 2 },
        width: NODE_W,
        height: NODE_H,
        style: { width: NODE_W, height: NODE_H },
        data: { windowLabel: `Node ${num}`, label: '', isGlowing: false },
      },
    ]);
  }, [reactFlowInstance, setNodes]);

  const addNodeAtScreenPos = useCallback(
    (x, y) => {
      const position = reactFlowInstance.screenToFlowPosition({ x, y });
      const newId = getNextNodeId(nodesRef.current, 'node_');
      const num = newId.replace(/^node_/, '');
      setNodes((nds) => [
        ...nds,
        {
          id: newId,
          type: 'custom',
          position,
          width: NODE_W,
          height: NODE_H,
          style: { width: NODE_W, height: NODE_H },
          data: { windowLabel: `Node ${num}`, label: '', isGlowing: false },
        },
      ]);
    },
    [reactFlowInstance, setNodes]
  );

  const addChildNode = useCallback(
    (parentId, type) => {
      const parent = nodesRef.current.find((n) => n.id === parentId);
      if (!parent) return;
      const existingChildren = getChildIds(parentId, edgesRef.current);
      const offsetX = (existingChildren.length - existingChildren.length / 2) * 200;
      const newId = getNextNodeId(nodesRef.current, 'node_');
      setNodes((nds) => [
        ...nds,
        {
          id: newId,
          type: 'custom',
          position: { x: parent.position.x + offsetX, y: parent.position.y + NODE_H + 72 },
          width: NODE_W,
          height: NODE_H,
          style: { width: NODE_W, height: NODE_H },
          data: {
            windowLabel: type || 'Node',
            upperLabel: type,
            label: '',
            isGlowing: false,
          },
        },
      ]);
      setEdges((eds) => [
        ...eds,
        { id: `edge_${parentId}_${newId}`, source: parentId, target: newId },
      ]);
    },
    [setNodes, setEdges]
  );

  const applyStyleToNodes = useCallback(
    (targetIds, patch) => {
      if (isAgentRunning || !Array.isArray(targetIds) || targetIds.length === 0) return;
      const targetSet = new Set(targetIds);
      setNodes((nds) =>
        nds.map((n) =>
          targetSet.has(n.id)
            ? applyStylePatch(n, patch, { fallbackWidth: NODE_W, fallbackHeight: NODE_H })
            : n
        )
      );
    },
    [isAgentRunning, setNodes]
  );

  const handleAutoArrange = useCallback(() => {
    if (isAgentRunning) return;
    const visible = nodesRef.current.filter((n) => !n.hidden);
    if (visible.length === 0) return;
    const layouted = getLayoutedNodes(visible, edgesRef.current, {
      direction: 'TB',
      nodeWidth: NODE_W,
      nodeHeight: NODE_H,
      rankSep: 96,
      nodeSep: 64,
    });
    const byId = new Map(layouted.map((n) => [n.id, n]));
    setNodes((nds) => nds.map((n) => byId.get(n.id) || n));
    scheduleTimer(() => {
      reactFlowInstance.fitView({ padding: 0.22, duration: 380 });
    }, 50);
  }, [isAgentRunning, setNodes, reactFlowInstance, scheduleTimer]);

  // Execute one bounded v-Ai turn with single atomic Undo/Redo snapshot
  const runPrompt = useCallback(
    async (userText, overrideKey) => {
      const activeKey = overrideKey || keyState.apiKey;
      if (!activeKey) {
        pendingPromptRef.current = userText;
        setKeyModalReason('Enter your OpenRouter API key for this session to run v-Ai.');
        setShowKeyModal(true);
        return;
      }

      if (abortControllerRef.current) return;

      flushDirtyHistory();
      clearTimeout(snapshotTimerRef.current);

      // Dismiss active node overlays so concurrent edits cannot race with v-Ai
      setContextMenu(null);
      setShowMasterEdit(false);
      setNodeStyleEditor(null);
      setMaximizedNode(null);

      const userMsg = {
        id: `u_${Date.now()}`,
        role: 'user',
        content: userText,
        timestamp: Date.now(),
      };
      const priorHistory = messagesRef.current;
      const nextWithUser = [...priorHistory, userMsg];
      messagesRef.current = nextWithUser;
      setMessages(nextWithUser);
      saveVAiMemory(nextWithUser);

      wasAgentRunningRef.current = true;
      setIsAgentRunning(true);
      setAgentProgress({
        phase: 'thinking',
        step: 1,
        maxSteps: 8,
        partialReply: '',
        partialReasoning: '',
        actions: [],
        usedFallback: fallbackModels.has(model),
      });

      const controller = new AbortController();
      abortControllerRef.current = controller;

      try {
        const result = await runVAiTurn({
          apiKey: activeKey,
          model,
          history: priorHistory,
          userMessage: userText,
          nodes: nodesRef.current,
          edges: edgesRef.current,
          sessionId: sessionIdRef.current,
          reasoningEffort,
          preferFallback: fallbackModels.has(model),
          signal: controller.signal,
          onProgress: (prog) => {
            if (isMountedRef.current) setAgentProgress(prog);
          },
          onGraphUpdate: (nextNodes, nextEdges) => {
            nodesRef.current = nextNodes;
            edgesRef.current = nextEdges;
            if (isMountedRef.current) {
              setNodes(nextNodes);
              setEdges(nextEdges);
            } else {
              persistGraphToStorage(nextNodes, nextEdges, lastViewportRef.current);
            }
          },
          onFallbackActivated: (fallbackModelId) => {
            if (!isMountedRef.current) return;
            setFallbackModels((prev) => {
              const next = new Set(prev);
              next.add(fallbackModelId);
              return next;
            });
          },
        });

        const assistantMsg = {
          id: `a_${Date.now()}`,
          role: 'assistant',
          content: result.reply || '',
          reasoning: result.reasoning || '',
          actions: result.actions || [],
          aborted: Boolean(result.aborted),
          error: result.error || null,
          usedFallback: Boolean(result.usedFallback),
          timestamp: Date.now(),
        };

        const finalMessages = [...messagesRef.current, assistantMsg];
        messagesRef.current = finalMessages;
        saveVAiMemory(finalMessages);

        if (result.didMutate) {
          nodesRef.current = result.nextNodes;
          edgesRef.current = result.nextEdges;
          persistGraphToStorage(result.nextNodes, result.nextEdges, lastViewportRef.current);
        }

        if (isMountedRef.current) {
          if (result.didMutate) {
            isUndoRedoRef.current = true;
            commitNodesAndEdgesNow(result.nextNodes, result.nextEdges);
            pushSnapshot(result.nextNodes, result.nextEdges);
            scheduleTimer(() => {
              reactFlowInstance.fitView({ padding: 0.22, duration: 360 });
            }, 80);
          }

          setMessages(finalMessages);

          if (result.error) {
            showToast(result.error, 'error');
          }
        }
      } finally {
        abortControllerRef.current = null;
        if (isMountedRef.current) {
          setIsAgentRunning(false);
          setAgentProgress(null);
        }
      }
    },
    [
      keyState.apiKey,
      model,
      reasoningEffort,
      fallbackModels,
      flushDirtyHistory,
      commitNodesAndEdgesNow,
      setNodes,
      setEdges,
      pushSnapshot,
      reactFlowInstance,
      scheduleTimer,
      showToast,
    ]
  );

  const handleStop = useCallback(() => {
    abortControllerRef.current?.abort();
  }, []);

  const handleExport = useCallback(() => {
    // Strictly graph-only JSON: zero API keys, zero v-Ai chat history
    const exportData = {
      nodes: sanitizeExportNodes(nodesRef.current),
      edges: edgesRef.current,
      viewport: reactFlowInstance.getViewport(),
      exportedAt: new Date().toISOString(),
      version: '2.0',
      workspace: 'auto-node',
    };
    const blob = new Blob([JSON.stringify(exportData, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `autonode-export-${Date.now()}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }, [reactFlowInstance]);

  const handleImport = useCallback(
    (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        try {
          const parsed = JSON.parse(ev.target.result);
          if (!Array.isArray(parsed?.nodes) || !Array.isArray(parsed?.edges)) {
            showToast('Invalid JSON file: expected nodes and edges arrays.', 'error');
            return;
          }
          const normalizedNodes = sanitizeExportNodes(parsed.nodes);
          commitNodesAndEdgesNow(normalizedNodes, sanitizeExportEdges(parsed.edges));
          scheduleTimer(() => {
            if (parsed.viewport) {
              reactFlowInstance.setViewport(parsed.viewport, { duration: 400 });
            } else {
              reactFlowInstance.fitView({ padding: 0.22, duration: 400 });
            }
          }, 80);
          showToast('Imported AutoNode graph.', 'info');
        } catch {
          showToast('Could not parse JSON file.', 'error');
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    },
    [commitNodesAndEdgesNow, reactFlowInstance, scheduleTimer, showToast]
  );

  const handlePullFromCanvas = useCallback(() => {
    const snap = getCanvasSnapshot?.();
    if (!snap || !Array.isArray(snap.nodes) || snap.nodes.length === 0) {
      showToast('Canvas has no nodes to import.', 'warn');
      return;
    }
    const applyPull = () => {
      const clonedNodes = sanitizeExportNodes(snap.nodes.map((n) => structuredClone(n)));
      const clonedEdges = sanitizeExportEdges(snap.edges.map((ed) => structuredClone(ed)));
      commitNodesAndEdgesNow(clonedNodes, clonedEdges);
      setConfirmState(null);
      scheduleTimer(() => reactFlowInstance.fitView({ padding: 0.22, duration: 360 }), 60);
      showToast(`Imported ${clonedNodes.length} node(s) from Canvas.`, 'info');
    };

    if (nodesRef.current.length > 0) {
      setConfirmState({
        title: 'Replace AutoNode Board',
        message: `Replace the current AutoNode board with ${snap.nodes.length} node(s) from Canvas? You can still undo with Ctrl+Z.`,
        confirmText: 'Import from Canvas',
        onConfirm: applyPull,
      });
    } else {
      applyPull();
    }
  }, [getCanvasSnapshot, commitNodesAndEdgesNow, reactFlowInstance, scheduleTimer, showToast]);

  const handleSendToCanvasClick = useCallback(() => {
    if (nodesRef.current.length === 0) {
      showToast('Nothing to send — AutoNode board is empty.', 'warn');
      return;
    }
    const snap = getCanvasSnapshot?.();
    const doSend = () => {
      setConfirmState(null);
      onSendToCanvas?.({
        nodes: sanitizeExportNodes(nodesRef.current).map((n) => structuredClone(n)),
        edges: edgesRef.current.map((e) => structuredClone(e)),
        viewport: reactFlowInstance.getViewport(),
      });
    };

    if (snap?.nodes?.length > 0) {
      setConfirmState({
        title: 'Send Graph to Canvas',
        message: `Replace the ${snap.nodes.length} node(s) currently on Canvas with this AutoNode graph (${nodesRef.current.length} nodes)?`,
        confirmText: 'Send to Canvas',
        onConfirm: doSend,
      });
    } else {
      doSend();
    }
  }, [getCanvasSnapshot, onSendToCanvas, reactFlowInstance, showToast]);

  const handleSaveKey = (rawKey, opts) => {
    const saved = saveApiKey(rawKey, opts);
    setKeyState(saved);
    setShowKeyModal(false);
    setKeyModalReason('');
    const pending = pendingPromptRef.current;
    pendingPromptRef.current = null;
    if (pending) {
      runPrompt(pending, saved.apiKey);
    }
  };

  const handleClearKey = () => {
    clearApiKey();
    setKeyState({ apiKey: '', storageMode: 'none' });
    setShowKeyModal(false);
    showToast('OpenRouter API key removed from browser storage.', 'info');
  };

  const applyScriptData = useCallback(
    (data) => {
      const nextNodes = Array.isArray(data.nodes)
        ? data.nodes.map((n) => ({ ...n, type: 'custom' }))
        : nodesRef.current;
      const nextEdges = Array.isArray(data.edges) ? data.edges : edgesRef.current;
      commitNodesAndEdgesNow(nextNodes, nextEdges);
      if (data.viewport) {
        reactFlowInstance.setViewport(data.viewport);
      }
    },
    [commitNodesAndEdgesNow, reactFlowInstance]
  );

  // Use historyTick to keep Undo/Redo button disabled state reactive
  void historyTick;

  return (
    <div className="an-workspace">
      <div
        className={`an-canvas-pane ${isAgentRunning ? 'an-canvas-pane--locked' : ''}`}
        ref={wrapperRef}
      >
        <div className="an-canvas-hud">
          <button
            type="button"
            className="nc-hud-pill nc-hud-btn"
            onClick={handlePullFromCanvas}
            disabled={isAgentRunning}
            title="Import current Canvas graph into AutoNode"
          >
            <ArrowDownToLine size={13} />
            <span>Pull</span>
          </button>
          <button
            type="button"
            className="nc-hud-pill nc-hud-btn an-send-btn"
            onClick={handleSendToCanvasClick}
            disabled={isAgentRunning || nodes.length === 0}
            title="Send AutoNode graph to main Canvas"
          >
            <ArrowUpRight size={13} />
            <span>Send to Canvas</span>
          </button>
          {!isPanelOpen && (
            <button
              type="button"
              className="nc-hud-pill nc-hud-btn active"
              onClick={() => setIsPanelOpen(true)}
              title="Open v-Ai side panel"
            >
              <PanelRightOpen size={13} />
              <span>v-Ai</span>
            </button>
          )}
        </div>

        <ReactFlow
          nodes={nodes}
          edges={edges}
          onNodesChange={handleNodesChange}
          onEdgesChange={handleEdgesChange}
          onConnect={onConnect}
          onConnectEnd={onConnectEnd}
          onNodeContextMenu={(event, node) => {
            event.preventDefault();
            if (isAgentRunning) return;
            setContextMenu({
              x: event.clientX,
              y: event.clientY,
              nodeId: node.id,
              hasParent: edges.some((e) => e.target === node.id),
              hasChild: edges.some((e) => e.source === node.id),
              isRoot: Boolean(node.data?.isRoot),
              isFinal: Boolean(node.data?.isFinal),
            });
          }}
          onPaneContextMenu={(event) => {
            event.preventDefault();
            if (isAgentRunning) return;
            setContextMenu({ x: event.clientX, y: event.clientY, nodeId: null });
          }}
          onMoveEnd={(_, viewport) => {
            lastViewportRef.current = viewport;
          }}
          nodeTypes={nodeTypes}
          fitView={!cachedGraph?.viewport}
          fitViewOptions={{ padding: 0.35, minZoom: 0.15, maxZoom: 1 }}
          defaultEdgeOptions={{
            style: { stroke: 'var(--vnodes-edge)', strokeWidth: 2 },
            type: 'default',
            pathOptions: { curvature: 0.5 },
          }}
          minZoom={0.1}
          maxZoom={8}
          nodeDragThreshold={1}
          onlyRenderVisibleElements={true}
          {...SHARED_REACT_FLOW_PROPS}
          nodesDraggable={!isAgentRunning}
          nodesConnectable={!isAgentRunning}
          elementsSelectable={!isAgentRunning}
          deleteKeyCode={isAgentRunning ? null : ['Delete']}
        >
          <Background variant="dots" gap={20} size={1} color="var(--vnodes-dot-color)" />
          <Controls showInteractive={false} />
          {showMiniMap && (
            <MiniMap
              nodeColor="var(--vnodes-minimap-node)"
              maskColor="var(--vnodes-minimap-mask)"
            />
          )}
        </ReactFlow>

        {nodes.length === 0 && (
          <div className="an-empty-canvas">
            <div className="empty-canvas-card">
              <span className="empty-canvas-label">AUTONODE</span>
              <p className="empty-canvas-text">
                Ask v-Ai in the side panel to generate a graph, or add a starter node manually.
              </p>
              <button type="button" className="empty-canvas-btn" onClick={addNodeAtCenter}>
                <Plus size={15} />
                <span>Create Node</span>
              </button>
            </div>
          </div>
        )}

        <div className="an-bottom-bar">
          <button
            type="button"
            className="toolbar-btn toolbar-btn--primary"
            onClick={addNodeAtCenter}
            disabled={isAgentRunning}
            title="New Node"
            aria-label="New Node"
          >
            <Plus size={15} />
          </button>

          <div className="toolbar-divider" />

          <button
            type="button"
            className="toolbar-btn"
            onClick={undo}
            disabled={isAgentRunning || historyRef.current.length <= 1}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
          >
            <Undo2 size={15} />
          </button>
          <button
            type="button"
            className="toolbar-btn"
            onClick={redo}
            disabled={isAgentRunning || futureRef.current.length === 0}
            title="Redo (Ctrl+Y)"
            aria-label="Redo"
          >
            <Redo2 size={15} />
          </button>

          <div className="toolbar-divider" />

          <button
            type="button"
            className="toolbar-btn"
            onClick={handleAutoArrange}
            disabled={isAgentRunning || nodes.length === 0}
            title="Auto Arrange"
            aria-label="Auto Arrange"
          >
            <GitBranch size={15} />
          </button>
          <button
            type="button"
            className={`toolbar-btn toolbar-btn--with-badge toolbar-btn--master-edit ${
              showMasterEdit ? 'active' : ''
            }`}
            onClick={() => {
              if (isAgentRunning) return;
              setNodeStyleEditor(null);
              setShowMasterEdit((v) => !v);
            }}
            disabled={isAgentRunning}
            title="Edit selected node styles"
            aria-label="Edit Node Style"
          >
            <Palette size={15} />
            {selectedIds.length > 0 && (
              <span className="toolbar-count-badge">{selectedIds.length}</span>
            )}
          </button>
          <button
            type="button"
            className={`toolbar-btn ${showMiniMap ? 'active' : ''}`}
            onClick={() => setShowMiniMap((v) => !v)}
            title="Toggle Minimap"
            aria-label="Toggle Minimap"
          >
            <MapIcon size={15} />
          </button>

          <div className="toolbar-divider" />

          <button
            type="button"
            className="toolbar-btn"
            onClick={handleExport}
            title="Save JSON (graph only)"
            aria-label="Save JSON"
          >
            <Download size={15} />
          </button>
          <button
            type="button"
            className="toolbar-btn"
            onClick={() => fileInputRef.current?.click()}
            disabled={isAgentRunning}
            title="Load JSON"
            aria-label="Load JSON"
          >
            <Upload size={15} />
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json"
            className="hidden-input"
            onChange={handleImport}
          />
          <button
            type="button"
            className="toolbar-btn"
            onClick={() => setShowScriptPanel(true)}
            disabled={isAgentRunning}
            title="Script JSON Editor"
            aria-label="Script Editor"
          >
            <Code2 size={15} />
          </button>
          <button
            type="button"
            className="toolbar-btn toolbar-btn--danger"
            onClick={() =>
              setConfirmState({
                title: 'Clear AutoNode Board',
                message:
                  'Remove all nodes and edges from AutoNode? Your v-Ai chat memory and API key remain intact.',
                confirmText: 'Yes, Clear Board',
                onConfirm: () => {
                  setConfirmState(null);
                  commitNodesAndEdgesNow([], []);
                },
              })
            }
            disabled={isAgentRunning || nodes.length === 0}
            title="Clear Board"
            aria-label="Clear Board"
          >
            <Trash2 size={15} />
          </button>
        </div>

        {toast && (
          <div className={`nc-toast an-toast nc-toast--${toast.kind}`}>
            <AlertCircle size={14} />
            <span>{toast.message}</span>
          </div>
        )}

        {showMasterEdit && (
          <NodeStylePopover
            className="style-popover--master an-style-popover"
            title="Master Edit"
            subtitle={`${selectedIds.length} selected`}
            value={masterStyleValue}
            disabled={selectedIds.length === 0}
            emptyMessage="Select one or more nodes (click, drag-box, or Ctrl+A) to edit them together."
            onChange={(patch) => applyStyleToNodes(selectedIds, patch)}
            onReset={() => applyStyleToNodes(selectedIds, null)}
            onClose={() => setShowMasterEdit(false)}
            ignoreSelector=".toolbar-btn--master-edit"
          />
        )}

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
            onDelete={(id) => deleteNodesAtomic([id])}
            onAddNode={addNodeAtScreenPos}
            onToggleMinimap={() => setShowMiniMap((v) => !v)}
            showMiniMap={showMiniMap}
            onMakeRoot={(id) =>
              setNodes((nds) =>
                nds.map((n) =>
                  n.id === id ? { ...n, data: { ...n.data, isRoot: !n.data?.isRoot } } : n
                )
              )
            }
            onMakeFinal={(id) =>
              setNodes((nds) =>
                nds.map((n) =>
                  n.id === id ? { ...n, data: { ...n.data, isFinal: !n.data?.isFinal } } : n
                )
              )
            }
            onEditStyle={(nodeId, coords) => {
              setShowMasterEdit(false);
              const paneW = wrapperRef.current?.clientWidth || window.innerWidth;
              const paneH = wrapperRef.current?.clientHeight || window.innerHeight;
              setNodeStyleEditor({
                nodeId,
                x: Math.min(Math.max(12, coords?.x ?? 120), Math.max(12, paneW - 286)),
                y: Math.min(Math.max(62, coords?.y ?? 120), Math.max(62, paneH - 520)),
              });
            }}
            onDuplicate={(id) => duplicateNodesAtomic([id])}
            onClose={() => setContextMenu(null)}
          />
        )}
      </div>

      {isPanelOpen && (
        <AutoNodeChatPanel
          messages={messages}
          isRunning={isAgentRunning}
          progress={agentProgress}
          model={model}
          onModelChange={setModel}
          reasoningEffort={reasoningEffort}
          onToggleReasoningEffort={() =>
            setReasoningEffort((prev) => (prev === 'low' ? 'medium' : 'low'))
          }
          keyState={keyState}
          onOpenKeyModal={() => {
            setKeyModalReason('');
            setShowKeyModal(true);
          }}
          onSendMessage={(text) => runPrompt(text)}
          onStop={handleStop}
          onClearChat={() => {
            clearVAiMemory();
            setMessages([]);
          }}
          onCollapse={() => setIsPanelOpen(false)}
          nodeCount={nodes.length}
          edgeCount={edges.length}
          isFallbackModel={fallbackModels.has(model)}
        />
      )}

      {maximizedNode && (
        <div className="max-modal-overlay" onClick={() => setMaximizedNode(null)}>
          <div
            className="max-modal-container"
            role="dialog"
            aria-modal="true"
            aria-label={maximizedNode.data?.windowLabel || 'Maximized node'}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="max-modal-titlebar">
              <span className="max-modal-badge">NODE</span>
              <input
                className="max-title-input"
                value={maximizedNode.data?.windowLabel || ''}
                placeholder="Node title..."
                onChange={(e) => {
                  const val = e.target.value;
                  setMaximizedNode((prev) => ({
                    ...prev,
                    data: { ...prev.data, windowLabel: val },
                  }));
                  setNodes((nds) =>
                    nds.map((n) =>
                      n.id === maximizedNode.id
                        ? { ...n, data: { ...n.data, windowLabel: val } }
                        : n
                    )
                  );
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
            <div className="max-modal-body">
              <textarea
                className="max-content-textarea"
                value={maximizedNode.data?.label || ''}
                placeholder="Write node content..."
                onChange={(e) => {
                  const val = e.target.value;
                  setMaximizedNode((prev) => ({
                    ...prev,
                    data: { ...prev.data, label: val },
                  }));
                  setNodes((nds) =>
                    nds.map((n) =>
                      n.id === maximizedNode.id
                        ? { ...n, data: { ...n.data, label: val } }
                        : n
                    )
                  );
                }}
              />
            </div>
            <div className="max-modal-footer">
              <span>Press Esc or click outside to return to canvas</span>
              <span>{(maximizedNode.data?.label || '').length} chars</span>
            </div>
          </div>
        </div>
      )}

      {showScriptPanel && (
        <ScriptPanel
          nodes={sanitizeExportNodes(nodes)}
          edges={edges}
          viewport={reactFlowInstance.getViewport()}
          onApply={applyScriptData}
          onClose={() => setShowScriptPanel(false)}
        />
      )}

      <ApiKeyModal
        isOpen={showKeyModal}
        currentKey={keyState.apiKey}
        storageMode={keyState.storageMode}
        reasonMessage={keyModalReason}
        onSave={handleSaveKey}
        onClear={handleClearKey}
        onClose={() => {
          pendingPromptRef.current = null;
          setShowKeyModal(false);
        }}
      />

      {confirmState && (
        <ConfirmDialog
          title={confirmState.title}
          message={confirmState.message}
          confirmText={confirmState.confirmText}
          cancelText="Cancel"
          onConfirm={confirmState.onConfirm}
          onCancel={() => setConfirmState(null)}
        />
      )}
    </div>
  );
}

export default function AutoNodeWorkspace({
  isActive = true,
  getCanvasSnapshot,
  onSendToCanvas,
}) {
  return (
    <ReactFlowProvider>
      <AutoNodeWorkspaceInner
        isActive={isActive}
        getCanvasSnapshot={getCanvasSnapshot}
        onSendToCanvas={onSendToCanvas}
      />
    </ReactFlowProvider>
  );
}
