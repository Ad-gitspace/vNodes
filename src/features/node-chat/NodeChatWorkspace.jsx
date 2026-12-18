import { ArrowLeft, GitBranch, MessageSquareCode, Layers, Terminal } from 'lucide-react';

/**
 * NodeChatWorkspace - In-progress scaffold for the node-embedded AI chat product tab.
 * Intentionally kept as a clean developer shell until implementation begins.
 */
export default function NodeChatWorkspace({ onBackToCanvas, nodeCount }) {
    const plannedModules = [
        {
            path: 'src/features/node-chat/',
            status: 'scaffolded',
            detail: 'Multi-turn chat surface inside canvas nodes with per-branch model selection.',
        },
        {
            path: 'src/utils/aiContext.js',
            status: 'planned',
            detail: 'Pure graph traversal for ancestor context assembly and cycle guards.',
        },
        {
            path: 'src/services/',
            status: 'planned',
            detail: 'BYOK client-side provider adapters (localStorage keys, streaming abort).',
        },
    ];

    return (
        <div className="wip-workspace">
            <div className="wip-card">
                <div className="wip-card-header">
                    <div className="wip-badge-row">
                        <span className="wip-status-pill">
                            <Terminal size={12} />
                            IN PROGRESS
                        </span>
                        <span className="wip-module-tag">src/features/node-chat</span>
                    </div>
                    <h1 className="wip-title">Node Chat Workspace</h1>
                    <p className="wip-subtitle">
                        Dedicated product surface for branching AI conversations inside graph nodes.
                        Currently a clean workspace shell ready for implementation.
                    </p>
                </div>

                <div className="wip-meta-strip">
                    <div className="wip-meta-item">
                        <Layers size={14} />
                        <span>Active Canvas Nodes: <strong>{nodeCount}</strong></span>
                    </div>
                    <div className="wip-meta-item">
                        <GitBranch size={14} />
                        <span>Schema Target: <code>{'{ nodes, edges, viewport }'}</code></span>
                    </div>
                </div>

                <div className="wip-module-list">
                    {plannedModules.map((mod) => (
                        <div key={mod.path} className="wip-module-row">
                            <div className="wip-module-head">
                                <code className="wip-module-path">{mod.path}</code>
                                <span className={`wip-module-state wip-module-state--${mod.status}`}>
                                    {mod.status}
                                </span>
                            </div>
                            <p className="wip-module-desc">{mod.detail}</p>
                        </div>
                    ))}
                </div>

                <div className="wip-actions">
                    <button className="wip-back-btn" onClick={onBackToCanvas}>
                        <ArrowLeft size={15} />
                        <span>Return to Canvas</span>
                    </button>
                    <span className="wip-hint">
                        <MessageSquareCode size={14} />
                        Graph state stays preserved while switching tabs.
                    </span>
                </div>
            </div>
        </div>
    );
}
