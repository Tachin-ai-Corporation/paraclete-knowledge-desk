'use client';

import { useEffect, useState } from 'react';
import { useCopilot } from './CopilotContext.jsx';
import { categoryInfo, formatRelativeTime, layerInfo, originLabel } from '@/lib/kb/ui-meta.js';

export function KnowledgeDrawer({ item, onClose, onPromoted = null }) {
  const copilot = useCopilot();
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    setDetail(null);
    setNotice('');
    if (!item?.id) return;
    if (item.hitType === 'precedent' || item.question) {
      setDetail({ kind: 'precedent', data: item });
      return;
    }
    let cancelled = false;
    setLoading(true);
    fetch(`/api/v1/sources/${encodeURIComponent(item.id)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (!cancelled) setDetail({ kind: 'source', data: json?.source || item });
      })
      .catch(() => {
        if (!cancelled) setDetail({ kind: 'source', data: item });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [item]);

  if (!item) return null;
  const doc = detail?.data || item;
  const isPrecedent = detail?.kind === 'precedent' || Boolean(doc.question);
  const layer = layerInfo(doc.knowledgeLayer);
  const cat = categoryInfo(doc.category);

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
              Ask Bob about this
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
