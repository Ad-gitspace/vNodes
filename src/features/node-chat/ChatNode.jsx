import { memo, useState, useRef, useEffect } from 'react';
import { Handle, Position, NodeResizer, useNodeId } from '@xyflow/react';
import {
  Send,
  Square,
  GitBranchPlus,
  GitFork,
  RefreshCw,
  Copy,
  Check,
  PanelRightOpen,
  Minus,
  X,
  ChevronDown,
  ChevronRight,
  Pencil,
  Sparkles,
  AlertCircle,
  GitMerge,
} from 'lucide-react';

function shortModelName(modelId) {
  if (!modelId) return 'model';
  const parts = modelId.split('/');
  return parts[parts.length - 1];
}

/**
 * ChatNode - Self-contained conversational turn card for the Node Chat DAG.
 * Shows Ask, collapsible Reasoning, streamed Response, memory footprint, and branching controls.
 */
function ChatNode({ data, selected }) {
  const nodeId = useNodeId();
  const isMinimized = !!data.isLocallyMinimized;

  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(data.windowLabel || 'Turn');
  const [isEditingPrompt, setIsEditingPrompt] = useState(!data.response && data.status !== 'streaming');
  const [promptDraft, setPromptDraft] = useState(data.prompt || '');
  const [showReasoning, setShowReasoning] = useState(false);
  const [copied, setCopied] = useState(false);

  const titleInputRef = useRef(null);
  const promptRef = useRef(null);
  const responseScrollRef = useRef(null);

  const status = data.status || 'idle';
  const isStreaming = status === 'streaming';
  const hasResponse = Boolean(data.response && data.response.trim().length > 0);
  const hasReasoning = Boolean(data.reasoning && data.reasoning.trim().length > 0);
  const reasoningTokens = data.usage?.reasoningTokens || 0;
  const totalTokens = data.usage?.totalTokens || 0;
  const callbacks = data._actions || {};

  // Sync draft when prompt changes externally (undo/redo, script apply, drawer send)
  useEffect(() => {
    setPromptDraft(data.prompt || '');
  }, [data.prompt]);

  useEffect(() => {
    if (!hasResponse && !isStreaming && status !== 'error') {
      setIsEditingPrompt(true);
    } else if (isStreaming) {
      setIsEditingPrompt(false);
    }
  }, [hasResponse, isStreaming, status]);

  // Auto-focus new empty nodes created via + Extend or + Sibling
  useEffect(() => {
    if (data._autoFocus && promptRef.current && !isMinimized) {
      promptRef.current.focus();
      callbacks.clearAutoFocus?.(nodeId);
    }
  }, [data._autoFocus, isMinimized, nodeId, callbacks]);

  // Auto-scroll response area smoothly during streaming
  useEffect(() => {
    if (isStreaming && responseScrollRef.current) {
      responseScrollRef.current.scrollTop = responseScrollRef.current.scrollHeight;
    }
  }, [data.response, isStreaming]);

  // Native wheel isolation so scrolling inside prompt/response never zooms React Flow
  useEffect(() => {
    const els = [promptRef.current, responseScrollRef.current].filter(Boolean);
    const stopWheel = (e) => e.stopPropagation();
    els.forEach((el) => el.addEventListener('wheel', stopWheel, { passive: true }));
    return () => {
      els.forEach((el) => el.removeEventListener('wheel', stopWheel));
    };
  }, [isEditingPrompt, isMinimized, hasResponse, showReasoning]);

  useEffect(() => {
    if (isEditingTitle && titleInputRef.current) {
      titleInputRef.current.focus();
      titleInputRef.current.select();
    }
  }, [isEditingTitle]);

  const commitTitle = () => {
    setIsEditingTitle(false);
    const clean = titleDraft.trim() || 'Turn';
    setTitleDraft(clean);
    callbacks.onRename?.(nodeId, clean);
  };

  const handleSubmitPrompt = () => {
    const trimmed = promptDraft.trim();
    if (!trimmed || isStreaming) return;
    setIsEditingPrompt(false);
    callbacks.onSubmitPrompt?.(nodeId, trimmed);
  };

  const handleCopy = (e) => {
    e.stopPropagation();
    if (!data.response) return;
    navigator.clipboard?.writeText(data.response);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  const ancestorCount = data._memoryStats?.totalAncestors ?? 0;
  const estTokens = data._memoryStats?.estimatedTokens ?? 0;
  const isMerged = Boolean(data._memoryStats?.isMerged);
  const isHighlighted = Boolean(data.isGlowing);
  const isDimmed = Boolean(data.isDimmed);

  const memoryLabel =
    ancestorCount === 0
      ? 'Fresh'
      : isMerged
        ? `Merged ${ancestorCount} (${estTokens}t)`
        : `${ancestorCount} anc (${estTokens}t)`;

  return (
    <>
      <NodeResizer
        minWidth={300}
        minHeight={isMinimized ? 36 : 210}
        isVisible={selected && !isMinimized}
        lineClassName="nc-resizer-line"
        handleClassName="nc-resizer-handle"
      />

      {!data.isRoot && (
        <Handle type="target" position={Position.Top} className="node-handle" />
      )}

      <div
        className={[
          'nc-node',
          isHighlighted ? 'nc-node--active-path' : '',
          isDimmed ? 'nc-node--dimmed' : '',
          isStreaming ? 'nc-node--streaming' : '',
          data.isStale ? 'nc-node--stale' : '',
          isMinimized ? 'nc-node--minimized' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        {/* Header Bar */}
        <div className="nc-node-header custom-drag-handle">
          <div className="nc-node-title-area">
            <span className={`nc-status-dot nc-status-dot--${data.isStale ? 'stale' : status}`} />
            {isEditingTitle ? (
              <input
                ref={titleInputRef}
                className="nc-node-title-input nodrag"
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={commitTitle}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitTitle();
                  if (e.key === 'Escape') {
                    setIsEditingTitle(false);
                    setTitleDraft(data.windowLabel || 'Turn');
                  }
                }}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
              />
            ) : (
              <span
                className="nc-node-title"
                title="Double-click to rename"
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  setTitleDraft(data.windowLabel || 'Turn');
                  setIsEditingTitle(true);
                }}
              >
                {data.windowLabel || 'Turn'}
              </span>
            )}
          </div>

          <div className="nc-node-badges nodrag">
            <span
              className={`nc-mem-pill ${isMerged ? 'nc-mem-pill--merged' : ''}`}
              title={
                ancestorCount === 0
                  ? 'Fresh start — no upstream memory'
                  : `Inherits ${ancestorCount} upstream node(s)`
              }
            >
              {isMerged && <GitMerge size={10} />}
              {memoryLabel}
            </span>
            <span className="nc-model-pill" title={data.model || 'Workspace default model'}>
              {shortModelName(data.model)}
            </span>
            <div className="nc-window-controls">
              <button
                type="button"
                className="nc-win-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  callbacks.onToggleMinimize?.(nodeId);
                }}
                title={isMinimized ? 'Expand node' : 'Minimize node and subtree'}
                aria-label="Minimize node"
              >
                <Minus size={11} />
              </button>
              <button
                type="button"
                className="nc-win-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  const originRect = e.currentTarget.getBoundingClientRect();
                  callbacks.onOpenThread?.(nodeId, originRect);
                }}
                title="Inspect full branch thread"
                aria-label="Inspect thread"
              >
                <PanelRightOpen size={11} />
              </button>
              <button
                type="button"
                className="nc-win-btn nc-win-btn--close"
                onClick={(e) => {
                  e.stopPropagation();
                  callbacks.onDelete?.(nodeId);
                }}
                title="Delete node"
                aria-label="Delete node"
              >
                <X size={11} />
              </button>
            </div>
          </div>
        </div>

        {/* Body */}
        {!isMinimized && (
          <div className="nc-node-body">
            {/* Ask Section */}
            <div className="nc-ask-box">
              <div className="nc-section-head">
                <span className="nc-section-label">ASK</span>
                {!isEditingPrompt && !isStreaming && (
                  <button
                    type="button"
                    className="nc-inline-link nodrag"
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsEditingPrompt(true);
                      setTimeout(() => promptRef.current?.focus(), 10);
                    }}
                    title="Edit prompt"
                  >
                    <Pencil size={10} />
                    <span>Edit</span>
                  </button>
                )}
              </div>

              {isEditingPrompt ? (
                <div className="nc-ask-editor nodrag">
                  <textarea
                    ref={promptRef}
                    className="nc-ask-textarea nodrag nowheel"
                    value={promptDraft}
                    placeholder="Ask or extend from this point... (Ctrl+Enter to send)"
                    rows={2}
                    onFocus={() => callbacks.onFocus?.(nodeId)}
                    onChange={(e) => {
                      setPromptDraft(e.target.value);
                      callbacks.onDraftChange?.(nodeId, e.target.value);
                    }}
                    onKeyDown={(e) => {
                      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                        e.preventDefault();
                        handleSubmitPrompt();
                      }
                    }}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                    onContextMenu={(e) => e.preventDefault()}
                  />
                  <div className="nc-ask-editor-bar">
                    <span className="nc-key-hint">Ctrl+Enter</span>
                    <div className="nc-ask-editor-btns">
                      {hasResponse && (
                        <button
                          type="button"
                          className="nc-mini-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPromptDraft(data.prompt || '');
                            setIsEditingPrompt(false);
                          }}
                        >
                          Cancel
                        </button>
                      )}
                      <button
                        type="button"
                        className="nc-mini-btn nc-mini-btn--send"
                        disabled={!promptDraft.trim() || isStreaming}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleSubmitPrompt();
                        }}
                      >
                        <Send size={11} />
                        <span>{hasResponse ? 'Apply' : 'Send'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="nc-ask-readonly nowheel">{data.prompt || '(Empty prompt)'}</div>
              )}
            </div>

            {/* Reasoning Pill (if available) */}
            {(hasReasoning || reasoningTokens > 0) && (
              <div className="nc-reasoning-wrap nodrag">
                <button
                  type="button"
                  className="nc-reasoning-toggle"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowReasoning((v) => !v);
                  }}
                >
                  {showReasoning ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  <Sparkles size={11} />
                  <span>
                    Reasoning{reasoningTokens > 0 ? ` · ${reasoningTokens} tok` : ''}
                  </span>
                </button>
                {showReasoning && hasReasoning && (
                  <div className="nc-reasoning-content nowheel">{data.reasoning}</div>
                )}
              </div>
            )}

            {/* Stale Warning Strip */}
            {data.isStale && !isStreaming && (
              <div className="nc-stale-banner">
                <span>Upstream ancestor updated — response may be out of sync.</span>
                <button
                  type="button"
                  className="nc-inline-link"
                  onClick={(e) => {
                    e.stopPropagation();
                    callbacks.onRegenerate?.(nodeId);
                  }}
                >
                  Refresh
                </button>
              </div>
            )}

            {/* Response Area */}
            <div ref={responseScrollRef} className="nc-response-box nodrag nowheel">
              {status === 'error' && (
                <div className="nc-error-banner">
                  <AlertCircle size={13} />
                  <span>{data.error || 'Request failed.'}</span>
                </div>
              )}

              {hasResponse ? (
                <div className="nc-response-text">
                  {data.response}
                  {isStreaming && <span className="nc-stream-cursor" />}
                </div>
              ) : isStreaming ? (
                <div className="nc-response-placeholder">
                  Streaming response<span className="nc-stream-cursor" />
                </div>
              ) : (
                <div className="nc-response-placeholder">
                  {ancestorCount === 0
                    ? 'Fresh branch ready. Write a prompt above and press Send.'
                    : `Connected to ${ancestorCount} upstream ${ancestorCount === 1 ? 'node' : 'nodes'}.`}
                </div>
              )}
            </div>

            {/* Action Rail */}
            <div className="nc-node-footer nodrag">
              <div className="nc-footer-left">
                <button
                  type="button"
                  className="nc-rail-btn nc-rail-btn--primary"
                  onClick={(e) => {
                    e.stopPropagation();
                    callbacks.onExtend?.(nodeId);
                  }}
                  title="Extend a new branch from this node"
                >
                  <GitBranchPlus size={12} />
                  <span>Extend</span>
                </button>

                {!data.isRoot && ancestorCount > 0 && (
                  <button
                    type="button"
                    className="nc-rail-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      callbacks.onCompareSibling?.(nodeId);
                    }}
                    title="Create a sibling branch from the same parent"
                  >
                    <GitFork size={12} />
                    <span>Sibling</span>
                  </button>
                )}
              </div>

              <div className="nc-footer-right">
                {totalTokens > 0 && (
                  <span className="nc-token-stat" title="Total API tokens reported">
                    {totalTokens} tok
                  </span>
                )}

                {isStreaming ? (
                  <button
                    type="button"
                    className="nc-rail-btn nc-rail-btn--stop"
                    onClick={(e) => {
                      e.stopPropagation();
                      callbacks.onStop?.(nodeId);
                    }}
                    title="Stop generation"
                  >
                    <Square size={10} />
                    <span>Stop</span>
                  </button>
                ) : (
                  Boolean(data.prompt?.trim()) && (
                    <button
                      type="button"
                      className="nc-rail-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        callbacks.onRegenerate?.(nodeId);
                      }}
                      title="Regenerate with current ancestor memory"
                    >
                      <RefreshCw size={11} />
                    </button>
                  )
                )}

                {hasResponse && (
                  <button
                    type="button"
                    className="nc-rail-btn"
                    onClick={handleCopy}
                    title="Copy response"
                  >
                    {copied ? <Check size={11} /> : <Copy size={11} />}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {!data.isFinal && (
        <Handle type="source" position={Position.Bottom} className="node-handle" />
      )}
    </>
  );
}

export default memo(ChatNode);
