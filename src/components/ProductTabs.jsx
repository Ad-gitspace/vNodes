import { useState, useRef, useEffect, useCallback } from 'react';
import {
  Workflow,
  MessageSquareCode,
  Sparkles,
  BookOpen,
  ChevronDown,
  Check,
  Sun,
  Moon,
} from 'lucide-react';

export const WORKSPACES = [
  {
    id: 'canvas',
    hash: '#/canvas',
    label: 'Canvas',
    description: 'Manual thought-mapping board',
    icon: Workflow,
    badge: null,
    shortcut: 'Alt+1',
  },
  {
    id: 'node-chat',
    hash: '#/node-chat',
    label: 'Node Chat',
    description: 'Branching multi-model chat tree',
    icon: MessageSquareCode,
    badge: 'AI',
    shortcut: 'Alt+2',
  },
  {
    id: 'auto-node',
    hash: '#/auto-node',
    label: 'AutoNode',
    description: 'Side assistant building your graph',
    icon: Sparkles,
    badge: 'v-Ai',
    shortcut: 'Alt+3',
  },
  {
    id: 'help',
    hash: '#/help',
    label: 'Help',
    description: 'Guides, shortcuts & v-Ai prompts',
    icon: BookOpen,
    badge: null,
    shortcut: 'Alt+4',
  },
];

/**
 * ProductTabs - Compact, scalable top-left workspace switcher dropdown
 * plus theme toggle. Keeps a fixed narrow footprint regardless of how many
 * workspaces vNodes grows to support.
 */
export default function ProductTabs({
  activeProduct,
  onSelectProduct,
  theme = 'dark',
  onToggleTheme,
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [focusedIndex, setFocusedIndex] = useState(0);
  const containerRef = useRef(null);
  const triggerRef = useRef(null);
  const itemRefs = useRef([]);

  const activeWorkspace =
    WORKSPACES.find((w) => w.id === activeProduct) || WORKSPACES[0];
  const ActiveIcon = activeWorkspace.icon;
  const isLight = theme === 'light';

  const openMenu = useCallback(() => {
    const idx = WORKSPACES.findIndex((w) => w.id === activeProduct);
    setFocusedIndex(idx >= 0 ? idx : 0);
    setIsOpen(true);
  }, [activeProduct]);

  const closeMenu = useCallback((restoreFocus = false) => {
    setIsOpen(false);
    if (restoreFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    itemRefs.current[focusedIndex]?.focus();
  }, [isOpen, focusedIndex]);

  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        closeMenu(false);
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeMenu(true);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, closeMenu]);

  const handleTriggerKeyDown = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (isOpen) {
        closeMenu(true);
      } else {
        openMenu();
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setFocusedIndex(WORKSPACES.length - 1);
      setIsOpen(true);
    }
  };

  const handleMenuKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setFocusedIndex((prev) => (prev + 1) % WORKSPACES.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setFocusedIndex((prev) => (prev - 1 + WORKSPACES.length) % WORKSPACES.length);
    } else if (e.key === 'Home') {
      e.preventDefault();
      setFocusedIndex(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setFocusedIndex(WORKSPACES.length - 1);
    } else if (e.key === 'Tab') {
      closeMenu(false);
    }
  };

  const handleSelect = (workspaceId) => {
    closeMenu(true);
    onSelectProduct(workspaceId);
  };

  return (
    <nav className="product-tabs" aria-label="Workspace switcher" ref={containerRef}>
      <span className="product-brand">vNodes</span>
      <div className="product-tabs-divider" />

      <div className="product-switcher">
        <button
          ref={triggerRef}
          type="button"
          className={`product-switcher-trigger ${isOpen ? 'is-open' : ''}`}
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          aria-controls="product-switcher-listbox"
          aria-label={`Workspace: ${activeWorkspace.label}. Click to switch.`}
          title="Switch workspace (Alt+1..4)"
          onClick={() => (isOpen ? closeMenu(false) : openMenu())}
          onKeyDown={handleTriggerKeyDown}
        >
          <ActiveIcon size={14} className="product-switcher-icon" />
          <span className="product-switcher-label">{activeWorkspace.label}</span>
          {activeWorkspace.badge && (
            <span className="product-tab-badge">{activeWorkspace.badge}</span>
          )}
          <ChevronDown size={13} className="product-switcher-chevron" />
        </button>

        {isOpen && (
          <div
            id="product-switcher-listbox"
            className="product-switcher-menu"
            role="listbox"
            aria-label="Workspaces"
            onKeyDown={handleMenuKeyDown}
          >
            <div className="product-switcher-menu-header">Workspaces</div>
            {WORKSPACES.map((workspace, index) => {
              const Icon = workspace.icon;
              const isActive = workspace.id === activeProduct;
              return (
                <button
                  key={workspace.id}
                  ref={(el) => {
                    itemRefs.current[index] = el;
                  }}
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  className={`product-switcher-item ${isActive ? 'active' : ''}`}
                  onClick={() => handleSelect(workspace.id)}
                  onMouseEnter={() => setFocusedIndex(index)}
                >
                  <span className="product-switcher-item-icon">
                    <Icon size={15} />
                  </span>
                  <span className="product-switcher-item-body">
                    <span className="product-switcher-item-title-row">
                      <span className="product-switcher-item-title">{workspace.label}</span>
                      {workspace.badge && (
                        <span className="product-tab-badge">{workspace.badge}</span>
                      )}
                    </span>
                    <span className="product-switcher-item-desc">
                      {workspace.description}
                    </span>
                  </span>
                  <span className="product-switcher-item-meta">
                    {isActive ? (
                      <Check size={14} className="product-switcher-check" />
                    ) : (
                      <kbd className="product-switcher-kbd">{workspace.shortcut}</kbd>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {onToggleTheme && (
        <>
          <div className="product-tabs-divider" />
          <div className="product-header-tools">
            <button
              type="button"
              className="product-theme-btn"
              onClick={onToggleTheme}
              title={isLight ? 'Switch to dark mode' : 'Switch to light mode'}
              aria-label={isLight ? 'Switch to dark mode' : 'Switch to light mode'}
            >
              {isLight ? <Moon size={14} /> : <Sun size={14} />}
            </button>
          </div>
        </>
      )}
    </nav>
  );
}
