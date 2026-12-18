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
  GitBranch,
  KeyRound,
  PanelRight,
  SlidersHorizontal,
  Download,
  Upload,
  Trash2,
  Undo2,
  Redo2,
  Square,
  Map as MapIcon,
  ArrowLeft,
  AlertCircle,
  X,
} from 'lucide-react';

import ChatNode from './ChatNode';
import ThreadDrawer from './ThreadDrawer';
import ApiKeyModal from './ApiKeyModal';
import AncestorEditModal from './AncestorEditModal';
import ConfirmDialog from '../../components/ConfirmDialog';
import { getLayoutedNodes } from '../../utils/layout';
import { getDescendants, getParentIds } from '../../utils/graphHelpers';
import {
  wouldCreateCycle,
  getAncestorContext,
  getDownstreamTopological,
  buildChatMessages,
  getNextNodeId,
  findNonOverlappingChildPosition,
} from '../../utils/aiContext';
import {
  getStoredApiKey,
  saveApiKey,
  clearApiKey,
  maskApiKey,
} from '../../services/apiKeyStore';
import {
  DEFAULT_OPENROUTER_MODEL,
  OPENROUTER_PRESET_MODELS,
  streamChatCompletion,
  normalizeOpenRouterError,
} from '../../services/openrouterClient';

const GRAPH_CACHE_KEY = 'vnodes.nodeChat.graph.v1';
const NODE_W = 340;
const NODE_H = 240;

const nodeTypes = {
  chat: ChatNode,
};

function createStarterNode(model = DEFAULT_OPENROUTER_MODEL) {
  return {
    id: 'node_1',
    type: 'chat',
    position: { x: 260, y: 80 },
    width: NODE_W,
    height: NODE_H,
    style: { width: NODE_W, height: NODE_H },
    data: {
      windowLabel: 'Root',
      nodeKind: 'chat',
      prompt: '',
      response: '',
      reasoning: '',
      model,
      status: 'idle',
      error: null,
      usage: null,
      isStale: false,
      isLocallyMinimized: false,
      _savedHeight: NODE_H,
      _autoFocus: true,
    },
  };
}

function loadCachedWorkspace() {
  try {
    const raw = window.localStorage.getItem(GRAPH_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed?.nodes) || !Array.isArray(parsed?.edges)) {
      return null;
    }
    const sanitizedNodes = parsed.nodes.map((n) => ({
      ...n,
      type: 'chat',
      data: {
        ...n.data,
        status: n.data?.status === 'streaming' ? 'aborted' : n.data?.status || 'idle',
        _autoFocus: false,
      },
    }));
    return {
      nodes: sanitizedNodes,
      edges: parsed.edges,
      viewport: parsed.viewport || null,
      settings: parsed.settings || null,
    };
  } catch {
    return null;
  }
}

function NodeChatWorkspaceInner({ isActive, onBackToCanvas }) {
  const cached = useMemo(() => loadCachedWorkspace(), []);

  const [nodes, setNodes, onNodesChange] = useNodesState(
    cached?.nodes?.length ? cached.nodes : [createStarterNode()]
  );
  const [edges, setEdges, onEdgesChange] = useEdgesState(cached?.edges || []);

  // Workspace preferences & API memory controls
  const [defaultModel, setDefaultModel] = useState(
    cached?.settings?.defaultModel || DEFAULT_OPENROUTER_MODEL
  );
  const [customModelInput, setCustomModelInput] = useState('');
  const [showCustomModel, setShowCustomModel] = useState(false);
  const [maxContextTokens, setMaxContextTokens] = useState(
    cached?.settings?.maxContextTokens ?? 12000
  );
  const [systemPrompt, setSystemPrompt] = useState(
    cached?.settings?.systemPrompt || ''
  );

  // Session / LocalStorage BYOK key state
  const [keyState, setKeyState] = useState(() => getStoredApiKey());
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [keyModalReason, setKeyModalReason] = useState('');

  // Workspace UI state
  const [selectedNodeId, setSelectedNodeId] = useState('node_1');
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [showMemorySettings, setShowMemorySettings] = useState(false);
  const [showMiniMap, setShowMiniMap] = useState(false);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [pendingAncestorEdit, setPendingAncestorEdit] = useState(null);
  const [toast, setToast] = useState(null);
  const [cascadeProgress, setCascadeProgress] = useState({
    active: false,
    completed: 0,
    total: 0,
    currentLabel: '',
  });
  const [streamingIds, setStreamingIds] = useState([]);

  const reactFlowInstance = useReactFlow();
  const fileInputRef = useRef(null);
  const sessionIdRef = useRef(`vnodes_${Date.now()}`);

  // Synchronous refs prevent stale closures during streaming & cascade regeneration
  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  nodesRef.current = nodes;
  edgesRef.current = edges;

  const abortControllersRef = useRef(new Map());
  const cascadeAbortRef = useRef(false);
  const pendingKeyResumeRef = useRef(null);
  const toastTimerRef = useRef(null);

  // Undo / Redo history (suppressed while streaming)
  const historyRef = useRef([
    {
      nodes: nodes.map((n) => ({ ...n })),
      edges: edges.map((e) => ({ ...e })),
    },
  ]);
  const futureRef = useRef([]);
  const isUndoRedoRef = useRef(false);
  const snapshotTimerRef = useRef(null);
  const [historyTick, setHistoryTick] = useState(0);

  const isAnyStreaming = streamingIds.length > 0 || cascadeProgress.active;

  const showToast = useCallback((message, kind = 'info') => {
    clearTimeout(toastTimerRef.current);
    setToast({ message, kind });
    toastTimerRef.current = setTimeout(() => setToast(null), 3600);
  }, []);

  const commitNodes = useCallback(
    (updater) => {
      setNodes((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        nodesRef.current = next;
        return next;
      });
    },
    [setNodes]
  );

  const commitEdges = useCallback(
    (updater) => {
      setEdges((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        edgesRef.current = next;
        return next;
      });
    },
    [setEdges]
  );

  const pushSnapshotNow = useCallback(() => {
    const snapshot = {
      nodes: nodesRef.current.map((n) => ({
        ...n,
        data: { ...n.data, _actions: undefined, _memoryStats: undefined },
      })),
      edges: edgesRef.current.map((e) => ({ ...e })),
    };
    historyRef.current = [...historyRef.current.slice(-49), snapshot];
    futureRef.current = [];
    setHistoryTick((t) => t + 1);
  }, []);

  // Debounced undo/redo snapshot — paused completely while streaming
  useEffect(() => {
    if (isUndoRedoRef.current) {
      isUndoRedoRef.current = false;
      return;
    }
    if (isAnyStreaming) return;

    clearTimeout(snapshotTimerRef.current);
    snapshotTimerRef.current = setTimeout(() => {
      pushSnapshotNow();
    }, 450);

    return () => {
      clearTimeout(snapshotTimerRef.current);
    };
  }, [nodes, edges, isAnyStreaming, pushSnapshotNow]);

  // Abort any in-flight OpenRouter requests if user leaves the Node Chat page
  useEffect(() => {
    const controllers = abortControllersRef.current;
    return () => {
      cascadeAbortRef.current = true;
      for (const controller of controllers.values()) {
        controller.abort();
      }
      controllers.clear();
    };
  }, []);

  // Persist Node Chat graph & preferences to localStorage (never storing API keys)
  useEffect(() => {
    if (isAnyStreaming) return;
    const timer = setTimeout(() => {
      try {
        const cleanNodes = nodes.map((n) => ({
          ...n,
          data: {
            ...n.data,
            _actions: undefined,
            _memoryStats: undefined,
            _autoFocus: false,
            isGlowing: false,
            isDimmed: false,
          },
        }));
        const payload = {
          nodes: cleanNodes,
          edges,
          viewport: reactFlowInstance.getViewport(),
          settings: {
            defaultModel,
            maxContextTokens,
            systemPrompt,
          },
        };
        window.localStorage.setItem(GRAPH_CACHE_KEY, JSON.stringify(payload));
      } catch {
        // Ignore storage quota errors
      }
    }, 500);
    return () => clearTimeout(timer);
  }, [nodes, edges, defaultModel, maxContextTokens, systemPrompt, isAnyStreaming, reactFlowInstance]);

  // Restore cached viewport once on initial mount
  useEffect(() => {
    if (cached?.viewport) {
      setTimeout(() => {
        reactFlowInstance.setViewport(cached.viewport, { duration: 0 });
      }, 60);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const undo = useCallback(() => {
    if (isAnyStreaming || historyRef.current.length <= 1) return;
    const current = historyRef.current[historyRef.current.length - 1];
    const prev = historyRef.current[historyRef.current.length - 2];
    futureRef.current = [current, ...futureRef.current];
    historyRef.current = historyRef.current.slice(0, -1);
    isUndoRedoRef.current = true;
    commitNodes(prev.nodes);
    commitEdges(prev.edges);
    setHistoryTick((t) => t + 1);
  }, [isAnyStreaming, commitNodes, commitEdges]);

  const redo = useCallback(() => {
    if (isAnyStreaming || futureRef.current.length === 0) return;
    const next = futureRef.current[0];
    historyRef.current = [...historyRef.current, next];
    futureRef.current = futureRef.current.slice(1);
    isUndoRedoRef.current = true;
    commitNodes(next.nodes);
    commitEdges(next.edges);
    setHistoryTick((t) => t + 1);
  }, [isAnyStreaming, commitNodes, commitEdges]);

  // Keyboard shortcuts for Undo / Redo inside Node Chat
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (!isActive) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && e.key === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if (ctrl && (e.key === 'y' || (e.key === 'z' && e.shiftKey))) {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isActive, undo, redo]);

  // Execute streaming generation for one node using current ancestor DAG memory
  const runNodeGeneration = useCallback(
    async (nodeId, overrideKey) => {
      const activeKey = overrideKey || keyState.apiKey;
      if (!activeKey) {
        pendingKeyResumeRef.current = { type: 'single', nodeId };
        setKeyModalReason(
          'Enter your OpenRouter API key for this session to generate a response.'
        );
        setShowKeyModal(true);
        return false;
      }

      const targetNode = nodesRef.current.find((n) => n.id === nodeId);
      if (!targetNode) return false;

      const promptText = String(targetNode.data?.prompt || '').trim();
      if (!promptText) {
        showToast('Enter a prompt before sending.', 'warn');
        return false;
      }

      // Abort any existing stream on this same node
      const prevController = abortControllersRef.current.get(nodeId);
      if (prevController) prevController.abort();

      const controller = new AbortController();
      abortControllersRef.current.set(nodeId, controller);
      setStreamingIds((prev) => (prev.includes(nodeId) ? prev : [...prev, nodeId]));

      const { messages } = buildChatMessages({
        targetNode,
        nodes: nodesRef.current,
        edges: edgesRef.current,
        systemPrompt,
        maxContextTokens,
      });

      const modelToUse = targetNode.data?.model || defaultModel;

      commitNodes((nds) =>
        nds.map((n) =>
          n.id === nodeId
            ? {
                ...n,
                data: {
                  ...n.data,
                  model: modelToUse,
                  status: 'streaming',
                  error: null,
                  response: '',
                  reasoning: '',
                  usage: null,
                  isStale: false,
                },
              }
            : n
        )
      );

      let succeeded = false;
      try {
        const result = await streamChatCompletion({
          apiKey: activeKey,
          model: modelToUse,
          messages,
          sessionId: sessionIdRef.current,
          signal: controller.signal,
          onDelta: ({ content, reasoning, usage }) => {
            commitNodes((nds) =>
              nds.map((n) =>
                n.id === nodeId
                  ? {
                      ...n,
                      data: {
                        ...n.data,
                        response: content,
                        reasoning,
                        usage: usage || n.data.usage,
                      },
                    }
                  : n
              )
            );
          },
        });

        commitNodes((nds) =>
          nds.map((n) =>
            n.id === nodeId
              ? {
                  ...n,
                  data: {
                    ...n.data,
                    model: result.model || modelToUse,
                    response: result.content,
                    reasoning: result.reasoning,
                    usage: result.usage || n.data.usage,
                    status: 'done',
                    error: null,
                    isStale: false,
                  },
                }
              : n
          )
        );
        succeeded = true;
      } catch (err) {
        const isAbort =
          controller.signal.aborted ||
          err?.name === 'AbortError' ||
          err?.name === 'RequestAbortedError';

        const friendlyError = normalizeOpenRouterError(err);

        commitNodes((nds) =>
          nds.map((n) =>
            n.id === nodeId
              ? {
                  ...n,
                  data: {
                    ...n.data,
                    status: isAbort ? 'aborted' : 'error',
                    error: isAbort ? null : friendlyError,
                  },
                }
              : n
          )
        );

        if (!isAbort) {
          showToast(friendlyError, 'error');
        }
      } finally {
        abortControllersRef.current.delete(nodeId);
        setStreamingIds((prev) => prev.filter((id) => id !== nodeId));
        setTimeout(() => pushSnapshotNow(), 20);
      }

      return succeeded;
    },
    [
      keyState.apiKey,
      systemPrompt,
      maxContextTokens,
      defaultModel,
      commitNodes,
      showToast,
      pushSnapshotNow,
    ]
  );

  // Run node + all downstream topological descendants sequentially
  const runCascadeFromNode = useCallback(
    async (rootNodeId, overrideKey) => {
      const activeKey = overrideKey || keyState.apiKey;
      if (!activeKey) {
        pendingKeyResumeRef.current = { type: 'cascade', nodeId: rootNodeId };
        setKeyModalReason(
          'Enter your OpenRouter API key for this session to run cascade regeneration.'
        );
        setShowKeyModal(true);
        return;
      }

      cascadeAbortRef.current = false;
      const downstream = getDownstreamTopological(
        rootNodeId,
        nodesRef.current,
        edgesRef.current
      );
      const queue = [rootNodeId, ...downstream.map((n) => n.id)];

      // Mark downstream queued nodes visually stale until regenerated
      const downstreamSet = new Set(downstream.map((n) => n.id));
      commitNodes((nds) =>
        nds.map((n) =>
          downstreamSet.has(n.id)
            ? { ...n, data: { ...n.data, isStale: true } }
            : n
        )
      );

      for (let i = 0; i < queue.length; i += 1) {
        if (cascadeAbortRef.current) break;
        const currId = queue[i];
        const currNode = nodesRef.current.find((n) => n.id === currId);
        if (!currNode || !String(currNode.data?.prompt || '').trim()) continue;

        setCascadeProgress({
          active: true,
          completed: i,
          total: queue.length,
          currentLabel: currNode.data?.windowLabel || currId,
        });

        const ok = await runNodeGeneration(currId, activeKey);
        if (!ok || cascadeAbortRef.current) break;
      }

      setCascadeProgress({
        active: false,
        completed: 0,
        total: 0,
        currentLabel: '',
      });
    },
    [keyState.apiKey, commitNodes, runNodeGeneration]
  );

  const stopNodeStream = useCallback((nodeId) => {
    const controller = abortControllersRef.current.get(nodeId);
    if (controller) controller.abort();
  }, []);

  const stopCascade = useCallback(() => {
    cascadeAbortRef.current = true;
    for (const controller of abortControllersRef.current.values()) {
      controller.abort();
    }
    setCascadeProgress({
      active: false,
      completed: 0,
      total: 0,
      currentLabel: '',
    });
  }, []);

  // Handle prompt submission from ChatNode (checks if downstream children exist)
  const handleSubmitPrompt = useCallback(
    (nodeId, newPrompt) => {
      const targetNode = nodesRef.current.find((n) => n.id === nodeId);
      if (!targetNode) return;

      const downstream = getDownstreamTopological(
        nodeId,
        nodesRef.current,
        edgesRef.current
      );
      const hadPreviousTurn = Boolean(
        targetNode.data?.response?.trim() || targetNode.data?.status === 'done'
      );

      if (downstream.length > 0 && hadPreviousTurn) {
        setPendingAncestorEdit({
          nodeId,
          nodeLabel: targetNode.data?.windowLabel || nodeId,
          newPrompt,
          downstreamCount: downstream.length,
          downstreamIds: downstream.map((n) => n.id),
        });
        return;
      }

      commitNodes((nds) =>
        nds.map((n) =>
          n.id === nodeId
            ? { ...n, data: { ...n.data, prompt: newPrompt } }
            : n
        )
      );
      setSelectedNodeId(nodeId);
      runNodeGeneration(nodeId);
    },
    [commitNodes, runNodeGeneration]
  );

  const handleCascadeRegenerateEdit = useCallback(() => {
    if (!pendingAncestorEdit) return;
    const { nodeId, newPrompt } = pendingAncestorEdit;
    setPendingAncestorEdit(null);
    commitNodes((nds) =>
      nds.map((n) =>
        n.id === nodeId ? { ...n, data: { ...n.data, prompt: newPrompt } } : n
      )
    );
    runCascadeFromNode(nodeId);
  }, [pendingAncestorEdit, commitNodes, runCascadeFromNode]);

  const handleDeleteBelowEdit = useCallback(() => {
    if (!pendingAncestorEdit) return;
    const { nodeId, newPrompt, downstreamIds } = pendingAncestorEdit;
    const removeSet = new Set(downstreamIds);
    setPendingAncestorEdit(null);

    commitNodes((nds) =>
      nds
        .filter((n) => !removeSet.has(n.id))
        .map((n) =>
          n.id === nodeId ? { ...n, data: { ...n.data, prompt: newPrompt } } : n
        )
    );
    commitEdges((eds) =>
      eds.filter((e) => !removeSet.has(e.source) && !removeSet.has(e.target))
    );
    setSelectedNodeId(nodeId);
    runNodeGeneration(nodeId);
  }, [pendingAncestorEdit, commitNodes, commitEdges, runNodeGeneration]);

  const handleMarkStaleOnlyEdit = useCallback(() => {
    if (!pendingAncestorEdit) return;
    const { nodeId, newPrompt, downstreamIds } = pendingAncestorEdit;
    const staleSet = new Set(downstreamIds);
    setPendingAncestorEdit(null);

    commitNodes((nds) =>
      nds.map((n) => {
        if (n.id === nodeId) {
          return { ...n, data: { ...n.data, prompt: newPrompt, isStale: true } };
        }
        if (staleSet.has(n.id)) {
          return { ...n, data: { ...n.data, isStale: true } };
        }
        return n;
      })
    );
    showToast('Updated prompt and flagged downstream turns as stale.', 'info');
  }, [pendingAncestorEdit, commitNodes, showToast]);

  // Spawn child branch below parentNodeId
  const extendFromNode = useCallback(
    (parentId, initialPrompt = '', autoRun = false) => {
      const parentNode = nodesRef.current.find((n) => n.id === parentId);
      if (!parentNode) return;

      const newId = getNextNodeId(nodesRef.current);
      const pos = findNonOverlappingChildPosition(
        parentNode,
        nodesRef.current,
        edgesRef.current,
        { nodeWidth: NODE_W, nodeHeight: NODE_H }
      );
      const turnNumber = newId.replace(/^node_/, '');
      const inheritedModel = parentNode.data?.model || defaultModel;

      const newNode = {
        id: newId,
        type: 'chat',
        position: pos,
        width: NODE_W,
        height: NODE_H,
        style: { width: NODE_W, height: NODE_H },
        selected: true,
        data: {
          windowLabel: `Turn ${turnNumber}`,
          nodeKind: 'chat',
          prompt: initialPrompt,
          response: '',
          reasoning: '',
          model: inheritedModel,
          status: 'idle',
          error: null,
          usage: null,
          isStale: false,
          isLocallyMinimized: false,
          _savedHeight: NODE_H,
          _autoFocus: !autoRun,
        },
      };

      const newEdge = {
        id: `edge_${parentId}_${newId}`,
        source: parentId,
        target: newId,
      };

      commitNodes((nds) => [
        ...nds.map((n) => ({ ...n, selected: false })),
        newNode,
      ]);
      commitEdges((eds) => [...eds, newEdge]);
      setSelectedNodeId(newId);

      setTimeout(() => {
        reactFlowInstance.setCenter(pos.x + NODE_W / 2, pos.y + NODE_H / 2, {
          zoom: Math.max(reactFlowInstance.getZoom() || 0.85, 0.72),
          duration: 320,
        });
      }, 40);

      if (autoRun && initialPrompt.trim()) {
        runNodeGeneration(newId);
      }
    },
    [defaultModel, commitNodes, commitEdges, reactFlowInstance, runNodeGeneration]
  );

  // Spawn sibling sharing exact same parent(s)
  const createSiblingBranch = useCallback(
    (nodeId) => {
      const parentIds = getParentIds(nodeId, edgesRef.current);
      if (parentIds.length === 0) return;

      const primaryParent = nodesRef.current.find((n) => n.id === parentIds[0]);
      const siblingNode = nodesRef.current.find((n) => n.id === nodeId);
      if (!primaryParent || !siblingNode) return;

      const newId = getNextNodeId(nodesRef.current);
      const pos = findNonOverlappingChildPosition(
        primaryParent,
        nodesRef.current,
        edgesRef.current,
        { nodeWidth: NODE_W, nodeHeight: NODE_H }
      );
      const turnNumber = newId.replace(/^node_/, '');

      const newNode = {
        id: newId,
        type: 'chat',
        position: pos,
        width: NODE_W,
        height: NODE_H,
        style: { width: NODE_W, height: NODE_H },
        selected: true,
        data: {
          windowLabel: `Branch ${turnNumber}`,
          nodeKind: 'chat',
          prompt: '',
          response: '',
          reasoning: '',
          model: siblingNode.data?.model || defaultModel,
          status: 'idle',
          error: null,
          usage: null,
          isStale: false,
          isLocallyMinimized: false,
          _savedHeight: NODE_H,
          _autoFocus: true,
        },
      };

      const newEdges = parentIds.map((pid) => ({
        id: `edge_${pid}_${newId}`,
        source: pid,
        target: newId,
      }));

      commitNodes((nds) => [
        ...nds.map((n) => ({ ...n, selected: false })),
        newNode,
      ]);
      commitEdges((eds) => [...eds, ...newEdges]);
      setSelectedNodeId(newId);
    },
    [defaultModel, commitNodes, commitEdges]
  );

  const addFreshRootNode = useCallback(
    (flowPos) => {
      const newId = getNextNodeId(nodesRef.current);
      const turnNumber = newId.replace(/^node_/, '');
      const basePos = flowPos || {
        x: 240 + (nodesRef.current.length % 4) * 60,
        y: 80 + (nodesRef.current.length % 4) * 40,
      };

      const newNode = {
        id: newId,
        type: 'chat',
        position: basePos,
        width: NODE_W,
        height: NODE_H,
        style: { width: NODE_W, height: NODE_H },
        selected: true,
        data: {
          windowLabel: `Root ${turnNumber}`,
          nodeKind: 'chat',
          prompt: '',
          response: '',
          reasoning: '',
          model: defaultModel,
          status: 'idle',
          error: null,
          usage: null,
          isStale: false,
          isLocallyMinimized: false,
          _savedHeight: NODE_H,
          _autoFocus: true,
        },
      };

      commitNodes((nds) => [
        ...nds.map((n) => ({ ...n, selected: false })),
        newNode,
      ]);
      setSelectedNodeId(newId);
    },
    [defaultModel, commitNodes]
  );

  const deleteChatNode = useCallback(
    (nodeId) => {
      stopNodeStream(nodeId);
      commitNodes((nds) => nds.filter((n) => n.id !== nodeId));
      commitEdges((eds) =>
        eds.filter((e) => e.source !== nodeId && e.target !== nodeId)
      );
      if (selectedNodeId === nodeId) {
        setSelectedNodeId(null);
      }
    },
    [stopNodeStream, commitNodes, commitEdges, selectedNodeId]
  );

  const toggleMinimizeNode = useCallback(
    (nodeId) => {
      const TITLE_H = 38;
      const target = nodesRef.current.find((n) => n.id === nodeId);
      if (!target) return;

      const nextMin = !target.data?.isLocallyMinimized;
      const descendantIds = new Set(getDescendants(nodeId, edgesRef.current));

      commitNodes((nds) =>
        nds.map((n) => {
          if (n.id === nodeId) {
            const currH = n.measured?.height ?? n.style?.height ?? n.height ?? NODE_H;
            const savedH = n.data?._savedHeight ?? currH;
            const nextH = nextMin ? TITLE_H : savedH;
            return {
              ...n,
              height: nextH,
              style: { ...n.style, height: nextH },
              data: {
                ...n.data,
                isLocallyMinimized: nextMin,
                _savedHeight: nextMin ? currH : savedH,
              },
            };
          }
          if (descendantIds.has(n.id)) {
            return { ...n, hidden: nextMin };
          }
          return n;
        })
      );
    },
    [commitNodes]
  );

  // Cycle-safe manual edge connection
  const onConnect = useCallback(
    (params) => {
      if (wouldCreateCycle(params.source, params.target, edgesRef.current)) {
        showToast('Cannot create a cycle — ancestor memory must stay acyclic.', 'warn');
        return;
      }
      const duplicate = edgesRef.current.some(
        (e) => e.source === params.source && e.target === params.target
      );
      if (duplicate) return;

      const newEdge = {
        ...params,
        id: `edge_${params.source}_${params.target}`,
      };
      commitEdges((eds) => addEdge(newEdge, eds));
    },
    [commitEdges, showToast]
  );

  // Dragging a handle onto empty canvas spawns & connects a new ChatNode
  const onConnectEnd = useCallback(
    (event, connectionState) => {
      if (connectionState?.isValid) return;
      const fromNodeId = connectionState?.fromNode?.id;
      if (!fromNodeId) return;

      const { clientX, clientY } =
        'changedTouches' in event ? event.changedTouches[0] : event;
      const pos = reactFlowInstance.screenToFlowPosition({ x: clientX, y: clientY });
      const newId = getNextNodeId(nodesRef.current);
      const turnNumber = newId.replace(/^node_/, '');
      const draggedFromTarget = connectionState?.fromHandle?.type === 'target';
      const sourceNode = nodesRef.current.find((n) => n.id === fromNodeId);

      const newNode = {
        id: newId,
        type: 'chat',
        position: { x: pos.x - NODE_W / 2, y: pos.y - 20 },
        width: NODE_W,
        height: NODE_H,
        style: { width: NODE_W, height: NODE_H },
        selected: true,
        data: {
          windowLabel: `Turn ${turnNumber}`,
          nodeKind: 'chat',
          prompt: '',
          response: '',
          reasoning: '',
          model: sourceNode?.data?.model || defaultModel,
          status: 'idle',
          error: null,
          usage: null,
          isStale: false,
          isLocallyMinimized: false,
          _savedHeight: NODE_H,
          _autoFocus: true,
        },
      };

      const edgeSource = draggedFromTarget ? newId : fromNodeId;
      const edgeTarget = draggedFromTarget ? fromNodeId : newId;

      commitNodes((nds) => [
        ...nds.map((n) => ({ ...n, selected: false })),
        newNode,
      ]);
      commitEdges((eds) => [
        ...eds,
        {
          id: `edge_${edgeSource}_${edgeTarget}`,
          source: edgeSource,
          target: edgeTarget,
        },
      ]);
      setSelectedNodeId(newId);
    },
    [reactFlowInstance, defaultModel, commitNodes, commitEdges]
  );

  // Auto-arrange using measured node heights so tall chat cards never collide
  const handleAutoArrange = useCallback(() => {
    if (nodesRef.current.length === 0) return;
    const normalized = nodesRef.current.map((n) => ({
      ...n,
      width: n.measured?.width ?? n.width ?? NODE_W,
      height: n.measured?.height ?? n.height ?? NODE_H,
    }));
    const arranged = getLayoutedNodes(normalized, edgesRef.current, {
      direction: 'TB',
      nodeWidth: NODE_W,
      nodeHeight: NODE_H,
      rankSep: 88,
      nodeSep: 54,
    });
    commitNodes(arranged);
    setTimeout(() => {
      reactFlowInstance.fitView({ padding: 0.2, duration: 420 });
    }, 50);
  }, [commitNodes, reactFlowInstance]);

  // Export / Import compatible with { nodes, edges, viewport }
  const handleExport = useCallback(() => {
    const cleanNodes = nodesRef.current.map((n) => ({
      ...n,
      data: {
        ...n.data,
        _actions: undefined,
        _memoryStats: undefined,
        _autoFocus: false,
        isGlowing: false,
        isDimmed: false,
      },
    }));
    const payload = {
      nodes: cleanNodes,
      edges: edgesRef.current,
      viewport: reactFlowInstance.getViewport(),
      exportedAt: new Date().toISOString(),
      version: '2.0',
      workspace: 'node-chat',
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `vnodes-chat-tree-${Date.now()}.json`;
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
            showToast('Invalid JSON export: missing nodes or edges.', 'error');
            return;
          }
          const normalized = parsed.nodes.map((n) => ({
            ...n,
            type: 'chat',
            width: n.width || NODE_W,
            height: n.height || NODE_H,
            data: {
              ...n.data,
              status: n.data?.status === 'streaming' ? 'aborted' : n.data?.status || 'idle',
              _autoFocus: false,
            },
          }));
          commitNodes(normalized);
          commitEdges(parsed.edges);
          setSelectedNodeId(normalized[0]?.id || null);
          setTimeout(() => {
            if (parsed.viewport) {
              reactFlowInstance.setViewport(parsed.viewport, { duration: 400 });
            } else {
              reactFlowInstance.fitView({ padding: 0.2, duration: 400 });
            }
          }, 80);
          showToast('Imported conversation tree.', 'info');
        } catch {
          showToast('Could not parse JSON file.', 'error');
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    },
    [commitNodes, commitEdges, reactFlowInstance, showToast]
  );

  // Stable action callbacks bag injected into ChatNode.data._actions
  const nodeActions = useMemo(
    () => ({
      onFocus: (id) => setSelectedNodeId(id),
      onRename: (id, label) => {
        commitNodes((nds) =>
          nds.map((n) =>
            n.id === id ? { ...n, data: { ...n.data, windowLabel: label } } : n
          )
        );
      },
      onDraftChange: (id, draft) => {
        commitNodes((nds) =>
          nds.map((n) =>
            n.id === id ? { ...n, data: { ...n.data, prompt: draft } } : n
          )
        );
      },
      clearAutoFocus: (id) => {
        commitNodes((nds) =>
          nds.map((n) =>
            n.id === id ? { ...n, data: { ...n.data, _autoFocus: false } } : n
          )
        );
      },
      onSubmitPrompt: handleSubmitPrompt,
      onExtend: (id) => extendFromNode(id),
      onCompareSibling: createSiblingBranch,
      onRegenerate: (id) => runNodeGeneration(id),
      onStop: stopNodeStream,
      onDelete: deleteChatNode,
      onToggleMinimize: toggleMinimizeNode,
      onOpenThread: (id) => {
        setSelectedNodeId(id);
        setIsDrawerOpen(true);
      },
    }),
    [
      commitNodes,
      handleSubmitPrompt,
      extendFromNode,
      createSiblingBranch,
      runNodeGeneration,
      stopNodeStream,
      deleteChatNode,
      toggleMinimizeNode,
    ]
  );

  // Compute ancestor highlight + per-node memory footprint dynamically
  const activeAncestorCtx = useMemo(
    () => getAncestorContext(selectedNodeId, nodes, edges),
    [selectedNodeId, nodes, edges]
  );

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) || null,
    [nodes, selectedNodeId]
  );

  const selectedMemoryStats = useMemo(() => {
    if (!selectedNode) return null;
    return buildChatMessages({
      targetNode: selectedNode,
      nodes,
      edges,
      systemPrompt,
      maxContextTokens,
    }).stats;
  }, [selectedNode, nodes, edges, systemPrompt, maxContextTokens]);

  const renderedNodes = useMemo(() => {
    const hasSelection = Boolean(selectedNodeId && selectedNode);
    return nodes.map((n) => {
      const mem = buildChatMessages({
        targetNode: n,
        nodes,
        edges,
        systemPrompt,
        maxContextTokens,
      }).stats;

      const onActivePath = hasSelection
        ? activeAncestorCtx.highlightNodeIds.has(n.id)
        : false;

      return {
        ...n,
        data: {
          ...n.data,
          isGlowing: onActivePath,
          isDimmed: hasSelection && !onActivePath,
          _memoryStats: mem,
          _actions: nodeActions,
        },
      };
    });
  }, [
    nodes,
    edges,
    selectedNodeId,
    selectedNode,
    activeAncestorCtx,
    systemPrompt,
    maxContextTokens,
    nodeActions,
  ]);

  const renderedEdges = useMemo(() => {
    const hasSelection = Boolean(selectedNodeId && selectedNode);
    return edges.map((e) => ({
      ...e,
      className:
        hasSelection && activeAncestorCtx.highlightEdgeIds.has(e.id)
          ? 'glowing'
          : '',
    }));
  }, [edges, selectedNodeId, selectedNode, activeAncestorCtx]);

  const threadNodes = useMemo(() => {
    if (!selectedNode) return [];
    return [...activeAncestorCtx.ancestors, selectedNode];
  }, [activeAncestorCtx.ancestors, selectedNode]);

  const handleSaveApiKey = (key, opts) => {
    const saved = saveApiKey(key, opts);
    setKeyState(saved);
    setShowKeyModal(false);
    setKeyModalReason('');

    const pending = pendingKeyResumeRef.current;
    pendingKeyResumeRef.current = null;
    if (pending?.type === 'single') {
      runNodeGeneration(pending.nodeId, saved.apiKey);
    } else if (pending?.type === 'cascade') {
      runCascadeFromNode(pending.nodeId, saved.apiKey);
    }
  };

  const handleClearApiKey = () => {
    clearApiKey();
    setKeyState({ apiKey: '', storageMode: 'none' });
    setShowKeyModal(false);
    showToast('OpenRouter API key removed from browser storage.', 'info');
  };

  const activeModelDisplay = selectedNode?.data?.model || defaultModel;

  const handleModelChange = (nextModel) => {
    if (!nextModel) return;
    setDefaultModel(nextModel);
    if (selectedNodeId) {
      commitNodes((nds) =>
        nds.map((n) =>
          n.id === selectedNodeId
            ? { ...n, data: { ...n.data, model: nextModel } }
            : n
        )
      );
    }
  };

  return (
    <div className="nc-workspace">
      {/* Top-Right HUD Controls */}
      <div className="nc-hud-bar">
        {/* Model Picker */}
        <div className="nc-hud-pill">
          <span className="nc-hud-label">Model</span>
          {showCustomModel ? (
            <form
              className="nc-custom-model-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (customModelInput.trim()) {
                  handleModelChange(customModelInput.trim());
                }
                setShowCustomModel(false);
              }}
            >
              <input
                className="nc-hud-input"
                value={customModelInput}
                onChange={(e) => setCustomModelInput(e.target.value)}
                placeholder="provider/model-id"
                autoFocus
              />
              <button type="submit" className="nc-mini-btn nc-mini-btn--send">
                Set
              </button>
              <button
                type="button"
                className="nc-mini-btn"
                onClick={() => setShowCustomModel(false)}
              >
                Cancel
              </button>
            </form>
          ) : (
            <select
              className="nc-hud-select"
              value={
                OPENROUTER_PRESET_MODELS.some((m) => m.id === activeModelDisplay)
                  ? activeModelDisplay
                  : '__custom__'
              }
              onChange={(e) => {
                if (e.target.value === '__custom__') {
                  setCustomModelInput(activeModelDisplay);
                  setShowCustomModel(true);
                } else {
                  handleModelChange(e.target.value);
                }
              }}
              aria-label="Select OpenRouter model"
            >
              {OPENROUTER_PRESET_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.id}
                </option>
              ))}
              {!OPENROUTER_PRESET_MODELS.some((m) => m.id === activeModelDisplay) && (
                <option value="__custom__">{activeModelDisplay}</option>
              )}
              <option value="__custom__">Custom model ID...</option>
            </select>
          )}
        </div>

        {/* Ancestor Memory Pill + Settings Popover */}
        <button
          type="button"
          className={`nc-hud-pill nc-hud-btn ${showMemorySettings ? 'active' : ''}`}
          onClick={() => setShowMemorySettings((v) => !v)}
          title="Configure API context memory limits and system prompt"
        >
          <SlidersHorizontal size={13} />
          <span>
            {selectedMemoryStats
              ? `${selectedMemoryStats.includedAncestors} anc · ~${selectedMemoryStats.estimatedTokens}t`
              : 'Memory'}
          </span>
        </button>

        {/* Session API Key Pill */}
        <button
          type="button"
          className={`nc-hud-pill nc-hud-btn ${keyState.apiKey ? 'nc-key-ok' : 'nc-key-missing'}`}
          onClick={() => {
            setKeyModalReason('');
            setShowKeyModal(true);
          }}
          title={
            keyState.apiKey
              ? `Active key: ${maskApiKey(keyState.apiKey)}`
              : 'Set your OpenRouter session key'
          }
        >
          <span className={`nc-key-dot ${keyState.apiKey ? 'on' : 'off'}`} />
          <KeyRound size={13} />
          <span>
            {keyState.apiKey
              ? keyState.storageMode === 'local'
                ? 'Key: Saved'
                : 'Key: Session'
              : 'Set Key'}
          </span>
        </button>

        {/* Toggle Thread Drawer */}
        <button
          type="button"
          className={`nc-hud-pill nc-hud-btn ${isDrawerOpen ? 'active' : ''}`}
          onClick={() => setIsDrawerOpen((v) => !v)}
          title="Toggle Branch Thread side drawer"
        >
          <PanelRight size={13} />
          <span>Thread</span>
        </button>
      </div>

      {/* Memory Settings Popover */}
      {showMemorySettings && (
        <div className="nc-memory-popover">
          <div className="nc-memory-popover-head">
            <span>API Memory Management</span>
            <button
              type="button"
              className="nc-icon-btn"
              onClick={() => setShowMemorySettings(false)}
            >
              <X size={13} />
            </button>
          </div>
          <label className="nc-field-label" htmlFor="nc-budget-select">
            Max Ancestor Context Budget
          </label>
          <select
            id="nc-budget-select"
            className="nc-popover-select"
            value={maxContextTokens}
            onChange={(e) => setMaxContextTokens(Number(e.target.value))}
          >
            <option value={4000}>4,000 tokens (Tight / Free-tier safe)</option>
            <option value={8000}>8,000 tokens (Balanced)</option>
            <option value={12000}>12,000 tokens (Default)</option>
            <option value={24000}>24,000 tokens (Deep threads)</option>
            <option value={0}>Unlimited (Full ancestor tree)</option>
          </select>

          <label className="nc-field-label" htmlFor="nc-system-prompt">
            Workspace System Prompt (prepended to all branches)
          </label>
          <textarea
            id="nc-system-prompt"
            className="nc-popover-textarea"
            rows={3}
            value={systemPrompt}
            onChange={(e) => setSystemPrompt(e.target.value)}
            placeholder="Optional system instruction shared across every branch..."
          />
        </div>
      )}

      {/* Bottom Floating Workspace Toolbar */}
      <div className="nc-bottom-bar">
        <button
          type="button"
          className="toolbar-btn toolbar-btn--primary"
          onClick={() => addFreshRootNode()}
          title="New Fresh Root Node (zero prior memory)"
          aria-label="New Fresh Root Node"
        >
          <Plus size={16} />
        </button>

        <div className="toolbar-divider" />

        <button
          type="button"
          className="toolbar-btn"
          onClick={undo}
          disabled={isAnyStreaming || historyRef.current.length <= 1}
          title="Undo (Ctrl+Z)"
          aria-label="Undo"
        >
          <Undo2 size={15} />
        </button>

        <button
          type="button"
          className="toolbar-btn"
          onClick={redo}
          disabled={isAnyStreaming || futureRef.current.length === 0}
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
          disabled={nodes.length === 0}
          title="Auto Arrange Tree"
          aria-label="Auto Arrange"
        >
          <GitBranch size={15} />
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

        <button
          type="button"
          className="toolbar-btn"
          onClick={handleExport}
          title="Export Tree JSON"
          aria-label="Export JSON"
        >
          <Download size={15} />
        </button>

        <button
          type="button"
          className="toolbar-btn"
          onClick={() => fileInputRef.current?.click()}
          title="Import Tree JSON"
          aria-label="Import JSON"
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
          className="toolbar-btn toolbar-btn--danger"
          onClick={() => setShowClearConfirm(true)}
          disabled={nodes.length === 0}
          title="Clear Tree"
          aria-label="Clear All"
        >
          <Trash2 size={15} />
        </button>

        {onBackToCanvas && (
          <>
            <div className="toolbar-divider" />
            <button
              type="button"
              className="toolbar-btn"
              onClick={onBackToCanvas}
              title="Back to Flowchart Canvas"
              aria-label="Back to Canvas"
            >
              <ArrowLeft size={15} />
            </button>
          </>
        )}
      </div>

      {/* Cascade Regeneration Banner */}
      {cascadeProgress.active && (
        <div className="nc-cascade-banner">
          <span>
            Regenerating subtree ({cascadeProgress.completed + 1}/{cascadeProgress.total}):{' '}
            <strong>{cascadeProgress.currentLabel}</strong>
          </span>
          <button type="button" className="nc-mini-btn nc-mini-btn--stop" onClick={stopCascade}>
            <Square size={10} />
            <span>Stop Cascade</span>
          </button>
        </div>
      )}

      {/* Non-blocking Toast */}
      {toast && (
        <div className={`nc-toast nc-toast--${toast.kind}`}>
          <AlertCircle size={14} />
          <span>{toast.message}</span>
        </div>
      )}

      {/* Main Split Canvas + Optional Right Thread Drawer */}
      <div className="nc-stage">
        <div
          className="nc-canvas-wrap"
          onContextMenu={(e) => {
            if (e.ctrlKey) {
              e.preventDefault();
              const pos = reactFlowInstance.screenToFlowPosition({
                x: e.clientX,
                y: e.clientY,
              });
              addFreshRootNode(pos);
            }
          }}
        >
          <ReactFlow
            nodes={renderedNodes}
            edges={renderedEdges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onConnectEnd={onConnectEnd}
            onNodeClick={(_, node) => setSelectedNodeId(node.id)}
            onPaneClick={() => setSelectedNodeId(null)}
            nodeTypes={nodeTypes}
            fitView
            fitViewOptions={{ padding: 0.35, minZoom: 0.2, maxZoom: 1 }}
            defaultEdgeOptions={{
              style: { stroke: 'rgba(80,160,255,0.65)', strokeWidth: 2 },
              type: 'default',
              pathOptions: { curvature: 0.45 },
            }}
            deleteKeyCode={['Delete']}
            minZoom={0.15}
            maxZoom={3}
            panOnDrag={[1, 2]}
            selectionOnDrag={true}
            nodeDragThreshold={2}
          >
            <Background variant="dots" gap={20} size={1} color="rgba(255,255,255,0.26)" />
            <Controls
              showInteractive={false}
              style={{
                background: 'rgba(0,0,0,0.85)',
                border: '1px solid rgba(255,255,255,0.18)',
              }}
            />
            {showMiniMap && (
              <MiniMap
                nodeColor="#7cc0ff"
                maskColor="rgba(0,0,0,0.6)"
                style={{
                  background: 'rgba(8,8,10,0.9)',
                  border: '1px solid rgba(255,255,255,0.18)',
                }}
              />
            )}
          </ReactFlow>

          {nodes.length === 0 && (
            <div className="empty-canvas-overlay">
              <div className="empty-canvas-card">
                <span className="empty-canvas-label">TREE CHAT</span>
                <p className="empty-canvas-text">
                  Create a fresh root chat node, prompt OpenRouter, and branch from any point in the conversation.
                </p>
                <button
                  type="button"
                  className="empty-canvas-btn"
                  onClick={() => addFreshRootNode()}
                >
                  <Plus size={15} />
                  <span>Start Fresh Branch</span>
                </button>
              </div>
            </div>
          )}
        </div>

        <ThreadDrawer
          isOpen={isDrawerOpen}
          selectedNode={selectedNode}
          threadNodes={threadNodes}
          memoryStats={selectedMemoryStats}
          activeModel={activeModelDisplay}
          isStreamingSelected={streamingIds.includes(selectedNodeId)}
          onSelectNode={(id) => {
            setSelectedNodeId(id);
            const target = nodesRef.current.find((n) => n.id === id);
            if (target) {
              reactFlowInstance.setCenter(
                target.position.x + (target.measured?.width ?? NODE_W) / 2,
                target.position.y + (target.measured?.height ?? NODE_H) / 2,
                { zoom: Math.max(reactFlowInstance.getZoom() || 0.85, 0.78), duration: 300 }
              );
            }
          }}
          onSendExtend={(parentId, text) => extendFromNode(parentId, text, true)}
          onClose={() => setIsDrawerOpen(false)}
        />
      </div>

      {/* Modals */}
      <ApiKeyModal
        isOpen={showKeyModal}
        currentKey={keyState.apiKey}
        storageMode={keyState.storageMode}
        reasonMessage={keyModalReason}
        onSave={handleSaveApiKey}
        onClear={handleClearApiKey}
        onClose={() => {
          pendingKeyResumeRef.current = null;
          setShowKeyModal(false);
        }}
      />

      <AncestorEditModal
        pendingEdit={pendingAncestorEdit}
        onRegenerateBelow={handleCascadeRegenerateEdit}
        onDeleteBelow={handleDeleteBelowEdit}
        onMarkStaleOnly={handleMarkStaleOnlyEdit}
        onCancel={() => setPendingAncestorEdit(null)}
      />

      {showClearConfirm && (
        <ConfirmDialog
          title="Clear Chat Tree"
          message="Remove all chat nodes and branches from Node Chat? Your session API key remains intact."
          onConfirm={() => {
            stopCascade();
            commitNodes([]);
            commitEdges([]);
            setSelectedNodeId(null);
            setShowClearConfirm(false);
          }}
          onCancel={() => setShowClearConfirm(false)}
          confirmText="Yes, Clear Tree"
          cancelText="Cancel"
        />
      )}
    </div>
  );
}

export default function NodeChatWorkspace({ isActive = true, onBackToCanvas }) {
  return (
    <ReactFlowProvider>
      <NodeChatWorkspaceInner isActive={isActive} onBackToCanvas={onBackToCanvas} />
    </ReactFlowProvider>
  );
}
