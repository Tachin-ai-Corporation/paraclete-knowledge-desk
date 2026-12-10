'use client';

import { useCallback, useEffect, useState } from 'react';
import { useCopilot } from '@/components/CopilotContext.jsx';
import { KnowledgeDrawer } from '@/components/KnowledgeDrawer.jsx';
import { CATEGORY_META, categoryInfo } from '@/lib/kb/ui-meta.js';

export default function PrecedentsPage() {
  const copilot = useCopilot();
  const setViewContext = copilot?.setViewContext;
  const [precedents, setPrecedents] = useState([]);
  const [category, setCategory] = useState('');
  const [query, setQuery] = useState('');
  const [selectedItem, setSelectedItem] = useState(null);
  const [copiedId, setCopiedId] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const sp = category ? `?category=${encodeURIComponent(category)}` : '';
    const res = await fetch(`/api/v1/precedents${sp}`);
    const json = await res.json();
    if (res.ok) setPrecedents(json.precedents || []);
  }, [category]);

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

  function copyAnswer(p) {
    navigator.clipboard?.writeText(p.approvedAnswer || '');
    setCopiedId(p.id);
    setTimeout(() => setCopiedId(''), 1600);
  }

  const qLower = query.trim().toLowerCase();
  const filtered = precedents.filter(
    (p) => !qLower || `${p.question} ${p.approvedAnswer} ${p.topic} ${p.fallbackPosition || ''}`.toLowerCase().includes(qLower),
  );

  return (
    <div className="kd-stack">
      <div className="kd-hero">
        <div>
          <h1>Approved Q&amp;A Precedents</h1>
          <p className="kd-hero-sub">
            Sanitized canonical answers shared across Legal Desk, Support, Security, and every Paraclete agent.
          </p>
        </div>
      </div>

      <div className="card kd-stack" style={{ gap: 10 }}>
        <input
          className="input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search questions, approved answers, or topics…"
        />
        <div className="kd-chips">
          <button type="button" className={`kd-chip ${category === '' ? 'active' : ''}`} onClick={() => setCategory('')}>All Categories</button>
          {Object.values(CATEGORY_META).map((c) => (
            <button key={c.id} type="button" className={`kd-chip ${category === c.id ? 'active' : ''}`} onClick={() => setCategory(c.id)}>
              {c.shortLabel}
            </button>
          ))}
        </div>
      </div>

      <div className="kd-stack" style={{ gap: 10 }}>
        {filtered.length === 0 ? (
          <div className="card"><p className="muted" style={{ margin: 0 }}>No active precedents match this filter.</p></div>
        ) : filtered.map((p) => {
          const cInfo = categoryInfo(p.category);
          return (
            <div key={p.id} className="kd-item-card">
              <div className="kd-row" style={{ justifyContent: 'space-between' }}>
                <div className="kd-row" style={{ gap: 6 }}>
                  <span className={`pill ${cInfo.pillClass}`}>{cInfo.shortLabel}</span>
                  {p.topic && <span className="pill pill-subtle">{p.topic}</span>}
                  <span className="muted" style={{ fontSize: '0.78rem' }}>Approved by {p.approvedBy}</span>
                </div>
                <div className="kd-row" style={{ gap: 6 }}>
                  <button type="button" className="btn btn-secondary btn-xs" onClick={() => copyAnswer(p)}>
                    {copiedId === p.id ? 'Copied!' : 'Copy Answer'}
                  </button>
                  <button type="button" className="btn btn-secondary btn-xs" onClick={() => setSelectedItem({ ...p, hitType: 'precedent' })}>
                    Inspect
                  </button>
                  <button type="button" className="btn btn-ghost btn-xs" disabled={busy} onClick={() => retire(p.id)}>
                    Retire
                  </button>
                </div>
              </div>
              <div style={{ fontWeight: 650, fontSize: '1.02rem' }}>{p.question}</div>
              <p style={{ margin: 0, fontSize: '0.92rem' }}>{p.approvedAnswer}</p>
              {p.fallbackPosition && (
                <p className="muted" style={{ margin: 0, fontSize: '0.84rem' }}>
                  <strong>Fallback:</strong> {p.fallbackPosition}
                </p>
              )}
            </div>
          );
        })}
      </div>

      <KnowledgeDrawer item={selectedItem} onClose={() => setSelectedItem(null)} />
    </div>
  );
}
