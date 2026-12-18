'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useCopilot } from '@/components/CopilotContext.jsx';
import { KnowledgeDrawer } from '@/components/KnowledgeDrawer.jsx';
import { CATEGORY_META, categoryInfo, formatRelativeTime, layerInfo, originLabel } from '@/lib/kb/ui-meta.js';

const CONCEPT_KIND_LABELS = {
  product: 'Product / Platform',
  company: 'Company / Org',
  acronym: 'Acronym',
  term: 'Canonical Term',
  deprecated_name: 'Deprecated Name',
};

const PROTECT_SCOPE_LABELS = {
  urls: 'URLs',
  emails: 'Emails',
  code_blocks: 'Code blocks',
  executed_contracts: 'Executed contracts',
  legal_templates: 'Legal templates',
};

const DEFAULT_PROTECT = ['urls', 'emails', 'code_blocks', 'executed_contracts', 'legal_templates'];

function escapeRe(s) {
  return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function previewNormalize(text, concepts = []) {
  let out = String(text || '');
  if (!out || !concepts.length) return { text: out, replacements: [], flags: [] };
  const replacements = [];
  const flags = [];
  const active = concepts.filter((c) => c && c.status !== 'retired' && c.canonical).sort((a, b) => b.canonical.length - a.canonical.length);
  for (const c of active) {
    const canonical = String(c.canonical).trim();
    const aliases = Array.isArray(c.aliases) ? c.aliases : [];
    const terms = [...new Set(c.caseSensitive ? aliases : [...aliases, canonical])].filter(Boolean).sort((a, b) => b.length - a.length);
    if (!terms.length) continue;
    const protect = Array.isArray(c.protect) ? c.protect : DEFAULT_PROTECT;
    const masked = [];
    let prefix = '__KD_PV_';
    while (out.includes(prefix)) prefix += 'X';
    const mask = (m) => {
      const tok = `${prefix}${masked.length}__`;
      masked.push(m);
      return tok;
    };
    let working = out;
    if (protect.includes('code_blocks')) {
      working = working.replace(/```[\s\S]*?```/g, mask).replace(/`[^`\n]+`/g, mask);
    }
    if (protect.includes('urls')) working = working.replace(/https?:\/\/[^\s)\]>,"']+/gi, mask);
    if (protect.includes('emails')) working = working.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, mask);
    const re = new RegExp(`(?<![A-Za-z0-9_])(?:${terms.map(escapeRe).join('|')})(?![A-Za-z0-9_])`, c.caseSensitive ? 'g' : 'gi');
    working = working.replace(re, (m) => {
      if (m === canonical) return m;
      if (c.mode === 'flag_only') {
        flags.push(`${m} (${canonical})`);
        return m;
      }
      replacements.push(`${m} → ${canonical}`);
      return canonical;
    });
    if (masked.length) {
      working = working.replace(new RegExp(`${escapeRe(prefix)}(\\d+)__`, 'g'), (_, i) => masked[Number(i)] ?? _);
    }
    out = working;
  }
  return { text: out, replacements, flags };
}

export default function KnowledgePage() {
  const copilot = useCopilot();
  const setViewContext = copilot?.setViewContext;

  const [layer, setLayer] = useState('core'); // 'core' | 'pulse' | 'all'
  const [coreView, setCoreView] = useState('docs'); // 'docs' | 'precedents' | 'concepts'
  const [category, setCategory] = useState('');
  const [freshnessFilter, setFreshnessFilter] = useState('all'); // 'all' | 'fresh' | 'stale'
  const [pulseDays, setPulseDays] = useState('30');
  const [query, setQuery] = useState('');

  const [sources, setSources] = useState([]);
  const [precedents, setPrecedents] = useState([]);
  const [concepts, setConcepts] = useState([]);
  const [pulseItems, setPulseItems] = useState([]);
  const [selectedItem, setSelectedItem] = useState(null);
  const [showConceptForm, setShowConceptForm] = useState(false);
  const [editingConceptId, setEditingConceptId] = useState('');
  const [conceptCanonical, setConceptCanonical] = useState('');
  const [conceptAliases, setConceptAliases] = useState('');
  const [conceptKind, setConceptKind] = useState('product');
  const [conceptMode, setConceptMode] = useState('auto_normalize');
  const [conceptCaseSensitive, setConceptCaseSensitive] = useState(false);
  const [conceptCategory, setConceptCategory] = useState('product');
  const [conceptDefinition, setConceptDefinition] = useState('');
  const [conceptProtect, setConceptProtect] = useState([...DEFAULT_PROTECT]);
  const [conceptBusy, setConceptBusy] = useState(false);
  const [conceptTestText, setConceptTestText] = useState('');
  const [backfillResult, setBackfillResult] = useState(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    const l = sp.get('layer');
    const v = sp.get('view') || sp.get('tab');
    const cat = sp.get('category');
    if (l === 'core' || l === 'pulse' || l === 'all') setLayer(l);
    if (v === 'docs' || v === 'precedents' || v === 'concepts') setCoreView(v);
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
    setErr('');
    try {
      const coreSp = new URLSearchParams({ layer: 'core' });
      const precSp = new URLSearchParams();
      const pulseSp = new URLSearchParams();
      if (category) {
        coreSp.set('category', category);
        precSp.set('category', category);
        pulseSp.set('category', category);
      }
      if (pulseDays && pulseDays !== '0') pulseSp.set('days', pulseDays);

      const [sRes, pRes, pulseRes, conRes] = await Promise.all([
        fetch(`/api/v1/sources?${coreSp.toString()}`),
        fetch(`/api/v1/precedents?${precSp.toString()}`),
        fetch(`/api/v1/pulse?${pulseSp.toString()}`),
        fetch('/api/v1/concepts'),
      ]);
      if (sRes.ok) setSources(((await sRes.json()).sources || []).filter((s) => s.kind !== 'drive_folder'));
      if (pRes.ok) setPrecedents((await pRes.json()).precedents || []);
      if (pulseRes.ok) setPulseItems((await pulseRes.json()).items || []);
      if (conRes.ok) setConcepts((await conRes.json()).concepts || []);
    } catch (e) {
      setErr(e.message);
    }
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

  const qLower = query.trim().toLowerCase();
  const visibleSources = sources
    .filter((s) => freshnessFilter === 'all' || (freshnessFilter === 'stale' ? s.isStale : !s.isStale))
    .filter((s) => !qLower || `${s.title} ${s.abstract} ${(s.keyFacts || []).join(' ')} ${(s.tags || []).join(' ')}`.toLowerCase().includes(qLower));

  const visiblePrecedents = precedents.filter(
    (p) => !qLower || `${p.question} ${p.approvedAnswer} ${p.topic} ${p.fallbackPosition || ''}`.toLowerCase().includes(qLower),
  );

  const visibleConcepts = concepts
    .filter((c) => !category || c.category === category)
    .filter((c) => !qLower || `${c.canonical} ${(c.aliases || []).join(' ')} ${c.definition || ''} ${c.kind}`.toLowerCase().includes(qLower));

  function resetConceptForm() {
    setEditingConceptId('');
    setConceptCanonical('');
    setConceptAliases('');
    setConceptKind('product');
    setConceptMode('auto_normalize');
    setConceptCaseSensitive(false);
    setConceptCategory(category || 'product');
    setConceptDefinition('');
    setConceptProtect([...DEFAULT_PROTECT]);
  }

  function openEditConcept(c) {
    setEditingConceptId(c.id);
    setConceptCanonical(c.canonical || '');
    setConceptAliases(Array.isArray(c.aliases) ? c.aliases.join(', ') : '');
    setConceptKind(c.kind || 'product');
    setConceptMode(c.mode || 'auto_normalize');
    setConceptCaseSensitive(Boolean(c.caseSensitive));
    setConceptCategory(c.category || 'general');
    setConceptDefinition(c.definition || '');
    setConceptProtect(Array.isArray(c.protect) ? c.protect : [...DEFAULT_PROTECT]);
    setShowConceptForm(true);
  }

  async function saveConcept(e) {
    e.preventDefault();
    setConceptBusy(true);
    setErr('');
    setMsg('');
    try {
      const payload = {
        canonical: conceptCanonical,
        aliases: conceptAliases,
        kind: conceptKind,
        mode: conceptMode,
        caseSensitive: conceptCaseSensitive,
        category: conceptCategory,
        definition: conceptDefinition,
        protect: conceptProtect,
      };
      const url = editingConceptId ? `/api/v1/concepts/${encodeURIComponent(editingConceptId)}` : '/api/v1/concepts';
      const method = editingConceptId ? 'PATCH' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setMsg(`Saved concept rule "${json.concept?.canonical}".`);
      setShowConceptForm(false);
      resetConceptForm();
      await load();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setConceptBusy(false);
    }
  }

  async function retireConcept(c) {
    setConceptBusy(true);
    setErr('');
    setMsg('');
    try {
      const res = await fetch(`/api/v1/concepts/${encodeURIComponent(c.id)}`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setMsg(`Retired concept rule "${c.canonical}".`);
      await load();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setConceptBusy(false);
    }
  }

  async function runConceptBackfill({ dryRun = false } = {}) {
    setConceptBusy(true);
    setErr('');
    setMsg('');
    setBackfillResult(null);
    try {
      const res = await fetch('/api/v1/concepts/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dryRun, includePendingReviews: true }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setBackfillResult(json);
      if (!dryRun) {
        setMsg(
          `Applied rules across existing KB: updated ${json.sourcesUpdated} source(s), ${json.precedentsUpdated} precedent(s), and ${json.pendingReviewsUpdated} pending review(s) (${json.totalReplacements} replacement(s)).`,
        );
        await load();
        window.dispatchEvent(new CustomEvent('knowledge-desk:refresh'));
      }
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setConceptBusy(false);
    }
  }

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
            Read-only review across enduring <strong>Core Canon</strong> and real-time <strong>Live Pulse</strong> updates. Click any item to read sections or add notes.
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
            placeholder="Search read-only Core Canon, key facts, Live Pulse signals, or Q&A precedents…"
          />

          {layer === 'core' && (
            <div className="kd-seg" role="tablist" aria-label="Core canon subviews">
              <button type="button" className={`kd-seg-btn ${coreView === 'docs' ? 'active' : ''}`} onClick={() => switchView('docs')}>
                Reference Docs ({visibleSources.length})
              </button>
              <button type="button" className={`kd-seg-btn ${coreView === 'precedents' ? 'active' : ''}`} onClick={() => switchView('precedents')}>
                Approved Q&amp;As ({visiblePrecedents.length})
              </button>
              <button type="button" className={`kd-seg-btn ${coreView === 'concepts' ? 'active' : ''}`} onClick={() => switchView('concepts')}>
                Concepts &amp; Rules ({visibleConcepts.length})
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
              <Link href="/inbox?tab=feeders" className="btn btn-secondary btn-sm">Feeders &amp; Sources</Link>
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

      {/* CORE CANON: Reference Docs */}
      {layer === 'core' && coreView === 'docs' && (
        visibleSources.length === 0 ? (
          <div className="card">
            <p className="muted" style={{ margin: 0 }}>
              No Core reference documents match this filter yet. Drop documents or connect sources in <Link href="/inbox">Inbox</Link>.
            </p>
          </div>
        ) : (
          <div className="kd-pillars">
            {visibleSources.map((s) => {
              const cInfo = categoryInfo(s.category);
              const noteCount = s.noteCount ?? (Array.isArray(s.notes) ? s.notes.length : 0);
              return (
                <button
                  key={s.id}
                  type="button"
                  className="kd-item-card"
                  style={{ textAlign: 'left', cursor: 'pointer' }}
                  onClick={() => setSelectedItem(s)}
                >
                  <div className="kd-row" style={{ justifyContent: 'space-between' }}>
                    <div className="kd-row" style={{ gap: 6 }}>
                      <span className={`pill ${cInfo.pillClass}`}>{cInfo.shortLabel}</span>
                      {noteCount > 0 && <span className="pill pill-subtle">{noteCount} note{noteCount === 1 ? '' : 's'}</span>}
                    </div>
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
                  <div className="muted" style={{ fontSize: '0.78rem', marginTop: 'auto', paddingTop: 6, borderTop: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between' }}>
                    <span>{originLabel(s.originType || s.kind)} · {s.ownerEmail || s.departmentOwner || 'Unassigned owner'} · {formatRelativeTime(s.updatedAt)}</span>
                    <span style={{ color: 'var(--accent)', fontWeight: 600 }}>Review &amp; Notes →</span>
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
            <div className="card">
              <p className="muted" style={{ margin: 0 }}>
                No approved Q&amp;A precedents match this filter yet. Drop Q&amp;A sheets or review candidates in <Link href="/inbox">Inbox</Link>.
              </p>
            </div>
          ) : visiblePrecedents.map((p) => {
            const cInfo = categoryInfo(p.category);
            const noteCount = p.noteCount ?? (Array.isArray(p.notes) ? p.notes.length : 0);
            return (
              <div key={p.id} className="kd-item-card">
                <div className="kd-row" style={{ justifyContent: 'space-between' }}>
                  <div className="kd-row" style={{ gap: 6 }}>
                    <span className={`pill ${cInfo.pillClass}`}>{cInfo.shortLabel}</span>
                    {p.topic && <span className="pill pill-subtle">{p.topic}</span>}
                    {noteCount > 0 && <span className="pill pill-subtle">{noteCount} note{noteCount === 1 ? '' : 's'}</span>}
                  </div>
                  <button type="button" className="btn btn-secondary btn-xs" onClick={() => setSelectedItem({ ...p, hitType: 'precedent' })}>
                    Review &amp; Notes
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

      {/* CORE CANON: Concepts & Normalization Rules */}
      {layer === 'core' && coreView === 'concepts' && (() => {
        const preview = previewNormalize(conceptTestText, concepts);
        return (
          <div className="kd-stack" style={{ gap: 12 }}>
            <section className="card kd-stack" style={{ gap: 10 }}>
              <div className="kd-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                <div>
                  <h2 style={{ fontSize: '1.08rem', margin: 0 }}>Canonical Concepts &amp; Normalization Rules</h2>
                  <p className="muted" style={{ margin: '4px 0 0', fontSize: '0.86rem' }}>
                    Define canonical company, product, and domain terms plus polluted aliases. Curated outputs and search queries normalize deterministically while raw source provenance, URLs, emails, code blocks, and executed contracts remain untouched.
                  </p>
                </div>
                <div className="kd-row" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={conceptBusy || concepts.length === 0}
                    onClick={() => runConceptBackfill({ dryRun: true })}
                  >
                    Preview Backfill
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={conceptBusy || concepts.length === 0}
                    onClick={() => runConceptBackfill({ dryRun: false })}
                  >
                    {conceptBusy ? 'Applying…' : 'Apply Rules to Existing KB'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      if (showConceptForm && !editingConceptId) {
                        setShowConceptForm(false);
                      } else {
                        resetConceptForm();
                        setShowConceptForm(true);
                      }
                    }}
                  >
                    {showConceptForm ? 'Close Form' : '+ Add Concept Rule'}
                  </button>
                </div>
              </div>

              {backfillResult?.dryRun && (
                <div className="alert alert-warning" style={{ fontSize: '0.85rem' }}>
                  <strong>Dry-Run Preview:</strong> Would update {backfillResult.sourcesUpdated} source(s), {backfillResult.precedentsUpdated} precedent(s), and {backfillResult.pendingReviewsUpdated} pending review(s) ({backfillResult.totalReplacements} replacement(s), {backfillResult.skippedProtected} protected doc(s) skipped).
                  {(backfillResult.changes || []).slice(0, 6).map((ch, idx) => (
                    <div key={idx} className="muted" style={{ fontSize: '0.8rem', marginTop: 2 }}>
                      • [{ch.entityType}] {ch.title}
                      {ch.replacements?.length > 0 ? ` (${ch.replacements.map((r) => `${r.from} → ${r.to} ×${r.count}`).join(', ')})` : ''}
                      {ch.flags?.length > 0 ? ` [Flagged: ${ch.flags.map((f) => f.from).join(', ')}]` : ''}
                    </div>
                  ))}
                </div>
              )}

              {showConceptForm && (
                <form onSubmit={saveConcept} className="card kd-stack" style={{ gap: 10, background: 'var(--surface-2)' }}>
                  <h3 style={{ fontSize: '0.98rem', margin: 0 }}>
                    {editingConceptId ? 'Edit Concept Rule' : 'New Concept Rule'}
                  </h3>
                  <div className="kd-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                    <input
                      className="input"
                      style={{ flex: 1, minWidth: 180 }}
                      value={conceptCanonical}
                      onChange={(e) => setConceptCanonical(e.target.value)}
                      placeholder="Canonical term (e.g. acme-cloud)"
                      required
                    />
                    <input
                      className="input"
                      style={{ flex: 2, minWidth: 240 }}
                      value={conceptAliases}
                      onChange={(e) => setConceptAliases(e.target.value)}
                      placeholder="Polluted / legacy aliases, comma-separated (e.g. AcmeCloud, Acme Cloud)"
                    />
                  </div>
                  <div className="kd-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                    <select className="select" value={conceptKind} onChange={(e) => setConceptKind(e.target.value)}>
                      {Object.entries(CONCEPT_KIND_LABELS).map(([k, lbl]) => <option key={k} value={k}>Kind: {lbl}</option>)}
                    </select>
                    <select className="select" value={conceptMode} onChange={(e) => setConceptMode(e.target.value)}>
                      <option value="auto_normalize">Mode: Auto-Normalize Curated Outputs</option>
                      <option value="flag_only">Mode: Flag Only (Warn Without Rewriting)</option>
                    </select>
                    <select className="select" value={conceptCategory} onChange={(e) => setConceptCategory(e.target.value)}>
                      {Object.values(CATEGORY_META).map((c) => <option key={c.id} value={c.id}>Category: {c.shortLabel}</option>)}
                    </select>
                    <label className="kd-row" style={{ gap: 6, fontSize: '0.84rem', cursor: 'pointer' }}>
                      <input type="checkbox" checked={conceptCaseSensitive} onChange={(e) => setConceptCaseSensitive(e.target.checked)} />
                      Case-sensitive match
                    </label>
                  </div>
                  <input
                    className="input"
                    value={conceptDefinition}
                    onChange={(e) => setConceptDefinition(e.target.value)}
                    placeholder="Concise definition & usage guidance for agents and reviewers…"
                  />
                  <div className="kd-row" style={{ flexWrap: 'wrap', gap: 10 }}>
                    <span className="muted" style={{ fontSize: '0.82rem' }}>Protect from rewriting:</span>
                    {Object.entries(PROTECT_SCOPE_LABELS).map(([scope, lbl]) => (
                      <label key={scope} className="kd-row" style={{ gap: 5, fontSize: '0.82rem', cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={conceptProtect.includes(scope)}
                          onChange={(e) => {
                            setConceptProtect((prev) => (
                              e.target.checked ? [...new Set([...prev, scope])] : prev.filter((x) => x !== scope)
                            ));
                          }}
                        />
                        {lbl}
                      </label>
                    ))}
                  </div>
                  <div className="kd-row" style={{ gap: 8 }}>
                    <button type="submit" className="btn btn-primary btn-sm" disabled={conceptBusy}>
                      {editingConceptId ? 'Update Concept Rule' : 'Save Concept Rule'}
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setShowConceptForm(false); resetConceptForm(); }}>
                      Cancel
                    </button>
                  </div>
                </form>
              )}

              {concepts.length > 0 && (
                <div className="kd-stack" style={{ gap: 6, paddingTop: 6, borderTop: '1px solid var(--border)' }}>
                  <label className="muted" style={{ fontSize: '0.8rem', fontWeight: 600 }}>
                    Test Normalization Live (URLs, emails, and code spans stay protected):
                  </label>
                  <input
                    className="input"
                    value={conceptTestText}
                    onChange={(e) => setConceptTestText(e.target.value)}
                    placeholder="Paste sample polluted text to preview how active rules clean it…"
                  />
                  {conceptTestText.trim() && (
                    <div className="card" style={{ padding: 10, background: 'var(--surface-2)', fontSize: '0.85rem' }}>
                      <div><strong>Cleaned output:</strong> {preview.text}</div>
                      {preview.replacements.length > 0 && (
                        <div className="muted" style={{ fontSize: '0.78rem', marginTop: 4 }}>
                          Replaced: {preview.replacements.join(', ')}
                        </div>
                      )}
                      {preview.flags.length > 0 && (
                        <div className="muted" style={{ fontSize: '0.78rem', marginTop: 4 }}>
                          Flagged only: {preview.flags.join(', ')}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </section>

            {visibleConcepts.length === 0 ? (
              <div className="card">
                <p className="muted" style={{ margin: 0 }}>
                  No concept rules defined yet. Click <strong>+ Add Concept Rule</strong> above (or tell the Knowledge Curator in Copilot/Chat what canonical names to enforce).
                </p>
              </div>
            ) : (
              <div className="kd-pillars">
                {visibleConcepts.map((c) => {
                  const cInfo = categoryInfo(c.category);
                  return (
                    <div key={c.id} className="kd-item-card">
                      <div className="kd-row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                        <div className="kd-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                          <span className={`pill ${cInfo.pillClass}`}>{cInfo.shortLabel}</span>
                          <span className="pill pill-subtle">{CONCEPT_KIND_LABELS[c.kind] || c.kind}</span>
                          <span className={`pill ${c.mode === 'flag_only' ? 'pill-busy' : 'pill-running'}`}>
                            {c.mode === 'flag_only' ? 'Flag Only' : 'Auto-Normalize'}
                          </span>
                        </div>
                        <div className="kd-row" style={{ gap: 6 }}>
                          <button type="button" className="btn btn-secondary btn-xs" disabled={conceptBusy} onClick={() => openEditConcept(c)}>
                            Edit
                          </button>
                          <button type="button" className="btn btn-soft-danger btn-xs" disabled={conceptBusy} onClick={() => retireConcept(c)}>
                            Retire
                          </button>
                        </div>
                      </div>
                      <div style={{ fontWeight: 700, fontSize: '1.05rem' }}>{c.canonical}</div>
                      {c.aliases?.length > 0 && (
                        <div className="kd-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                          <span className="muted" style={{ fontSize: '0.78rem' }}>Aliases cleaned:</span>
                          {c.aliases.map((al, i) => (
                            <span key={i} className="pill pill-subtle" style={{ fontSize: '0.75rem' }}>{al}</span>
                          ))}
                        </div>
                      )}
                      {c.definition && <p className="muted" style={{ margin: 0, fontSize: '0.86rem' }}>{c.definition}</p>}
                      <div className="muted" style={{ fontSize: '0.76rem', marginTop: 'auto', paddingTop: 6, borderTop: '1px solid var(--border)' }}>
                        Protects: {(c.protect || DEFAULT_PROTECT).map((s) => PROTECT_SCOPE_LABELS[s] || s).join(', ')}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })()}

      {/* LIVE PULSE */}
      {layer === 'pulse' && (
        <div className="kd-stack" style={{ gap: 12 }}>
          {visiblePulse.length === 0 ? (
            <div className="card">
              <p className="muted" style={{ margin: 0 }}>
                No Live Pulse updates in this window yet. Drop updates or connect Paraclete agent feeders in <Link href="/inbox?tab=feeders">Inbox → Feeders &amp; Sync</Link>.
              </p>
            </div>
          ) : visiblePulse.map((item) => {
            const cInfo = categoryInfo(item.category);
            const noteCount = item.noteCount ?? (Array.isArray(item.notes) ? item.notes.length : 0);
            return (
              <article key={item.id} className="kd-item-card">
                <div className="kd-row" style={{ justifyContent: 'space-between' }}>
                  <div className="kd-row" style={{ gap: 6 }}>
                    <span className={`pill ${cInfo.pillClass}`}>{cInfo.shortLabel}</span>
                    <span className="pill pill-running">{item.originAgent || originLabel(item.originType)}</span>
                    {noteCount > 0 && <span className="pill pill-subtle">{noteCount} note{noteCount === 1 ? '' : 's'}</span>}
                    <span className="muted" style={{ fontSize: '0.8rem' }}>{formatRelativeTime(item.updatedAt || item.createdAt)}</span>
                  </div>
                  <button type="button" className="btn btn-secondary btn-xs" onClick={() => setSelectedItem(item)}>
                    Review &amp; Notes
                  </button>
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
              <p className="muted" style={{ margin: 0 }}>
                No knowledge entries match your filter yet. Submit documents or connect feeders in <Link href="/inbox">Inbox</Link>.
              </p>
            </div>
          ) : combinedAll.map((item) => {
            const isPrecedent = item._entryType === 'precedent';
            const lInfo = layerInfo(isPrecedent ? 'core' : (item.knowledgeLayer || (item._entryType === 'pulse' ? 'pulse' : 'core')));
            const cInfo = categoryInfo(item.category);
            const noteCount = item.noteCount ?? (Array.isArray(item.notes) ? item.notes.length : 0);
            return (
              <div key={`${item._entryType}_${item.id}`} className="kd-item-card">
                <div className="kd-row" style={{ justifyContent: 'space-between' }}>
                  <div className="kd-row" style={{ gap: 6 }}>
                    <span className={`pill ${lInfo.pillClass}`}>{lInfo.label}</span>
                    <span className={`pill ${cInfo.pillClass}`}>{cInfo.shortLabel}</span>
                    {isPrecedent && <span className="pill pill-subtle">Approved Q&amp;A</span>}
                    {item.originAgent && <span className="pill pill-subtle">{item.originAgent}</span>}
                    {noteCount > 0 && <span className="pill pill-subtle">{noteCount} note{noteCount === 1 ? '' : 's'}</span>}
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-xs"
                    onClick={() => setSelectedItem(isPrecedent ? { ...item, hitType: 'precedent' } : item)}
                  >
                    Review &amp; Notes
                  </button>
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
