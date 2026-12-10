'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useCopilot } from '@/components/CopilotContext.jsx';

export default function InboxPage() {
  const copilot = useCopilot();
  const setViewContext = copilot?.setViewContext;
  const [submissions, setSubmissions] = useState([]);
  const [kind, setKind] = useState('precedent_candidate');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('security');
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    const res = await fetch('/api/v1/submissions?limit=50');
    const json = await res.json();
    if (res.ok) setSubmissions(json.submissions || []);
  }, []);

  useEffect(() => {
    setViewContext?.({ page: 'inbox', label: 'Curation Inbox' });
  }, [setViewContext]);

  useEffect(() => {
    load();
    const onRefresh = () => load();
    window.addEventListener('knowledge-desk:refresh', onRefresh);
    return () => window.removeEventListener('knowledge-desk:refresh', onRefresh);
  }, [load]);

  async function submitItem(e) {
    e.preventDefault();
    setBusy(true);
    setMsg('');
    try {
      const payload = kind === 'source_doc'
        ? { kind, originApp: 'manual', rawPayload: { title, category, contentPreview: answer } }
        : { kind, originApp: 'manual', rawPayload: { title, category, question: title, approvedAnswer: answer } };
      const res = await fetch('/api/v1/submissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setTitle('');
      setAnswer('');
      setMsg(`Submitted ${json.submission?.submissionNumber || json.submission?.id} (${json.submission?.status}).`);
      await load();
    } catch (err) {
      setMsg(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 style={{ fontSize: '1.45rem' }}>Curation Inbox &amp; Submissions</h1>
          <p className="muted" style={{ margin: '4px 0 0' }}>
            Incoming Drive updates, spoke Desk candidate precedents, and manual submissions triaged by Knowledge Curator.
          </p>
        </div>
      </div>

      {msg && <div className="alert">{msg}</div>}

      <form onSubmit={submitItem} className="card" style={{ display: 'grid', gap: 10 }}>
        <h2 style={{ fontSize: '1rem' }}>Submit Candidate Precedent or Source Doc</h2>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <select className="input" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="precedent_candidate">Precedent Candidate</option>
            <option value="source_doc">Source Document</option>
          </select>
          <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
            {['product', 'security', 'privacy', 'legal', 'finance', 'operations', 'general'].map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <input className="input" style={{ flex: 1, minWidth: 240 }} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title or Question" required />
        </div>
        <textarea className="input" rows={3} value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="Proposed answer or document content…" required />
        <div>
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
            Submit &amp; Wake Curator
          </button>
        </div>
      </form>

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h2 style={{ fontSize: '1.05rem' }}>Submissions Stream ({submissions.length})</h2>
        {submissions.length === 0 ? (
          <p className="muted">No submissions yet.</p>
        ) : submissions.map((s) => (
          <div key={s.id} style={{ padding: 12, border: '1px solid var(--border)', borderRadius: 10, display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
            <div>
              <div className="muted" style={{ fontSize: '0.78rem' }}>
                <strong>{s.submissionNumber}</strong> · {s.kind} · {s.originApp} · Status: <strong>{s.status}</strong>
                {s.promptInjectionHit ? ' · PROMPT INJECTION QUARANTINED' : ''}
              </div>
              <div style={{ fontWeight: 600 }}>{s.rawPayload?.title || s.rawPayload?.question || s.id}</div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              {s.linkedReviewId && (
                <Link href={`/reviews/${s.linkedReviewId}`} className="btn btn-primary btn-sm">
                  Open 1-Click Review
                </Link>
              )}
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => copilot?.openItemChat({ page: 'submission', submissionId: s.id, threadId: s.copilotThreadId, label: s.submissionNumber })}
              >
                Chat with Curator
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
