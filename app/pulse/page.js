'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useCopilot } from '@/components/CopilotContext.jsx';
import { DropzoneUploader } from '@/components/DropzoneUploader.jsx';
import { KnowledgeDrawer } from '@/components/KnowledgeDrawer.jsx';
import { CATEGORY_META, categoryInfo, formatRelativeTime, originLabel } from '@/lib/kb/ui-meta.js';

export default function LivePulsePage() {
  const copilot = useCopilot();
  const setViewContext = copilot?.setViewContext;

  const [items, setItems] = useState([]);
  const [category, setCategory] = useState('');
  const [days, setDays] = useState('30');
  const [query, setQuery] = useState('');
  const [selectedItem, setSelectedItem] = useState(null);
  const [promotingId, setPromotingId] = useState('');
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    const sp = new URLSearchParams();
    if (category) sp.set('category', category);
    if (days && days !== '0') sp.set('days', days);
    if (query.trim()) sp.set('q', query.trim());
    const res = await fetch(`/api/v1/pulse?${sp.toString()}`);
    if (res.ok) setItems((await res.json()).items || []);
  }, [category, days, query]);

  useEffect(() => {
    setViewContext?.({ page: 'pulse', label: "Live Pulse · What's Going On" });
  }, [setViewContext]);

  useEffect(() => {
    load();
    const onRefresh = () => load();
    window.addEventListener('knowledge-desk:refresh', onRefresh);
    return () => window.removeEventListener('knowledge-desk:refresh', onRefresh);
  }, [load]);

  async function promote(id) {
    setPromotingId(id);
    setMsg('');
    try {
      const res = await fetch(`/api/v1/pulse/${encodeURIComponent(id)}/promote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const json = await res.json();
      if (res.ok) {
        setMsg(`Promoted "${json.source?.title || id}" to Strong Internal Core.`);
        await load();
        window.dispatchEvent(new CustomEvent('knowledge-desk:refresh'));
      }
    } finally {
      setPromotingId('');
    }
  }

  return (
    <div className="kd-stack">
      <div className="kd-hero">
        <div>
          <h1>Live Pulse · What&apos;s Going On</h1>
          <p className="kd-hero-sub">
            Real-time company momentum: announcements, email digests, operational status, and signals fed by Paraclete agent inboxes.
          </p>
        </div>
        <div className="kd-row">
          <Link href="/feeders" className="btn btn-secondary btn-sm">Configure Agent Feeders</Link>
        </div>
      </div>

      {msg && <div className="alert alert-success">{msg}</div>}

      <div className="card kd-stack" style={{ gap: 10 }}>
        <div className="kd-row">
          <input
            className="input"
            style={{ flex: 1, minWidth: 220 }}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search recent updates, agent digests, or announcements…"
          />
          <div className="kd-seg" role="group" aria-label="Time window">
            {[
              { id: '7', label: '7 Days' },
              { id: '30', label: '30 Days' },
              { id: '0', label: 'All Time' },
            ].map((d) => (
              <button
                key={d.id}
                type="button"
                className={`kd-seg-btn ${days === d.id ? 'active' : ''}`}
                onClick={() => setDays(d.id)}
              >
                {d.label}
              </button>
            ))}
          </div>
        </div>
        <div className="kd-chips">
          <button type="button" className={`kd-chip ${category === '' ? 'active' : ''}`} onClick={() => setCategory('')}>All Categories</button>
          {Object.values(CATEGORY_META).map((c) => (
            <button key={c.id} type="button" className={`kd-chip ${category === c.id ? 'active' : ''}`} onClick={() => setCategory(c.id)}>
              {c.shortLabel}
            </button>
          ))}
        </div>
      </div>

      <DropzoneUploader compact defaultLayer="pulse" defaultCategory={category || 'operations'} enableGlobalDrop={false} />

      <div className="kd-stack" style={{ gap: 12 }}>
        {items.length === 0 ? (
          <div className="card">
            <p className="muted" style={{ margin: 0 }}>
              No Live Pulse updates in this window yet. Drop an announcement/update above or connect your Paraclete agents under <Link href="/feeders">Feeders &amp; Sync</Link>.
            </p>
          </div>
        ) : items.map((item) => {
          const cInfo = categoryInfo(item.category);
          return (
            <article key={item.id} className="kd-item-card">
              <div className="kd-row" style={{ justifyContent: 'space-between' }}>
                <div className="kd-row" style={{ gap: 6 }}>
                  <span className={`pill ${cInfo.pillClass}`}>{cInfo.shortLabel}</span>
                  <span className="pill pill-running">{item.originAgent || originLabel(item.originType)}</span>
                  <span className="muted" style={{ fontSize: '0.8rem' }}>{formatRelativeTime(item.updatedAt || item.createdAt)}</span>
                </div>
                <div className="kd-row" style={{ gap: 6 }}>
                  <button type="button" className="btn btn-secondary btn-xs" onClick={() => setSelectedItem(item)}>Read Full</button>
                  <button
                    type="button"
                    className="btn btn-primary btn-xs"
                    disabled={promotingId === item.id}
                    onClick={() => promote(item.id)}
                  >
                    {promotingId === item.id ? 'Promoting…' : 'Promote to Core Canon'}
                  </button>
                </div>
              </div>
              <div style={{ fontWeight: 650, fontSize: '1.05rem' }}>{item.title}</div>
              {item.abstract && <p style={{ margin: 0, fontSize: '0.9rem' }}>{item.abstract}</p>}
              {item.keyFacts?.length > 0 && (
                <ul className="kd-fact-list" style={{ marginTop: 2 }}>
                  {item.keyFacts.slice(0, 3).map((f, i) => <li key={i} className="muted">{f}</li>)}
                </ul>
              )}
            </article>
          );
        })}
      </div>

      <KnowledgeDrawer item={selectedItem} onClose={() => setSelectedItem(null)} onPromoted={() => load()} />
    </div>
  );
}
