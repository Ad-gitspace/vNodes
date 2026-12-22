/**
 * Shared node styling schema utilities for Canvas and Node Chat.
 * Zero React or @xyflow/react runtime imports so helpers remain unit-testable
 * and reusable by AutoNode (v-Ai).
 */

export const NODE_FONT_SIZE_MIN = 10;
export const NODE_FONT_SIZE_MAX = 24;
export const NODE_FONT_SIZE_STEP = 1;
export const NODE_FONT_SIZE_BASE_BODY = 12;

export const DEFAULT_STYLE_CONFIG = {
  sizePreset: 'default',
  color: 'default',
  font: 'sans',
  fontSize: null,
  shape: 'rounded',
  overflow: 'scrollable',
};

export const SIZE_PRESETS = [
  { id: 'compact', label: 'Compact', width: 148, height: 78 },
  { id: 'default', label: 'Default', width: 180, height: 104 },
  { id: 'wide', label: 'Wide', width: 280, height: 112 },
  { id: 'tall', label: 'Tall', width: 200, height: 200 },
];

export const COLOR_PALETTE = [
  { id: 'default', label: 'Default' },
  { id: 'slate', label: 'Slate' },
  { id: 'blue', label: 'Blue' },
  { id: 'teal', label: 'Teal' },
  { id: 'emerald', label: 'Emerald' },
  { id: 'amber', label: 'Amber' },
  { id: 'rose', label: 'Rose' },
  { id: 'violet', label: 'Violet' },
];

export const FONT_OPTIONS = [
  { id: 'sans', label: 'Sans' },
  { id: 'serif', label: 'Serif' },
  { id: 'mono', label: 'Mono' },
];

export const SHAPE_OPTIONS = [
  { id: 'rounded', label: 'Rounded' },
  { id: 'sharp', label: 'Sharp' },
  { id: 'pill-header', label: 'Banner' },
  { id: 'chamfer', label: 'Note' },
];

export const OVERFLOW_OPTIONS = [
  { id: 'scrollable', label: 'Scroll' },
  { id: 'auto', label: 'Expand' },
];

const SIZE_IDS = new Set(SIZE_PRESETS.map((p) => p.id));
const COLOR_IDS = new Set(COLOR_PALETTE.map((c) => c.id));
const FONT_IDS = new Set(FONT_OPTIONS.map((f) => f.id));
const SHAPE_IDS = new Set(SHAPE_OPTIONS.map((s) => s.id));
const OVERFLOW_IDS = new Set(OVERFLOW_OPTIONS.map((o) => o.id));

export function getSizePreset(sizePresetId) {
  return SIZE_PRESETS.find((p) => p.id === sizePresetId) || SIZE_PRESETS[1];
}

export function clampNodeFontSize(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  return Math.round(Math.min(NODE_FONT_SIZE_MAX, Math.max(NODE_FONT_SIZE_MIN, num)));
}

/**
 * Normalizes an optional/partial node.data.styleConfig into all 6 fields.
 * Safe for legacy JSON imports where styleConfig is missing or incomplete.
 */
export function normalizeStyleConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    sizePreset: SIZE_IDS.has(src.sizePreset) ? src.sizePreset : DEFAULT_STYLE_CONFIG.sizePreset,
    color: COLOR_IDS.has(src.color) ? src.color : DEFAULT_STYLE_CONFIG.color,
    font: FONT_IDS.has(src.font) ? src.font : DEFAULT_STYLE_CONFIG.font,
    fontSize: clampNodeFontSize(src.fontSize),
    shape: SHAPE_IDS.has(src.shape) ? src.shape : DEFAULT_STYLE_CONFIG.shape,
    overflow: OVERFLOW_IDS.has(src.overflow) ? src.overflow : DEFAULT_STYLE_CONFIG.overflow,
  };
}

/**
 * Drops keys equal to defaults so JSON exports stay minimal.
 * Returns undefined when every field is default.
 */
export function pruneStyleConfig(config) {
  const normalized = normalizeStyleConfig(config);
  const sparse = {};
  for (const key of Object.keys(DEFAULT_STYLE_CONFIG)) {
    if (normalized[key] !== DEFAULT_STYLE_CONFIG[key]) {
      sparse[key] = normalized[key];
    }
  }
  return Object.keys(sparse).length > 0 ? sparse : undefined;
}

/**
 * Computes the shared styleConfig across a set of nodes.
 * Fields where nodes disagree return 'mixed'.
 */
export function getSharedStyleConfig(nodes) {
  if (!Array.isArray(nodes) || nodes.length === 0) {
    return { ...DEFAULT_STYLE_CONFIG };
  }
  const first = normalizeStyleConfig(nodes[0]?.data?.styleConfig);
  const result = { ...first };
  for (let i = 1; i < nodes.length; i += 1) {
    const curr = normalizeStyleConfig(nodes[i]?.data?.styleConfig);
    for (const key of Object.keys(DEFAULT_STYLE_CONFIG)) {
      if (result[key] !== curr[key]) {
        result[key] = 'mixed';
      }
    }
  }
  return result;
}

/**
 * Applies a partial styleConfig patch to a single node while respecting
 * minimized height preservation (_savedHeight) and overflow mode transitions.
 */
export function applyStylePatch(node, patch, { fallbackWidth = 160, fallbackHeight = 90 } = {}) {
  if (!node) return node;

  const isMinimized = Boolean(node.data?.isLocallyMinimized);
  const currentConfig = normalizeStyleConfig(node.data?.styleConfig);
  const nextConfig =
    patch === null
      ? { ...DEFAULT_STYLE_CONFIG }
      : normalizeStyleConfig({ ...currentConfig, ...patch });

  const sparseConfig = pruneStyleConfig(nextConfig);
  const nextData = { ...node.data };
  if (sparseConfig) {
    nextData.styleConfig = sparseConfig;
  } else {
    delete nextData.styleConfig;
  }

  let nextWidth = node.width;
  let nextHeight = node.height;
  const nextStyle = { ...(node.style || {}) };

  const shouldApplySize = patch === null || (patch && Object.prototype.hasOwnProperty.call(patch, 'sizePreset'));
  const switchingToScrollable =
    patch && patch.overflow === 'scrollable' && currentConfig.overflow === 'auto';
  const switchingToAuto =
    patch && patch.overflow === 'auto' && currentConfig.overflow !== 'auto';

  if (shouldApplySize) {
    const preset = getSizePreset(nextConfig.sizePreset);
    nextWidth = preset.width;
    nextStyle.width = preset.width;

    if (isMinimized) {
      nextData._savedHeight = preset.height;
    } else if (nextConfig.overflow === 'auto') {
      nextData._savedHeight = preset.height;
      nextHeight = undefined;
      delete nextStyle.height;
    } else {
      nextHeight = preset.height;
      nextStyle.height = preset.height;
      nextData._savedHeight = preset.height;
    }
  } else if (switchingToAuto) {
    const currentH = node.style?.height ?? node.height ?? fallbackHeight;
    if (!isMinimized) {
      nextData._savedHeight = currentH;
      nextHeight = undefined;
      delete nextStyle.height;
    }
  } else if (switchingToScrollable) {
    const preset = getSizePreset(nextConfig.sizePreset);
    const restoredH = node.data?._savedHeight ?? preset.height ?? fallbackHeight;
    if (!isMinimized) {
      nextHeight = restoredH;
      nextStyle.height = restoredH;
    } else {
      nextData._savedHeight = restoredH;
    }
  }

  if (nextWidth === undefined && fallbackWidth) {
    // Preserve unset width for legacy nodes unless sizePreset explicitly sets one
  }

  const updated = {
    ...node,
    data: nextData,
    style: nextStyle,
  };

  if (nextWidth !== undefined) updated.width = nextWidth;
  if (nextHeight !== undefined) {
    updated.height = nextHeight;
  } else {
    delete updated.height;
  }

  return updated;
}
