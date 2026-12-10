'use client';

import { useCallback, useEffect, useState } from 'react';
import { useCopilot } from '@/components/CopilotContext.jsx';
import { CATEGORY_META, categoryInfo, formatRelativeTime } from '@/lib/kb/ui-meta.js';

const PRESET_AGENTS = [
  { agentName: 'Legal Advisor', agentRole: 'legal-advisor', defaultCategory: 'legal', defaultLayer: 'pulse', placeholder: 'legal@example.com' },
  { agentName: 'Support Specialist', agentRole: 'support-specialist', defaultCategory: 'customer', defaultLayer: 'pulse', placeholder: 'support@example.com' },
  { agentName: 'DevOps / Security Agent', agentRole: 'devops-engineer', defaultCategory: 'operations', defaultLayer: 'pulse', placeholder: 'ops@example.com' },
  { agentName: 'Executive Assistant', agentRole: 'executive-assistant', defaultCategory: 'strategy', defaultLayer: 'pulse', placeholder: 'exec@example.com' },
];

export default function FeedersPage() {
  const copilot = useCopilot();
  const setViewContext = copilot?.setViewContext;

  const [feeders, setFeeders] = useState([]);
  const [name, setName] = useState('');
  const [mailbox, setMailbox] = useState('');
  const [agentName, setAgentName] = useState('');
  const [defaultCategory, setDefaultCategory] = useState('customer');
  const [defaultLayer, setDefaultLayer] = useState('pulse');
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    const res = await fetch('/api/v1/feeders');
    if (res.ok) setFeeders((await res.json()).feeders || []);
  }, []);

  useEffect(() => {
    setViewContext?.({ page: 'feeders', label: 'Inbox & Agent Feeders' });
  }, [setViewContext]);

  useEffect(() => {
    load();
  }, [load]);

  async function addFeeder(e) {
    e.preventDefault();
    setBusy(true);
    setMsg('');
    setErr('');
    try {
      const res = await fetch('/api/v1/feeders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'agent_mailbox',
          name: name || `${agentName || mailbox} Inbox Feeder`,
          mailbox,
          agentName,
          defaultCategory,
          defaultLayer,
          includeAttachments: true,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setName('');
      setMailbox('');
      setAgentName('');
      setMsg(`Connected inbox feeder "${json.feeder?.name}" (${json.feeder?.mailbox}).`);
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function syncAll(feederId = '') {
    setSyncing(true);
    setMsg('');
    setErr('');
    try {
      const res = await fetch('/api/v1/feeders/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(feederId ? { feederId } : {}),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      const count = feederId ? json.ingestedCount : json.inboxEmailsQueued;
      setMsg(`Inbox & Drive sync complete: ${count ?? 0} new email(s) ingested with attachments.`);
      await load();
      window.dispatchEvent(new CustomEvent('knowledge-desk:refresh'));
    } catch (e) {
      setErr(e.message);
    } finally {
      setSyncing(false);
    }
  }

  async function removeFeeder(id) {
    setBusy(true);
    try {
      await fetch(`/api/v1/feeders/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="kd-stack">
      <div className="kd-hero">
        <div>
          <h1>Inboxes &amp; Paraclete Agent Feeders</h1>
          <p className="kd-hero-sub">
            Connect any Paraclete agent&apos;s Workspace mailbox as an automatic feeder into the Knowledge Base — emails and attached PDFs, DOCX, XLSX, PPTX, CSVs, and EMLs are extracted automatically.
          </p>
        </div>
        <button type="button" className="btn btn-primary btn-sm" disabled={syncing} onClick={() => syncAll()}>
          {syncing ? 'Syncing All…' : 'Sync All Inboxes & Drive Now'}
        </button>
      </div>

      {msg && <div className="alert alert-success">{msg}</div>}
      {err && <div className="alert alert-danger">{err}</div>}

      <div className="card kd-stack" style={{ gap: 12 }}>
        <div className="kd-row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ fontSize: '1.05rem' }}>Connect a Paraclete Agent Inbox Feeder</h2>
          <div className="kd-chips">
            {PRESET_AGENTS.map((p) => (
              <button
                key={p.agentRole}
                type="button"
                className="kd-chip"
                onClick={() => {
                  setAgentName(p.agentName);
                  setName(`${p.agentName} Inbox`);
                  setDefaultCategory(p.defaultCategory);
                  setDefaultLayer(p.defaultLayer);
                }}
              >
                Prefill: {p.agentName}
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={addFeeder} className="kd-row">
          <input
            className="input"
            style={{ flex: 1.5, minWidth: 210 }}
            type="email"
            value={mailbox}
            onChange={(e) => setMailbox(e.target.value)}
            placeholder="Agent Workspace email (e.g. support@example.com)"
            required
          />
          <input
            className="input"
            style={{ flex: 1, minWidth: 160 }}
            value={agentName}
            onChange={(e) => setAgentName(e.target.value)}
            placeholder="Agent name (e.g. Millie)"
          />
          <select className="select" value={defaultLayer} onChange={(e) => setDefaultLayer(e.target.value)}>
            <option value="pulse">Feed into Live Pulse</option>
            <option value="core">Feed into Core Canon</option>
          </select>
          <select className="select" value={defaultCategory} onChange={(e) => setDefaultCategory(e.target.value)}>
            {Object.values(CATEGORY_META).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>+ Add Agent Feeder</button>
        </form>
        <p className="muted" style={{ margin: 0, fontSize: '0.82rem' }}>
          In addition to Workspace mailbox polling here, every Paraclete agent also carries the universal <code>kb-feed-inbox</code> and <code>kb-submit</code> commands in its <code>company-knowledge</code> skill to push insights across GCP projects via OIDC.
        </p>
      </div>

      <div className="kd-stack" style={{ gap: 10 }}>
        <h2 style={{ fontSize: '1.08rem' }}>Active Feeders ({feeders.length})</h2>
        {feeders.length === 0 ? (
          <div className="card"><p className="muted" style={{ margin: 0 }}>No feeders configured yet.</p></div>
        ) : feeders.map((f) => {
          const cInfo = categoryInfo(f.defaultCategory);
          return (
            <div key={f.id} className="kd-item-card">
              <div className="kd-row" style={{ justifyContent: 'space-between' }}>
                <div className="kd-row" style={{ gap: 6 }}>
                  <span className={`pill ${f.kind === 'curator_mailbox' ? 'pill-cyan' : 'pill-running'}`}>
                    {f.kind === 'curator_mailbox' ? 'Curator Direct Inbox' : 'Agent Inbox Feeder'}
                  </span>
                  <span className={`pill ${cInfo.pillClass}`}>{cInfo.shortLabel}</span>
                  <span className="pill pill-subtle">{f.defaultLayer === 'pulse' ? 'Live Pulse' : 'Core Canon'}</span>
                </div>
                <div className="kd-row" style={{ gap: 6 }}>
                  <button type="button" className="btn btn-secondary btn-xs" disabled={syncing} onClick={() => syncAll(f.id)}>
                    Sync Now
                  </button>
                  {f.kind !== 'curator_mailbox' && (
                    <button type="button" className="btn btn-ghost btn-xs" disabled={busy} onClick={() => removeFeeder(f.id)}>
                      Remove
                    </button>
                  )}
                </div>
              </div>
              <div style={{ fontWeight: 650, fontSize: '1rem' }}>
                {f.name} · <code>{f.mailbox}</code>
              </div>
              <div className="muted" style={{ fontSize: '0.82rem' }}>
                Ingested {f.lastIngestedCount ?? 0} message(s) · Last sync: {f.lastSyncAt ? formatRelativeTime(f.lastSyncAt) : 'never'}
                {f.lastError && <span style={{ color: 'var(--danger)' }}> · Last error: {f.lastError}</span>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
