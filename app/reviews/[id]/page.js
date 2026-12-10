'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { useCopilot } from '@/components/CopilotContext.jsx';

export default function ReviewDetailPage() {
  const params = useParams();
  const id = String(params?.id || '');
  const copilot = useCopilot();
  const setViewContext = copilot?.setViewContext;
  const [data, setData] = useState(null);
  const [note, setNote] = useState('');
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
      setViewContext?.({
        page: 'review',
        reviewId: data.review.id,
        submissionId: data.review.submissionId || '',
        threadId: data.review.copilotThreadId,
        label: `Review · ${data.review.title}`,
      });
    }
  }, [data?.review, setViewContext]);

  async function executeOption(optionId, decision = '', extra = {}) {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const res = await fetch(`/api/v1/reviews/${encodeURIComponent(id)}/decide`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(optionId ? { optionId } : {}), ...(decision ? { decision } : {}), ...extra }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setMsg(decision === 'request_revision' ? 'Sent back to Curator for revision.' : 'Decision recorded and synced.');
      setNote('');
      await load();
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

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <div className="muted" style={{ fontSize: '0.82rem' }}>
            <Link href="/inbox">← Inbox</Link> · {rev.actionType} · Status: <strong>{rev.status}</strong>
          </div>
          <h1 style={{ fontSize: '1.45rem', marginTop: 4 }}>{rev.title}</h1>
        </div>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => copilot?.openItemChat({ page: 'review', reviewId: rev.id, threadId: rev.copilotThreadId, label: rev.title })}
        >
          Ask / Revise with Curator
        </button>
      </div>

      {msg && <div className="alert">{msg}</div>}
      {err && <div className="alert alert-danger">{err}</div>}

      <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h2 style={{ fontSize: '1.05rem' }}>Curator Rationale &amp; Sanitized Proposal</h2>
        <p style={{ margin: 0 }}>{rev.executiveSummary}</p>
        <div style={{ padding: 12, borderRadius: 10, border: '1px solid var(--border)', background: 'var(--surface-2)' }}>
          <div className="muted" style={{ fontSize: '0.8rem' }}>
            Category: <strong>{proposal.category || 'general'}</strong> {proposal.topic ? `· Topic: ${proposal.topic}` : ''}
          </div>
          {proposal.question && <div style={{ fontWeight: 600, marginTop: 6 }}>{proposal.question}</div>}
          {proposal.approvedAnswer && <p style={{ margin: '6px 0 0' }}>{proposal.approvedAnswer}</p>}
          {proposal.fallbackPosition && <p className="muted" style={{ margin: '6px 0 0' }}>Fallback: {proposal.fallbackPosition}</p>}
          {proposal.content && <pre style={{ whiteSpace: 'pre-wrap', margin: '8px 0 0', fontSize: '0.85rem' }}>{proposal.content.slice(0, 1800)}</pre>}
        </div>
      </section>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16 }}>
        <section className="card">
          <h3 style={{ fontSize: '1rem', marginBottom: 8 }}>PII &amp; Counterparty Scrubbing ({rev.piiDiff?.length || 0})</h3>
          {!(rev.piiDiff?.length) ? (
            <p className="muted">Zero unredacted PII or counterparty identifiers detected.</p>
          ) : rev.piiDiff.map((d, i) => (
            <div key={i} style={{ fontSize: '0.86rem', padding: '4px 0' }}>
              <code>{d.originalTerm}</code> → <code>{d.replacement}</code>
            </div>
          ))}
        </section>

        <section className="card">
          <h3 style={{ fontSize: '1rem', marginBottom: 8 }}>Quote Verification</h3>
          <p className="muted">
            Status: <strong>{rev.quoteVerification?.verified !== false ? 'VERIFIED VERBATIM' : 'NEEDS CHECK'}</strong>
          </p>
          {(rev.quoteVerification?.matches || []).map((m, i) => (
            <div key={i} style={{ fontSize: '0.84rem', marginTop: 6 }}>
              [{m.exact ? 'PASS' : 'MISS'}] {m.section}: “{m.quote}”
            </div>
          ))}
        </section>
      </div>

      {rev.duplicateCandidates?.length > 0 && (
        <section className="card">
          <h3 style={{ fontSize: '1rem', marginBottom: 8 }}>Semantic Duplicate Candidates</h3>
          {rev.duplicateCandidates.map((d, i) => (
            <div key={i} style={{ padding: 8, border: '1px solid var(--border)', borderRadius: 8, marginTop: 6 }}>
              <strong>{d.question}</strong> ({d.precedentId} · similarity {d.similarityScore})
              <div className="muted" style={{ fontSize: '0.86rem' }}>{d.approvedAnswer}</div>
            </div>
          ))}
        </section>
      )}

      <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <h2 style={{ fontSize: '1.05rem' }}>1-Click Curation Actions</h2>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {(rev.options || []).map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`btn btn-sm ${opt.id === rev.recommendedOptionId ? 'btn-primary' : 'btn-secondary'}`}
              disabled={busy || rev.status === 'decided'}
              onClick={() => executeOption(opt.id)}
            >
              {opt.label}{opt.id === rev.recommendedOptionId ? ' (Recommended)' : ''}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            executeOption('', 'request_revision', { note });
          }}
          style={{ display: 'flex', gap: 8, marginTop: 6 }}
        >
          <input
            className="input"
            style={{ flex: 1 }}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Send back to Curator with revision note (or use Copilot drawer)…"
            required
          />
          <button type="submit" className="btn btn-secondary btn-sm" disabled={busy || rev.status === 'decided'}>
            Send Back to Curator
          </button>
        </form>
      </section>
    </div>
  );
}
