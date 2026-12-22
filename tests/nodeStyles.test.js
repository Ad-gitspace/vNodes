import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_STYLE_CONFIG,
  clampNodeFontSize,
  normalizeStyleConfig,
  pruneStyleConfig,
  getSharedStyleConfig,
  applyStylePatch,
} from '../src/utils/nodeStyles.js';

describe('nodeStyles helpers', () => {
  it('clamps per-node font sizes safely', () => {
    assert.equal(clampNodeFontSize(null), null);
    assert.equal(clampNodeFontSize(8), 10);
    assert.equal(clampNodeFontSize(30), 24);
    assert.equal(clampNodeFontSize(15.4), 15);
    assert.equal(clampNodeFontSize('bad'), null);
  });

  it('normalizes legacy nodes without styleConfig and invalid values safely', () => {
    assert.deepEqual(normalizeStyleConfig(undefined), DEFAULT_STYLE_CONFIG);
    assert.deepEqual(normalizeStyleConfig(null), DEFAULT_STYLE_CONFIG);
    assert.deepEqual(
      normalizeStyleConfig({ color: 'blue', shape: 'unknown-shape', font: 'mono', fontSize: 16 }),
      {
        sizePreset: 'default',
        color: 'blue',
        font: 'mono',
        fontSize: 16,
        shape: 'rounded',
        overflow: 'scrollable',
      }
    );
  });

  it('prunes default keys so JSON stays compact', () => {
    assert.equal(pruneStyleConfig(DEFAULT_STYLE_CONFIG), undefined);
    assert.deepEqual(pruneStyleConfig({ ...DEFAULT_STYLE_CONFIG, color: 'teal', font: 'serif', fontSize: 18 }), {
      color: 'teal',
      font: 'serif',
      fontSize: 18,
    });
  });

  it('computes shared styleConfig and marks disagreements as mixed', () => {
    const nodes = [
      { id: '1', data: { styleConfig: { color: 'blue', font: 'mono' } } },
      { id: '2', data: { styleConfig: { color: 'blue', font: 'serif' } } },
    ];
    assert.deepEqual(getSharedStyleConfig(nodes), {
      sizePreset: 'default',
      color: 'blue',
      font: 'mixed',
      fontSize: null,
      shape: 'rounded',
      overflow: 'scrollable',
    });
  });

  it('applies size preset and overflow transitions while preserving minimized height', () => {
    const node = {
      id: 'node_1',
      width: 160,
      height: 90,
      style: { width: 160, height: 90 },
      data: { label: 'Hello', windowLabel: 'Node 1' },
    };

    const wide = applyStylePatch(node, { sizePreset: 'wide', color: 'amber' });
    assert.equal(wide.width, 280);
    assert.equal(wide.height, 112);
    assert.equal(wide.style.width, 280);
    assert.equal(wide.style.height, 112);
    assert.deepEqual(wide.data.styleConfig, { sizePreset: 'wide', color: 'amber' });

    const auto = applyStylePatch(wide, { overflow: 'auto' });
    assert.equal(auto.height, undefined);
    assert.equal(auto.style.height, undefined);
    assert.equal(auto.data._savedHeight, 112);
    assert.equal(auto.data.styleConfig.overflow, 'auto');

    const backToScroll = applyStylePatch(auto, { overflow: 'scrollable' });
    assert.equal(backToScroll.height, 112);
    assert.equal(backToScroll.style.height, 112);

    const minimized = {
      id: 'node_2',
      width: 160,
      height: 32,
      style: { width: 160, height: 32 },
      data: { isLocallyMinimized: true, _savedHeight: 90 },
    };
    const resizedMin = applyStylePatch(minimized, { sizePreset: 'tall' });
    assert.equal(resizedMin.height, 32);
    assert.equal(resizedMin.width, 200);
    assert.equal(resizedMin.data._savedHeight, 200);

    const reset = applyStylePatch(wide, null);
    assert.equal(reset.data.styleConfig, undefined);
    assert.equal(reset.width, 180);
    assert.equal(reset.height, 104);
  });
});
