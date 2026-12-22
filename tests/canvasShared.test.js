import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SHARED_REACT_FLOW_PROPS,
  isEditableElement,
  selectAllVisibleNodes,
  handleCanvasKeyboardShortcut,
} from '../src/utils/canvasShared.js';

function makeEvent({ key, ctrlKey = false, metaKey = false, shiftKey = false, altKey = false, target = null }) {
  let prevented = false;
  return {
    key,
    ctrlKey,
    metaKey,
    shiftKey,
    altKey,
    target,
    preventDefault() {
      prevented = true;
    },
    get prevented() {
      return prevented;
    },
  };
}

describe('canvasShared helpers', () => {
  it('exposes trackpad-first and attribution-hidden React Flow defaults', () => {
    assert.equal(SHARED_REACT_FLOW_PROPS.proOptions.hideAttribution, true);
    assert.equal(SHARED_REACT_FLOW_PROPS.panOnScroll, true);
    assert.equal(SHARED_REACT_FLOW_PROPS.panOnScrollMode, 'free');
    assert.equal(SHARED_REACT_FLOW_PROPS.zoomOnScroll, false);
    assert.equal(SHARED_REACT_FLOW_PROPS.zoomOnPinch, true);
    assert.deepEqual(SHARED_REACT_FLOW_PROPS.zoomActivationKeyCode, ['Control', 'Meta']);
  });

  it('detects editable inputs and modal/popover containers', () => {
    assert.equal(isEditableElement({ tagName: 'INPUT' }), true);
    assert.equal(isEditableElement({ tagName: 'TEXTAREA' }), true);
    assert.equal(isEditableElement({ tagName: 'SELECT' }), true);
    assert.equal(isEditableElement({ tagName: 'DIV', isContentEditable: true }), true);
    assert.equal(
      isEditableElement({
        tagName: 'DIV',
        isContentEditable: false,
        closest: (sel) => (sel.includes('.nc-modal-card') ? {} : null),
      }),
      true
    );
    assert.equal(
      isEditableElement({
        tagName: 'DIV',
        isContentEditable: false,
        closest: (sel) =>
          sel.includes('.an-sidebar') && sel.includes('.product-switcher-menu') ? {} : null,
      }),
      true
    );
    assert.equal(
      isEditableElement({
        tagName: 'DIV',
        isContentEditable: false,
        closest: () => null,
      }),
      false
    );
  });

  it('selects only visible nodes and reuses unchanged references', () => {
    const visibleAlreadySelected = { id: '1', hidden: false, selected: true };
    const visibleUnselected = { id: '2', hidden: false, selected: false };
    const hiddenSelected = { id: '3', hidden: true, selected: true };
    const hiddenUnselected = { id: '4', hidden: true, selected: false };

    const input = [visibleAlreadySelected, visibleUnselected, hiddenSelected, hiddenUnselected];
    const next = selectAllVisibleNodes(input);

    assert.equal(next[0], visibleAlreadySelected);
    assert.equal(next[1].selected, true);
    assert.equal(next[2].selected, false);
    assert.equal(next[3], hiddenUnselected);

    // Calling again when already settled returns the exact same array reference
    assert.equal(selectAllVisibleNodes(next), next);
  });

  it('handles Ctrl/Cmd+A, Ctrl+Z, Ctrl+Shift+Z, and Ctrl+Y with guards', () => {
    const calls = [];
    const handlers = {
      undo: () => calls.push('undo'),
      redo: () => calls.push('redo'),
      onSelectAll: () => calls.push('select-all'),
      activeElement: { tagName: 'BODY', isContentEditable: false, closest: () => null },
    };

    const eA = makeEvent({ key: 'a', ctrlKey: true });
    assert.equal(handleCanvasKeyboardShortcut(eA, handlers), 'select-all');
    assert.equal(eA.prevented, true);

    const eMetaA = makeEvent({ key: 'A', metaKey: true });
    assert.equal(handleCanvasKeyboardShortcut(eMetaA, handlers), 'select-all');
    assert.equal(eMetaA.prevented, true);

    const eZ = makeEvent({ key: 'z', ctrlKey: true });
    assert.equal(handleCanvasKeyboardShortcut(eZ, handlers), 'undo');

    const eShiftZ = makeEvent({ key: 'Z', ctrlKey: true, shiftKey: true });
    assert.equal(handleCanvasKeyboardShortcut(eShiftZ, handlers), 'redo');

    const eY = makeEvent({ key: 'y', metaKey: true });
    assert.equal(handleCanvasKeyboardShortcut(eY, handlers), 'redo');

    // Blocked when modal is open
    const eBlocked = makeEvent({ key: 'a', ctrlKey: true });
    assert.equal(handleCanvasKeyboardShortcut(eBlocked, { ...handlers, isBlocked: true }), null);
    assert.equal(eBlocked.prevented, false);

    // Ignored when textarea is active
    const eInput = makeEvent({ key: 'a', ctrlKey: true });
    assert.equal(
      handleCanvasKeyboardShortcut(eInput, { ...handlers, activeElement: { tagName: 'TEXTAREA' } }),
      null
    );
    assert.equal(eInput.prevented, false);

    // Ignored when tab is inactive
    const eInactive = makeEvent({ key: 'z', ctrlKey: true });
    assert.equal(handleCanvasKeyboardShortcut(eInactive, { ...handlers, isActive: false }), null);

    // Shift+D triggers duplicate when focused and not blocked/editable
    const eDup = makeEvent({ key: 'D', shiftKey: true });
    assert.equal(
      handleCanvasKeyboardShortcut(eDup, { ...handlers, onDuplicate: () => calls.push('duplicate') }),
      'duplicate'
    );
    assert.equal(eDup.prevented, true);

    const eDupInput = makeEvent({ key: 'D', shiftKey: true });
    assert.equal(
      handleCanvasKeyboardShortcut(eDupInput, {
        ...handlers,
        activeElement: { tagName: 'TEXTAREA' },
        onDuplicate: () => calls.push('duplicate'),
      }),
      null
    );
    assert.equal(eDupInput.prevented, false);

    assert.deepEqual(calls, ['select-all', 'select-all', 'undo', 'redo', 'redo', 'duplicate']);
  });
});
