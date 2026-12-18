import { AlertTriangle, RefreshCw, Trash2, FileEdit, X } from 'lucide-react';

/**
 * Confirmation choice dialog shown when editing a node that already has downstream branches.
 * Lets the user choose between token-consuming cascade regeneration, pruning downstream nodes,
 * or saving edits without touching downstream nodes (marking them stale).
 */
export default function AncestorEditModal({
  pendingEdit,
  onRegenerateBelow,
  onDeleteBelow,
  onMarkStaleOnly,
  onCancel,
}) {
  if (!pendingEdit) return null;

  const { nodeLabel, downstreamCount } = pendingEdit;

  return (
    <div className="nc-modal-overlay" onClick={onCancel}>
      <div className="nc-modal-card nc-modal-card--narrow" onClick={(e) => e.stopPropagation()}>
        <div className="nc-modal-header">
          <div className="nc-modal-title-wrap">
            <AlertTriangle size={16} className="nc-warn-icon" />
            <h3>Ancestor Node Edited</h3>
          </div>
          <button
            type="button"
            className="nc-icon-btn"
            onClick={onCancel}
            aria-label="Cancel ancestor edit"
          >
            <X size={15} />
          </button>
        </div>

        <div className="nc-modal-body">
          <p className="nc-modal-desc">
            <strong>{nodeLabel || 'This node'}</strong> has{' '}
            <strong>
              {downstreamCount} downstream {downstreamCount === 1 ? 'node' : 'nodes'}
            </strong>{' '}
            depending on its memory. Choose how to handle the branches below:
          </p>

          <div className="nc-choice-stack">
            <button
              type="button"
              className="nc-choice-btn nc-choice-btn--primary"
              onClick={onRegenerateBelow}
            >
              <RefreshCw size={15} />
              <div className="nc-choice-copy">
                <span className="nc-choice-title">
                  Save &amp; Regenerate Below ({downstreamCount} {downstreamCount === 1 ? 'node' : 'nodes'})
                </span>
                <span className="nc-choice-sub">
                  Re-runs this node and cascades updates down the subtree in order. Consumes API tokens.
                </span>
              </div>
            </button>

            <button
              type="button"
              className="nc-choice-btn nc-choice-btn--danger"
              onClick={onDeleteBelow}
            >
              <Trash2 size={15} />
              <div className="nc-choice-copy">
                <span className="nc-choice-title">
                  Save &amp; Delete Below ({downstreamCount} {downstreamCount === 1 ? 'node' : 'nodes'})
                </span>
                <span className="nc-choice-sub">
                  Removes all dependent branches below and regenerates only this node cleanly.
                </span>
              </div>
            </button>

            <button
              type="button"
              className="nc-choice-btn"
              onClick={onMarkStaleOnly}
            >
              <FileEdit size={15} />
              <div className="nc-choice-copy">
                <span className="nc-choice-title">Save Text Only (Mark Downstream Stale)</span>
                <span className="nc-choice-sub">
                  Updates the prompt without calling the API or deleting children.
                </span>
              </div>
            </button>
          </div>

          <div className="nc-modal-actions">
            <span />
            <button type="button" className="nc-btn nc-btn-ghost" onClick={onCancel}>
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
