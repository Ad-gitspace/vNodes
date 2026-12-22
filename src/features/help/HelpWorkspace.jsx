import { useState, useRef, useCallback } from 'react';
import { Copy, Check, ArrowRight } from 'lucide-react';
import { HELP_META, HELP_SECTIONS } from './helpContent';

/**
 * HelpWorkspace - Editorial documentation & prompt playbook (#/help).
 * Reads content cleanly from helpContent.js with sticky TOC navigation,
 * one-click prompt copy buttons, and workspace deep links.
 */
export default function HelpWorkspace({ onNavigate }) {
  const [activeId, setActiveId] = useState(HELP_SECTIONS[0].id);
  const [copiedKey, setCopiedKey] = useState(null);
  const scrollRef = useRef(null);
  const copiedTimerRef = useRef(null);

  const handleJump = useCallback((sectionId) => {
    setActiveId(sectionId);
    const el = document.getElementById(`help-section-${sectionId}`);
    if (el && scrollRef.current) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  const handleScroll = useCallback(() => {
    const container = scrollRef.current;
    if (!container) return;
    const containerTop = container.getBoundingClientRect().top + 120;
    let current = HELP_SECTIONS[0].id;
    for (const section of HELP_SECTIONS) {
      const el = document.getElementById(`help-section-${section.id}`);
      if (!el) continue;
      if (el.getBoundingClientRect().top <= containerTop) {
        current = section.id;
      }
    }
    setActiveId(current);
  }, []);

  const handleCopyPrompt = useCallback((key, text) => {
    const finish = () => {
      setCopiedKey(key);
      clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => setCopiedKey(null), 1800);
    };

    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(finish).catch(finish);
    } else {
      finish();
    }
  }, []);

  return (
    <div className="help-workspace" ref={scrollRef} onScroll={handleScroll}>
      <div className="help-layout">
        <aside className="help-toc" aria-label="Guide sections">
          <div className="help-toc-label">On this page</div>
          <nav className="help-toc-nav">
            {HELP_SECTIONS.map((section) => (
              <button
                key={section.id}
                type="button"
                className={`help-toc-link ${activeId === section.id ? 'active' : ''}`}
                onClick={() => handleJump(section.id)}
              >
                {section.label}
              </button>
            ))}
          </nav>
        </aside>

        <article className="help-article">
          <header className="help-hero">
            <div className="help-eyebrow-row">
              <span className="help-eyebrow">{HELP_META.eyebrow}</span>
              <span className="help-meta-dot" aria-hidden="true" />
              <span className="help-meta-text">{HELP_META.version}</span>
              <span className="help-meta-dot" aria-hidden="true" />
              <span className="help-meta-text">{HELP_META.readTime}</span>
            </div>
            <h1 className="help-title">{HELP_META.title}</h1>
            <p className="help-subtitle">{HELP_META.subtitle}</p>
            <div className="help-hero-actions">
              <button
                type="button"
                className="nc-btn nc-btn-primary"
                onClick={() => onNavigate?.('auto-node')}
              >
                <span>Try AutoNode</span>
                <ArrowRight size={13} />
              </button>
              <button
                type="button"
                className="nc-btn nc-btn-ghost"
                onClick={() => onNavigate?.('canvas')}
              >
                <span>Open Canvas</span>
              </button>
            </div>
          </header>

          {HELP_SECTIONS.map((section) => (
            <section
              key={section.id}
              id={`help-section-${section.id}`}
              className="help-section"
            >
              <h2 className="help-section-heading">{section.heading}</h2>
              {section.lead && <p className="help-section-lead">{section.lead}</p>}

              {section.paragraphs?.map((text, idx) => (
                <p key={idx} className="help-paragraph">
                  {text}
                </p>
              ))}

              {section.highlights && (
                <div className="help-card-grid">
                  {section.highlights.map((item) => (
                    <div key={item.title} className="help-info-card">
                      <h3>{item.title}</h3>
                      <p>{item.body}</p>
                    </div>
                  ))}
                </div>
              )}

              {section.bullets && (
                <ul className="help-list">
                  {section.bullets.map((line, idx) => (
                    <li key={idx}>{line}</li>
                  ))}
                </ul>
              )}

              {section.prompts && (
                <div className="help-prompt-list">
                  <div className="help-prompt-list-label">Sample v-Ai Prompts</div>
                  {section.prompts.map((prompt, idx) => {
                    const key = `${section.id}-${idx}`;
                    const isCopied = copiedKey === key;
                    return (
                      <div key={key} className="help-prompt-card">
                        <div className="help-prompt-head">
                          <span className="help-prompt-title">{prompt.label}</span>
                          <button
                            type="button"
                            className={`help-copy-btn ${isCopied ? 'copied' : ''}`}
                            onClick={() => handleCopyPrompt(key, prompt.text)}
                            aria-label={`Copy prompt: ${prompt.label}`}
                          >
                            {isCopied ? <Check size={12} /> : <Copy size={12} />}
                            <span>{isCopied ? 'Copied' : 'Copy'}</span>
                          </button>
                        </div>
                        <p className="help-prompt-text">{prompt.text}</p>
                      </div>
                    );
                  })}
                </div>
              )}

              {section.table && (
                <div className="help-table-wrap">
                  <table className="help-table">
                    <thead>
                      <tr>
                        {section.table.columns.map((col) => (
                          <th key={col}>{col}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {section.table.rows.map((row, rIdx) => (
                        <tr key={rIdx}>
                          <td>
                            <kbd className="help-kbd">{row[0]}</kbd>
                          </td>
                          <td>{row[1]}</td>
                          <td className="help-table-scope">{row[2]}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {section.action && (
                <div className="help-section-action">
                  <button
                    type="button"
                    className="nc-btn nc-btn--sm nc-btn-ghost"
                    onClick={() => onNavigate?.(section.action.target)}
                  >
                    <span>{section.action.label}</span>
                    <ArrowRight size={12} />
                  </button>
                </div>
              )}
            </section>
          ))}
        </article>
      </div>
    </div>
  );
}
