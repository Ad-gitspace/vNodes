import { useState, useRef, useEffect } from 'react';
import {
  X,
  Send,
  GitBranchPlus,
  Sparkles,
  ChevronDown,
  ChevronRight,
  GitMerge,
  AlertTriangle,
  Crosshair,
  PanelRight,
} from 'lucide-react';

/**
 * Right-side Branch Thread & Inspector Drawer (Concept A side-panel).
 * Displays the linear causal memory chain leading into the selected node
 * and lets users read long markdown/text comfortably or extend the branch directly.
 */
export default function ThreadDrawer({
  phase = 'closed',
  originRect = null,
  showPillGhost = true,
  selectedNode,
  threadNodes,
  memoryStats,
  activeModel,
  isStreamingSelected,
  onSelectNode,
  onSendExtend,
  onClose,
}) {
  const [followUp, setFollowUp] = useState('');
  const [expandedReasoning, setExpandedReasoning] = useState({});
  const scrollRef = useRef(null);
  const inputRef = useRef(null);

  const isVisible = phase !== 'closed';
  const isOpen = phase === 'open';
  const isCollapsedFrame = phase === 'opening' || phase === 'closing';

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const stopWheel = (e) => e.stopPropagation();
    el.addEventListener('wheel', stopWheel, { passive: true });
    return () => el.removeEventListener('wheel', stopWheel);
  }, [isVisible]);

  useEffect(() => {
    if (isVisible && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [isVisible, selectedNode?.id, threadNodes.length, selectedNode?.data?.response]);

  useEffect(() => {
    if (!isOpen && phase !== 'opening') return;
    const handleEsc = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose?.();
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isOpen, phase, onClose]);

  if (!isVisible) return null;

  let morphStyle;
  if (isCollapsedFrame && originRect && typeof window !== 'undefined') {
    const right = Math.max(0, window.innerWidth - (originRect.left + originRect.width));
    morphStyle = {
      top: `${originRect.top}px`,
      right: `${right}px`,
      width: `${originRect.width}px`,
      height: `${originRect.height}px`,
      borderRadius: '9px',
      backgroundColor: 'var(--vnodes-surface)',
      borderTopWidth: '1px',
      borderRightWidth: '1px',
      borderBottomWidth: '1px',
      borderLeftWidth: '1px',
      borderColor: 'var(--vnodes-border)',
      boxShadow: 'var(--vnodes-shadow-md)',
    };
  }

  const handleSubmit = (e) => {
    e?.preventDefault();
    const trimmed = followUp.trim();
    if (!trimmed || !selectedNode) return;
    setFollowUp('');
    onSendExtend(selectedNode.id, trimmed);
  };

  const toggleReasoning = (id) => {
    setExpandedReasoning((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <aside
      className={`nc-drawer nc-drawer--${phase}`}
      style={morphStyle}
      aria-label="Branch Thread and Inspector"
      aria-hidden={!isOpen && phase === 'closing'}
    >
      {showPillGhost && (
        <div className="nc-drawer-pill-ghost" aria-hidden="true">
          <PanelRight size={13} />
          <span>Thread</span>
        </div>
      )}

      <div className="nc-drawer-inner">
        <div className="nc-drawer-header">
        <div className="nc-drawer-title-group">
          <div className="nc-drawer-title-row">
            <span className="nc-drawer-dot" />
            <h3>Branch Thread</h3>
            {memoryStats?.isMerged && (
              <span className="nc-mem-pill nc-mem-pill--merged">
                <GitMerge size={10} />
                Merged
              </span>
            )}
          </div>
          <p className="nc-drawer-breadcrumb">
            {selectedNode
              ? threadNodes.map((n) => n.data?.windowLabel || n.id).join(' -> ')
              : 'Select any node on the canvas to inspect its memory path.'}
          </p>
        </div>

        <button
          type="button"
          className="nc-icon-btn nc-drawer-close-btn"
          onClick={onClose}
          title="Close Branch Thread drawer (Esc)"
          aria-label="Close drawer"
        >
          <X size={15} />
        </button>
      </div>

      {selectedNode && memoryStats && (
        <div className="nc-drawer-stats">
          <span>
            Memory: <strong>{memoryStats.includedAncestors}</strong>/
            {memoryStats.totalAncestors} ancestors
          </span>
          <span>
            Est. <strong>~{memoryStats.estimatedTokens}</strong> tok
          </span>
          {memoryStats.truncated && (
            <span className="nc-drawer-trim-warn" title="Oldest turns trimmed to respect context memory limit">
              <AlertTriangle size={12} />
              {memoryStats.droppedAncestors} trimmed
            </span>
          )}
        </div>
      )}

      <div ref={scrollRef} className="nc-drawer-scroll">
        {!selectedNode ? (
          <div className="nc-drawer-empty">
            Click any chat node to inspect its ancestor memory chain and read full responses.
          </div>
        ) : (
          threadNodes.map((node, index) => {
            const isCurrent = node.id === selectedNode.id;
            const d = node.data || {};
            const hasReasoning = Boolean(d.reasoning && d.reasoning.trim());
            const isOpenReason = Boolean(expandedReasoning[node.id]);

            return (
              <div
                key={node.id}
                className={`nc-thread-turn ${isCurrent ? 'nc-thread-turn--current' : ''}`}
              >
                <div className="nc-thread-turn-head">
                  <button
                    type="button"
                    className="nc-thread-node-link"
                    onClick={() => onSelectNode(node.id)}
                    title="Focus this node on canvas"
                  >
                    <Crosshair size={11} />
                    <span>
                      {index + 1}. {d.windowLabel || node.id}
                    </span>
                  </button>
                  <span className="nc-thread-model">{d.model || activeModel}</span>
                </div>

                {d.prompt && (
                  <div className="nc-thread-ask">
                    <span className="nc-section-label">ASK</span>
                    <div className="nc-thread-ask-text">{d.prompt}</div>
                  </div>
                )}

                {hasReasoning && (
                  <div className="nc-reasoning-wrap">
                    <button
                      type="button"
                      className="nc-reasoning-toggle"
                      onClick={() => toggleReasoning(node.id)}
                    >
                      {isOpenReason ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                      <Sparkles size={11} />
                      <span>
                        Reasoning
                        {d.usage?.reasoningTokens ? ` · ${d.usage.reasoningTokens} tok` : ''}
                      </span>
                    </button>
                    {isOpenReason && <div className="nc-reasoning-content">{d.reasoning}</div>}
                  </div>
                )}

                {d.response ? (
                  <div className="nc-thread-response">
                    {d.response}
                    {d.status === 'streaming' && <span className="nc-stream-cursor" />}
                  </div>
                ) : (
                  <div className="nc-thread-pending">
                    {d.status === 'streaming'
                      ? 'Generating response...'
                      : 'No response generated yet.'}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {selectedNode && (
        <form onSubmit={handleSubmit} className="nc-drawer-composer">
          <div className="nc-drawer-composer-head">
            <GitBranchPlus size={12} />
            <span>
              Extend from <strong>{selectedNode.data?.windowLabel || selectedNode.id}</strong>
            </span>
          </div>
          <textarea
            ref={inputRef}
            className="nc-drawer-textarea"
            rows={3}
            value={followUp}
            onChange={(e) => setFollowUp(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                handleSubmit();
              }
            }}
            placeholder={`Continue a new branch from ${selectedNode.data?.windowLabel || 'this node'}... (Ctrl+Enter)`}
          />
          <div className="nc-drawer-composer-bar">
            <span className="nc-key-hint">
              {isStreamingSelected ? 'Parent still streaming...' : 'Ctrl+Enter to branch & send'}
            </span>
            <button
              type="submit"
              className="nc-btn nc-btn-primary nc-btn--sm"
              disabled={!followUp.trim()}
            >
              <Send size={12} />
              <span>Branch &amp; Send</span>
            </button>
          </div>
        </form>
      )}
      </div>
    </aside>
  );
}
