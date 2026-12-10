'use client';

import { useCallback, useEffect, useState } from 'react';
import { useCopilot } from '@/components/CopilotContext.jsx';

export default function AuditPage() {
  const copilot = useCopilot();
  const setViewContext = copilot?.setViewContext;
  const [events, setEvents] = useState([]);
  const [verification, setVerification] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch('/api/v1/audit/events?limit=100');
    const json = await res.json();
    if (res.ok) setEvents(json.events || []);
  }, []);

  useEffect(() => {
    setViewContext?.({ page: 'audit', label: 'Audit Ledger' });
  }, [setViewContext]);

  useEffect(() => {
    load();
  }, [load]);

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

  return (
    <div className="kd-stack">
      <div className="kd-hero">
        <div>
          <h1>Immutable Audit Ledger</h1>
          <p className="kd-hero-sub">Tamper-evident daily SHA-256 chain recording every upload, feeder ingest, curation approval, and promotion.</p>
        </div>
        <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={verifyIntegrity}>
          {busy ? 'Verifying…' : 'Verify Chain Integrity'}
        </button>
      </div>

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
    </div>
  );
}
