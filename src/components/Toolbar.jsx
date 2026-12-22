/**
 * ============================================
 * TOOLBAR COMPONENT
 * Draggable, collapsible, responsive canvas toolbar
 * ============================================
 */

import { useRef, useState, useEffect, useCallback } from 'react';
import {
    Plus,
    MousePointer2,
    Maximize,
    Minimize,
    GitBranch,
    Download,
    Upload,
    Trash2,
    Code2,
    GripVertical,
    ChevronsLeft,
    ChevronsRight,
    Palette,
} from 'lucide-react';

const EDGE_MARGIN = 12;
const HEADER_CLEARANCE = 8;

function getHeaderRect() {
    const headerEl = document.querySelector('.product-tabs');
    if (!headerEl) return null;
    const rect = headerEl.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    return rect;
}

function getToolbarBounds(el) {
    const rect = el.getBoundingClientRect();
    const minX = EDGE_MARGIN;
    const minY = EDGE_MARGIN;
    const maxX = Math.max(minX, window.innerWidth - rect.width - EDGE_MARGIN);
    const maxY = Math.max(minY, window.innerHeight - rect.height - EDGE_MARGIN);
    return {
        width: rect.width,
        height: rect.height,
        minX,
        minY,
        maxX,
        maxY,
    };
}

function resolveHeaderCollision(x, y, bounds, headerRect) {
    const { width, height, minX, minY, maxX, maxY } = bounds;
    let nextX = Math.min(Math.max(minX, x), maxX);
    let nextY = Math.min(Math.max(minY, y), maxY);

    if (!headerRect) {
        return { x: nextX, y: nextY };
    }

    const obsLeft = headerRect.left - HEADER_CLEARANCE;
    const obsRight = headerRect.right + HEADER_CLEARANCE;
    const obsTop = headerRect.top - HEADER_CLEARANCE;
    const obsBottom = headerRect.bottom + HEADER_CLEARANCE;

    const overlaps =
        nextX < obsRight &&
        nextX + width > obsLeft &&
        nextY < obsBottom &&
        nextY + height > obsTop;

    if (!overlaps) {
        return { x: nextX, y: nextY };
    }

    // Push out along the shortest valid axis so the toolbar can sit flush
    // beside the tab bar's right edge or directly beneath its bottom edge.
    const candidates = [
        { x: obsRight, y: nextY, valid: obsRight <= maxX, dist: Math.abs(obsRight - nextX) },
        { x: nextX, y: obsBottom, valid: obsBottom <= maxY, dist: Math.abs(obsBottom - nextY) },
        { x: obsLeft - width, y: nextY, valid: obsLeft - width >= minX, dist: Math.abs(nextX - (obsLeft - width)) },
        { x: nextX, y: obsTop - height, valid: obsTop - height >= minY, dist: Math.abs(nextY - (obsTop - height)) },
    ].filter((c) => c.valid);

    if (candidates.length === 0) {
        return { x: nextX, y: Math.min(maxY, obsBottom) };
    }

    candidates.sort((a, b) => a.dist - b.dist);
    return { x: candidates[0].x, y: candidates[0].y };
}

function clampToolbarPosition(x, y, el) {
    if (!el) return { x, y };
    const bounds = getToolbarBounds(el);
    const headerRect = getHeaderRect();
    return resolveHeaderCollision(x, y, bounds, headerRect);
}

function snapToolbarToNearestEdge(x, y, el, preferredEdge = null) {
    if (!el) return { x, y, edge: preferredEdge || 'top' };
    const bounds = getToolbarBounds(el);
    const headerRect = getHeaderRect();
    const resolved = resolveHeaderCollision(x, y, bounds, headerRect);
    const { minX, minY, maxX, maxY, width } = bounds;

    const headerRightSnapX = headerRect ? Math.ceil(headerRect.right + HEADER_CLEARANCE) : null;
    const topAlignY = headerRect
        ? Math.max(minY, Math.round(headerRect.top))
        : minY;
    const headerBottomSnapY = headerRect
        ? Math.ceil(headerRect.bottom + HEADER_CLEARANCE)
        : minY;
    const canStickBesideHeader =
        headerRect !== null && headerRightSnapX <= maxX;

    let edge = preferredEdge;
    if (!edge) {
        const distances = [
            { edge: 'left', dist: Math.abs(resolved.x - minX) },
            { edge: 'right', dist: Math.abs(maxX - resolved.x) },
            { edge: 'bottom', dist: Math.abs(maxY - resolved.y) },
        ];

        // Top edge aligns beside the tab bar when there is horizontal room,
        // or directly beneath the tab bar when horizontally overlapping it.
        const overlapsHeaderX =
            headerRect !== null &&
            resolved.x < headerRightSnapX &&
            resolved.x + width > headerRect.left - HEADER_CLEARANCE;
        const effectiveTopY = overlapsHeaderX ? headerBottomSnapY : topAlignY;
        distances.push({ edge: 'top', dist: Math.abs(resolved.y - effectiveTopY) });

        // Also allow sticking directly against the right side of the tab bar
        if (canStickBesideHeader && resolved.y < headerBottomSnapY) {
            distances.push({
                edge: 'header-right',
                dist: Math.abs(resolved.x - headerRightSnapX),
            });
        }

        distances.sort((a, b) => a.dist - b.dist);
        edge = distances[0].edge;
    }

    let snapX = resolved.x;
    let snapY = resolved.y;

    if (edge === 'header-right') {
        if (canStickBesideHeader) {
            snapX = headerRightSnapX;
            snapY = topAlignY;
        } else {
            // Fall back beneath the tab bar if the viewport narrows too much
            edge = 'top';
            snapY = headerBottomSnapY;
        }
    } else if (edge === 'left') {
        snapX = minX;
    } else if (edge === 'right') {
        snapX = maxX;
    } else if (edge === 'bottom') {
        snapY = maxY;
    } else {
        const overlapsHeaderX =
            headerRect !== null &&
            snapX < headerRightSnapX &&
            snapX + width > headerRect.left - HEADER_CLEARANCE;
        snapY = overlapsHeaderX ? headerBottomSnapY : topAlignY;
    }

    const finalPos = resolveHeaderCollision(snapX, snapY, bounds, headerRect);
    return { x: finalPos.x, y: finalPos.y, edge };
}

export default function Toolbar({
    isPathMode,
    onTogglePathMode,
    isFullscreen,
    onToggleFullscreen,
    onAutoArrange,
    onExport,
    onImport,
    onClearAll,
    onOpenScript,
    onAddNode,
    nodeCount = 0,
    selectedCount = 0,
    isMasterEditOpen = false,
    onToggleMasterEdit,
}) {
    const fileInputRef = useRef(null);
    const toolbarRef = useRef(null);
    const dragState = useRef(null);

    const [isCollapsed, setIsCollapsed] = useState(false);
    const [isDragging, setIsDragging] = useState(false);
    // null = docked at default responsive CSS position
    // When dragged: { x, y, edge } where edge is 'left' | 'right' | 'top' | 'bottom'
    const [position, setPosition] = useState(null);

    // Re-clamp and keep snapped edge sticky when window resizes or toolbar expands/collapses
    useEffect(() => {
        if (!position) return;

        const resnapCurrent = () => {
            const el = toolbarRef.current;
            if (!el) return;
            setPosition((prev) =>
                prev ? snapToolbarToNearestEdge(prev.x, prev.y, el, prev.edge) : null
            );
        };

        const frameId = requestAnimationFrame(resnapCurrent);
        window.addEventListener('resize', resnapCurrent);
        return () => {
            cancelAnimationFrame(frameId);
            window.removeEventListener('resize', resnapCurrent);
        };
    }, [isCollapsed, position !== null]);

    const handleDragStart = useCallback((e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();

        const el = toolbarRef.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();

        dragState.current = {
            startPointerX: e.clientX,
            startPointerY: e.clientY,
            startLeft: rect.left,
            startTop: rect.top,
            hasMoved: false,
            lastX: rect.left,
            lastY: rect.top,
        };
        setIsDragging(true);
    }, []);

    useEffect(() => {
        if (!isDragging) return;

        const handlePointerMove = (e) => {
            if (!dragState.current || !toolbarRef.current) return;
            const dx = e.clientX - dragState.current.startPointerX;
            const dy = e.clientY - dragState.current.startPointerY;
            if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
                dragState.current.hasMoved = true;
            }
            const next = clampToolbarPosition(
                dragState.current.startLeft + dx,
                dragState.current.startTop + dy,
                toolbarRef.current
            );
            dragState.current.lastX = next.x;
            dragState.current.lastY = next.y;
            setPosition((prev) => ({
                x: next.x,
                y: next.y,
                edge: prev?.edge || null,
            }));
        };

        const handlePointerUp = () => {
            const state = dragState.current;
            dragState.current = null;
            setIsDragging(false);

            if (state?.hasMoved && toolbarRef.current) {
                const snapped = snapToolbarToNearestEdge(
                    state.lastX,
                    state.lastY,
                    toolbarRef.current
                );
                setPosition(snapped);
            }
        };

        window.addEventListener('pointermove', handlePointerMove);
        window.addEventListener('pointerup', handlePointerUp);
        window.addEventListener('pointercancel', handlePointerUp);
        return () => {
            window.removeEventListener('pointermove', handlePointerMove);
            window.removeEventListener('pointerup', handlePointerUp);
            window.removeEventListener('pointercancel', handlePointerUp);
        };
    }, [isDragging]);

    const handleFileSelect = (event) => {
        const file = event.target.files?.[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (e) => {
            try {
                const data = JSON.parse(e.target.result);
                onImport(data);
            } catch (error) {
                console.error('Failed to parse JSON:', error);
                alert('Invalid JSON file. Please select a valid flow export.');
            }
        };

        reader.readAsText(file);
        event.target.value = '';
    };

    const inlineStyle = position
        ? {
            left: `${position.x}px`,
            top: `${position.y}px`,
            transform: 'none',
        }
        : undefined;

    const dockClass = position?.edge ? `toolbar--dock-${position.edge}` : '';

    return (
        <div
            ref={toolbarRef}
            className={`toolbar ${isCollapsed ? 'toolbar--collapsed' : ''} ${isDragging ? 'toolbar--dragging' : ''} ${dockClass}`}
            style={inlineStyle}
        >
            {/* Drag Handle — double-click to reset to default top dock */}
            <button
                type="button"
                className="toolbar-drag-handle"
                onPointerDown={handleDragStart}
                onDoubleClick={() => setPosition(null)}
                data-tooltip="Drag (Double-click resets)"
                title="Drag toolbar (double-click to reset position)"
                aria-label="Drag toolbar"
            >
                <GripVertical />
            </button>

            {/* New Node (always visible even when toolbar is collapsed) */}
            <button
                type="button"
                className="toolbar-btn toolbar-btn--primary"
                onClick={onAddNode}
                data-tooltip="New Node"
                title="New Node - Add a node to the canvas"
                aria-label="New Node"
            >
                <Plus />
            </button>

            {!isCollapsed && (
                <>
                    <div className="toolbar-divider" />

                    <button
                        type="button"
                        className={`toolbar-btn ${isPathMode ? 'active' : ''}`}
                        onClick={onTogglePathMode}
                        data-tooltip="Select Path"
                        title="Select Path Mode - Click two nodes to trace path"
                        aria-label="Select Path Mode"
                    >
                        <MousePointer2 />
                    </button>

                    <button
                        type="button"
                        className="toolbar-btn"
                        onClick={onAutoArrange}
                        disabled={nodeCount === 0}
                        data-tooltip="Auto Arrange"
                        title="Auto Arrange - Organize nodes into a clean tree layout"
                        aria-label="Auto Arrange"
                    >
                        <GitBranch />
                    </button>

                    <div className="toolbar-divider" />

                    {/* Master Edit (apply shared style to all selected nodes) */}
                    <button
                        type="button"
                        className={`toolbar-btn toolbar-btn--with-badge toolbar-btn--master-edit ${isMasterEditOpen ? 'active' : ''}`}
                        onClick={onToggleMasterEdit}
                        data-tooltip={selectedCount > 0 ? `Edit Node (${selectedCount})` : 'Edit Node (select nodes)'}
                        title={
                            selectedCount > 0
                                ? `Edit ${selectedCount} selected node${selectedCount === 1 ? '' : 's'}`
                                : 'Edit Node - select one or more nodes first'
                        }
                        aria-label="Edit Node Style"
                        aria-expanded={isMasterEditOpen}
                    >
                        <Palette />
                        {selectedCount > 0 && (
                            <span className="toolbar-count-badge">{selectedCount}</span>
                        )}
                    </button>

                    <div className="toolbar-divider" />

                    <button
                        type="button"
                        className="toolbar-btn"
                        onClick={onExport}
                        data-tooltip="Save JSON"
                        title="Save - Download graph as JSON file"
                        aria-label="Save JSON"
                    >
                        <Download />
                    </button>

                    <button
                        type="button"
                        className="toolbar-btn"
                        onClick={() => fileInputRef.current?.click()}
                        data-tooltip="Load JSON"
                        title="Load - Import graph from JSON file"
                        aria-label="Load JSON"
                    >
                        <Upload />
                    </button>

                    <input
                        ref={fileInputRef}
                        type="file"
                        accept=".json"
                        className="hidden-input"
                        onChange={handleFileSelect}
                    />

                    <button
                        type="button"
                        className="toolbar-btn"
                        onClick={onOpenScript}
                        data-tooltip="Script"
                        title="Script - View and edit raw JSON graph data"
                        aria-label="Script Editor"
                    >
                        <Code2 />
                    </button>

                    <div className="toolbar-divider" />

                    <button
                        type="button"
                        className="toolbar-btn"
                        onClick={onToggleFullscreen}
                        data-tooltip={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
                        title={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
                        aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
                    >
                        {isFullscreen ? <Minimize /> : <Maximize />}
                    </button>

                    <button
                        type="button"
                        className="toolbar-btn toolbar-btn--danger"
                        onClick={onClearAll}
                        disabled={nodeCount === 0}
                        data-tooltip="Clear All"
                        title="Clear All - Delete all nodes and edges"
                        aria-label="Clear All"
                    >
                        <Trash2 />
                    </button>
                </>
            )}

            <div className="toolbar-divider" />

            {/* Collapse / Expand toggle */}
            <button
                type="button"
                className="toolbar-btn toolbar-btn--toggle"
                onClick={() => setIsCollapsed((prev) => !prev)}
                data-tooltip={isCollapsed ? 'Expand Toolbar' : 'Shrink Toolbar'}
                title={isCollapsed ? 'Expand Toolbar' : 'Shrink Toolbar'}
                aria-label={isCollapsed ? 'Expand Toolbar' : 'Shrink Toolbar'}
                aria-expanded={!isCollapsed}
            >
                {isCollapsed ? <ChevronsRight /> : <ChevronsLeft />}
            </button>
        </div>
    );
}
