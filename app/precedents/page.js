'use client';

import { useCallback, useEffect, useState } from 'react';
import { useCopilot } from '@/components/CopilotContext.jsx';

export default function PrecedentsPage() {
  const copilot = useCopilot();
  const setViewContext = copilot?.setViewContext;
  const [precedents, setPrecedents] = useState([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch('/api/v1/precedents');
    const json = await res.json();
    if (res.ok) setPrecedents(json.precedents || []);
  }, []);

  useEffect(() => {
    setViewContext?.({ page: 'precedents', label: 'Canonical Precedents' });
  }, [setViewContext]);

  useEffect(() => {
    load();
  }, [load]);

  async function retire(id) {
    setBusy(true);
    try {
      await fetch(`/api/v1/precedents/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div>
        <h1 style={{ fontSize: '1.45rem' }}>Approved Q&amp;A &amp; Precedents</h1>
        <p className="muted" style={{ margin: '4px 0 0' }}>
          Sanitized canonical positions in `(default)/company_precedents` shared across all spoke Paraclete instances.
        </p>
      </div>

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {precedents.length === 0 ? (
          <p className="muted">No active precedents yet.</p>
        ) : precedents.map((p) => (
          <div key={p.id} style={{ padding: 12, border: '1px solid var(--border)', borderRadius: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
              <div>
                <div className="muted" style={{ fontSize: '0.78rem' }}>
                  {p.category} · {p.sourceOrigin} · Approved by {p.approvedBy} {p.sourceRef ? `· ${p.sourceRef}` : ''}
                </div>
                <strong>{p.question}</strong>
              </div>
              <button type="button" className="btn btn-secondary btn-xs" disabled={busy} onClick={() => retire(p.id)}>
                Retire
              </button>
            </div>
            <p style={{ margin: '6px 0 0' }}>{p.approvedAnswer}</p>
            {p.fallbackPosition && <p className="muted" style={{ margin: '4px 0 0', fontSize: '0.85rem' }}>Fallback: {p.fallbackPosition}</p>}
          </div>
        ))}
      </div>
    </div>
  );
}
