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
} from 'lucide-react';

const EDGE_MARGIN = 12;

function clampToolbarPosition(x, y, el) {
    if (!el) return { x, y };
    const rect = el.getBoundingClientRect();
    const maxX = Math.max(EDGE_MARGIN, window.innerWidth - rect.width - EDGE_MARGIN);
    const maxY = Math.max(EDGE_MARGIN, window.innerHeight - rect.height - EDGE_MARGIN);
    return {
        x: Math.min(Math.max(EDGE_MARGIN, x), maxX),
        y: Math.min(Math.max(EDGE_MARGIN, y), maxY),
    };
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
}) {
    const fileInputRef = useRef(null);
    const toolbarRef = useRef(null);
    const dragState = useRef(null);

    const [isCollapsed, setIsCollapsed] = useState(false);
    const [isDragging, setIsDragging] = useState(false);
    // null = docked at default responsive CSS position
    const [position, setPosition] = useState(null);

    // Clamp dragged position when window resizes or toolbar expands/collapses
    useEffect(() => {
        if (!position) return;

        const clampCurrent = () => {
            const el = toolbarRef.current;
            if (!el) return;
            setPosition((prev) => (prev ? clampToolbarPosition(prev.x, prev.y, el) : null));
        };

        const frameId = requestAnimationFrame(clampCurrent);
        window.addEventListener('resize', clampCurrent);
        return () => {
            cancelAnimationFrame(frameId);
            window.removeEventListener('resize', clampCurrent);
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
        };
        setIsDragging(true);
    }, []);

    useEffect(() => {
        if (!isDragging) return;

        const handlePointerMove = (e) => {
            if (!dragState.current || !toolbarRef.current) return;
            const dx = e.clientX - dragState.current.startPointerX;
            const dy = e.clientY - dragState.current.startPointerY;
            const next = clampToolbarPosition(
                dragState.current.startLeft + dx,
                dragState.current.startTop + dy,
                toolbarRef.current
            );
            setPosition(next);
        };

        const handlePointerUp = () => {
            dragState.current = null;
            setIsDragging(false);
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

    return (
        <div
            ref={toolbarRef}
            className={`toolbar ${isCollapsed ? 'toolbar--collapsed' : ''} ${isDragging ? 'toolbar--dragging' : ''}`}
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
