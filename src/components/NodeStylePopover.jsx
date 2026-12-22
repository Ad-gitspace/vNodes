import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X, RotateCcw, Minus, Plus } from 'lucide-react';
import {
  SIZE_PRESETS,
  COLOR_PALETTE,
  FONT_OPTIONS,
  SHAPE_OPTIONS,
  OVERFLOW_OPTIONS,
  NODE_FONT_SIZE_MIN,
  NODE_FONT_SIZE_MAX,
  NODE_FONT_SIZE_STEP,
  NODE_FONT_SIZE_BASE_BODY,
  clampNodeFontSize,
} from '../utils/nodeStyles';

const VIEWPORT_PAD = 12;
const TOP_SAFE_OFFSET = 62;

/**
 * Shared style editor popover used by both Master Edit (Toolbar) and
 * Individual Node Edit (right-click ContextMenu -> Edit Style).
 */
export default function NodeStylePopover({
  title = 'Edit Node Style',
  subtitle = '',
  value,
  disabled = false,
  emptyMessage = '',
  onChange,
  onReset,
  onClose,
  ignoreSelector = '',
  className = '',
  style,
}) {
  const ref = useRef(null);
  const [clampedPos, setClampedPos] = useState(null);

  useEffect(() => {
    const handleEsc = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose?.();
      }
    };
    const handlePointerDown = (e) => {
      const el = ref.current;
      if (!el || el.contains(e.target)) return;
      if (ignoreSelector && e.target?.closest?.(ignoreSelector)) return;
      onClose?.();
    };
    window.addEventListener('keydown', handleEsc);
    window.addEventListener('pointerdown', handlePointerDown);
    return () => {
      window.removeEventListener('keydown', handleEsc);
      window.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [onClose, ignoreSelector]);

  const requestedLeft = style?.left;
  const requestedTop = style?.top;

  useLayoutEffect(() => {
    if (requestedLeft === undefined && requestedTop === undefined) {
      setClampedPos(null);
      return;
    }

    const clampToViewport = () => {
      const el = ref.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const rawLeft = parseFloat(requestedLeft);
      const rawTop = parseFloat(requestedTop);
      const baseLeft = Number.isFinite(rawLeft) ? rawLeft : rect.left;
      const baseTop = Number.isFinite(rawTop) ? rawTop : rect.top;

      const maxLeft = Math.max(VIEWPORT_PAD, window.innerWidth - rect.width - VIEWPORT_PAD);
      const maxTop = Math.max(TOP_SAFE_OFFSET, window.innerHeight - rect.height - VIEWPORT_PAD);

      const nextLeft = Math.round(Math.min(Math.max(VIEWPORT_PAD, baseLeft), maxLeft));
      const nextTop = Math.round(Math.min(Math.max(TOP_SAFE_OFFSET, baseTop), maxTop));

      setClampedPos((prev) =>
        prev && prev.left === nextLeft && prev.top === nextTop
          ? prev
          : { left: nextLeft, top: nextTop }
      );
    };

    clampToViewport();
    window.addEventListener('resize', clampToViewport);
    return () => window.removeEventListener('resize', clampToViewport);
  }, [requestedLeft, requestedTop, disabled]);

  const current = value || {};
  const mergedStyle = clampedPos
    ? { ...style, left: `${clampedPos.left}px`, top: `${clampedPos.top}px` }
    : style;

  return (
    <div
      ref={ref}
      className={`style-popover ${className}`}
      style={mergedStyle}
      role="dialog"
      aria-label={title}
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="style-popover-head">
        <div className="style-popover-title-wrap">
          <span className="style-popover-title">{title}</span>
          {subtitle && <span className="style-popover-sub">{subtitle}</span>}
        </div>
        <button
          type="button"
          className="nc-icon-btn"
          onClick={onClose}
          title="Close style editor (Esc)"
          aria-label="Close style editor"
        >
          <X size={14} />
        </button>
      </div>

      {disabled ? (
        <div className="style-popover-empty">
          {emptyMessage || 'Select one or more nodes on the canvas to edit styles.'}
        </div>
      ) : (
        <div className="style-popover-body">
          {/* Size Presets */}
          <div className="style-group">
            <div className="style-group-head">
              <span>Size</span>
              {current.sizePreset === 'mixed' && <span className="style-mixed-tag">Mixed</span>}
            </div>
            <div className="style-chip-grid style-chip-grid--4">
              {SIZE_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={`style-chip-btn ${current.sizePreset === preset.id ? 'active' : ''}`}
                  onClick={() => onChange({ sizePreset: preset.id })}
                  title={`${preset.width} x ${preset.height}px`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* Color Palette */}
          <div className="style-group">
            <div className="style-group-head">
              <span>Color</span>
              {current.color === 'mixed' && <span className="style-mixed-tag">Mixed</span>}
            </div>
            <div className="style-swatch-row">
              {COLOR_PALETTE.map((swatch) => (
                <button
                  key={swatch.id}
                  type="button"
                  className={`style-swatch style-swatch--${swatch.id} ${current.color === swatch.id ? 'active' : ''}`}
                  onClick={() => onChange({ color: swatch.id })}
                  title={swatch.label}
                  aria-label={`Color ${swatch.label}`}
                  aria-pressed={current.color === swatch.id}
                />
              ))}
            </div>
          </div>

          {/* Font Family */}
          <div className="style-group">
            <div className="style-group-head">
              <span>Font</span>
              {current.font === 'mixed' && <span className="style-mixed-tag">Mixed</span>}
            </div>
            <div className="style-chip-grid style-chip-grid--3">
              {FONT_OPTIONS.map((font) => (
                <button
                  key={font.id}
                  type="button"
                  className={`style-chip-btn style-chip-btn--font-${font.id} ${current.font === font.id ? 'active' : ''}`}
                  onClick={() => onChange({ font: font.id })}
                >
                  {font.label}
                </button>
              ))}
            </div>
          </div>

          {/* Font Size */}
          <div className="style-group">
            <div className="style-group-head">
              <span>Font Size</span>
              <span className="style-size-readout">
                {current.fontSize === 'mixed'
                  ? 'Mixed'
                  : current.fontSize
                    ? `${current.fontSize}px`
                    : 'Auto'}
              </span>
            </div>
            <div className="font-scale-stepper">
              <button
                type="button"
                className="style-chip-btn style-chip-btn--icon"
                onClick={() => {
                  const base =
                    typeof current.fontSize === 'number'
                      ? current.fontSize
                      : NODE_FONT_SIZE_BASE_BODY;
                  onChange({ fontSize: clampNodeFontSize(base - NODE_FONT_SIZE_STEP) });
                }}
                disabled={typeof current.fontSize === 'number' && current.fontSize <= NODE_FONT_SIZE_MIN}
                title="Decrease node font size"
                aria-label="Decrease node font size"
              >
                <Minus size={12} />
              </button>
              <input
                type="range"
                className="font-scale-slider"
                min={NODE_FONT_SIZE_MIN}
                max={NODE_FONT_SIZE_MAX}
                step={NODE_FONT_SIZE_STEP}
                value={
                  typeof current.fontSize === 'number'
                    ? current.fontSize
                    : NODE_FONT_SIZE_BASE_BODY
                }
                onChange={(e) => onChange({ fontSize: clampNodeFontSize(e.target.value) })}
                aria-label="Node font size slider"
              />
              <button
                type="button"
                className="style-chip-btn style-chip-btn--icon"
                onClick={() => {
                  const base =
                    typeof current.fontSize === 'number'
                      ? current.fontSize
                      : NODE_FONT_SIZE_BASE_BODY;
                  onChange({ fontSize: clampNodeFontSize(base + NODE_FONT_SIZE_STEP) });
                }}
                disabled={typeof current.fontSize === 'number' && current.fontSize >= NODE_FONT_SIZE_MAX}
                title="Increase node font size"
                aria-label="Increase node font size"
              >
                <Plus size={12} />
              </button>
            </div>
          </div>

          {/* Shape */}
          <div className="style-group">
            <div className="style-group-head">
              <span>Shape</span>
              {current.shape === 'mixed' && <span className="style-mixed-tag">Mixed</span>}
            </div>
            <div className="style-chip-grid style-chip-grid--4">
              {SHAPE_OPTIONS.map((shape) => (
                <button
                  key={shape.id}
                  type="button"
                  className={`style-chip-btn ${current.shape === shape.id ? 'active' : ''}`}
                  onClick={() => onChange({ shape: shape.id })}
                >
                  {shape.label}
                </button>
              ))}
            </div>
          </div>

          {/* Overflow Mode */}
          <div className="style-group">
            <div className="style-group-head">
              <span>Overflow</span>
              {current.overflow === 'mixed' && <span className="style-mixed-tag">Mixed</span>}
            </div>
            <div className="style-chip-grid style-chip-grid--2">
              {OVERFLOW_OPTIONS.map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  className={`style-chip-btn ${current.overflow === mode.id ? 'active' : ''}`}
                  onClick={() => onChange({ overflow: mode.id })}
                  title={
                    mode.id === 'auto'
                      ? 'Expand card height automatically to show all content'
                      : 'Keep fixed height with internal scrolling'
                  }
                >
                  {mode.label}
                </button>
              ))}
            </div>
          </div>

          <div className="style-popover-footer">
            <button
              type="button"
              className="style-reset-btn"
              onClick={onReset}
            >
              <RotateCcw size={12} />
              <span>Reset Style</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
