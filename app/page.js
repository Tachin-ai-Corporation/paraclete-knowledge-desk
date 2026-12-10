'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useCopilot } from '@/components/CopilotContext.jsx';

export default function OverviewPage() {
  const copilot = useCopilot();
  const setViewContext = copilot?.setViewContext;
  const [data, setData] = useState(null);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState([]);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/overview');
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setData(json);
    } catch (e) {
      setErr(e.message);
    }
  }, []);

  useEffect(() => {
    setViewContext?.({ page: 'overview', label: 'Knowledge Overview' });
  }, [setViewContext]);

  useEffect(() => {
    load();
    const onRefresh = () => load();
    window.addEventListener('knowledge-desk:refresh', onRefresh);
    return () => window.removeEventListener('knowledge-desk:refresh', onRefresh);
  }, [load]);

  async function runSearch(e) {
    e.preventDefault();
    if (!query.trim()) { setHits([]); return; }
    const res = await fetch(`/api/v1/search?q=${encodeURIComponent(query.trim())}`);
    const json = await res.json();
    setHits(json.hits || []);
  }

  const counts = data?.counts || {};
  const curator = data?.curator || {};

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 style={{ fontSize: '1.5rem' }}>Company Knowledge Hub</h1>
          <p className="muted" style={{ margin: '4px 0 0' }}>
            Backed by <strong>{curator.name || 'Knowledge Curator'}</strong> ({curator.role || 'knowledge-curator'}) · Project <code>{data?.org?.projectId || '—'}</code>
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <Link href="/inbox" className="btn btn-primary btn-sm">Open Curation Inbox</Link>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => copilot?.openItemChat({ page: 'overview', label: 'Knowledge Overview' })}>
            Ask Curator
          </button>
        </div>
      </div>

      {err && <div className="alert alert-danger">{err}</div>}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
        <div className="card">
          <div className="muted" style={{ fontSize: '0.8rem' }}>Curator Status</div>
          <div style={{ fontSize: '1.25rem', fontWeight: 700, marginTop: 4 }}>{curator.status || 'unknown'}</div>
        </div>
        <div className="card">
          <div className="muted" style={{ fontSize: '0.8rem' }}>Pending 1-Click Reviews</div>
          <div style={{ fontSize: '1.25rem', fontWeight: 700, marginTop: 4 }}>{counts.pendingReviews ?? 0}</div>
        </div>
        <div className="card">
          <div className="muted" style={{ fontSize: '0.8rem' }}>Open Contradictions</div>
          <div style={{ fontSize: '1.25rem', fontWeight: 700, marginTop: 4 }}>{counts.openConflicts ?? 0}</div>
        </div>
        <div className="card">
          <div className="muted" style={{ fontSize: '0.8rem' }}>Stale Sources</div>
          <div style={{ fontSize: '1.25rem', fontWeight: 700, marginTop: 4 }}>{counts.staleSources ?? 0}</div>
        </div>
        <div className="card">
          <div className="muted" style={{ fontSize: '0.8rem' }}>Published Canon</div>
          <div style={{ fontSize: '1.25rem', fontWeight: 700, marginTop: 4 }}>
            {(counts.activeSources ?? 0)} docs · {(counts.activePrecedents ?? 0)} Q&amp;As
          </div>
        </div>
      </div>

      <form onSubmit={runSearch} className="card" style={{ display: 'flex', gap: 8 }}>
        <input
          className="input"
          style={{ flex: 1 }}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search published company_sources and company_precedents…"
        />
        <button type="submit" className="btn btn-primary btn-sm">Search Canon</button>
      </form>

      {hits.length > 0 && (
        <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h2 style={{ fontSize: '1.05rem' }}>Search Matches ({hits.length})</h2>
          {hits.map((h) => (
            <div key={h.id} style={{ padding: 10, border: '1px solid var(--border)', borderRadius: 10 }}>
              <div className="muted" style={{ fontSize: '0.78rem' }}>
                <strong>{h.hitType.toUpperCase()}</strong> · {h.category} {h.isStale ? `· STALE (${h.ageDays}d)` : ''}
              </div>
              <strong>{h.title}</strong>
              <p style={{ margin: '4px 0 0', fontSize: '0.9rem' }}>{h.snippet}</p>
            </div>
          ))}
        </section>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 16 }}>
        <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h2 style={{ fontSize: '1.05rem' }}>Pending 1-Click Curation Reviews</h2>
          {!(data?.pendingReviews?.length) ? (
            <p className="muted">No staged reviews waiting right now.</p>
          ) : data.pendingReviews.map((r) => (
            <div key={r.id} style={{ padding: 10, border: '1px solid var(--border)', borderRadius: 10, display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
              <div>
                <div className="muted" style={{ fontSize: '0.76rem' }}>{r.actionType} · {r.sanitizedProposal?.category || 'general'}</div>
                <Link href={`/reviews/${r.id}`}><strong>{r.title}</strong></Link>
              </div>
              <Link href={`/reviews/${r.id}`} className="btn btn-primary btn-sm">Review</Link>
            </div>
          ))}
        </section>

        <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h2 style={{ fontSize: '1.05rem' }}>Open Contradictions &amp; Stale Sources</h2>
          {!(data?.openConflicts?.length) && !(data?.staleSources?.length) ? (
            <p className="muted">No open contradictions or stale sources.</p>
          ) : (
            <>
              {(data?.openConflicts || []).map((c) => (
                <div key={c.id} style={{ padding: 10, border: '1px solid var(--border)', borderRadius: 10 }}>
                  <div className="muted" style={{ fontSize: '0.76rem' }}>CONFLICT · {c.severity.toUpperCase()}</div>
                  <Link href="/conflicts"><strong>{c.sourceTitle}</strong> vs {c.precedentQuestion}</Link>
                </div>
              ))}
              {(data?.staleSources || []).map((s) => (
                <div key={s.id} style={{ padding: 10, border: '1px solid var(--border)', borderRadius: 10 }}>
                  <div className="muted" style={{ fontSize: '0.76rem' }}>STALE ({s.ageDays}d / {s.freshnessDays}d)</div>
                  <Link href="/sources"><strong>{s.title}</strong></Link>
                </div>
              ))}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
