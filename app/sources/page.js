'use client';

import { useCallback, useEffect, useState } from 'react';
import { useCopilot } from '@/components/CopilotContext.jsx';

export default function SourcesPage() {
  const copilot = useCopilot();
  const setViewContext = copilot?.setViewContext;
  const [sources, setSources] = useState([]);
  const [drive, setDrive] = useState('');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('security');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    const res = await fetch('/api/v1/sources');
    const json = await res.json();
    if (res.ok) setSources(json.sources || []);
  }, []);

  useEffect(() => {
    setViewContext?.({ page: 'sources', label: 'Company Sources' });
  }, [setViewContext]);

  useEffect(() => {
    load();
  }, [load]);

  async function registerDrive(e) {
    e.preventDefault();
    setBusy(true);
    setMsg('');
    try {
      const res = await fetch('/api/v1/sources', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ drive, title, category, ownerEmail }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setDrive('');
      setTitle('');
      setMsg(`Queued Drive source intake (${json.submission?.submissionNumber || 'ok'}) for Knowledge Curator.`);
      await load();
    } catch (err) {
      setMsg(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function triggerReconcile() {
    setBusy(true);
    setMsg('');
    try {
      const res = await fetch('/api/internal/cron/reconcile', { method: 'POST' });
      const json = await res.json();
      setMsg(`Reconciled ${json.checkedSources ?? 0} sources: ${json.changedFilesQueued ?? 0} changed, ${json.staleChasesOpened ?? 0} stale chases.`);
      await load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 style={{ fontSize: '1.45rem' }}>Authoritative Sources</h1>
          <p className="muted" style={{ margin: '4px 0 0' }}>Read-only mirrored reference documents from `(default)/company_sources`.</p>
        </div>
        <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={triggerReconcile}>
          Wake Curator to Sync &amp; Audit
        </button>
      </div>

      {msg && <div className="alert">{msg}</div>}

      <form onSubmit={registerDrive} className="card" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <input className="input" style={{ flex: 2, minWidth: 220 }} value={drive} onChange={(e) => setDrive(e.target.value)} placeholder="Google Drive folder, Doc, or Sheet URL / ID" required />
        <input className="input" style={{ flex: 1, minWidth: 160 }} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Optional title" />
        <input className="input" style={{ flex: 1, minWidth: 160 }} value={ownerEmail} onChange={(e) => setOwnerEmail(e.target.value)} placeholder="Owner email (for freshness)" />
        <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
          {['product', 'security', 'privacy', 'legal', 'finance', 'operations', 'general'].map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        <button type="submit" className="btn btn-secondary btn-sm" disabled={busy}>Connect Drive Target</button>
      </form>

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h2 style={{ fontSize: '1.05rem' }}>Active Sources ({sources.length})</h2>
        {sources.map((s) => (
          <div key={s.id} style={{ padding: 10, border: '1px solid var(--border)', borderRadius: 10, display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <div>
              <strong>{s.title}</strong>
              <div className="muted" style={{ fontSize: '0.8rem' }}>
                {s.category} · {s.kind} · {s.isStale ? `STALE (${s.ageDays}d / ${s.freshnessDays}d)` : `Fresh (${s.ageDays ?? 0}d)`}
                {s.ownerEmail ? ` · Owner: ${s.ownerEmail}` : ''}
              </div>
            </div>
            <span className="muted" style={{ fontSize: '0.78rem' }}>{s.driveId ? `drive:${s.driveId}` : s.id}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
