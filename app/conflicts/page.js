'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useCopilot } from '@/components/CopilotContext.jsx';
import { formatRelativeTime } from '@/lib/kb/ui-meta.js';

export default function ConflictsAndAuditPage() {
  const copilot = useCopilot();
  const setViewContext = copilot?.setViewContext;

  const [tab, setTab] = useState('conflicts'); // 'conflicts' | 'audit'
  const [conflicts, setConflicts] = useState([]);
  const [chases, setChases] = useState([]);
  const [events, setEvents] = useState([]);
  const [verification, setVerification] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    if (sp.get('tab') === 'audit') setTab('audit');
  }, []);

  const switchTab = (next) => {
    setTab(next);
    if (typeof window !== 'undefined') {
      const qs = next === 'audit' ? '?tab=audit' : '';
      window.history.replaceState({}, '', `/conflicts${qs}`);
    }
  };

  const load = useCallback(async () => {
    const [cRes, chRes, aRes] = await Promise.all([
      fetch('/api/v1/conflicts'),
      fetch('/api/v1/chases'),
      fetch('/api/v1/audit/events?limit=100'),
    ]);
    if (cRes.ok) setConflicts((await cRes.json()).conflicts || []);
    if (chRes.ok) setChases((await chRes.json()).chases || []);
    if (aRes.ok) setEvents((await aRes.json()).events || []);
  }, []);

  useEffect(() => {
    setViewContext?.({
      page: tab === 'audit' ? 'audit' : 'conflicts',
      label: tab === 'audit' ? 'Conflicts & Audit · Audit Ledger' : 'Conflicts & Freshness',
    });
  }, [setViewContext, tab]);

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

  async function verifyIntegrity() {
    setBusy(true);
    try {
      const res = await fetch('/api/v1/audit/verify');
      const json = await res.json();
      setVerification(json);
    } finally {
      setBusy(false);
    }
  }

  const openAlertsCount = conflicts.filter((c) => c.status === 'open').length + chases.filter((c) => c.status === 'pending_reply').length;

  return (
    <div className="kd-stack">
      <div className="kd-hero">
        <div>
          <h1>Conflicts &amp; Audit</h1>
          <p className="kd-hero-sub">
            Resolve document drift and overdue owner confirmations, or inspect the tamper-evident SHA-256 audit ledger.
          </p>
        </div>

        <div className="kd-row" style={{ gap: 10 }}>
          <div className="kd-seg" role="tablist" aria-label="Conflicts and Audit sections">
            <button type="button" className={`kd-seg-btn ${tab === 'conflicts' ? 'active' : ''}`} onClick={() => switchTab('conflicts')}>
              Conflicts &amp; Freshness ({openAlertsCount})
            </button>
            <button type="button" className={`kd-seg-btn ${tab === 'audit' ? 'active' : ''}`} onClick={() => switchTab('audit')}>
              Audit Ledger ({events.length})
            </button>
          </div>
          {tab === 'audit' && (
            <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={verifyIntegrity}>
              {busy ? 'Verifying…' : 'Verify Chain Integrity'}
            </button>
          )}
        </div>
      </div>

      {tab === 'conflicts' && (
        <>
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
        </>
      )}

      {tab === 'audit' && (
        <>
          {verification && (
            <div className={`alert ${verification.verified ? 'alert-success' : 'alert-danger'}`}>
              Chain Verification: <strong>{verification.verified ? 'VERIFIED INTACT' : 'MISMATCH'}</strong> · {verification.checkedEvents} event(s) across {verification.checkedDays} day(s).
            </div>
          )}

          <div className="card kd-stack" style={{ gap: 8 }}>
            {events.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>No audit events recorded yet.</p>
            ) : events.map((e) => (
              <div key={e.eventId} style={{ padding: '10px 4px', borderBottom: '1px solid var(--border)', fontSize: '0.88rem' }}>
                <div className="kd-row" style={{ justifyContent: 'space-between' }}>
                  <strong>{e.action}</strong>
                  <span className="muted" style={{ fontSize: '0.78rem' }}>{e.timestamp}</span>
                </div>
                <div style={{ marginTop: 2 }}>{e.summary}</div>
                <div className="muted" style={{ fontSize: '0.74rem', fontFamily: 'var(--font-mono)', marginTop: 2 }}>
                  seq={e.seq} · sha256={e.eventHash}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
