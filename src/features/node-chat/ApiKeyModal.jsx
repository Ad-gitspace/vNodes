import { useState, useEffect, useRef } from 'react';
import { KeyRound, Eye, EyeOff, Trash2, X, ShieldCheck } from 'lucide-react';
import { maskApiKey } from '../../services/apiKeyStore';

/**
 * Session-first OpenRouter API key modal.
 * Defaults to sessionStorage (current browser session only) with an optional
 * localStorage opt-in for convenience across reloads.
 */
export default function ApiKeyModal({
  isOpen,
  currentKey,
  storageMode,
  reasonMessage,
  onSave,
  onClear,
  onClose,
}) {
  const [draftKey, setDraftKey] = useState(currentKey || '');
  const [rememberInBrowser, setRememberInBrowser] = useState(storageMode === 'local');
  const [showKey, setShowKey] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef(null);

  useEffect(() => {
    if (isOpen) {
      setDraftKey(currentKey || '');
      setRememberInBrowser(storageMode === 'local');
      setError('');
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [isOpen, currentKey, storageMode]);

  if (!isOpen) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    const trimmed = draftKey.trim();
    if (!trimmed) {
      setError('Enter your OpenRouter API key to run generations.');
      return;
    }
    onSave(trimmed, { rememberInBrowser });
  };

  return (
    <div className="nc-modal-overlay" onClick={onClose}>
      <div className="nc-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="nc-modal-header">
          <div className="nc-modal-title-wrap">
            <KeyRound size={16} className="nc-accent-icon" />
            <h3>OpenRouter Session Key</h3>
          </div>
          <button
            type="button"
            className="nc-icon-btn"
            onClick={onClose}
            aria-label="Close API key dialog"
          >
            <X size={15} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="nc-modal-body">
          <p className="nc-modal-desc">
            {reasonMessage ||
              'Enter your OpenRouter API key for this session. Requests stream directly from your browser to OpenRouter.'}
          </p>

          {currentKey && (
            <div className="nc-key-status-bar">
              <ShieldCheck size={14} />
              <span>
                Active ({storageMode === 'local' ? 'Saved in browser' : 'Current session only'}):{' '}
                <code>{maskApiKey(currentKey)}</code>
              </span>
            </div>
          )}

          <label className="nc-field-label" htmlFor="openrouter-key-input">
            API Key
          </label>
          <div className="nc-input-row">
            <input
              id="openrouter-key-input"
              ref={inputRef}
              type={showKey ? 'text' : 'password'}
              className="nc-text-input"
              value={draftKey}
              onChange={(e) => {
                setDraftKey(e.target.value);
                setError('');
              }}
              placeholder="sk-or-v1-..."
              autoComplete="off"
              spellCheck={false}
            />
            <button
              type="button"
              className="nc-icon-btn nc-input-toggle"
              onClick={() => setShowKey((v) => !v)}
              title={showKey ? 'Hide key' : 'Reveal key'}
              aria-label={showKey ? 'Hide key' : 'Reveal key'}
            >
              {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          </div>

          {error && <p className="nc-form-error">{error}</p>}

          <label className="nc-checkbox-row">
            <input
              type="checkbox"
              checked={rememberInBrowser}
              onChange={(e) => setRememberInBrowser(e.target.checked)}
            />
            <span>
              Remember key in this browser (<code>localStorage</code>). Leave unchecked for session-only storage.
            </span>
          </label>

          <p className="nc-modal-footnote">
            Keys are never included in JSON exports or sent anywhere except <code>openrouter.ai</code>.
          </p>

          <div className="nc-modal-actions">
            {currentKey ? (
              <button
                type="button"
                className="nc-btn nc-btn-danger-ghost"
                onClick={onClear}
              >
                <Trash2 size={13} />
                <span>Clear Key</span>
              </button>
            ) : (
              <span />
            )}
            <div className="nc-modal-actions-right">
              <button type="button" className="nc-btn nc-btn-ghost" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="nc-btn nc-btn-primary">
                Save for {rememberInBrowser ? 'Browser' : 'Session'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
