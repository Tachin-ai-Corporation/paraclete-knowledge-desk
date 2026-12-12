'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useCopilot } from '@/components/CopilotContext.jsx';
import { DropzoneUploader } from '@/components/DropzoneUploader.jsx';
import { KnowledgeDrawer } from '@/components/KnowledgeDrawer.jsx';
import { CATEGORY_META, categoryInfo, formatRelativeTime, isRejectRecommended, layerInfo, originLabel } from '@/lib/kb/ui-meta.js';

export default function OverviewPage() {
  const copilot = useCopilot();
  const setViewContext = copilot?.setViewContext;
  const searchInputRef = useRef(null);

  const [data, setData] = useState(null);
  const [query, setQuery] = useState('');
  const [searchLayer, setSearchLayer] = useState('all');
  const [searchCat, setSearchCat] = useState('');
  const [hits, setHits] = useState([]);
  const [searched, setSearched] = useState(false);
  const [selectedItem, setSelectedItem] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const [toast, setToast] = useState('');
  const [err, setErr] = useState('');
  const [decidingId, setDecidingId] = useState('');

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

  useEffect(() => {
    const onKey = (e) => {
      if ((e.key === '/' || (e.key === 'k' && (e.metaKey || e.ctrlKey))) && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const executeSearch = useCallback(async (qVal, layerVal, catVal) => {
    const q = String(qVal ?? query).trim();
    if (!q && !catVal && layerVal === 'all') {
      setHits([]);
      setSearched(false);
      return;
    }
    const sp = new URLSearchParams();
    if (q) sp.set('q', q);
    if (layerVal && layerVal !== 'all') sp.set('layer', layerVal);
    if (catVal) sp.set('category', catVal);
    sp.set('limit', '16');
    const res = await fetch(`/api/v1/search?${sp.toString()}`);
    const json = await res.json();
    setHits(json.hits || []);
    setSearched(true);
  }, [query]);

  async function syncAllNow() {
    setSyncing(true);
    setToast('');
    try {
      const res = await fetch('/api/v1/feeders/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `Sync failed (${res.status})`);
      setToast(
        `Synced ${json.inboxFeedersChecked ?? 0} inbox feeder(s) (${json.inboxEmailsQueued ?? 0} new email(s)) and ${json.checkedSources ?? 0} Drive source(s).`,
      );
      await load();
      window.dispatchEvent(new CustomEvent('knowledge-desk:refresh'));
    } catch (e) {
      setErr(e.message);
    } finally {
      setSyncing(false);
    }
  }

  async function quickDecide(rev, extra = {}) {
    if (!rev?.id) return;
    setDecidingId(rev.id);
    setToast('');
    try {
      const payload = extra.decision
        ? extra
        : { optionId: rev.recommendedOptionId || 'opt_reject' };
      const res = await fetch(`/api/v1/reviews/${encodeURIComponent(rev.id)}/decide`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setToast(payload.decision === 'reject' ? `Rejected "${rev.title}".` : `Approved & published "${rev.title}".`);
      await load();
      window.dispatchEvent(new CustomEvent('knowledge-desk:refresh'));
    } catch (e) {
      setErr(e.message);
    } finally {
      setDecidingId('');
    }
  }

  const counts = data?.counts || {};
  const curator = data?.curator || {};
  const agentName = data?.org?.agentName || curator?.name || 'Bob';
  const catFacets = data?.facets?.byCategory || {};

  return (
    <div className="kd-stack">
      <div className="kd-hero">
        <div>
          <h1>Organizational Knowledge Hub</h1>
          <p className="kd-hero-sub">
            Curated by <strong>{agentName}</strong> · Inbox <code>{data?.org?.inboxAddress || '—'}</code> · {counts.activeFeeders ?? 0} active inbox &amp; agent feeder(s)
          </p>
        </div>
        <div className="kd-row">
          <button type="button" className="btn btn-secondary btn-sm" disabled={syncing} onClick={syncAllNow}>
            {syncing ? 'Syncing…' : 'Sync Inboxes & Drive'}
          </button>
          <Link href="/inbox" className="btn btn-primary btn-sm">
            Review Queue {counts.pendingReviews > 0 ? `(${counts.pendingReviews})` : ''}
          </Link>
        </div>
      </div>

      {toast && <div className="alert alert-success">{toast}</div>}
      {err && <div className="alert alert-danger">{err}</div>}

      {/* Dual-layer architecture overview */}
      <div className="kd-pillars">
        <section className="kd-pillar kd-pillar-core">
          <div className="kd-row" style={{ justifyContent: 'space-between' }}>
            <span className="pill pill-cyan">Strong Internal Core</span>
            <Link href="/knowledge?layer=core" style={{ fontSize: '0.85rem', fontWeight: 600 }}>Explore Core Canon →</Link>
          </div>
          <p className="muted" style={{ margin: 0, fontSize: '0.88rem' }}>
            Enduring company standards, architecture specs, policies, playbooks, and verified Q&amp;A precedents shared across every Paraclete agent.
          </p>
          <div className="kd-pillar-metrics">
            <div>
              <div className="kd-stat-num">{counts.coreSources ?? 0}</div>
              <div className="kd-stat-lbl">Core Reference Docs</div>
            </div>
            <div>
              <div className="kd-stat-num">{counts.activePrecedents ?? 0}</div>
              <div className="kd-stat-lbl">Approved Q&amp;As</div>
            </div>
            <div>
              <div className="kd-stat-num">{counts.staleSources ?? 0}</div>
              <div className="kd-stat-lbl">Needs Refresh</div>
            </div>
          </div>
        </section>

        <section className="kd-pillar kd-pillar-pulse">
          <div className="kd-row" style={{ justifyContent: 'space-between' }}>
            <span className="pill pill-running">Live Pulse · What&apos;s Going On</span>
            <Link href="/knowledge?layer=pulse" style={{ fontSize: '0.85rem', fontWeight: 600 }}>Open Live Pulse →</Link>
          </div>
          <p className="muted" style={{ margin: 0, fontSize: '0.88rem' }}>
            Continuous company awareness fed by email + attachments, operational digests, and connected Paraclete agent inboxes.
          </p>
          <div className="kd-pillar-metrics">
            <div>
              <div className="kd-stat-num">{counts.recentPulseUpdates ?? 0}</div>
              <div className="kd-stat-lbl">Updates (Last 7d)</div>
            </div>
            <div>
              <div className="kd-stat-num">{counts.pulseUpdates ?? 0}</div>
              <div className="kd-stat-lbl">Total Pulse Signals</div>
            </div>
            <div>
              <div className="kd-stat-num">{counts.activeFeeders ?? 0}</div>
              <div className="kd-stat-lbl">Connected Feeders</div>
            </div>
          </div>
        </section>
      </div>

      {/* Unified Faceted Search */}
      <section className="card kd-stack" style={{ gap: 12 }}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            executeSearch(query, searchLayer, searchCat);
          }}
          className="kd-row"
        >
          <div style={{ flex: 1, minWidth: 240, position: 'relative', display: 'flex', alignItems: 'center' }}>
            <input
              ref={searchInputRef}
              className="input"
              style={{ width: '100%', paddingRight: 52 }}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search policies, key facts, Q&As, or recent updates across Core & Pulse…"
            />
            <span className="kd-kbd" style={{ position: 'absolute', right: 10 }}>/</span>
          </div>

          <div className="kd-seg" role="group" aria-label="Filter layer">
            {[
              { id: 'all', label: 'All' },
              { id: 'core', label: 'Core Canon' },
              { id: 'pulse', label: 'Live Pulse' },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`kd-seg-btn ${searchLayer === opt.id ? 'active' : ''}`}
                onClick={() => {
                  setSearchLayer(opt.id);
                  executeSearch(query, opt.id, searchCat);
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button type="submit" className="btn btn-primary btn-sm">Search</button>
        </form>

        <div className="kd-chips">
          <button
            type="button"
            className={`kd-chip ${searchCat === '' ? 'active' : ''}`}
            onClick={() => {
              setSearchCat('');
              executeSearch(query, searchLayer, '');
            }}
          >
            All Categories
          </button>
          {Object.values(CATEGORY_META).filter((c) => c.id !== 'general').map((c) => (
            <button
              key={c.id}
              type="button"
              className={`kd-chip ${searchCat === c.id ? 'active' : ''}`}
              onClick={() => {
                setSearchCat(c.id);
                executeSearch(query, searchLayer, c.id);
              }}
            >
              {c.shortLabel}
            </button>
          ))}
        </div>

        {searched && (
          <div className="kd-stack" style={{ gap: 10, paddingTop: 6, borderTop: '1px solid var(--border)' }}>
            <div className="kd-row" style={{ justifyContent: 'space-between' }}>
              <strong style={{ fontSize: '0.92rem' }}>
                {hits.length} match{hits.length === 1 ? '' : 'es'}
              </strong>
              <button
                type="button"
                className="btn btn-ghost btn-xs"
                onClick={() => {
                  setQuery('');
                  setSearchCat('');
                  setSearchLayer('all');
                  setHits([]);
                  setSearched(false);
                }}
              >
                Clear search
              </button>
            </div>
            {hits.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>No indexed matches found for that filter. Try dropping a document below or asking {agentName}.</p>
            ) : hits.map((h) => {
              const lInfo = layerInfo(h.knowledgeLayer);
              const cInfo = categoryInfo(h.category);
              return (
                <button
                  key={`${h.hitType}_${h.id}`}
                  type="button"
                  onClick={() => setSelectedItem(h)}
                  className="kd-item-card"
                  style={{ textAlign: 'left', cursor: 'pointer', width: '100%' }}
                >
                  <div className="kd-row" style={{ justifyContent: 'space-between' }}>
                    <div className="kd-row" style={{ gap: 6 }}>
                      <span className={`pill ${lInfo.pillClass}`}>{lInfo.label}</span>
                      <span className={`pill ${cInfo.pillClass}`}>{cInfo.shortLabel}</span>
                      {h.hitType === 'precedent' && <span className="pill pill-subtle">Approved Q&amp;A</span>}
                      {h.isStale && <span className="pill pill-failed">Stale ({h.ageDays}d)</span>}
                    </div>
                    <span className="muted" style={{ fontSize: '0.78rem' }}>{h.section}</span>
                  </div>
                  <div style={{ fontWeight: 650, fontSize: '0.98rem' }}>{h.title}</div>
                  <p className="muted" style={{ margin: 0, fontSize: '0.86rem' }}>{h.abstract || h.snippet}</p>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Drag and drop anywhere or in this card */}
      <DropzoneUploader compact enableGlobalDrop={false} />

      {/* Needs Your Eye: 1-Click Reviews + Conflicts/Stale */}
      <div className="kd-pillars">
        <section className="card kd-stack" style={{ gap: 10 }}>
          <div className="kd-row" style={{ justifyContent: 'space-between' }}>
            <h2 style={{ fontSize: '1.05rem' }}>Ready for Your 1-Click Approval ({counts.pendingReviews ?? 0})</h2>
            <Link href="/inbox" style={{ fontSize: '0.84rem' }}>View all →</Link>
          </div>
          {!(data?.pendingReviews?.length) ? (
            <p className="muted" style={{ margin: 0 }}>All caught up — no pending curation approvals.</p>
          ) : data.pendingReviews.map((r) => {
            const cInfo = categoryInfo(r.sanitizedProposal?.category);
            const lInfo = layerInfo(r.sanitizedProposal?.knowledgeLayer || (r.actionType === 'publish_pulse_update' ? 'pulse' : 'core'));
            const rejectRec = isRejectRecommended(r);
            return (
              <div key={r.id} className="kd-item-card" style={{ gap: 6 }}>
                <div className="kd-row" style={{ gap: 6 }}>
                  {rejectRec ? (
                    <span className="pill pill-failed">Curator Recommends: Reject</span>
                  ) : (
                    <span className={`pill ${lInfo.pillClass}`}>{lInfo.label}</span>
                  )}
                  <span className={`pill ${cInfo.pillClass}`}>{cInfo.shortLabel}</span>
                </div>
                <Link href={`/reviews/${r.id}`} style={{ fontWeight: 650, color: 'var(--fg)' }}>{r.title}</Link>
                {r.executiveSummary && <p className="muted" style={{ margin: 0, fontSize: '0.84rem' }}>{r.executiveSummary}</p>}
                <div className="kd-row" style={{ marginTop: 4 }}>
                  {rejectRec ? (
                    <button
                      type="button"
                      className="btn btn-danger btn-xs"
                      disabled={decidingId === r.id}
                      onClick={() => quickDecide(r, { decision: 'reject' })}
                    >
                      {decidingId === r.id ? 'Rejecting…' : '1-Click Reject'}
                    </button>
                  ) : r.recommendedOptionId && (
                    <button
                      type="button"
                      className="btn btn-primary btn-xs"
                      disabled={decidingId === r.id}
                      onClick={() => quickDecide(r)}
                    >
                      {decidingId === r.id ? 'Publishing…' : 'Approve & Publish'}
                    </button>
                  )}
                  <Link href={`/reviews/${r.id}`} className="btn btn-secondary btn-xs">Inspect Diff</Link>
                </div>
              </div>
            );
          })}
        </section>

        <section className="card kd-stack" style={{ gap: 10 }}>
          <div className="kd-row" style={{ justifyContent: 'space-between' }}>
            <h2 style={{ fontSize: '1.05rem' }}>Latest from Live Pulse &amp; Alerts</h2>
            <Link href="/knowledge?layer=pulse" style={{ fontSize: '0.84rem' }}>Open Pulse →</Link>
          </div>

          {(data?.openConflicts || []).map((c) => (
            <div key={c.id} className="alert alert-warning" style={{ justifyContent: 'space-between' }}>
              <div>
                <strong>Contradiction:</strong> {c.sourceTitle} vs {c.precedentQuestion}
              </div>
              <Link href="/conflicts" className="btn btn-secondary btn-xs">Resolve</Link>
            </div>
          ))}

          {(data?.staleSources || []).slice(0, 2).map((s) => (
            <div key={s.id} className="alert alert-danger" style={{ justifyContent: 'space-between' }}>
              <div>
                <strong>Needs Refresh ({s.ageDays}d):</strong> {s.title}
              </div>
              <Link href="/conflicts" className="btn btn-secondary btn-xs">Check</Link>
            </div>
          ))}

          {!(data?.recentPulse?.length) ? (
            <p className="muted" style={{ margin: 0 }}>
              No Live Pulse updates yet. Connect other Paraclete agent inboxes under <Link href="/inbox?tab=feeders">Inbox → Feeders &amp; Sync</Link> or drop an update above.
            </p>
          ) : data.recentPulse.slice(0, 3).map((p) => (
            <button
              key={p.id}
              type="button"
              className="kd-item-card"
              onClick={() => setSelectedItem(p)}
              style={{ textAlign: 'left', cursor: 'pointer', width: '100%' }}
            >
              <div className="kd-row" style={{ justifyContent: 'space-between' }}>
                <span className="pill pill-running">{categoryInfo(p.category).shortLabel}</span>
                <span className="muted" style={{ fontSize: '0.78rem' }}>
                  {p.originAgent || originLabel(p.originType)} · {formatRelativeTime(p.updatedAt)}
                </span>
              </div>
              <strong style={{ fontSize: '0.94rem' }}>{p.title}</strong>
              {p.abstract && <div className="muted" style={{ fontSize: '0.83rem' }}>{p.abstract}</div>}
            </button>
          ))}
        </section>
      </div>

      {/* Categorical Directory */}
      <section className="kd-stack" style={{ gap: 12 }}>
        <div className="kd-row" style={{ justifyContent: 'space-between' }}>
          <div>
            <h2 style={{ fontSize: '1.12rem' }}>Browse by Knowledge Category</h2>
            <p className="muted" style={{ margin: '2px 0 0', fontSize: '0.86rem' }}>
              Organized internal knowledge pillars — click any category to review Core docs &amp; Q&amp;As, or connect sources in Inbox.
            </p>
          </div>
          <Link href="/inbox?tab=feeders" className="btn btn-secondary btn-sm">+ Connect Sources &amp; Feeders</Link>
        </div>

        <div className="kd-cat-grid">
          {Object.values(CATEGORY_META).filter((c) => c.id !== 'general').map((c) => {
            const stats = catFacets[c.id] || { coreSources: 0, precedents: 0, pulseUpdates: 0, stale: 0 };
            return (
              <Link key={c.id} href={`/knowledge?category=${c.id}`} className="kd-cat-card">
                <div>
                  <div className="kd-row" style={{ justifyContent: 'space-between' }}>
                    <span className={`pill ${c.pillClass}`}>{c.shortLabel}</span>
                    {stats.stale > 0 && <span className="pill pill-failed">{stats.stale} stale</span>}
                  </div>
                  <div style={{ fontWeight: 650, fontSize: '1rem', marginTop: 8 }}>{c.label}</div>
                  <div className="muted" style={{ fontSize: '0.78rem', marginTop: 2 }}>{c.tag}</div>
                </div>
                <div className="muted" style={{ fontSize: '0.8rem', borderTop: '1px solid var(--border)', paddingTop: 8 }}>
                  <strong>{stats.coreSources}</strong> core · <strong>{stats.precedents}</strong> Q&amp;As · <strong>{stats.pulseUpdates}</strong> pulse
                </div>
              </Link>
            );
          })}
        </div>
      </section>

      <KnowledgeDrawer item={selectedItem} onClose={() => setSelectedItem(null)} />
    </div>
  );
}
