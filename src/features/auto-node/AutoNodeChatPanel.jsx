import { useState, useRef, useEffect } from 'react';
import {
  Sparkles,
  Send,
  Square,
  KeyRound,
  Trash2,
  PanelRightClose,
  ChevronDown,
  ChevronRight,
  CheckCircle2,
  AlertCircle,
  TerminalSquare,
  Eye,
  Zap,
} from 'lucide-react';
import { OPENROUTER_PRESET_MODELS } from '../../services/openrouterClient';
import { maskApiKey } from '../../services/apiKeyStore';

const STARTER_PROMPTS = [
  'Who are you?',
  'Build a 4-node branching flowchart for user onboarding and auto-arrange it',
  'Add a blue Summary node and connect the existing leaf nodes into it',
];

function ActionLog({ actions = [], defaultExpanded = false }) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  if (!Array.isArray(actions) || actions.length === 0) return null;

  const appliedCount = actions.filter((a) => a.ok && a.mutated).length;
  const failedCount = actions.filter((a) => !a.ok).length;
  const readCount = actions.length - appliedCount - failedCount;

  const labelParts = [];
  if (appliedCount > 0) labelParts.push(`${appliedCount} applied`);
  if (readCount > 0) labelParts.push(`${readCount} read`);
  if (failedCount > 0) labelParts.push(`${failedCount} rejected`);

  return (
    <div className="an-action-log">
      <button
        type="button"
        className="an-action-log-toggle"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
      >
        <TerminalSquare size={12} />
        <span>Actions: {labelParts.join(', ')}</span>
        {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
      </button>

      {expanded && (
        <ul className="an-action-list">
          {actions.map((act) => (
            <li
              key={act.id || `${act.tool}-${act.summary}`}
              className={`an-action-item ${act.ok ? (act.mutated ? 'is-mutated' : 'is-read') : 'is-error'}`}
            >
              {act.ok ? (
                act.mutated ? <CheckCircle2 size={12} /> : <Eye size={12} />
              ) : (
                <AlertCircle size={12} />
              )}
              <span>{act.summary}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ReasoningBlock({ reasoning }) {
  const [open, setOpen] = useState(false);
  if (!reasoning || !reasoning.trim()) return null;

  return (
    <div className="an-reasoning">
      <button
        type="button"
        className="nc-reasoning-toggle"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        <span>Reasoning</span>
      </button>
      {open && <div className="nc-reasoning-content nowheel">{reasoning}</div>}
    </div>
  );
}

export default function AutoNodeChatPanel({
  messages = [],
  isRunning = false,
  progress = null,
  model,
  onModelChange,
  reasoningEffort = 'low',
  onToggleReasoningEffort,
  keyState,
  onOpenKeyModal,
  onSendMessage,
  onStop,
  onClearChat,
  onCollapse,
  nodeCount = 0,
  edgeCount = 0,
  isFallbackModel = false,
}) {
  const [draft, setDraft] = useState('');
  const [showCustomModel, setShowCustomModel] = useState(false);
  const [customModelInput, setCustomModelInput] = useState('');
  const scrollRef = useRef(null);
  const textareaRef = useRef(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length, progress?.partialReply, progress?.actions?.length, isRunning]);

  const handleSubmit = (rawText) => {
    const text = String(rawText ?? draft).trim();
    if (!text || isRunning) return;
    setDraft('');
    onSendMessage(text);
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const isPreset = OPENROUTER_PRESET_MODELS.some((m) => m.id === model);

  return (
    <aside className="an-sidebar" aria-label="v-Ai graph assistant">
      <header className="an-sidebar-header">
        <div className="an-brand">
          <span className="an-brand-mark" aria-hidden="true">
            <Sparkles size={14} />
          </span>
          <div className="an-brand-copy">
            <div className="an-brand-title-row">
              <h2>v-Ai</h2>
              <span className="an-graph-stat">
                {nodeCount}n / {edgeCount}e
              </span>
              {isFallbackModel && (
                <span
                  className="an-mode-pill"
                  title="Using structured command-block fallback for this model"
                >
                  cmd
                </span>
              )}
            </div>
            <p className="an-brand-sub">Graph assistant</p>
          </div>
        </div>

        <div className="an-header-actions">
          <button
            type="button"
            className="nc-icon-btn"
            onClick={onClearChat}
            disabled={isRunning || messages.length === 0}
            title="Clear v-Ai chat memory"
            aria-label="Clear chat memory"
          >
            <Trash2 size={14} />
          </button>
          <button
            type="button"
            className="nc-icon-btn"
            onClick={onCollapse}
            title="Hide v-Ai panel"
            aria-label="Hide v-Ai panel"
          >
            <PanelRightClose size={15} />
          </button>
        </div>
      </header>

      <div className="an-config-bar">
        <div className="an-model-wrap">
          {showCustomModel ? (
            <form
              className="an-custom-model-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (customModelInput.trim()) {
                  onModelChange(customModelInput.trim());
                }
                setShowCustomModel(false);
              }}
            >
              <input
                className="an-model-input"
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
              className="an-model-select"
              value={model}
              onChange={(e) => {
                if (e.target.value === '__custom__') {
                  setCustomModelInput(model);
                  setShowCustomModel(true);
                } else {
                  onModelChange(e.target.value);
                }
              }}
              aria-label="Select model for v-Ai"
            >
              {OPENROUTER_PRESET_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
              {!isPreset && <option value={model}>{model}</option>}
              <option value="__custom__">Custom model ID...</option>
            </select>
          )}
        </div>

        <button
          type="button"
          className={`an-key-btn ${reasoningEffort === 'low' ? 'active' : ''}`}
          onClick={onToggleReasoningEffort}
          title={
            reasoningEffort === 'low'
              ? 'Fast mode (low reasoning tokens). Click for Smart mode.'
              : 'Smart mode (default reasoning). Click for Fast mode.'
          }
          aria-label="Toggle reasoning speed"
        >
          <Zap size={12} />
          <span>{reasoningEffort === 'low' ? 'Fast' : 'Smart'}</span>
        </button>

        <button
          type="button"
          className={`an-key-btn ${keyState?.apiKey ? 'ok' : 'missing'}`}
          onClick={onOpenKeyModal}
          title={
            keyState?.apiKey
              ? `Active key: ${maskApiKey(keyState.apiKey)}`
              : 'Set your OpenRouter session key'
          }
        >
          <span className={`nc-key-dot ${keyState?.apiKey ? 'on' : 'off'}`} />
          <KeyRound size={12} />
          <span>{keyState?.apiKey ? 'Key' : 'Set Key'}</span>
        </button>
      </div>

      <div className="an-messages nowheel" ref={scrollRef}>
        {messages.length === 0 && !isRunning && (
          <div className="an-empty">
            <p className="an-empty-title">Ask v-Ai to shape your canvas</p>
            <p className="an-empty-desc">
              Creates nodes, splits edges, updates styles, connects branches, and
              auto-arranges layouts using compact delta commands. One Ctrl+Z
              reverts an entire AI turn.
            </p>
            <div className="an-starters">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className="an-starter-btn"
                  onClick={() => handleSubmit(prompt)}
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((msg) => {
          const isUser = msg.role === 'user';
          return (
            <div
              key={msg.id}
              className={`an-msg ${isUser ? 'an-msg--user' : 'an-msg--assistant'} ${
                msg.error ? 'an-msg--error' : ''
              }`}
            >
              <div className="an-msg-meta">
                <span>{isUser ? 'You' : 'v-Ai'}</span>
                {msg.aborted && <span className="an-msg-tag">Stopped</span>}
                {msg.usedFallback && <span className="an-msg-tag">Fallback</span>}
              </div>

              {!isUser && <ReasoningBlock reasoning={msg.reasoning} />}
              {!isUser && <ActionLog actions={msg.actions} />}

              {msg.error && (
                <div className="nc-error-banner">
                  <AlertCircle size={13} />
                  <span>{msg.error}</span>
                </div>
              )}

              {msg.content && <div className="an-msg-body">{msg.content}</div>}
            </div>
          );
        })}

        {isRunning && (() => {
          const actionCount = Array.isArray(progress?.actions) ? progress.actions.length : 0;
          const hasToolActivity =
            progress?.phase === 'executing' || progress?.phase === 'calling' || actionCount > 0;
          const liveBadge =
            progress?.phase === 'executing'
              ? `Applying step ${progress.step}`
              : hasToolActivity
                ? `Step ${progress?.step || 1}`
                : 'Thinking...';

          return (
            <div className="an-msg an-msg--assistant an-msg--live">
              <div className="an-msg-meta">
                <span>v-Ai</span>
                <span className="an-msg-tag">{liveBadge}</span>
              </div>

              <ReasoningBlock reasoning={progress?.partialReasoning} />
              <ActionLog actions={progress?.actions} defaultExpanded />

              <div className="an-msg-body">
                {progress?.partialReply || 'Working on your graph...'}
                <span className="nc-stream-cursor" aria-hidden="true" />
              </div>
            </div>
          );
        })()}
      </div>

      <div className="an-chat-composer">
        <textarea
          ref={textareaRef}
          className="an-composer-input nowheel"
          rows={2}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          onMouseDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
          placeholder="Tell v-Ai what to build or change..."
          disabled={isRunning}
        />
        <div className="an-composer-bar">
          <span className="nc-key-hint">
            {isRunning ? 'Esc or Stop to cancel' : 'Enter to send, Shift+Enter newline'}
          </span>
          {isRunning ? (
            <button
              type="button"
              className="nc-btn nc-btn--sm nc-btn-danger-ghost"
              onClick={onStop}
            >
              <Square size={11} />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="button"
              className="nc-btn nc-btn--sm nc-btn-primary"
              onClick={() => handleSubmit()}
              disabled={!draft.trim()}
            >
              <Send size={12} />
              <span>Send</span>
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
