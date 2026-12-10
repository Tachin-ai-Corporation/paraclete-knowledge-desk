'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useCopilot } from '@/components/CopilotContext.jsx';
import { formatRelativeTime } from '@/lib/kb/ui-meta.js';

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
      window.dispatchEvent(new CustomEvent('knowledge-desk:refresh'));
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
      window.dispatchEvent(new CustomEvent('knowledge-desk:refresh'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="kd-stack">
      <div className="kd-hero">
        <div>
          <h1>Contradictions &amp; Freshness Chases</h1>
          <p className="kd-hero-sub">
            Side-by-side drift comparison between updated source documents and approved Q&amp;As, plus overdue owner confirmations.
          </p>
        </div>
      </div>

      <section className="card kd-stack" style={{ gap: 12 }}>
        <h2 style={{ fontSize: '1.08rem' }}>Detected Contradictions ({conflicts.length})</h2>
        {conflicts.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>No contradictions flagged — Core Canon and Precedents are aligned.</p>
        ) : conflicts.map((c) => (
          <div key={c.id} className="redline-card">
            <div className="kd-row" style={{ justifyContent: 'space-between' }}>
              <div className="kd-row" style={{ gap: 6 }}>
                <span className={`pill ${c.severity === 'high' ? 'pill-failed' : 'pill-busy'}`}>{c.severity.toUpperCase()}</span>
                <span className={`pill ${c.status === 'open' ? 'pill-busy' : 'pill-running'}`}>{c.status}</span>
                <strong>{c.sourceTitle} vs {c.precedentQuestion}</strong>
              </div>
              <div className="kd-row" style={{ gap: 6 }}>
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
            <div className="redline-diff">
              <div className="redline-box redline-proposed">
                <span className="redline-label">Updated Source Claim</span>
                {c.sourceClaim}
              </div>
              <div className="redline-box redline-current">
                <span className="redline-label">Existing Precedent Claim</span>
                {c.precedentClaim}
              </div>
            </div>
            <div className="muted" style={{ fontSize: '0.85rem' }}>{c.explanation}</div>
          </div>
        ))}
      </section>

      <section className="card kd-stack" style={{ gap: 10 }}>
        <h2 style={{ fontSize: '1.08rem' }}>Freshness &amp; Owner Confirmations ({chases.length})</h2>
        {chases.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>All Core sources are within their freshness SLA.</p>
        ) : chases.map((ch) => (
          <div key={ch.id} className="kd-item-card" style={{ padding: 12 }}>
            <div className="kd-row" style={{ justifyContent: 'space-between' }}>
              <div>
                <strong>{ch.sourceTitle || ch.sourceId}</strong>
                <div className="muted" style={{ fontSize: '0.82rem' }}>
                  Owner: {ch.ownerEmail} · {ch.channel} · Updated {formatRelativeTime(ch.updatedAt)}
                </div>
              </div>
              <div className="kd-row" style={{ gap: 8 }}>
                <span className={`pill ${ch.status === 'pending_reply' ? 'pill-busy' : 'pill-running'}`}>{ch.status}</span>
                {ch.status === 'pending_reply' && (
                  <button type="button" className="btn btn-secondary btn-xs" disabled={busy} onClick={() => markChase(ch, 'confirmed_current')}>
                    Mark Confirmed Current
                  </button>
                )}
              </div>
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
