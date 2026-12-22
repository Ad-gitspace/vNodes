/**
 * Shared React Flow defaults and keyboard/selection helpers used by both
 * Canvas (src/App.jsx) and Node Chat (src/features/node-chat/NodeChatWorkspace.jsx).
 * Zero React or @xyflow/react runtime imports so pure helpers stay unit-testable.
 */

const EDITABLE_CONTAINER_SELECTOR = [
  '[contenteditable="true"]',
  '.script-panel',
  '.max-modal-container',
  '.confirm-dialog',
  '.nc-modal-card',
  '.nc-memory-popover',
  '.nc-drawer-composer',
  '.style-popover',
  '.product-switcher-menu',
  '.an-sidebar',
  '.an-chat-composer',
].join(', ');

/**
 * Shared trackpad-first navigation, selection, and attribution props for <ReactFlow>.
 * panOnScrollMode: 'free' matches PanOnScrollMode.Free in @xyflow/react.
 */
export const SHARED_REACT_FLOW_PROPS = {
  // Verify React Flow attribution/license compliance before public deployment.
  proOptions: { hideAttribution: true },
  panOnScroll: true,
  panOnScrollMode: 'free',
  zoomOnScroll: false,
  zoomOnPinch: true,
  zoomActivationKeyCode: ['Control', 'Meta'],
  deleteKeyCode: ['Delete'],
  selectionOnDrag: true,
  panOnDrag: [1, 2],
};

/**
 * Returns true when keyboard shortcuts should yield to native text editing
 * or an active modal/popover overlay.
 */
export function isEditableElement(el) {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  if (typeof el.closest === 'function' && el.closest(EDITABLE_CONTAINER_SELECTOR)) {
    return true;
  }
  return false;
}

/**
 * Marks every visible (non-hidden) node as selected, reusing unchanged node
 * object references to avoid unnecessary re-renders.
 */
export function selectAllVisibleNodes(nodes) {
  let changed = false;
  const next = nodes.map((n) => {
    const shouldSelect = !n.hidden;
    if (Boolean(n.selected) === shouldSelect) return n;
    changed = true;
    return { ...n, selected: shouldSelect };
  });
  return changed ? next : nodes;
}

/**
 * Shared keydown handler for Select All (Ctrl/Cmd+A), Undo (Ctrl/Cmd+Z),
 * Redo (Ctrl/Cmd+Y or Ctrl/Cmd+Shift+Z), and Duplicate Subtree (Shift+D).
 *
 * @returns {'select-all' | 'undo' | 'redo' | 'duplicate' | null}
 */
export function handleCanvasKeyboardShortcut(
  e,
  { undo, redo, onSelectAll, onDuplicate, isBlocked = false, isActive = true, activeElement = null } = {}
) {
  if (!isActive) return null;

  const docActive = activeElement ?? (typeof document !== 'undefined' ? document.activeElement : null);
  if (isEditableElement(docActive) || isEditableElement(e?.target)) {
    return null;
  }

  if (typeof e?.key !== 'string') return null;
  const key = e.key.toLowerCase();
  const ctrl = Boolean(e?.ctrlKey || e?.metaKey);

  // Shift+D (without Ctrl/Meta/Alt) duplicates selected subtree(s)
  if (!ctrl && !e.altKey && e.shiftKey && key === 'd') {
    if (isBlocked || typeof onDuplicate !== 'function') return null;
    e.preventDefault();
    onDuplicate();
    return 'duplicate';
  }

  if (!ctrl) return null;

  if (key === 'a' && !e.shiftKey && !e.altKey) {
    if (isBlocked || typeof onSelectAll !== 'function') return null;
    e.preventDefault();
    onSelectAll();
    return 'select-all';
  }

  if (key === 'z' && !e.shiftKey && !e.altKey) {
    if (typeof undo !== 'function') return null;
    e.preventDefault();
    undo();
    return 'undo';
  }

  if ((key === 'y' || (key === 'z' && e.shiftKey)) && !e.altKey) {
    if (typeof redo !== 'function') return null;
    e.preventDefault();
    redo();
    return 'redo';
  }

  return null;
}
