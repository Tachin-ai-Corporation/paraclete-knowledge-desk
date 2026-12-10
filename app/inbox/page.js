'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useCopilot } from '@/components/CopilotContext.jsx';
import { DropzoneUploader } from '@/components/DropzoneUploader.jsx';
import {
  CATEGORY_META,
  categoryInfo,
  formatRelativeTime,
  layerInfo,
  originLabel,
  submissionStatusInfo,
} from '@/lib/kb/ui-meta.js';

export default function InboxPage() {
  const copilot = useCopilot();
  const setViewContext = copilot?.setViewContext;

  const [submissions, setSubmissions] = useState([]);
  const [reviews, setReviews] = useState([]);
  const [queueFilter, setQueueFilter] = useState('needs_review'); // 'needs_review' | 'preparing' | 'all' | 'quarantine' | 'done'
  const [showManual, setShowManual] = useState(false);
  const [kind, setKind] = useState('precedent_candidate');
  const [knowledgeLayer, setKnowledgeLayer] = useState('core');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('security');
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    const [sRes, rRes] = await Promise.all([
      fetch('/api/v1/submissions?limit=80'),
      fetch('/api/v1/reviews?limit=80'),
    ]);
    if (sRes.ok) setSubmissions((await sRes.json()).submissions || []);
    if (rRes.ok) setReviews((await rRes.json()).reviews || []);
  }, []);

  useEffect(() => {
    setViewContext?.({ page: 'inbox', label: 'Curation Inbox & Reviews' });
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
    setErr('');
    try {
      const payload = kind === 'source_doc'
        ? { kind, originApp: 'manual', rawPayload: { title, category, knowledgeLayer, contentPreview: answer } }
        : { kind, originApp: 'manual', rawPayload: { title, category, knowledgeLayer: 'core', question: title, approvedAnswer: answer } };
      const res = await fetch('/api/v1/submissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setTitle('');
      setAnswer('');
      setShowManual(false);
      setMsg(`Submitted ${json.submission?.submissionNumber || json.submission?.id} for curation.`);
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function quickApprove(rev) {
    if (!rev?.id || !rev?.recommendedOptionId) return;
    setBusy(true);
    setMsg('');
    setErr('');
    try {
      const res = await fetch(`/api/v1/reviews/${encodeURIComponent(rev.id)}/decide`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ optionId: rev.recommendedOptionId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setMsg(`Approved & published "${rev.title}".`);
      await load();
      window.dispatchEvent(new CustomEvent('knowledge-desk:refresh'));
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function syncInboxesNow() {
    setSyncing(true);
    setMsg('');
    setErr('');
    try {
      const res = await fetch('/api/v1/feeders/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setMsg(`Synced inboxes & Drive: ${json.inboxEmailsQueued ?? 0} email(s) + ${json.newFilesQueued ?? 0} Drive file(s) queued.`);
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setSyncing(false);
    }
  }

  const reviewById = new Map(reviews.map((r) => [r.id, r]));
  const filteredSubmissions = submissions.filter((s) => {
    if (queueFilter === 'needs_review') return s.status === 'needs_curator_review';
    if (queueFilter === 'preparing') return s.status === 'pending_agent' || s.status === 'agent_triaging';
    if (queueFilter === 'quarantine') return s.status === 'quarantine';
    if (queueFilter === 'done') return s.status === 'approved' || s.status === 'merged' || s.status === 'rejected';
    return true;
  });

  return (
    <div className="kd-stack">
      <div className="kd-hero">
        <div>
          <h1>Curation Inbox &amp; 1-Click Approvals</h1>
          <p className="kd-hero-sub">
            Drop documents of any type, pull email + attachments from agent inboxes, and approve Curator-prepared cards in one click.
          </p>
        </div>
        <div className="kd-row">
          <button type="button" className="btn btn-secondary btn-sm" disabled={syncing} onClick={syncInboxesNow}>
            {syncing ? 'Syncing…' : 'Pull Emails & Attachments'}
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowManual((v) => !v)}>
            {showManual ? 'Close Manual Entry' : '+ Type Note / Q&A'}
          </button>
        </div>
      </div>

      {msg && <div className="alert alert-success">{msg}</div>}
      {err && <div className="alert alert-danger">{err}</div>}

      <DropzoneUploader compact defaultCategory={category} />

      {showManual && (
        <form onSubmit={submitItem} className="card kd-stack" style={{ gap: 10 }}>
          <h2 style={{ fontSize: '1.05rem' }}>Submit Candidate Precedent or Document Text</h2>
          <div className="kd-row">
            <select className="select" value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="precedent_candidate">Q&amp;A Precedent Candidate</option>
              <option value="source_doc">Knowledge Document / Update</option>
            </select>
            {kind === 'source_doc' && (
              <select className="select" value={knowledgeLayer} onChange={(e) => setKnowledgeLayer(e.target.value)}>
                <option value="core">Strong Internal Core</option>
                <option value="pulse">Live Pulse Update</option>
              </select>
            )}
            <select className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
              {Object.values(CATEGORY_META).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
            <input className="input" style={{ flex: 1, minWidth: 240 }} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Document title or customer question" required />
          </div>
          <textarea className="input" rows={4} value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="Paste proposed answer or reference content…" required />
          <div>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>Submit &amp; Wake Curator</button>
          </div>
        </form>
      )}

      <div className="kd-row" style={{ justifyContent: 'space-between' }}>
        <div className="kd-seg" role="tablist" aria-label="Inbox filter">
          {[
            { id: 'needs_review', label: `Ready for Approval (${submissions.filter((s) => s.status === 'needs_curator_review').length})` },
            { id: 'preparing', label: `Curator Preparing (${submissions.filter((s) => s.status === 'pending_agent' || s.status === 'agent_triaging').length})` },
            { id: 'all', label: `All (${submissions.length})` },
            { id: 'done', label: 'Published / Closed' },
            { id: 'quarantine', label: `Quarantined (${submissions.filter((s) => s.status === 'quarantine').length})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`kd-seg-btn ${queueFilter === tab.id ? 'active' : ''}`}
              onClick={() => setQueueFilter(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="kd-stack" style={{ gap: 10 }}>
        {filteredSubmissions.length === 0 ? (
          <div className="card"><p className="muted" style={{ margin: 0 }}>No items in this view.</p></div>
        ) : filteredSubmissions.map((s) => {
          const rev = s.linkedReviewId ? reviewById.get(s.linkedReviewId) : null;
          const stInfo = submissionStatusInfo(s.status);
          const lInfo = layerInfo(s.knowledgeLayer || s.rawPayload?.knowledgeLayer);
          const cInfo = categoryInfo(s.rawPayload?.category);
          const attachments = s.rawPayload?.attachments || [];
          return (
            <div key={s.id} className="kd-item-card">
              <div className="kd-row" style={{ justifyContent: 'space-between' }}>
                <div className="kd-row" style={{ gap: 6 }}>
                  <span className={`pill ${stInfo.pillClass}`}>{stInfo.label}</span>
                  <span className={`pill ${lInfo.pillClass}`}>{lInfo.label}</span>
                  <span className={`pill ${cInfo.pillClass}`}>{cInfo.shortLabel}</span>
                  <span className="pill pill-subtle">{originLabel(s.originApp)}</span>
                  {s.promptInjectionHit && <span className="pill pill-failed">Prompt Injection Blocked</span>}
                </div>
                <span className="muted" style={{ fontSize: '0.78rem' }}>
                  {s.submissionNumber} · {formatRelativeTime(s.submittedAt || s.createdAt)}
                </span>
              </div>

              <div style={{ fontWeight: 650, fontSize: '1.02rem' }}>
                {s.rawPayload?.title || s.rawPayload?.question || s.id}
              </div>

              {s.rawPayload?.abstract && (
                <p className="muted" style={{ margin: 0, fontSize: '0.86rem' }}>{s.rawPayload.abstract}</p>
              )}

              {attachments.length > 0 && (
                <div className="kd-row" style={{ gap: 6 }}>
                  {attachments.map((a, idx) => (
                    <span key={idx} className="pill pill-subtle">
                      Attachment: {a.filename} ({a.format?.toUpperCase() || 'file'})
                    </span>
                  ))}
                </div>
              )}

              <div className="kd-row" style={{ marginTop: 4 }}>
                {rev?.status === 'pending' && rev?.recommendedOptionId && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busy}
                    onClick={() => quickApprove(rev)}
                  >
                    1-Click Approve &amp; Publish
                  </button>
                )}
                {s.linkedReviewId && (
                  <Link href={`/reviews/${s.linkedReviewId}`} className="btn btn-secondary btn-sm">
                    Inspect Full Diff &amp; Quotes
                  </Link>
                )}
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => copilot?.openItemChat({ page: 'submission', submissionId: s.id, threadId: s.copilotThreadId, label: s.submissionNumber })}
                >
                  Chat with Curator
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
