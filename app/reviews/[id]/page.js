'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { useCopilot } from '@/components/CopilotContext.jsx';
import { CATEGORY_META, categoryInfo, layerInfo } from '@/lib/kb/ui-meta.js';

export default function ReviewDetailPage() {
  const params = useParams();
  const id = String(params?.id || '');
  const copilot = useCopilot();
  const setViewContext = copilot?.setViewContext;
  const [data, setData] = useState(null);
  const [note, setNote] = useState('');
  const [editOpen, setEditOpen] = useState(false);
  const [editLayer, setEditLayer] = useState('core');
  const [editCategory, setEditCategory] = useState('general');
  const [editTitle, setEditTitle] = useState('');
  const [editAbstract, setEditAbstract] = useState('');
  const [editContent, setEditContent] = useState('');
  const [editQuestion, setEditQuestion] = useState('');
  const [editAnswer, setEditAnswer] = useState('');
  const [editFallback, setEditFallback] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    if (!id) return;
    const res = await fetch(`/api/v1/reviews/${encodeURIComponent(id)}`);
    const json = await res.json();
    if (res.ok) setData(json);
    else setErr(json.error || `HTTP ${res.status}`);
  }, [id]);

  useEffect(() => {
    load();
    const onRefresh = () => load();
    window.addEventListener('knowledge-desk:refresh', onRefresh);
    return () => window.removeEventListener('knowledge-desk:refresh', onRefresh);
  }, [load]);

  useEffect(() => {
    if (data?.review) {
      const r = data.review;
      const p = r.sanitizedProposal || {};
      setEditLayer(p.knowledgeLayer || (r.actionType === 'publish_pulse_update' ? 'pulse' : 'core'));
      setEditCategory(p.category || 'general');
      setEditTitle(r.title || p.title || '');
      setEditAbstract(p.abstract || '');
      setEditContent(p.content || '');
      setEditQuestion(p.question || '');
      setEditAnswer(p.approvedAnswer || '');
      setEditFallback(p.fallbackPosition || '');
      setViewContext?.({
        page: 'review',
        reviewId: r.id,
        submissionId: r.submissionId || '',
        threadId: r.copilotThreadId,
        label: `Review · ${r.title}`,
      });
    }
  }, [data?.review, setViewContext]);

  async function executeOption(optionId, decision = '', extra = {}) {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const includeOverrides = decision !== 'request_revision' && rev?.status !== 'decided';
      const overrides = includeOverrides ? {
        category: editCategory,
        ...(rev?.actionType === 'publish_new_source' || rev?.actionType === 'publish_pulse_update'
          ? { knowledgeLayer: editLayer }
          : {}),
        ...(editOpen ? {
          title: editTitle,
          abstract: editAbstract,
          content: editContent,
          question: editQuestion,
          approvedAnswer: editAnswer,
          fallbackPosition: editFallback,
        } : {}),
      } : {};
      const res = await fetch(`/api/v1/reviews/${encodeURIComponent(id)}/decide`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(optionId ? { optionId } : {}),
          ...(decision ? { decision } : {}),
          ...overrides,
          ...extra,
        }),
      });
      const chosenOpt = (rev?.options || []).find((o) => o.id === optionId);
      const effectiveDecision = decision || chosenOpt?.action || '';
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setMsg(
        effectiveDecision === 'request_revision'
          ? 'Sent back to Curator for revision.'
          : (effectiveDecision === 'reject' ? 'Rejected submission.' : 'Approved and published to Company Knowledge.'),
      );
      setNote('');
      await load();
      window.dispatchEvent(new CustomEvent('knowledge-desk:refresh'));
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  const rev = data?.review;
  const proposal = rev?.sanitizedProposal || {};

  if (!rev) {
    return err ? <div className="alert alert-danger">{err}</div> : <p className="muted">Loading review…</p>;
  }

  const lInfo = layerInfo(proposal.knowledgeLayer || (rev.actionType === 'publish_pulse_update' ? 'pulse' : 'core'));
  const cInfo = categoryInfo(proposal.category);

  return (
    <div className="kd-stack">
      <div className="kd-hero">
        <div>
          <div className="kd-row" style={{ gap: 6, marginBottom: 6 }}>
            <Link href="/inbox" className="btn btn-ghost btn-xs">← Inbox</Link>
            <span className={`pill ${lInfo.pillClass}`}>{lInfo.label}</span>
            <span className={`pill ${cInfo.pillClass}`}>{cInfo.shortLabel}</span>
            <span className={`pill ${rev.status === 'decided' ? 'pill-running' : 'pill-busy'}`}>
              {rev.status === 'decided' ? 'Published' : 'Ready for Decision'}
            </span>
          </div>
          <h1>{rev.title}</h1>
        </div>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => copilot?.openItemChat({ page: 'review', reviewId: rev.id, threadId: rev.copilotThreadId, label: rev.title })}
        >
          Ask / Revise with Curator
        </button>
      </div>

      {msg && <div className="alert alert-success">{msg}</div>}
      {err && <div className="alert alert-danger">{err}</div>}

      {/* Prominent 1-Click Action Bar at Top */}
      <section className="card kd-stack" style={{ gap: 12, background: 'var(--bg-tint)' }}>
        <div className="kd-row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ fontSize: '1.05rem' }}>1-Click Curation Decision</h2>
          {rev.decidedBy && <span className="muted" style={{ fontSize: '0.82rem' }}>Decided by {rev.decidedBy}</span>}
        </div>
        {rev.status !== 'decided' && (
          <div className="kd-row" style={{ gap: 8, flexWrap: 'wrap' }}>
            {(rev.actionType === 'publish_new_source' || rev.actionType === 'publish_pulse_update') && (
              <select className="select" value={editLayer} onChange={(e) => setEditLayer(e.target.value)}>
                <option value="core">Layer: Core Canon</option>
                <option value="pulse">Layer: Live Pulse</option>
              </select>
            )}
            <select className="select" value={editCategory} onChange={(e) => setEditCategory(e.target.value)}>
              {Object.values(CATEGORY_META).map((c) => <option key={c.id} value={c.id}>Category: {c.label}</option>)}
            </select>
            <button type="button" className="btn btn-secondary btn-xs" onClick={() => setEditOpen((v) => !v)}>
              {editOpen ? 'Hide Inline Editor' : 'Edit Title / Wording Inline'}
            </button>
          </div>
        )}
        {editOpen && rev.status !== 'decided' && (
          <div className="kd-item-card" style={{ gap: 8, background: 'var(--surface)' }}>
            <input className="input" value={editTitle} onChange={(e) => setEditTitle(e.target.value)} placeholder="Title" />
            {(rev.actionType === 'publish_new_source' || rev.actionType === 'publish_pulse_update') ? (
              <>
                <input className="input" value={editAbstract} onChange={(e) => setEditAbstract(e.target.value)} placeholder="Abstract / summary" />
                <textarea className="input" rows={4} value={editContent} onChange={(e) => setEditContent(e.target.value)} placeholder="Source body content…" />
              </>
            ) : (
              <>
                <input className="input" value={editQuestion} onChange={(e) => setEditQuestion(e.target.value)} placeholder="Canonical question" />
                <textarea className="input" rows={3} value={editAnswer} onChange={(e) => setEditAnswer(e.target.value)} placeholder="Approved answer (counterparties & emails must stay scrubbed)" />
                <input className="input" value={editFallback} onChange={(e) => setEditFallback(e.target.value)} placeholder="Optional fallback position" />
              </>
            )}
          </div>
        )}
        <div className="kd-row">
          {(rev.options || []).map((opt) => {
            const isRec = opt.id === rev.recommendedOptionId;
            const btnClass = isRec
              ? (opt.action === 'reject' ? 'btn-danger' : 'btn-primary')
              : (opt.action === 'reject' ? 'btn-soft-danger' : 'btn-secondary');
            return (
              <button
                key={opt.id}
                type="button"
                className={`btn btn-sm ${btnClass}`}
                disabled={busy || rev.status === 'decided'}
                onClick={() => executeOption(opt.id)}
              >
                {opt.label}{isRec ? ' (Recommended)' : ''}
              </button>
            );
          })}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            executeOption('', 'request_revision', { note });
          }}
          className="kd-row"
        >
          <input
            className="input"
            style={{ flex: 1, minWidth: 240 }}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Request a tweak from Bob (e.g. 'Tighten answer or move to Privacy')…"
            required
          />
          <button type="submit" className="btn btn-secondary btn-sm" disabled={busy || rev.status === 'decided'}>
            Send Back to Curator
          </button>
        </form>
      </section>

      <div className="kd-pillars">
        <section className="card kd-stack" style={{ gap: 12 }}>
          <h2 style={{ fontSize: '1.05rem' }}>Curator Executive Rationale &amp; Proposal</h2>
          {rev.executiveSummary && <p style={{ margin: 0 }}>{rev.executiveSummary}</p>}
          <div className="card" style={{ padding: 14, background: 'var(--surface-2)' }}>
            <div className="muted" style={{ fontSize: '0.8rem' }}>
              {lInfo.longLabel} · {cInfo.label} {proposal.topic ? `· ${proposal.topic}` : ''}
            </div>
            {proposal.abstract && <p style={{ margin: '8px 0 0' }}><strong>Abstract:</strong> {proposal.abstract}</p>}
            {proposal.canonical && (
              <div style={{ marginTop: 8 }}>
                <div><strong>Canonical Term:</strong> {proposal.canonical}</div>
                {Array.isArray(proposal.aliases) && proposal.aliases.length > 0 && (
                  <div className="muted" style={{ fontSize: '0.84rem', marginTop: 4 }}>
                    <strong>Aliases:</strong> {proposal.aliases.join(', ')}
                  </div>
                )}
                {proposal.definition && (
                  <p style={{ margin: '6px 0 0', fontSize: '0.88rem' }}>{proposal.definition}</p>
                )}
              </div>
            )}
            {proposal.keyFacts?.length > 0 && (
              <ul className="kd-fact-list" style={{ marginTop: 8 }}>
                {proposal.keyFacts.map((f, i) => <li key={i}>{f}</li>)}
              </ul>
            )}
            {proposal.question && <div style={{ fontWeight: 650, marginTop: 8 }}>{proposal.question}</div>}
            {proposal.approvedAnswer && <p style={{ margin: '6px 0 0' }}>{proposal.approvedAnswer}</p>}
            {proposal.fallbackPosition && <p className="muted" style={{ margin: '6px 0 0' }}>Fallback: {proposal.fallbackPosition}</p>}
            {proposal.content && (
              <pre style={{ whiteSpace: 'pre-wrap', margin: '10px 0 0', fontSize: '0.84rem', fontFamily: 'inherit' }}>
                {proposal.content.slice(0, 2400)}
              </pre>
            )}
          </div>
        </section>

        <div className="kd-stack" style={{ gap: 12 }}>
          <section className="card">
            <h3 style={{ fontSize: '1rem', marginBottom: 8 }}>PII &amp; Counterparty Scrubbing ({rev.piiDiff?.length || 0})</h3>
            {!(rev.piiDiff?.length) ? (
              <p className="muted" style={{ margin: 0 }}>Zero unredacted emails or counterparty identifiers remain.</p>
            ) : rev.piiDiff.map((d, i) => (
              <div key={i} className="redline-diff" style={{ marginTop: 6 }}>
                <div className="redline-box redline-current"><span className="redline-label">Removed</span>{d.originalTerm}</div>
                <div className="redline-box redline-proposed"><span className="redline-label">Sanitized</span>{d.replacement}</div>
              </div>
            ))}
          </section>

          {rev.normalizationsApplied && ((rev.normalizationsApplied.totalReplacements || 0) > 0 || (rev.normalizationsApplied.totalFlags || 0) > 0) && (
            <section className="card">
              <h3 style={{ fontSize: '1rem', marginBottom: 8 }}>
                Concept Normalization ({rev.normalizationsApplied.totalReplacements || 0} cleaned, {rev.normalizationsApplied.totalFlags || 0} flagged)
              </h3>
              {(rev.normalizationsApplied.replacements || []).map((r, i) => (
                <div key={`rep_${i}`} className="redline-diff" style={{ marginTop: 6 }}>
                  <div className="redline-box redline-current"><span className="redline-label">Raw Alias (×{r.count})</span>{r.from}</div>
                  <div className="redline-box redline-proposed"><span className="redline-label">Canonical</span>{r.to}</div>
                </div>
              ))}
              {(rev.normalizationsApplied.flags || []).map((f, i) => (
                <div key={`flg_${i}`} className="muted" style={{ fontSize: '0.84rem', marginTop: 6 }}>
                  Flagged ({f.reason}): <code>{f.from}</code> → canonical <code>{f.canonical}</code> (×{f.count})
                </div>
              ))}
            </section>
          )}

          <section className="card">
            <h3 style={{ fontSize: '1rem', marginBottom: 8 }}>Quote Verification</h3>
            <span className={`pill ${rev.quoteVerification?.verified !== false ? 'pill-running' : 'pill-busy'}`}>
              {rev.quoteVerification?.verified !== false ? 'Verified Verbatim' : 'Needs Check'}
            </span>
            {(rev.quoteVerification?.matches || []).map((m, i) => (
              <div key={i} style={{ fontSize: '0.85rem', marginTop: 8 }}>
                <strong>[{m.exact ? 'PASS' : 'CHECK'}] {m.section}:</strong> “{m.quote}”
              </div>
            ))}
          </section>

          {rev.duplicateCandidates?.length > 0 && (
            <section className="card">
              <h3 style={{ fontSize: '1rem', marginBottom: 8 }}>Related Existing Q&amp;As</h3>
              {rev.duplicateCandidates.map((d, i) => (
                <div key={i} className="kd-item-card" style={{ padding: 10, marginTop: 6 }}>
                  <strong>{d.question}</strong>
                  <div className="muted" style={{ fontSize: '0.82rem' }}>Similarity {d.similarityScore} · {d.approvedAnswer}</div>
                </div>
              ))}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
