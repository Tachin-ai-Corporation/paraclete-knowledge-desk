'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useCopilot } from '@/components/CopilotContext.jsx';

export default function ConflictsPage() {
  const copilot = useCopilot();
  const setViewContext = copilot?.setViewContext;
  const [conflicts, setConflicts] = useState([]);
  const [chases, setChases] = useState([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [cRes, chRes] = await Promise.all([
      fetch('/api/v1/conflicts'),
      fetch('/api/v1/chases'),
    ]);
    if (cRes.ok) setConflicts((await cRes.json()).conflicts || []);
    if (chRes.ok) setChases((await chRes.json()).chases || []);
  }, []);

  useEffect(() => {
    setViewContext?.({ page: 'conflicts', label: 'Contradictions & Chases' });
  }, [setViewContext]);

  useEffect(() => {
    load();
  }, [load]);

  async function resolveConflict(id, resolution) {
    setBusy(true);
    try {
      await fetch(`/api/v1/conflicts/${encodeURIComponent(id)}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resolution }),
      });
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function markChase(chase, status) {
    setBusy(true);
    try {
      await fetch('/api/v1/chases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...chase, status }),
      });
      await load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div>
        <h1 style={{ fontSize: '1.45rem' }}>Contradictions &amp; Owner Chases</h1>
        <p className="muted" style={{ margin: '4px 0 0' }}>
          Side-by-side source-to-precedent drift flags and stale document owner confirmation outreach.
        </p>
      </div>

      <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <h2 style={{ fontSize: '1.05rem' }}>Contradictions ({conflicts.length})</h2>
        {conflicts.length === 0 ? (
          <p className="muted">No contradictions flagged.</p>
        ) : conflicts.map((c) => (
          <div key={c.id} style={{ padding: 12, border: '1px solid var(--border)', borderRadius: 10, display: 'grid', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <span className="muted" style={{ fontSize: '0.78rem' }}>{c.severity.toUpperCase()} · {c.status}</span>
                <div style={{ fontWeight: 600 }}>{c.sourceTitle} vs {c.precedentQuestion}</div>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                {c.reviewId && <Link href={`/reviews/${c.reviewId}`} className="btn btn-primary btn-xs">Open Review</Link>}
                <button
                  type="button"
                  className="btn btn-secondary btn-xs"
                  onClick={() => copilot?.openItemChat({ page: 'conflict', conflictId: c.id, threadId: c.copilotThreadId, label: `Conflict · ${c.sourceTitle}` })}
                >
                  Ask Curator
                </button>
                {c.status === 'open' && (
                  <button type="button" className="btn btn-ghost btn-xs" disabled={busy} onClick={() => resolveConflict(c.id, 'dismissed')}>
                    Dismiss
                  </button>
                )}
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 10 }}>
              <div style={{ padding: 8, background: 'var(--surface-2)', borderRadius: 8 }}>
                <div className="muted" style={{ fontSize: '0.75rem' }}>Updated Source Claim</div>
                <div>{c.sourceClaim}</div>
              </div>
              <div style={{ padding: 8, background: 'var(--surface-2)', borderRadius: 8 }}>
                <div className="muted" style={{ fontSize: '0.75rem' }}>Existing Precedent Claim</div>
                <div>{c.precedentClaim}</div>
              </div>
            </div>
            <div className="muted" style={{ fontSize: '0.85rem' }}>{c.explanation}</div>
          </div>
        ))}
      </section>

      <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h2 style={{ fontSize: '1.05rem' }}>Stale Owner Chases ({chases.length})</h2>
        {chases.length === 0 ? (
          <p className="muted">No stale-source owner chases recorded.</p>
        ) : chases.map((ch) => (
          <div key={ch.id} style={{ padding: 10, border: '1px solid var(--border)', borderRadius: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div>
              <strong>{ch.sourceTitle || ch.sourceId}</strong>
              <div className="muted" style={{ fontSize: '0.8rem' }}>{ch.ownerEmail} · {ch.channel} · Status: <strong>{ch.status}</strong></div>
            </div>
            {ch.status === 'pending_reply' && (
              <button type="button" className="btn btn-secondary btn-xs" disabled={busy} onClick={() => markChase(ch, 'confirmed_current')}>
                Mark Confirmed Current
              </button>
            )}
          </div>
        ))}
      </section>
    </div>
  );
}
