import { Workflow, MessageSquareCode } from 'lucide-react';

/**
 * ProductTabs - Top-left workspace switcher.
 * Kept separate from the draggable/collapsible canvas toolbar so navigation
 * between vNodes products stays accessible in any toolbar state.
 */
export default function ProductTabs({ activeProduct, onSelectProduct }) {
    const tabs = [
        {
            id: 'canvas',
            label: 'Canvas',
            icon: Workflow,
            badge: null,
        },
        {
            id: 'node-chat',
            label: 'Node Chat',
            icon: MessageSquareCode,
            badge: 'WIP',
        },
    ];

    return (
        <nav className="product-tabs" aria-label="Workspace switcher">
            <span className="product-brand">vNodes</span>
            <div className="product-tabs-divider" />
            <div className="product-tabs-group" role="tablist">
                {tabs.map((tab) => {
                    const Icon = tab.icon;
                    const isActive = activeProduct === tab.id;
                    return (
                        <button
                            key={tab.id}
                            type="button"
                            role="tab"
                            aria-selected={isActive}
                            className={`product-tab-btn ${isActive ? 'active' : ''}`}
                            onClick={() => onSelectProduct(tab.id)}
                        >
                            <Icon size={14} />
                            <span>{tab.label}</span>
                            {tab.badge && (
                                <span className="product-tab-badge">{tab.badge}</span>
                            )}
                        </button>
                    );
                })}
            </div>
        </nav>
    );
}
