'use client';

import { useEffect, useState } from 'react';
import { useCopilot } from './CopilotContext.jsx';
import { categoryInfo, formatRelativeTime, layerInfo, originLabel } from '@/lib/kb/ui-meta.js';

export function KnowledgeDrawer({ item, onClose, onPromoted = null }) {
  const copilot = useCopilot();
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [noteText, setNoteText] = useState('');
  const [noteBusy, setNoteBusy] = useState(false);
  const [deletingNoteId, setDeletingNoteId] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    setDetail(null);
    setNotice('');
    setNoteText('');
    if (!item?.id) return;
    const isPrec = item.hitType === 'precedent' || Boolean(item.question);
    let cancelled = false;
    setLoading(true);
    const url = isPrec
      ? `/api/v1/precedents/${encodeURIComponent(item.id)}`
      : `/api/v1/sources/${encodeURIComponent(item.id)}`;
    fetch(url)
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (cancelled) return;
        const loaded = isPrec ? (json?.precedent || item) : (json?.source || item);
        setDetail({ kind: isPrec ? 'precedent' : 'source', data: loaded });
      })
      .catch(() => {
        if (!cancelled) setDetail({ kind: isPrec ? 'precedent' : 'source', data: item });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [item]);

  if (!item) return null;
  const doc = detail?.data || item;
  const isPrecedent = detail?.kind === 'precedent' || item.hitType === 'precedent' || Boolean(doc.question);
  const itemKind = isPrecedent ? 'precedent' : 'source';
  const notes = Array.isArray(doc.notes) ? doc.notes : [];
  const layer = layerInfo(doc.knowledgeLayer);
  const cat = categoryInfo(doc.category);
  const curatorLabel = copilot?.agentName || 'Knowledge Curator';

  async function promoteToCore() {
    if (!doc?.id) return;
    setBusy(true);
    setNotice('');
    try {
      const res = await fetch(`/api/v1/pulse/${encodeURIComponent(doc.id)}/promote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setDetail({ kind: 'source', data: json.source });
      setNotice('Promoted to Strong Internal Core Canon.');
      window.dispatchEvent(new CustomEvent('knowledge-desk:refresh'));
      onPromoted?.(json.source);
    } catch (e) {
      setNotice(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleAddNote(e) {
    e.preventDefault();
    const text = noteText.trim();
    if (!text || !doc?.id) return;
    setNoteBusy(true);
    setNotice('');
    try {
      const res = await fetch('/api/v1/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId: doc.id, kind: itemKind, text }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setDetail((prev) => ({
        kind: itemKind,
        data: { ...(prev?.data || doc), notes: json.notes || [], noteCount: (json.notes || []).length },
      }));
      setNoteText('');
      setNotice('Note added.');
      window.dispatchEvent(new CustomEvent('knowledge-desk:refresh'));
    } catch (err) {
      setNotice(err.message);
    } finally {
      setNoteBusy(false);
    }
  }

  async function handleDeleteNote(noteId) {
    if (!doc?.id || !noteId) return;
    setDeletingNoteId(noteId);
    setNotice('');
    try {
      const res = await fetch('/api/v1/notes', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId: doc.id, kind: itemKind, noteId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setDetail((prev) => ({
        kind: itemKind,
        data: { ...(prev?.data || doc), notes: json.notes || [], noteCount: (json.notes || []).length },
      }));
      window.dispatchEvent(new CustomEvent('knowledge-desk:refresh'));
    } catch (err) {
      setNotice(err.message);
    } finally {
      setDeletingNoteId('');
    }
  }

  return (
    <div className="kd-drawer-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label={doc.title || doc.question}>
      <div className="kd-drawer-panel" onClick={(e) => e.stopPropagation()}>
        <div className="kd-drawer-head">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
            <div className="kd-row" style={{ gap: 6 }}>
              <span className={`pill ${layer.pillClass}`}>{layer.label}</span>
              <span className={`pill ${cat.pillClass}`}>{cat.shortLabel}</span>
              {doc.isStale && <span className="pill pill-failed">Needs Refresh ({doc.ageDays}d)</span>}
              {!isPrecedent && !doc.isStale && doc.ageDays !== null && doc.ageDays !== undefined && (
                <span className="pill pill-subtle">Verified {doc.ageDays === 0 ? 'today' : `${doc.ageDays}d ago`}</span>
              )}
              {notes.length > 0 && (
                <span className="pill pill-subtle">{notes.length} note{notes.length === 1 ? '' : 's'}</span>
              )}
            </div>
            <h2 style={{ fontSize: '1.2rem' }}>{doc.title || doc.question}</h2>
            <div className="muted" style={{ fontSize: '0.82rem' }}>
              {isPrecedent
                ? `Approved by ${doc.approvedBy || 'Curator'} · ${originLabel(doc.sourceOrigin)}`
                : `${originLabel(doc.originType || doc.kind)}${doc.originAgent ? ` (${doc.originAgent})` : ''} · Updated ${formatRelativeTime(doc.updatedAt || doc.syncedAt)}`}
            </div>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close reader">Close</button>
        </div>

        <div className="kd-drawer-body">
          {notice && <div className="alert alert-info">{notice}</div>}
          {loading && <p className="muted">Loading full structured knowledge…</p>}

          {isPrecedent ? (
            <>
              <div className="card" style={{ padding: 14, background: 'var(--surface-2)' }}>
                <div className="muted" style={{ fontSize: '0.76rem', fontWeight: 700, textTransform: 'uppercase' }}>Approved Answer</div>
                <p style={{ margin: '6px 0 0' }}>{doc.approvedAnswer || doc.snippet}</p>
              </div>
              {doc.fallbackPosition && (
                <div className="card" style={{ padding: 14 }}>
                  <div className="muted" style={{ fontSize: '0.76rem', fontWeight: 700, textTransform: 'uppercase' }}>Fallback Position</div>
                  <p style={{ margin: '6px 0 0' }}>{doc.fallbackPosition}</p>
                </div>
              )}
            </>
          ) : (
            <>
              {(doc.abstract || doc.summary) && (
                <div className="card" style={{ padding: 14, background: 'var(--surface-2)' }}>
                  <div className="muted" style={{ fontSize: '0.76rem', fontWeight: 700, textTransform: 'uppercase' }}>Executive Abstract</div>
                  <p style={{ margin: '6px 0 0' }}>{doc.abstract || doc.summary}</p>
                </div>
              )}

              {doc.keyFacts?.length > 0 && (
                <div className="card" style={{ padding: 14 }}>
                  <div className="muted" style={{ fontSize: '0.76rem', fontWeight: 700, textTransform: 'uppercase', marginBottom: 8 }}>
                    Key Atomic Facts ({doc.keyFacts.length})
                  </div>
                  <ul className="kd-fact-list">
                    {doc.keyFacts.map((fact, idx) => <li key={idx}>{fact}</li>)}
                  </ul>
                </div>
              )}

              {doc.chunks?.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div className="muted" style={{ fontSize: '0.76rem', fontWeight: 700, textTransform: 'uppercase' }}>
                    Indexed Sections ({doc.chunks.length})
                  </div>
                  {doc.chunks.map((chunk, i) => (
                    <div key={i} className="card" style={{ padding: 14 }}>
                      <div style={{ fontWeight: 650, fontSize: '0.92rem', marginBottom: 6 }}>
                        {chunk.section || chunk.heading || `Section ${i + 1}`}
                      </div>
                      <pre style={{ margin: 0, whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: '0.86rem', lineHeight: 1.55 }}>
                        {chunk.text}
                      </pre>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {/* Per-item Human Review Notes */}
          <section className="card kd-stack" style={{ padding: 14, gap: 10, background: 'var(--surface-2)' }}>
            <div className="kd-row" style={{ justifyContent: 'space-between' }}>
              <div className="muted" style={{ fontSize: '0.76rem', fontWeight: 700, textTransform: 'uppercase' }}>
                Notes &amp; Review Annotations ({notes.length})
              </div>
              <span className="muted" style={{ fontSize: '0.76rem' }}>Visible to reviewers &amp; agents</span>
            </div>

            {notes.length === 0 ? (
              <p className="muted" style={{ margin: 0, fontSize: '0.84rem' }}>
                No notes yet. Add context, caveats, or verification reminders for this knowledge item.
              </p>
            ) : (
              <div className="kd-stack" style={{ gap: 8 }}>
                {notes.map((n) => (
                  <div key={n.id} className="card" style={{ padding: 10, background: 'var(--surface)' }}>
                    <div className="kd-row" style={{ justifyContent: 'space-between', marginBottom: 4 }}>
                      <span style={{ fontSize: '0.8rem', fontWeight: 600 }}>
                        {n.authorName || n.authorEmail || 'Reviewer'} · <span className="muted" style={{ fontWeight: 400 }}>{formatRelativeTime(n.createdAt)}</span>
                      </span>
                      <button
                        type="button"
                        className="btn btn-ghost btn-xs"
                        disabled={deletingNoteId === n.id}
                        onClick={() => handleDeleteNote(n.id)}
                      >
                        {deletingNoteId === n.id ? 'Removing…' : 'Delete'}
                      </button>
                    </div>
                    <p style={{ margin: 0, fontSize: '0.86rem', whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{n.text}</p>
                  </div>
                ))}
              </div>
            )}

            <form onSubmit={handleAddNote} className="kd-stack" style={{ gap: 8 }}>
              <textarea
                className="input"
                rows={2}
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                placeholder="Add a note, caveat, or follow-up reminder for this item…"
                maxLength={4000}
              />
              <div className="kd-row" style={{ justifyContent: 'flex-end' }}>
                <button type="submit" className="btn btn-primary btn-xs" disabled={noteBusy || !noteText.trim()}>
                  {noteBusy ? 'Saving Note…' : 'Add Note'}
                </button>
              </div>
            </form>
          </section>

          <div className="kd-row" style={{ paddingTop: 8, borderTop: '1px solid var(--border)' }}>
            {!isPrecedent && doc.knowledgeLayer === 'pulse' && (
              <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={promoteToCore}>
                {busy ? 'Promoting…' : 'Promote to Core Canon'}
              </button>
            )}
            {doc.webViewLink && (
              <a href={doc.webViewLink} target="_blank" rel="noreferrer" className="btn btn-secondary btn-sm">
                Open Original in Drive
              </a>
            )}
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => copilot?.openItemChat({ page: isPrecedent ? 'precedent' : 'source', label: doc.title || doc.question, sourceId: doc.id })}
            >
              Ask {curatorLabel} about this
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
