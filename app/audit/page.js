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
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 style={{ fontSize: '1.45rem' }}>Hash-Chained Audit Ledger</h1>
          <p className="muted" style={{ margin: '4px 0 0' }}>Daily SHA-256 chain across `kb_audit_events` and `kb_audit_days`.</p>
        </div>
        <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={verifyIntegrity}>
          Verify Integrity
        </button>
      </div>

      {verification && (
        <div className={`alert ${verification.verified ? '' : 'alert-danger'}`}>
          Integrity Check: <strong>{verification.verified ? 'VERIFIED' : 'FAILED'}</strong> · Checked {verification.checkedEvents} event(s) across {verification.checkedDays} day(s).
        </div>
      )}

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {events.length === 0 ? (
          <p className="muted">No audit events recorded yet.</p>
        ) : events.map((e) => (
          <div key={e.eventId} style={{ padding: 10, borderBottom: '1px solid var(--border)', fontSize: '0.86rem' }}>
            <div><strong>{e.action}</strong> · <span className="muted">{e.timestamp}</span></div>
            <div>{e.summary}</div>
            <div className="muted" style={{ fontSize: '0.75rem', fontFamily: 'var(--font-mono)' }}>
              seq={e.seq} · hash={e.eventHash}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
