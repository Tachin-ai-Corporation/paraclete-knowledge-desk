'use client';

import { useEffect, useRef, useState } from 'react';
import { useCopilot } from './CopilotContext.jsx';
import { SafeMarkdown } from './SafeMarkdown.jsx';

function quickSuggestions(viewContext) {
  if (viewContext?.reviewId) {
    return ['Why did you flag or scrub this?', 'Reclassify category to privacy', 'Verify SLA citations verbatim'];
  }
  if (viewContext?.conflictId) {
    return ['Show exact updated source section', 'Recommend resolution option'];
  }
  if (viewContext?.submissionId) {
    return ['Summarize this submission', 'Check for duplicate precedents'];
  }
  return ['What needs curator review?', 'Summarize stale sources', 'What is our breach notification SLA?'];
}

export function CopilotDrawer() {
  const copilot = useCopilot();
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendErr, setSendErr] = useState('');
  const scroller = useRef(null);
  const inputRef = useRef(null);

  const isOpen = Boolean(copilot?.isOpen);
  const messages = copilot?.messages || [];
  const pending = copilot?.pending || null;
  const reply = copilot?.reply || null;
  const agentName = copilot?.agentName || 'Knowledge Curator';
  const viewContext = copilot?.viewContext || null;
  const items = pending ? [...messages, pending] : messages;

  useEffect(() => {
    if (isOpen && scroller.current) {
      scroller.current.scrollTop = scroller.current.scrollHeight;
    }
  }, [isOpen, items.length]);

  useEffect(() => {
    if (isOpen) requestAnimationFrame(() => inputRef.current?.focus());
  }, [isOpen]);

  if (!copilot || !isOpen) return null;

  async function submitText(text) {
    if (sending) return;
    const clean = String(text || '').trim();
    if (!clean) return;
    setSending(true);
    setSendErr('');
    const err = await copilot.sendMessage(clean);
    setSending(false);
    if (err) setSendErr(err);
    else if (text === draft) setDraft('');
  }

  return (
    <aside className="copilot-drawer" aria-label={`${agentName} Copilot`}>
      <div className="copilot-head">
        <div className="row" style={{ gap: 10 }}>
          <span className="orb" aria-hidden="true" />
          <div>
            <strong>{agentName} Copilot</strong>
            <div className="muted" style={{ fontSize: '0.75rem' }}>Direct Curator Thread</div>
          </div>
        </div>
        <div className="row" style={{ gap: 6 }}>
          {copilot.agentDashboardUrl && (
            <a href={copilot.agentDashboardUrl} target="_blank" rel="noopener noreferrer" className="btn btn-ghost btn-xs">
              Dashboard ↗
            </a>
          )}
          <button type="button" className="btn btn-ghost btn-xs" onClick={() => copilot.setIsOpen(false)} aria-label="Close Copilot">
            ✕
          </button>
        </div>
      </div>

      <div className="copilot-context-bar">
        <div className="copilot-context-label" title={viewContext?.label || 'Knowledge Desk'}>
          <span className="muted">Context:</span>{' '}
          <strong>{viewContext?.label || 'Knowledge Desk'}</strong>
        </div>
        <button
          type="button"
          className={`picker-tab ${copilot.includeContext ? 'is-active' : ''}`}
          onClick={() => copilot.setIncludeContext((v) => !v)}
        >
          Context {copilot.includeContext ? 'On' : 'Off'}
        </button>
      </div>

      <div ref={scroller} className="copilot-log" role="log" aria-label="Copilot messages">
        {copilot.loading && items.length === 0 && <p className="muted" style={{ textAlign: 'center', marginTop: 24 }}>Loading conversation…</p>}
        {!copilot.loading && items.length === 0 && (
          <div className="copilot-welcome">
            <span className="orb" style={{ width: 38, height: 38 }} aria-hidden="true" />
            <h3>Ask {agentName}</h3>
            <p className="muted">
              Ask company knowledge questions, inspect why a precedent was scrubbed, or request changes on a staged review card.
            </p>
          </div>
        )}

        {items.map((m) => {
          const fromAgent = m.from === 'agent';
          return (
            <article key={m.id} className={`copilot-msg ${fromAgent ? 'is-agent' : 'is-user'}`}>
              <div className="copilot-msg-meta">
                <span>{fromAgent ? (m.sender_name || agentName) : 'You'}</span>
                <span>{m.pending ? 'Sending…' : (m.timestamp ? new Date(m.timestamp).toLocaleTimeString() : '')}</span>
              </div>
              <div className="copilot-bubble">
                {fromAgent ? <SafeMarkdown text={m.text}>{m.text}</SafeMarkdown> : <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{m.text}</p>}
              </div>
            </article>
          );
        })}

        {reply && (
          <div className="muted" style={{ fontSize: '0.82rem', padding: '6px 4px' }}>
            {reply.kind === 'working' ? `${agentName} is working: ${reply.title}` : `${agentName} is thinking…`}
          </div>
        )}
      </div>

      <div className="copilot-foot">
        {(sendErr || copilot.error) && <div className="alert alert-danger" style={{ marginBottom: 8 }}>{sendErr || copilot.error}</div>}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
          {quickSuggestions(viewContext).map((q) => (
            <button key={q} type="button" className="btn btn-ghost btn-xs" disabled={sending} onClick={() => submitText(q)}>
              {q}
            </button>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitText(draft);
          }}
          style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}
        >
          <textarea
            ref={inputRef}
            className="input"
            rows={2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                submitText(draft);
              }
            }}
            placeholder={`Ask ${agentName}…`}
            style={{ flex: 1, resize: 'none' }}
          />
          <button type="submit" className="btn btn-primary btn-sm" disabled={sending || !draft.trim()}>
            Send
          </button>
        </form>
      </div>
    </aside>
  );
}
