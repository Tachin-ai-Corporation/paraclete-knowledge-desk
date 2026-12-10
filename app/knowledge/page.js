'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useCopilot } from '@/components/CopilotContext.jsx';
import { DropzoneUploader } from '@/components/DropzoneUploader.jsx';
import { KnowledgeDrawer } from '@/components/KnowledgeDrawer.jsx';
import { CATEGORY_META, categoryInfo, formatRelativeTime, layerInfo, originLabel } from '@/lib/kb/ui-meta.js';

export default function KnowledgePage() {
  const copilot = useCopilot();
  const setViewContext = copilot?.setViewContext;

  const [layer, setLayer] = useState('core'); // 'core' | 'pulse' | 'all'
  const [coreView, setCoreView] = useState('docs'); // 'docs' | 'precedents' | 'presets'
  const [category, setCategory] = useState('');
  const [freshnessFilter, setFreshnessFilter] = useState('all'); // 'all' | 'fresh' | 'stale'
  const [pulseDays, setPulseDays] = useState('30');
  const [query, setQuery] = useState('');

  const [sources, setSources] = useState([]);
  const [precedents, setPrecedents] = useState([]);
  const [pulseItems, setPulseItems] = useState([]);
  const [categories, setCategories] = useState([]);
  const [selectedItem, setSelectedItem] = useState(null);

  const [driveUrl, setDriveUrl] = useState('');
  const [driveTitle, setDriveTitle] = useState('');
  const [driveCat, setDriveCat] = useState('security');
  const [driveOwner, setDriveOwner] = useState('');
  const [promotingId, setPromotingId] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    const l = sp.get('layer');
    const v = sp.get('view') || sp.get('tab');
    const cat = sp.get('category');
    if (l === 'core' || l === 'pulse' || l === 'all') setLayer(l);
    if (v === 'docs' || v === 'precedents' || v === 'presets') setCoreView(v);
    if (cat) setCategory(cat);
  }, []);

  const syncUrl = useCallback((nextLayer, nextView, nextCat) => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams();
    if (nextLayer && nextLayer !== 'core') sp.set('layer', nextLayer);
    if (nextLayer === 'core' && nextView && nextView !== 'docs') sp.set('view', nextView);
    if (nextCat) sp.set('category', nextCat);
    const qs = sp.toString();
    window.history.replaceState({}, '', `/knowledge${qs ? `?${qs}` : ''}`);
  }, []);

  const load = useCallback(async () => {
    const coreSp = new URLSearchParams({ layer: 'core' });
    const precSp = new URLSearchParams();
    const pulseSp = new URLSearchParams();
    if (category) {
      coreSp.set('category', category);
      precSp.set('category', category);
      pulseSp.set('category', category);
    }
    if (pulseDays && pulseDays !== '0') pulseSp.set('days', pulseDays);

    const [sRes, pRes, pulseRes, cRes] = await Promise.all([
      fetch(`/api/v1/sources?${coreSp.toString()}`),
      fetch(`/api/v1/precedents?${precSp.toString()}`),
      fetch(`/api/v1/pulse?${pulseSp.toString()}`),
      fetch('/api/v1/categories'),
    ]);
    if (sRes.ok) setSources(((await sRes.json()).sources || []).filter((s) => s.kind !== 'drive_folder'));
    if (pRes.ok) setPrecedents((await pRes.json()).precedents || []);
    if (pulseRes.ok) setPulseItems((await pulseRes.json()).items || []);
    if (cRes.ok) setCategories((await cRes.json()).categories || []);
  }, [category, pulseDays]);

  useEffect(() => {
    setViewContext?.({
      page: 'knowledge',
      label: layer === 'pulse' ? 'Knowledge · Live Pulse' : (layer === 'all' ? 'All Knowledge' : 'Knowledge · Core Canon'),
      category: category || 'all',
      layer,
    });
  }, [setViewContext, category, layer]);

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

  async function promotePulse(id) {
    setPromotingId(id);
    setErr('');
    setMsg('');
    try {
      const res = await fetch(`/api/v1/pulse/${encodeURIComponent(id)}/promote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setMsg(`Promoted "${json.source?.title || id}" to Strong Internal Core.`);
      await load();
      window.dispatchEvent(new CustomEvent('knowledge-desk:refresh'));
    } catch (e) {
      setErr(e.message);
    } finally {
      setPromotingId('');
    }
  }

  const qLower = query.trim().toLowerCase();
  const visibleSources = sources
    .filter((s) => freshnessFilter === 'all' || (freshnessFilter === 'stale' ? s.isStale : !s.isStale))
    .filter((s) => !qLower || `${s.title} ${s.abstract} ${(s.keyFacts || []).join(' ')} ${(s.tags || []).join(' ')}`.toLowerCase().includes(qLower));

  const visiblePrecedents = precedents.filter(
    (p) => !qLower || `${p.question} ${p.approvedAnswer} ${p.topic} ${p.fallbackPosition || ''}`.toLowerCase().includes(qLower),
  );

  const visiblePulse = pulseItems.filter(
    (p) => !qLower || `${p.title} ${p.abstract} ${(p.keyFacts || []).join(' ')} ${p.originAgent || ''}`.toLowerCase().includes(qLower),
  );

  const combinedAll = [
    ...visibleSources.map((s) => ({ ...s, _entryType: 'source' })),
    ...visiblePulse.map((p) => ({ ...p, _entryType: 'pulse' })),
    ...visiblePrecedents.map((p) => ({ ...p, _entryType: 'precedent' })),
  ].sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));

  function switchLayer(nextLayer) {
    setLayer(nextLayer);
    syncUrl(nextLayer, coreView, category);
  }

  function switchView(nextView) {
    setCoreView(nextView);
    syncUrl('core', nextView, category);
  }

  function switchCategory(nextCat) {
    setCategory(nextCat);
    syncUrl(layer, coreView, nextCat);
  }

  return (
    <div className="kd-stack">
      <div className="kd-hero">
        <div>
          <h1>Organizational Knowledge</h1>
          <p className="kd-hero-sub">
            Switch seamlessly between enduring <strong>Core Canon</strong> (docs &amp; Q&amp;A precedents) and real-time <strong>Live Pulse</strong> updates across every department.
          </p>
        </div>

        <div className="kd-seg" role="tablist" aria-label="Knowledge layer">
          <button type="button" className={`kd-seg-btn ${layer === 'core' ? 'active' : ''}`} onClick={() => switchLayer('core')}>
            Core Canon ({sources.length + precedents.length})
          </button>
          <button type="button" className={`kd-seg-btn ${layer === 'pulse' ? 'active' : ''}`} onClick={() => switchLayer('pulse')}>
            Live Pulse ({pulseItems.length})
          </button>
          <button type="button" className={`kd-seg-btn ${layer === 'all' ? 'active' : ''}`} onClick={() => switchLayer('all')}>
            All Knowledge
          </button>
        </div>
      </div>

      {msg && <div className="alert alert-success">{msg}</div>}
      {err && <div className="alert alert-danger">{err}</div>}

      {/* Shared Search + Category Filters */}
      <div className="card kd-stack" style={{ gap: 10 }}>
        <div className="kd-row">
          <input
            className="input"
            style={{ flex: 1, minWidth: 220 }}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter documents, key facts, Live Pulse signals, or Q&A precedents…"
          />

          {layer === 'core' && (
            <div className="kd-seg" role="tablist" aria-label="Core canon subviews">
              <button type="button" className={`kd-seg-btn ${coreView === 'docs' ? 'active' : ''}`} onClick={() => switchView('docs')}>
                Reference Docs ({visibleSources.length})
              </button>
              <button type="button" className={`kd-seg-btn ${coreView === 'precedents' ? 'active' : ''}`} onClick={() => switchView('precedents')}>
                Approved Q&amp;As ({visiblePrecedents.length})
              </button>
              <button type="button" className={`kd-seg-btn ${coreView === 'presets' ? 'active' : ''}`} onClick={() => switchView('presets')}>
                + Add Sources &amp; Presets
              </button>
            </div>
          )}

          {layer === 'pulse' && (
            <div className="kd-row" style={{ gap: 8 }}>
              <div className="kd-seg" role="group" aria-label="Time window">
                {[
                  { id: '7', label: '7 Days' },
                  { id: '30', label: '30 Days' },
                  { id: '0', label: 'All Time' },
                ].map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    className={`kd-seg-btn ${pulseDays === d.id ? 'active' : ''}`}
                    onClick={() => setPulseDays(d.id)}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
              <Link href="/inbox?tab=feeders" className="btn btn-secondary btn-sm">Configure Agent Feeders</Link>
            </div>
          )}
        </div>

        <div className="kd-row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <div className="kd-chips" style={{ flex: 1 }}>
            <button type="button" className={`kd-chip ${category === '' ? 'active' : ''}`} onClick={() => switchCategory('')}>
              All Categories
            </button>
            {Object.values(CATEGORY_META).map((c) => (
              <button
                key={c.id}
                type="button"
                className={`kd-chip ${category === c.id ? 'active' : ''}`}
                onClick={() => switchCategory(c.id)}
              >
                {c.shortLabel}
              </button>
            ))}
          </div>

          {layer === 'core' && coreView === 'docs' && (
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
      </div>

      {/* Inline Drag & Drop for Core or Pulse */}
      {!(layer === 'core' && coreView === 'presets') && !(layer === 'core' && coreView === 'precedents') && (
        <DropzoneUploader
          compact
          defaultLayer={layer === 'pulse' ? 'pulse' : 'core'}
          defaultCategory={category || (layer === 'pulse' ? 'operations' : 'general')}
          enableGlobalDrop={false}
        />
      )}

      {/* CORE CANON: Reference Docs */}
      {layer === 'core' && coreView === 'docs' && (
        visibleSources.length === 0 ? (
          <div className="card">
            <p className="muted" style={{ margin: 0 }}>
              No Core reference documents match this filter yet. Drop a file above or add one under <strong>+ Add Sources &amp; Presets</strong>.
            </p>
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
        )
      )}

      {/* CORE CANON: Approved Q&A Precedents */}
      {layer === 'core' && coreView === 'precedents' && (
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

      {/* CORE CANON: Add Drive Targets & Categorical Sources */}
      {layer === 'core' && coreView === 'presets' && (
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

      {/* LIVE PULSE */}
      {layer === 'pulse' && (
        <div className="kd-stack" style={{ gap: 12 }}>
          {visiblePulse.length === 0 ? (
            <div className="card">
              <p className="muted" style={{ margin: 0 }}>
                No Live Pulse updates in this window yet. Drop an announcement/update above or connect Paraclete agents in <Link href="/inbox?tab=feeders">Inbox → Feeders &amp; Sync</Link>.
              </p>
            </div>
          ) : visiblePulse.map((item) => {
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
                      onClick={() => promotePulse(item.id)}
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
      )}

      {/* ALL KNOWLEDGE (Combined View) */}
      {layer === 'all' && (
        <div className="kd-stack" style={{ gap: 12 }}>
          {combinedAll.length === 0 ? (
            <div className="card">
              <p className="muted" style={{ margin: 0 }}>No knowledge entries match your filter yet.</p>
            </div>
          ) : combinedAll.map((item) => {
            const isPrecedent = item._entryType === 'precedent';
            const lInfo = layerInfo(isPrecedent ? 'core' : (item.knowledgeLayer || (item._entryType === 'pulse' ? 'pulse' : 'core')));
            const cInfo = categoryInfo(item.category);
            return (
              <div key={`${item._entryType}_${item.id}`} className="kd-item-card">
                <div className="kd-row" style={{ justifyContent: 'space-between' }}>
                  <div className="kd-row" style={{ gap: 6 }}>
                    <span className={`pill ${lInfo.pillClass}`}>{lInfo.label}</span>
                    <span className={`pill ${cInfo.pillClass}`}>{cInfo.shortLabel}</span>
                    {isPrecedent && <span className="pill pill-subtle">Approved Q&amp;A</span>}
                    {item.originAgent && <span className="pill pill-subtle">{item.originAgent}</span>}
                  </div>
                  <div className="kd-row" style={{ gap: 6 }}>
                    {item._entryType === 'pulse' && (
                      <button
                        type="button"
                        className="btn btn-primary btn-xs"
                        disabled={promotingId === item.id}
                        onClick={() => promotePulse(item.id)}
                      >
                        {promotingId === item.id ? 'Promoting…' : 'Promote to Core Canon'}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-secondary btn-xs"
                      onClick={() => setSelectedItem(isPrecedent ? { ...item, hitType: 'precedent' } : item)}
                    >
                      Inspect
                    </button>
                  </div>
                </div>
                <div style={{ fontWeight: 650, fontSize: '1.02rem' }}>{isPrecedent ? item.question : item.title}</div>
                <p className="muted" style={{ margin: 0, fontSize: '0.88rem' }}>
                  {isPrecedent ? item.approvedAnswer : (item.abstract || '')}
                </p>
              </div>
            );
          })}
        </div>
      )}

      <KnowledgeDrawer item={selectedItem} onClose={() => setSelectedItem(null)} onPromoted={() => load()} />
    </div>
  );
}
