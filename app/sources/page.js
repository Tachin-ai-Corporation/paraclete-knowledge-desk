'use client';

import { useCallback, useEffect, useState } from 'react';
import { useCopilot } from '@/components/CopilotContext.jsx';
import { DropzoneUploader } from '@/components/DropzoneUploader.jsx';
import { KnowledgeDrawer } from '@/components/KnowledgeDrawer.jsx';
import { CATEGORY_META, categoryInfo, formatRelativeTime, originLabel } from '@/lib/kb/ui-meta.js';

export default function CoreCanonPage() {
  const copilot = useCopilot();
  const setViewContext = copilot?.setViewContext;

  const [tab, setTab] = useState('docs'); // 'docs' | 'precedents' | 'presets'
  const [category, setCategory] = useState('');
  const [freshnessFilter, setFreshnessFilter] = useState('all'); // 'all' | 'fresh' | 'stale'
  const [query, setQuery] = useState('');
  const [sources, setSources] = useState([]);
  const [precedents, setPrecedents] = useState([]);
  const [categories, setCategories] = useState([]);
  const [selectedItem, setSelectedItem] = useState(null);

  const [driveUrl, setDriveUrl] = useState('');
  const [driveTitle, setDriveTitle] = useState('');
  const [driveCat, setDriveCat] = useState('security');
  const [driveOwner, setDriveOwner] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    const cat = sp.get('category');
    const t = sp.get('tab');
    if (cat) setCategory(cat);
    if (t === 'precedents' || t === 'presets' || t === 'docs') setTab(t);
  }, []);

  const load = useCallback(async () => {
    const sp = new URLSearchParams({ layer: 'core' });
    if (category) sp.set('category', category);
    const pSp = new URLSearchParams();
    if (category) pSp.set('category', category);

    const [sRes, pRes, cRes] = await Promise.all([
      fetch(`/api/v1/sources?${sp.toString()}`),
      fetch(`/api/v1/precedents?${pSp.toString()}`),
      fetch('/api/v1/categories'),
    ]);
    if (sRes.ok) setSources(((await sRes.json()).sources || []).filter((s) => s.kind !== 'drive_folder'));
    if (pRes.ok) setPrecedents((await pRes.json()).precedents || []);
    if (cRes.ok) setCategories((await cRes.json()).categories || []);
  }, [category]);

  useEffect(() => {
    setViewContext?.({ page: 'sources', label: 'Core Canon Library', category: category || 'all' });
  }, [setViewContext, category]);

  useEffect(() => {
    load();
    const onRefresh = () => load();
    window.addEventListener('knowledge-desk:refresh', onRefresh);
    return () => window.removeEventListener('knowledge-desk:refresh', onRefresh);
  }, [load]);

  async function connectDrive(e) {
    e.preventDefault();
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const res = await fetch('/api/v1/sources', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          drive: driveUrl,
          title: driveTitle,
          category: driveCat,
          ownerEmail: driveOwner,
          knowledgeLayer: 'core',
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setDriveUrl('');
      setDriveTitle('');
      setMsg(`Connected Drive source (${json.submission?.submissionNumber || 'queued'}).`);
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function addPresetSource(preset) {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const res = await fetch('/api/v1/categories/sources', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          presetId: preset.id,
          category: preset.category,
          knowledgeLayer: preset.knowledgeLayer || 'core',
          title: preset.title,
          content: `# ${preset.title}\n\nPlaceholder canonical definition under ${preset.category}. Connect your authoritative Drive link or drop the document file here to replace with your organization's live specification.`,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setMsg(`Added "${preset.title}" under ${categoryInfo(preset.category).label}.`);
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  const qLower = query.trim().toLowerCase();
  const visibleSources = sources
    .filter((s) => freshnessFilter === 'all' || (freshnessFilter === 'stale' ? s.isStale : !s.isStale))
    .filter((s) => !qLower || `${s.title} ${s.abstract} ${(s.keyFacts || []).join(' ')} ${(s.tags || []).join(' ')}`.toLowerCase().includes(qLower));

  const visiblePrecedents = precedents.filter(
    (p) => !qLower || `${p.question} ${p.approvedAnswer} ${p.topic} ${p.fallbackPosition || ''}`.toLowerCase().includes(qLower),
  );

  return (
    <div className="kd-stack">
      <div className="kd-hero">
        <div>
          <h1>Strong Internal Core</h1>
          <p className="kd-hero-sub">
            Authoritative company sources, technical standards, playbooks, and human-approved Q&amp;A precedents.
          </p>
        </div>

        <div className="kd-seg" role="tablist" aria-label="Core canon views">
          <button type="button" className={`kd-seg-btn ${tab === 'docs' ? 'active' : ''}`} onClick={() => setTab('docs')}>
            Reference Docs ({visibleSources.length})
          </button>
          <button type="button" className={`kd-seg-btn ${tab === 'precedents' ? 'active' : ''}`} onClick={() => setTab('precedents')}>
            Approved Q&amp;As ({visiblePrecedents.length})
          </button>
          <button type="button" className={`kd-seg-btn ${tab === 'presets' ? 'active' : ''}`} onClick={() => setTab('presets')}>
            + Categorical Sources
          </button>
        </div>
      </div>

      {msg && <div className="alert alert-success">{msg}</div>}
      {err && <div className="alert alert-danger">{err}</div>}

      {/* Category & Search Filters */}
      <div className="card kd-stack" style={{ gap: 10 }}>
        <div className="kd-row">
          <input
            className="input"
            style={{ flex: 1, minWidth: 220 }}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter core documents, key facts, or Q&A precedents…"
          />
          {tab === 'docs' && (
            <div className="kd-seg">
              {[
                { id: 'all', label: 'All Health' },
                { id: 'fresh', label: 'Fresh' },
                { id: 'stale', label: 'Needs Refresh' },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`kd-seg-btn ${freshnessFilter === f.id ? 'active' : ''}`}
                  onClick={() => setFreshnessFilter(f.id)}
                >
                  {f.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="kd-chips">
          <button type="button" className={`kd-chip ${category === '' ? 'active' : ''}`} onClick={() => setCategory('')}>
            All Categories
          </button>
          {Object.values(CATEGORY_META).map((c) => (
            <button
              key={c.id}
              type="button"
              className={`kd-chip ${category === c.id ? 'active' : ''}`}
              onClick={() => setCategory(c.id)}
            >
              {c.shortLabel}
            </button>
          ))}
        </div>
      </div>

      {tab === 'docs' && (
        <div className="kd-stack" style={{ gap: 14 }}>
          <DropzoneUploader compact defaultLayer="core" defaultCategory={category || 'general'} enableGlobalDrop={false} />
          {visibleSources.length === 0 ? (
            <div className="card">
              <p className="muted" style={{ margin: 0 }}>No Core reference documents match this filter yet. Drop a file above or add one under + Categorical Sources.</p>
            </div>
          ) : (
            <div className="kd-pillars">
              {visibleSources.map((s) => {
                const cInfo = categoryInfo(s.category);
                return (
                  <button
                    key={s.id}
                    type="button"
                    className="kd-item-card"
                    style={{ textAlign: 'left', cursor: 'pointer' }}
                    onClick={() => setSelectedItem(s)}
                  >
                    <div className="kd-row" style={{ justifyContent: 'space-between' }}>
                      <span className={`pill ${cInfo.pillClass}`}>{cInfo.shortLabel}</span>
                      {s.isStale ? (
                        <span className="pill pill-failed">Stale ({s.ageDays}d / {s.freshnessDays}d)</span>
                      ) : (
                        <span className="pill pill-running">Fresh ({s.ageDays ?? 0}d)</span>
                      )}
                    </div>
                    <div style={{ fontWeight: 650, fontSize: '1.02rem' }}>{s.title}</div>
                    {s.abstract && <p className="muted" style={{ margin: 0, fontSize: '0.86rem' }}>{s.abstract}</p>}
                    {s.keyFacts?.length > 0 && (
                      <div className="muted" style={{ fontSize: '0.8rem' }}>
                        <strong>Top fact:</strong> {s.keyFacts[0]}
                      </div>
                    )}
                    <div className="muted" style={{ fontSize: '0.78rem', marginTop: 'auto', paddingTop: 6, borderTop: '1px solid var(--border)' }}>
                      {originLabel(s.originType || s.kind)} · {s.ownerEmail || s.departmentOwner || 'Unassigned owner'} · {formatRelativeTime(s.updatedAt)}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {tab === 'precedents' && (
        <div className="kd-stack" style={{ gap: 12 }}>
          {visiblePrecedents.length === 0 ? (
            <div className="card"><p className="muted" style={{ margin: 0 }}>No approved Q&amp;A precedents match this filter.</p></div>
          ) : visiblePrecedents.map((p) => {
            const cInfo = categoryInfo(p.category);
            return (
              <div key={p.id} className="kd-item-card">
                <div className="kd-row" style={{ justifyContent: 'space-between' }}>
                  <div className="kd-row" style={{ gap: 6 }}>
                    <span className={`pill ${cInfo.pillClass}`}>{cInfo.shortLabel}</span>
                    {p.topic && <span className="pill pill-subtle">{p.topic}</span>}
                  </div>
                  <button type="button" className="btn btn-secondary btn-xs" onClick={() => setSelectedItem({ ...p, hitType: 'precedent' })}>
                    Inspect
                  </button>
                </div>
                <div style={{ fontWeight: 650, fontSize: '1rem' }}>{p.question}</div>
                <p style={{ margin: 0, fontSize: '0.9rem' }}>{p.approvedAnswer}</p>
                {p.fallbackPosition && <p className="muted" style={{ margin: 0, fontSize: '0.84rem' }}>Fallback: {p.fallbackPosition}</p>}
              </div>
            );
          })}
        </div>
      )}

      {tab === 'presets' && (
        <div className="kd-stack" style={{ gap: 16 }}>
          <form onSubmit={connectDrive} className="card kd-stack" style={{ gap: 10 }}>
            <h2 style={{ fontSize: '1.05rem' }}>Connect Authoritative Google Drive Folder, Doc, or Q&amp;A Sheet</h2>
            <div className="kd-row">
              <input className="input" style={{ flex: 2, minWidth: 220 }} value={driveUrl} onChange={(e) => setDriveUrl(e.target.value)} placeholder="Google Drive folder, Doc, or Sheet URL / ID" required />
              <input className="input" style={{ flex: 1, minWidth: 160 }} value={driveTitle} onChange={(e) => setDriveTitle(e.target.value)} placeholder="Display title" />
              <input className="input" style={{ flex: 1, minWidth: 160 }} value={driveOwner} onChange={(e) => setDriveOwner(e.target.value)} placeholder="Owner email" />
              <select className="select" value={driveCat} onChange={(e) => setDriveCat(e.target.value)}>
                {Object.values(CATEGORY_META).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>Connect Drive Target</button>
            </div>
          </form>

          <div className="kd-pillars">
            {categories.filter((c) => c.suggestedSources?.length > 0).map((cat) => (
              <div key={cat.id} className="card kd-stack" style={{ gap: 10 }}>
                <div className="kd-row" style={{ justifyContent: 'space-between' }}>
                  <div>
                    <div style={{ fontWeight: 650, fontSize: '1rem' }}>{cat.label}</div>
                    <div className="muted" style={{ fontSize: '0.82rem' }}>{cat.description}</div>
                  </div>
                  <span className="pill pill-subtle">SLA: {cat.coreFreshnessDays}d</span>
                </div>
                {cat.suggestedSources.map((preset) => (
                  <div key={preset.id} className="kd-item-card" style={{ padding: 12, background: 'var(--surface-2)' }}>
                    <div className="kd-row" style={{ justifyContent: 'space-between' }}>
                      <div>
                        <div style={{ fontWeight: 600, fontSize: '0.92rem' }}>{preset.title}</div>
                        <div className="muted" style={{ fontSize: '0.78rem' }}>
                          {preset.knowledgeLayer === 'pulse' ? 'Live Pulse' : 'Core Canon'} · Owner role: {preset.ownerRole}
                        </div>
                      </div>
                      {preset.connected ? (
                        <span className="pill pill-running">Active</span>
                      ) : (
                        <button type="button" className="btn btn-secondary btn-xs" disabled={busy} onClick={() => addPresetSource(preset)}>
                          + Add Source
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}

      <KnowledgeDrawer item={selectedItem} onClose={() => setSelectedItem(null)} />
    </div>
  );
}
