'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useCopilot } from '@/components/CopilotContext.jsx';
import { DropzoneUploader } from '@/components/DropzoneUploader.jsx';
import {
  CATEGORY_META,
  categoryInfo,
  formatRelativeTime,
  isRejectRecommended,
  layerInfo,
  originLabel,
  submissionStatusInfo,
} from '@/lib/kb/ui-meta.js';

export default function InboxPage() {
  const copilot = useCopilot();
  const setViewContext = copilot?.setViewContext;

  const [section, setSection] = useState('reviews'); // 'reviews' | 'feeders'
  const [submissions, setSubmissions] = useState([]);
  const [reviews, setReviews] = useState([]);
  const [feeders, setFeeders] = useState([]);
  const [discoveredAgents, setDiscoveredAgents] = useState([]);
  const [engagements, setEngagements] = useState([]);
  const [categories, setCategories] = useState([]);
  const [agentEdits, setAgentEdits] = useState({}); // projectId -> { mailbox, defaultLayer, defaultCategory }
  const [reviewEdits, setReviewEdits] = useState({}); // reviewId -> { knowledgeLayer, category }
  const [selectedIds, setSelectedIds] = useState([]); // selected submission IDs for bulk actions
  const [selectedReviewIds, setSelectedReviewIds] = useState([]); // selected standalone review IDs for bulk actions

  const [queueFilter, setQueueFilter] = useState('needs_review'); // 'needs_review' | 'preparing' | 'all' | 'quarantine' | 'done'
  const [showManual, setShowManual] = useState(false);
  const [kind, setKind] = useState('source_doc');
  const [knowledgeLayer, setKnowledgeLayer] = useState('');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('');
  const [answer, setAnswer] = useState('');

  const [showDrivePresets, setShowDrivePresets] = useState(false);
  const [driveUrl, setDriveUrl] = useState('');
  const [driveTitle, setDriveTitle] = useState('');
  const [driveCat, setDriveCat] = useState('security');
  const [driveOwner, setDriveOwner] = useState('');

  const [showCustomFeeder, setShowCustomFeeder] = useState(false);
  const [feederName, setFeederName] = useState('');
  const [feederMailbox, setFeederMailbox] = useState('');
  const [feederAgentName, setFeederAgentName] = useState('');
  const [feederCategory, setFeederCategory] = useState('customer');
  const [feederLayer, setFeederLayer] = useState('pulse');

  const [vanta, setVanta] = useState(null);
  const [showVantaSetup, setShowVantaSetup] = useState(false);
  const [showVantaAdvanced, setShowVantaAdvanced] = useState(false);
  const [vantaClientId, setVantaClientId] = useState('');
  const [vantaClientSecret, setVantaClientSecret] = useState('');
  const [vantaRegion, setVantaRegion] = useState('commercial');
  const [vantaAutoPublish, setVantaAutoPublish] = useState(true);
  const [vantaStreams, setVantaStreams] = useState({ policies: true, frameworks: true, vendors: true, documents: true, pulse: true });
  const [vantaBusy, setVantaBusy] = useState(false);

  const [loadingQueue, setLoadingQueue] = useState(true);
  const [loadingFeeders, setLoadingFeeders] = useState(false);
  const [feedersLoaded, setFeedersLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [connectingId, setConnectingId] = useState('');
  const [engagingId, setEngagingId] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    const t = sp.get('tab');
    if (t === 'feeders' || t === 'reviews') setSection(t);
  }, []);

  const switchSection = (next) => {
    setSection(next);
    if (typeof window !== 'undefined') {
      const qs = next === 'feeders' ? '?tab=feeders' : '';
      window.history.replaceState({}, '', `/inbox${qs}`);
    }
  };

  const loadQueue = useCallback(async () => {
    try {
      const [sRes, rRes] = await Promise.all([
        fetch('/api/v1/submissions?limit=80&summary=1'),
        fetch('/api/v1/reviews?limit=80&summary=1'),
      ]);
      if (sRes.ok) setSubmissions((await sRes.json()).submissions || []);
      if (rRes.ok) setReviews((await rRes.json()).reviews || []);
    } finally {
      setLoadingQueue(false);
    }
  }, []);

  const loadFeeders = useCallback(async () => {
    setLoadingFeeders(true);
    try {
      const [fRes, dRes, eRes, cRes, vRes] = await Promise.all([
        fetch('/api/v1/feeders'),
        fetch('/api/v1/feeders/discover'),
        fetch('/api/v1/engagements?limit=30'),
        fetch('/api/v1/categories'),
        fetch('/api/v1/connectors/vanta'),
      ]);
      if (fRes.ok) setFeeders((await fRes.json()).feeders || []);
      if (dRes.ok) setDiscoveredAgents((await dRes.json()).agents || []);
      if (eRes.ok) setEngagements((await eRes.json()).engagements || []);
      if (cRes.ok) setCategories((await cRes.json()).categories || []);
      if (vRes.ok) setVanta(await vRes.json());
      setFeedersLoaded(true);
    } finally {
      setLoadingFeeders(false);
    }
  }, []);

  const load = useCallback(async ({ includeFeeders = false } = {}) => {
    await loadQueue();
    if (includeFeeders || section === 'feeders' || feedersLoaded) {
      await loadFeeders();
    }
  }, [loadQueue, loadFeeders, section, feedersLoaded]);

  useEffect(() => {
    setViewContext?.({
      page: section === 'feeders' ? 'feeders' : 'inbox',
      label: section === 'feeders' ? 'Inbox · Feeders & Agent Discovery' : 'Inbox · Reviews & Intake',
    });
  }, [setViewContext, section]);

  useEffect(() => {
    loadQueue();
    const onRefresh = (ev) => {
      if (ev?.detail?.source === 'inbox') return;
      loadQueue();
    };
    window.addEventListener('knowledge-desk:refresh', onRefresh);
    return () => window.removeEventListener('knowledge-desk:refresh', onRefresh);
  }, [loadQueue]);

  useEffect(() => {
    if (section === 'feeders' && !feedersLoaded) {
      loadFeeders();
    }
  }, [section, feedersLoaded, loadFeeders]);

  async function submitItem(e) {
    e.preventDefault();
    setBusy(true);
    setMsg('');
    setErr('');
    try {
      const autoClassify = !category && !knowledgeLayer;
      const payload = kind === 'source_doc'
        ? {
          kind,
          originApp: 'manual',
          rawPayload: {
            title,
            ...(category ? { category } : {}),
            ...(knowledgeLayer ? { knowledgeLayer } : {}),
            autoClassify,
            contentPreview: answer,
          },
        }
        : {
          kind,
          originApp: 'manual',
          rawPayload: {
            title,
            ...(category ? { category } : {}),
            knowledgeLayer: knowledgeLayer || 'core',
            autoClassify: !category,
            question: title,
            approvedAnswer: answer,
          },
        };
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

  async function quickApprove(rev, overrides = {}) {
    if (!rev?.id || !rev?.recommendedOptionId) return;
    setBusy(true);
    setMsg('');
    setErr('');
    try {
      const revEdit = reviewEdits[rev.id] || {};
      const bodyPayload = {
        optionId: rev.recommendedOptionId,
        ...(revEdit.category ? { category: revEdit.category } : {}),
        ...(revEdit.knowledgeLayer ? { knowledgeLayer: revEdit.knowledgeLayer } : {}),
        ...overrides,
      };
      const res = await fetch(`/api/v1/reviews/${encodeURIComponent(rev.id)}/decide`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setMsg(bodyPayload.decision === 'reject' ? `Rejected "${rev.title}".` : `Approved & published "${rev.title}".`);
      await load();
      window.dispatchEvent(new CustomEvent('knowledge-desk:refresh', { detail: { source: 'inbox' } }));
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function quickReject(s, rev) {
    setBusy(true);
    setMsg('');
    setErr('');
    try {
      if (rev?.id && rev?.status !== 'decided') {
        const res = await fetch(`/api/v1/reviews/${encodeURIComponent(rev.id)}/decide`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ decision: 'reject', comment: 'Rejected from Inbox' }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      } else {
        const res = await fetch('/api/v1/reviews/bulk-reject', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ submissionIds: [s.id], reason: 'Rejected from Inbox' }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      }
      setSelectedIds((prev) => prev.filter((id) => id !== s.id));
      setMsg(`Rejected "${s.rawPayload?.title || s.submissionNumber}".`);
      await load();
      window.dispatchEvent(new CustomEvent('knowledge-desk:refresh', { detail: { source: 'inbox' } }));
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function runBulkApprove({ submissionIds = [], reviewIds = [], approveAllRecommended = false } = {}) {
    setBusy(true);
    setMsg('');
    setErr('');
    try {
      const res = await fetch('/api/v1/reviews/bulk-approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          submissionIds,
          reviewIds,
          approveAllRecommended,
          overridesByReviewId: reviewEdits,
          comment: approveAllRecommended ? 'Accepted Curator approve recommendations' : 'Bulk approved from Inbox',
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setSelectedIds([]);
      setSelectedReviewIds([]);
      const parts = [`Approved & published ${json.totalApproved ?? 0} item(s)`];
      if ((json.skippedCount ?? 0) > 0) parts.push(`${json.skippedCount} skipped`);
      if ((json.failedCount ?? 0) > 0) parts.push(`${json.failedCount} failed`);
      setMsg(`${parts.join(', ')}.`);
      if ((json.failedCount ?? 0) > 0) {
        setErr((json.failed || []).map((f) => `${f.id}: ${f.error}`).join(' · '));
      }
      await load();
      window.dispatchEvent(new CustomEvent('knowledge-desk:refresh', { detail: { source: 'inbox' } }));
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function runBulkReject({ submissionIds = [], reviewIds = [], rejectAllRecommended = false } = {}) {
    setBusy(true);
    setMsg('');
    setErr('');
    try {
      const res = await fetch('/api/v1/reviews/bulk-reject', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          submissionIds,
          reviewIds,
          rejectAllRecommended,
          reason: rejectAllRecommended ? 'Accepted Curator reject recommendations' : 'Bulk rejected from Inbox',
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setSelectedIds([]);
      setSelectedReviewIds([]);
      setMsg(`Rejected ${json.totalRejected ?? 0} item(s).`);
      await load();
      window.dispatchEvent(new CustomEvent('knowledge-desk:refresh', { detail: { source: 'inbox' } }));
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function scanOrganization() {
    setScanning(true);
    setMsg('');
    setErr('');
    try {
      const res = await fetch('/api/v1/feeders/discover', { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setDiscoveredAgents(json.agents || []);
      setMsg(`Discovered ${json.availableCount ?? 0} sibling Paraclete agent(s) (${json.connectedCount ?? 0} connected).`);
    } catch (e) {
      setErr(e.message);
    } finally {
      setScanning(false);
    }
  }

  async function connectAgent(agent) {
    setConnectingId(agent.projectId);
    setMsg('');
    setErr('');
    try {
      const overrides = agentEdits[agent.projectId] || {};
      const res = await fetch('/api/v1/feeders/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: agent.projectId,
          agentName: agent.agentName,
          agentRole: agent.agentRole,
          mailbox: overrides.mailbox !== undefined ? overrides.mailbox : agent.mailbox,
          defaultCategory: overrides.defaultCategory || agent.defaultCategory,
          defaultLayer: overrides.defaultLayer || agent.defaultLayer,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setMsg(`Connected "${agent.agentName}" as a live knowledge feeder.`);
      await load();
      window.dispatchEvent(new CustomEvent('knowledge-desk:refresh', { detail: { source: 'inbox' } }));
    } catch (e) {
      setErr(e.message);
    } finally {
      setConnectingId('');
    }
  }

  async function connectAllDiscovered() {
    setConnectingId('__all__');
    setMsg('');
    setErr('');
    try {
      const res = await fetch('/api/v1/feeders/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ connectAll: true }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setMsg(`Connected ${json.connectedCount ?? 0} discovered Paraclete agent feeder(s).`);
      await load();
      window.dispatchEvent(new CustomEvent('knowledge-desk:refresh', { detail: { source: 'inbox' } }));
    } catch (e) {
      setErr(e.message);
    } finally {
      setConnectingId('');
    }
  }

  async function addCustomFeeder(e) {
    e.preventDefault();
    setBusy(true);
    setMsg('');
    setErr('');
    try {
      const res = await fetch('/api/v1/feeders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'agent_mailbox',
          name: feederName || `${feederAgentName || feederMailbox} Inbox`,
          mailbox: feederMailbox,
          agentName: feederAgentName,
          defaultCategory: feederCategory,
          defaultLayer: feederLayer,
          includeAttachments: true,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setFeederName('');
      setFeederMailbox('');
      setFeederAgentName('');
      setShowCustomFeeder(false);
      setMsg(`Connected custom mailbox feeder "${json.feeder?.name}" (${json.feeder?.mailbox}).`);
      await load();
      window.dispatchEvent(new CustomEvent('knowledge-desk:refresh', { detail: { source: 'inbox' } }));
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function syncAll(feederId = '') {
    setSyncing(true);
    setMsg('');
    setErr('');
    try {
      const res = await fetch('/api/v1/feeders/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(feederId ? { feederId } : {}),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      const count = feederId ? json.ingestedCount : json.inboxEmailsQueued;
      setMsg(`Sync complete: ${count ?? 0} email(s) with attachments ingested and ${json.newFilesQueued ?? 0} Drive file(s) queued.`);
      await load();
      window.dispatchEvent(new CustomEvent('knowledge-desk:refresh', { detail: { source: 'inbox' } }));
    } catch (e) {
      setErr(e.message);
    } finally {
      setSyncing(false);
    }
  }

  async function removeFeeder(id) {
    setBusy(true);
    try {
      await fetch(`/api/v1/feeders/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await load();
      window.dispatchEvent(new CustomEvent('knowledge-desk:refresh', { detail: { source: 'inbox' } }));
    } finally {
      setBusy(false);
    }
  }

  async function engageAgents(feederId = '') {
    setEngagingId(feederId || '__all__');
    setMsg('');
    setErr('');
    try {
      const res = await fetch('/api/v1/engagements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(feederId ? { feederId } : { engageAll: true }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setMsg(`Sent ${json.count ?? 0} knowledge check-in(s) to connected agent(s).`);
      await load();
      window.dispatchEvent(new CustomEvent('knowledge-desk:refresh', { detail: { source: 'inbox' } }));
    } catch (e) {
      setErr(e.message);
    } finally {
      setEngagingId('');
    }
  }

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
      setDriveOwner('');
      setMsg(`Queued Drive source (${json.submission?.submissionNumber || 'queued'}) for Curator review.`);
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
          content: `# ${preset.title}\n\nCanonical definition under ${preset.category}. Connect your authoritative Drive link or drop the document file in Inbox to populate your organization's live specification.`,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setMsg(`Queued "${preset.title}" under ${categoryInfo(preset.category).label}.`);
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function updateFeederSchedule(feeder, cadenceValue) {
    setBusy(true);
    setMsg('');
    setErr('');
    try {
      const patch = cadenceValue === 'manual'
        ? { autoEngage: false }
        : { autoEngage: true, engageIntervalHours: Number(cadenceValue) || 24 };
      const res = await fetch(`/api/v1/feeders/${encodeURIComponent(feeder.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setMsg(`Updated auto-engage schedule for "${feeder.name}".`);
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function connectVantaConnector(e) {
    e.preventDefault();
    setVantaBusy(true);
    setMsg('');
    setErr('');
    try {
      const res = await fetch('/api/v1/connectors/vanta', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId: vantaClientId,
          clientSecret: vantaClientSecret,
          region: vantaRegion,
          autoPublish: vantaAutoPublish,
          streams: vantaStreams,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setVantaClientSecret('');
      setShowVantaSetup(false);
      const s = json.sync || {};
      if (s.error) {
        setMsg(`Vanta connected, but initial sync reported: ${s.error}`);
      } else {
        setMsg(`Connected Vanta — synced ${s.published ?? 0} new, ${s.updated ?? 0} updated, ${s.unchanged ?? 0} unchanged.`);
      }
      await load();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setVantaBusy(false);
    }
  }

  async function syncVantaNow() {
    setVantaBusy(true);
    setMsg('');
    setErr('');
    try {
      const res = await fetch('/api/v1/connectors/vanta/sync', { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      if (json.skipped) {
        setMsg(`Vanta sync skipped (${json.reason}).`);
      } else {
        setMsg(`Vanta synced: ${json.published ?? 0} published, ${json.updated ?? 0} updated, ${json.staged ?? 0} staged, ${json.unchanged ?? 0} unchanged.`);
      }
      await load();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setVantaBusy(false);
    }
  }

  async function toggleVantaSetting(patch) {
    setVantaBusy(true);
    setMsg('');
    setErr('');
    try {
      const res = await fetch('/api/v1/connectors/vanta', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setMsg('Updated Vanta Connector settings.');
      await load();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setVantaBusy(false);
    }
  }

  async function disconnectVantaConnector() {
    setVantaBusy(true);
    setMsg('');
    setErr('');
    try {
      const res = await fetch('/api/v1/connectors/vanta', { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setVantaClientId('');
      setVantaClientSecret('');
      setMsg('Disconnected Vanta Connector and deleted Secret Manager credential.');
      await load();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setVantaBusy(false);
    }
  }

  const agentFeeders = feeders.filter((f) => f.kind !== 'vanta_connector');
  const activeFeederCount = agentFeeders.length + (vanta?.connected ? 1 : 0);
  const reviewById = new Map(reviews.map((r) => [r.id, r]));
  const submissionIdsInList = new Set(submissions.map((s) => s.id));
  const standalonePendingReviews = reviews.filter(
    (r) => (r.status === 'pending' || r.status === 'revision_requested') && (!r.submissionId || !submissionIdsInList.has(r.submissionId)),
  );
  const pendingReviewCount = submissions.filter((s) => s.status === 'needs_curator_review').length + standalonePendingReviews.length;
  const unconnectedCount = discoveredAgents.filter((a) => !a.connected).length;
  const recommendedRejectReviews = reviews.filter((r) => r.status === 'pending' && isRejectRecommended(r));
  const recommendedApproveReviews = reviews.filter((r) => r.status === 'pending' && !isRejectRecommended(r));
  const filteredSubmissions = submissions.filter((s) => {
    if (queueFilter === 'needs_review') return s.status === 'needs_curator_review';
    if (queueFilter === 'preparing') return s.status === 'pending_agent' || s.status === 'agent_triaging';
    if (queueFilter === 'quarantine') return s.status === 'quarantine';
    if (queueFilter === 'done') return s.status === 'approved' || s.status === 'merged' || s.status === 'rejected';
    return true;
  });
  const visibleStandaloneReviews = (queueFilter === 'needs_review' || queueFilter === 'all') ? standalonePendingReviews : [];
  const rejectableInView = filteredSubmissions.filter((s) => !['approved', 'merged', 'rejected'].includes(s.status));
  const selectableInViewCount = rejectableInView.length + visibleStandaloneReviews.length;
  const selectedSet = new Set(selectedIds);
  const selectedReviewSet = new Set(selectedReviewIds);
  const totalSelected = selectedIds.length + selectedReviewIds.length;
  const approvableSelectedCount = selectedReviewIds.filter((rid) => {
    const r = reviewById.get(rid);
    return r && r.status === 'pending' && !isRejectRecommended(r);
  }).length + selectedIds.filter((sid) => {
    const sub = submissions.find((s) => s.id === sid);
    const rev = sub?.linkedReviewId ? reviewById.get(sub.linkedReviewId) : null;
    return rev && rev.status === 'pending' && !isRejectRecommended(rev);
  }).length;
  const allInViewSelected = selectableInViewCount > 0
    && rejectableInView.every((s) => selectedSet.has(s.id))
    && visibleStandaloneReviews.every((r) => selectedReviewSet.has(r.id));
  const toggleSelect = (subId) => setSelectedIds((prev) => (
    prev.includes(subId) ? prev.filter((id) => id !== subId) : [...prev, subId]
  ));
  const toggleSelectReview = (revId) => setSelectedReviewIds((prev) => (
    prev.includes(revId) ? prev.filter((id) => id !== revId) : [...prev, revId]
  ));
  const toggleSelectAllInView = () => {
    const viewSubSet = new Set(rejectableInView.map((s) => s.id));
    const viewRevSet = new Set(visibleStandaloneReviews.map((r) => r.id));
    if (allInViewSelected) {
      setSelectedIds((prev) => prev.filter((id) => !viewSubSet.has(id)));
      setSelectedReviewIds((prev) => prev.filter((id) => !viewRevSet.has(id)));
    } else {
      setSelectedIds((prev) => [...new Set([...prev, ...rejectableInView.map((s) => s.id)])]);
      setSelectedReviewIds((prev) => [...new Set([...prev, ...visibleStandaloneReviews.map((r) => r.id)])]);
    }
  };

  return (
    <div className="kd-stack">
      <div className="kd-hero">
        <div>
          <h1>Knowledge Inbox</h1>
          <p className="kd-hero-sub">
            Intake documents &amp; 1-click curation approvals alongside auto-discovered Paraclete agent feeders and email + attachment sync.
          </p>
        </div>

        <div className="kd-row" style={{ gap: 10 }}>
          <div className="kd-seg" role="tablist" aria-label="Inbox sections">
            <button type="button" className={`kd-seg-btn ${section === 'reviews' ? 'active' : ''}`} onClick={() => switchSection('reviews')}>
              Reviews &amp; Intake ({pendingReviewCount})
            </button>
            <button type="button" className={`kd-seg-btn ${section === 'feeders' ? 'active' : ''}`} onClick={() => switchSection('feeders')}>
              {feedersLoaded ? `Feeders & Sync (${activeFeederCount} active)` : (loadingFeeders ? 'Feeders & Sync…' : 'Feeders & Sync')}
            </button>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" disabled={syncing} onClick={() => syncAll()}>
            {syncing ? 'Syncing…' : 'Sync All Inboxes'}
          </button>
        </div>
      </div>

      {msg && <div className="alert alert-success">{msg}</div>}
      {err && <div className="alert alert-danger">{err}</div>}

      {/* PANE 1: REVIEWS & INTAKE */}
      {section === 'reviews' && (
        <div className="kd-stack" style={{ gap: 14 }}>
          <DropzoneUploader compact />

          <div className="kd-row" style={{ justifyContent: 'space-between' }}>
            <div className="kd-seg" role="tablist" aria-label="Inbox filter">
              {[
                { id: 'needs_review', label: `Ready for Approval (${pendingReviewCount})` },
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

            <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowManual((v) => !v)}>
              {showManual ? 'Close Manual Entry' : '+ Type Note / Q&A'}
            </button>
          </div>

          {showManual && (
            <form onSubmit={submitItem} className="card kd-stack" style={{ gap: 10 }}>
              <h2 style={{ fontSize: '1.05rem' }}>Submit Candidate Precedent or Document Text</h2>
              <div className="kd-row">
                <select className="select" value={kind} onChange={(e) => setKind(e.target.value)}>
                  <option value="source_doc">Knowledge Document / Update</option>
                  <option value="precedent_candidate">Q&amp;A Precedent Candidate</option>
                </select>
                {kind === 'source_doc' && (
                  <select className="select" value={knowledgeLayer} onChange={(e) => setKnowledgeLayer(e.target.value)}>
                    <option value="">Layer: Let Curator Classify</option>
                    <option value="core">Strong Internal Core</option>
                    <option value="pulse">Live Pulse Update</option>
                  </select>
                )}
                <select className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
                  <option value="">Category: Let Curator Classify</option>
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

          {(selectableInViewCount > 0 || recommendedApproveReviews.length > 0 || recommendedRejectReviews.length > 0 || totalSelected > 0) && (
            <div className="card kd-row" style={{ padding: '10px 14px', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
              <div className="kd-row" style={{ gap: 10, flexWrap: 'wrap' }}>
                {selectableInViewCount > 0 && (
                  <label className="kd-row" style={{ gap: 8, cursor: 'pointer', fontSize: '0.86rem', fontWeight: 550 }}>
                    <input
                      type="checkbox"
                      checked={allInViewSelected}
                      onChange={toggleSelectAllInView}
                    />
                    Select all in view ({selectableInViewCount})
                  </label>
                )}
                {totalSelected > 0 && (
                  <>
                    <button
                      type="button"
                      className="btn btn-primary btn-xs"
                      disabled={busy || approvableSelectedCount === 0}
                      onClick={() => runBulkApprove({ submissionIds: selectedIds, reviewIds: selectedReviewIds })}
                    >
                      Bulk Approve Selected ({approvableSelectedCount})
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger btn-xs"
                      disabled={busy}
                      onClick={() => runBulkReject({ submissionIds: selectedIds, reviewIds: selectedReviewIds })}
                    >
                      Bulk Reject Selected ({totalSelected})
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs"
                      disabled={busy}
                      onClick={() => { setSelectedIds([]); setSelectedReviewIds([]); }}
                    >
                      Clear selection
                    </button>
                  </>
                )}
              </div>

              <div className="kd-row" style={{ gap: 8, flexWrap: 'wrap' }}>
                {recommendedApproveReviews.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-primary btn-xs"
                    disabled={busy}
                    onClick={() => runBulkApprove({ approveAllRecommended: true })}
                  >
                    Approve All Recommended ({recommendedApproveReviews.length})
                  </button>
                )}
                {recommendedRejectReviews.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-danger btn-xs"
                    disabled={busy}
                    onClick={() => runBulkReject({ rejectAllRecommended: true })}
                  >
                    Reject All Recommended by Curator ({recommendedRejectReviews.length})
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="kd-stack" style={{ gap: 10 }}>
            {(queueFilter === 'needs_review' || queueFilter === 'all') && standalonePendingReviews.map((rev) => {
              const revProp = rev.sanitizedProposal || {};
              const cInfo = categoryInfo(revProp.category);
              const isConcept = rev.actionType === 'publish_concept';
              const lInfo = layerInfo(revProp.knowledgeLayer || 'core');
              const aliasesList = Array.isArray(revProp.aliases) ? revProp.aliases : [];
              return (
                <div key={rev.id} className="kd-item-card">
                  <div className="kd-row" style={{ justifyContent: 'space-between' }}>
                    <div className="kd-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      <input
                        type="checkbox"
                        aria-label={`Select ${rev.title || rev.id}`}
                        checked={selectedReviewSet.has(rev.id)}
                        onChange={() => toggleSelectReview(rev.id)}
                      />
                      <span className="pill pill-busy">Ready for Approval</span>
                      <span className={`pill ${lInfo.pillClass}`}>{lInfo.label}</span>
                      <span className={`pill ${cInfo.pillClass}`}>{cInfo.shortLabel}</span>
                      {isConcept && <span className="pill pill-cyan">Concept Rule</span>}
                    </div>
                    <span className="muted" style={{ fontSize: '0.78rem' }}>
                      {rev.id} · {formatRelativeTime(rev.updatedAt || rev.createdAt)}
                    </span>
                  </div>
                  <div style={{ fontWeight: 650, fontSize: '1.02rem' }}>
                    {isConcept ? `Concept: ${revProp.canonical || rev.title}` : rev.title}
                  </div>
                  {rev.executiveSummary && (
                    <p className="muted" style={{ margin: 0, fontSize: '0.86rem' }}>{rev.executiveSummary}</p>
                  )}
                  {isConcept && aliasesList.length > 0 && (
                    <div className="kd-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      <span className="muted" style={{ fontSize: '0.8rem' }}>Aliases cleaned:</span>
                      {aliasesList.map((a, i) => <span key={i} className="pill pill-subtle">{a}</span>)}
                    </div>
                  )}
                  <div className="kd-row" style={{ marginTop: 4, flexWrap: 'wrap', gap: 8 }}>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={busy}
                      onClick={() => quickApprove(rev)}
                    >
                      {isConcept ? '1-Click Approve & Save Concept Rule' : '1-Click Approve & Publish'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-soft-danger btn-sm"
                      disabled={busy}
                      onClick={() => quickApprove(rev, { decision: 'reject', comment: 'Rejected from Inbox' })}
                    >
                      Reject
                    </button>
                    <Link href={`/reviews/${rev.id}`} className="btn btn-secondary btn-sm">
                      Edit &amp; Inspect Diff
                    </Link>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => copilot?.openItemChat({ page: 'review', reviewId: rev.id, threadId: rev.copilotThreadId, label: rev.title })}
                    >
                      Chat with Curator
                    </button>
                  </div>
                </div>
              );
            })}

            {filteredSubmissions.length === 0 && !((queueFilter === 'needs_review' || queueFilter === 'all') && standalonePendingReviews.length > 0) ? (
              <div className="card"><p className="muted" style={{ margin: 0 }}>{loadingQueue ? 'Loading inbox…' : 'No items in this view.'}</p></div>
            ) : filteredSubmissions.map((s) => {
              const rev = s.linkedReviewId ? reviewById.get(s.linkedReviewId) : null;
              const rejectRec = rev?.status === 'pending' && isRejectRecommended(rev);
              const canRejectCard = !['approved', 'merged', 'rejected'].includes(s.status);
              const stInfo = submissionStatusInfo(s.status);
              const lInfo = layerInfo(s.knowledgeLayer || s.rawPayload?.knowledgeLayer);
              const cInfo = categoryInfo(rev?.sanitizedProposal?.category || s.rawPayload?.category);
              const normInfo = rev?.normalizationsApplied || null;
              const isConceptRev = rev?.actionType === 'publish_concept';
              const attachments = s.rawPayload?.attachments || [];
              return (
                <div key={s.id} className="kd-item-card">
                  <div className="kd-row" style={{ justifyContent: 'space-between' }}>
                    <div className="kd-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      {canRejectCard && (
                        <input
                          type="checkbox"
                          aria-label={`Select ${s.submissionNumber}`}
                          checked={selectedSet.has(s.id)}
                          onChange={() => toggleSelect(s.id)}
                        />
                      )}
                      {rejectRec ? (
                        <span className="pill pill-failed">Curator Recommends: Reject</span>
                      ) : (
                        <span className={`pill ${stInfo.pillClass}`}>{stInfo.label}</span>
                      )}
                      {(s.status === 'pending_agent' || s.status === 'agent_triaging') && s.rawPayload?.autoClassify ? (
                        <span className="pill pill-cyan">Curator Classifying</span>
                      ) : (
                        <>
                          <span className={`pill ${lInfo.pillClass}`}>{lInfo.label}</span>
                          <span className={`pill ${cInfo.pillClass}`}>{cInfo.shortLabel}</span>
                        </>
                      )}
                      {isConceptRev && <span className="pill pill-cyan">Concept Rule</span>}
                      {(normInfo?.totalReplacements || 0) > 0 && (
                        <span
                          className="pill pill-running"
                          title={(normInfo.replacements || []).map((r) => `${r.from} → ${r.to} (×${r.count})`).join(', ')}
                        >
                          Cleaned {normInfo.totalReplacements}× via Concepts
                        </span>
                      )}
                      {(normInfo?.totalFlags || 0) > 0 && (
                        <span
                          className="pill pill-busy"
                          title={(normInfo.flags || []).map((f) => `${f.from} → ${f.canonical} (${f.reason})`).join(', ')}
                        >
                          Flagged {normInfo.totalFlags}×
                        </span>
                      )}
                      <span className="pill pill-subtle">{originLabel(s.originApp)}</span>
                      {s.promptInjectionHit && <span className="pill pill-failed">Prompt Injection Blocked</span>}
                    </div>
                    <span className="muted" style={{ fontSize: '0.78rem' }}>
                      {s.submissionNumber} · {formatRelativeTime(s.submittedAt || s.createdAt)}
                    </span>
                  </div>

                  <div style={{ fontWeight: 650, fontSize: '1.02rem' }}>
                    {rev?.sanitizedProposal?.title || rev?.title || s.rawPayload?.title || s.rawPayload?.question || s.id}
                  </div>

                  {s.rawPayload?.abstract && (
                    <p className="muted" style={{ margin: 0, fontSize: '0.86rem' }}>{s.rawPayload.abstract}</p>
                  )}

                  {rejectRec && (rev.sanitizedProposal?.rejectionReason || rev.executiveSummary) && (
                    <div className="alert alert-warning" style={{ padding: '8px 12px', fontSize: '0.84rem' }}>
                      <strong>Why Curator recommends rejecting:</strong> {rev.sanitizedProposal?.rejectionReason || rev.executiveSummary}
                    </div>
                  )}

                  {s.rawPayload?.agentRationale && (
                    <div className="muted" style={{ fontSize: '0.82rem', padding: '6px 10px', background: 'var(--surface-2)', borderRadius: 8 }}>
                      <strong>Why {s.rawPayload?.originAgent || 'agent'} shared this:</strong> {s.rawPayload.agentRationale}
                    </div>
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

                  <div className="kd-row" style={{ marginTop: 4, flexWrap: 'wrap', gap: 8 }}>
                    {rev?.status === 'pending' && (() => {
                      const revProp = rev.sanitizedProposal || {};
                      const curLayer = reviewEdits[rev.id]?.knowledgeLayer
                        || revProp.knowledgeLayer
                        || (rev.actionType === 'publish_pulse_update' ? 'pulse' : 'core');
                      const curCat = reviewEdits[rev.id]?.category || revProp.category || 'general';
                      const setRevEdit = (patch) => setReviewEdits((prev) => ({
                        ...prev,
                        [rev.id]: { ...(prev[rev.id] || {}), ...patch },
                      }));
                      const showLayerSelect = rejectRec || rev.actionType === 'publish_new_source' || rev.actionType === 'publish_pulse_update';
                      return (
                        <>
                          {rejectRec && (
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              disabled={busy}
                              onClick={() => quickReject(s, rev)}
                            >
                              1-Click Reject (Recommended)
                            </button>
                          )}
                          {showLayerSelect && (
                            <select
                              className="select"
                              aria-label={`Layer for ${rev.title}`}
                              value={curLayer}
                              disabled={busy}
                              onChange={(e) => setRevEdit({ knowledgeLayer: e.target.value })}
                            >
                              <option value="core">Layer: Core Canon</option>
                              <option value="pulse">Layer: Live Pulse</option>
                            </select>
                          )}
                          <select
                            className="select"
                            aria-label={`Category for ${rev.title}`}
                            value={curCat}
                            disabled={busy}
                            onChange={(e) => setRevEdit({ category: e.target.value })}
                          >
                            {Object.values(CATEGORY_META).map((c) => <option key={c.id} value={c.id}>Cat: {c.shortLabel}</option>)}
                          </select>
                          {rejectRec ? (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={busy}
                              onClick={() => quickApprove(rev, { decision: curLayer === 'core' ? 'publish_new_source' : 'publish_pulse_update' })}
                            >
                              Override: Publish Instead
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                disabled={busy}
                                onClick={() => quickApprove(rev)}
                              >
                                1-Click Approve &amp; Publish
                              </button>
                              <button
                                type="button"
                                className="btn btn-soft-danger btn-sm"
                                disabled={busy}
                                onClick={() => quickReject(s, rev)}
                              >
                                Reject
                              </button>
                            </>
                          )}
                        </>
                      );
                    })()}
                    {(!rev || rev.status !== 'pending') && canRejectCard && (
                      <button
                        type="button"
                        className="btn btn-soft-danger btn-sm"
                        disabled={busy}
                        onClick={() => quickReject(s, rev)}
                      >
                        Reject
                      </button>
                    )}
                    {s.linkedReviewId && (
                      <Link href={`/reviews/${s.linkedReviewId}`} className="btn btn-secondary btn-sm">
                        Edit &amp; Inspect Diff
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
      )}

      {/* PANE 2: FEEDERS & SYNC */}
      {section === 'feeders' && (
        <div className="kd-stack" style={{ gap: 16 }}>
          {/* External Connectors — Vanta */}
          <section className="card kd-stack" style={{ gap: 12 }}>
            <div className="kd-row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div>
                <div className="kd-row" style={{ gap: 8 }}>
                  <h2 style={{ fontSize: '1.08rem', margin: 0 }}>Vanta Connector (Read-Only Trusted Canon)</h2>
                  {vanta?.connected ? (
                    <span className="pill pill-running">Connected ✓</span>
                  ) : (
                    <span className="pill pill-subtle">Not Connected</span>
                  )}
                </div>
                <p className="muted" style={{ margin: '3px 0 0', fontSize: '0.85rem' }}>
                  Continuously sync Vanta policies, compliance frameworks &amp; controls, subprocessor/vendor inventory, evidence links, and failing test/vulnerability pulse straight into Company Knowledge.
                </p>
              </div>
              <div className="kd-row" style={{ gap: 8 }}>
                {vanta?.connected ? (
                  <>
                    <button type="button" className="btn btn-primary btn-sm" disabled={vantaBusy} onClick={syncVantaNow}>
                      {vantaBusy ? 'Syncing Vanta…' : 'Sync Vanta Now'}
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" disabled={vantaBusy} onClick={disconnectVantaConnector}>
                      Disconnect
                    </button>
                  </>
                ) : (
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowVantaSetup((v) => !v)}>
                    {showVantaSetup ? 'Cancel' : 'Connect Vanta'}
                  </button>
                )}
              </div>
            </div>

            {!vanta?.connected && showVantaSetup && (
              <form onSubmit={connectVantaConnector} className="kd-item-card" style={{ gap: 12, background: 'var(--surface-2)' }}>
                <div style={{ fontSize: '0.84rem', lineHeight: 1.5 }}>
                  <strong>2-Minute Setup:</strong> Open{' '}
                  <a href="https://app.vanta.com/settings/developer-console" target="_blank" rel="noreferrer" style={{ textDecoration: 'underline' }}>
                    Vanta → Settings → Developer Console
                  </a>
                  , create a dedicated read-only app (<em>Manage Vanta · Read-only</em>), and paste its Client ID &amp; Secret below. Credentials are saved encrypted in GCP Secret Manager.
                </div>

                <div className="kd-row" style={{ gap: 10 }}>
                  <input
                    className="input"
                    style={{ flex: 1, minWidth: 220 }}
                    value={vantaClientId}
                    onChange={(e) => setVantaClientId(e.target.value)}
                    placeholder="Client ID (vci_...)"
                    required
                  />
                  <input
                    className="input"
                    style={{ flex: 1, minWidth: 220 }}
                    type="password"
                    value={vantaClientSecret}
                    onChange={(e) => setVantaClientSecret(e.target.value)}
                    placeholder="Client Secret (vcs_...)"
                    required
                  />
                </div>

                <div className="kd-row" style={{ gap: 12, flexWrap: 'wrap' }}>
                  {[
                    ['policies', 'Policies (Core)'],
                    ['frameworks', 'Frameworks & Controls (Core)'],
                    ['vendors', 'Vendors & Subprocessors (Privacy)'],
                    ['documents', 'Evidence Catalog (Core)'],
                    ['pulse', 'Failing Tests & Vulns (Pulse)'],
                  ].map(([key, label]) => (
                    <label key={key} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.84rem', cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={vantaStreams[key] !== false}
                        onChange={(e) => setVantaStreams((prev) => ({ ...prev, [key]: e.target.checked }))}
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>

                <div className="kd-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                  <div className="kd-row" style={{ gap: 14, flexWrap: 'wrap' }}>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.84rem', cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={vantaAutoPublish}
                        onChange={(e) => setVantaAutoPublish(e.target.checked)}
                      />
                      <span><strong>Auto-publish as Trusted Canon</strong> (recommended; wakes Bob on changes)</span>
                    </label>
                    <button type="button" className="btn btn-ghost btn-xs" onClick={() => setShowVantaAdvanced((v) => !v)}>
                      {showVantaAdvanced ? 'Hide Advanced' : 'Advanced'}
                    </button>
                  </div>

                  <button type="submit" className="btn btn-primary btn-sm" disabled={vantaBusy}>
                    {vantaBusy ? 'Verifying & Syncing…' : 'Test & Connect'}
                  </button>
                </div>

                {showVantaAdvanced && (
                  <div className="kd-row" style={{ gap: 10 }}>
                    <label style={{ fontSize: '0.82rem' }}>Vanta Environment:</label>
                    <select className="select" value={vantaRegion} onChange={(e) => setVantaRegion(e.target.value)}>
                      <option value="commercial">Commercial (api.vanta.com)</option>
                      <option value="gov">Vanta Gov (api.vanta-gov.com)</option>
                    </select>
                  </div>
                )}
              </form>
            )}

            {vanta?.connected && (
              <div className="kd-item-card" style={{ gap: 10 }}>
                <div className="kd-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                  <div style={{ fontSize: '0.85rem' }}>
                    Client <code>{vanta.clientIdHint}</code> ({vanta.region === 'gov' ? 'api.vanta-gov.com' : 'api.vanta.com'}) ·{' '}
                    Last synced: <strong>{vanta.lastSyncAt ? formatRelativeTime(vanta.lastSyncAt) : 'never'}</strong>
                    {vanta.lastSummary && (
                      <> · Last run: {vanta.lastSummary.published ?? 0} published, {vanta.lastSummary.updated ?? 0} updated, {vanta.lastSummary.unchanged ?? 0} unchanged</>
                    )}
                    {vanta.lastError && <span style={{ color: 'var(--danger)' }}> · Error: {vanta.lastError}</span>}
                  </div>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.82rem', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={vanta.autoPublish !== false}
                      disabled={vantaBusy}
                      onChange={(e) => toggleVantaSetting({ autoPublish: e.target.checked })}
                    />
                    <span>Trusted Canon Auto-Publish</span>
                  </label>
                </div>

                <div className="kd-row" style={{ gap: 10, flexWrap: 'wrap' }}>
                  {[
                    ['policies', 'Policies'],
                    ['frameworks', 'Frameworks & Controls'],
                    ['vendors', 'Vendors'],
                    ['documents', 'Evidence Docs'],
                    ['pulse', 'Live Pulse'],
                  ].map(([key, label]) => {
                    const st = vanta.streamStatus?.[key];
                    const enabled = vanta.streams?.[key] !== false;
                    return (
                      <label key={key} className="pill pill-subtle" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={enabled}
                          disabled={vantaBusy}
                          onChange={(e) => toggleVantaSetting({ streams: { [key]: e.target.checked } })}
                        />
                        <span>{label}</span>
                        {st?.unavailable ? (
                          <span style={{ color: 'var(--warn)', fontSize: '0.75rem' }}>(Not on plan)</span>
                        ) : (st?.count !== undefined && (
                          <span style={{ opacity: 0.75, fontSize: '0.75rem' }}>({st.count})</span>
                        ))}
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {/* Auto-Discovered Paraclete Agents */}
          <section className="card kd-stack" style={{ gap: 12 }}>
            <div className="kd-row" style={{ justifyContent: 'space-between' }}>
              <div>
                <h2 style={{ fontSize: '1.08rem' }}>Auto-Discovered Paraclete Agents ({discoveredAgents.length})</h2>
                <p className="muted" style={{ margin: '2px 0 0', fontSize: '0.85rem' }}>
                  Paraclete agents detected across your Google Cloud organization and Workspace domain. Connect any agent&apos;s inbox + attachments in one click.
                </p>
              </div>
              <div className="kd-row" style={{ gap: 8 }}>
                <button type="button" className="btn btn-secondary btn-sm" disabled={scanning} onClick={scanOrganization}>
                  {scanning ? 'Scanning Org…' : 'Scan Organization'}
                </button>
                {agentFeeders.some((f) => f.kind !== 'curator_mailbox' && f.enabled !== false) && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={engagingId === '__all__'}
                    onClick={() => engageAgents()}
                  >
                    {engagingId === '__all__' ? 'Engaging Agents…' : 'Engage Connected Agents'}
                  </button>
                )}
                {unconnectedCount > 0 && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={connectingId === '__all__'}
                    onClick={connectAllDiscovered}
                  >
                    {connectingId === '__all__' ? 'Connecting All…' : `1-Click Connect All (${unconnectedCount})`}
                  </button>
                )}
              </div>
            </div>

            {discoveredAgents.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>
                No sibling Paraclete agents discovered yet. Click <strong>Scan Organization</strong> or add a custom Workspace mailbox feeder below.
              </p>
            ) : (
              <div className="kd-pillars">
                {discoveredAgents.map((agent) => {
                  const edit = agentEdits[agent.projectId] || {};
                  const curMailbox = edit.mailbox !== undefined ? edit.mailbox : (agent.mailbox || '');
                  const curLayer = edit.defaultLayer || agent.defaultLayer || 'pulse';
                  const curCategory = edit.defaultCategory || agent.defaultCategory || 'general';
                  const setEdit = (patch) => setAgentEdits((prev) => ({
                    ...prev,
                    [agent.projectId]: { ...(prev[agent.projectId] || {}), ...patch },
                  }));

                  return (
                    <div key={agent.projectId} className="kd-item-card" style={{ gap: 10 }}>
                      <div className="kd-row" style={{ justifyContent: 'space-between' }}>
                        <div className="kd-row" style={{ gap: 6 }}>
                          <span className="pill pill-cyan">{agent.roleLabel || agent.agentRole || 'Paraclete Agent'}</span>
                          <span className="pill pill-subtle" style={{ fontFamily: 'var(--font-mono)' }}>{agent.projectId}</span>
                        </div>
                        {agent.connected ? (
                          <span className="pill pill-running">Connected ✓</span>
                        ) : (
                          <span className="pill pill-busy">Not Connected</span>
                        )}
                      </div>

                      <div className="kd-row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                        <div>
                          <div style={{ fontWeight: 650, fontSize: '1.05rem' }}>{agent.agentName}</div>
                          <div className="muted" style={{ fontSize: '0.82rem', marginTop: 2 }}>
                            {curMailbox ? (
                              <>
                                <code>{curMailbox}</code>{' '}
                                {agent.mailboxVerified && <span className="pill pill-running" style={{ marginLeft: 4 }}>Workspace Verified</span>}
                              </>
                            ) : (
                              <span>Spoke OIDC push feeder (add optional Workspace mailbox to also poll Gmail + attachments)</span>
                            )}
                          </div>
                        </div>
                      </div>

                      {!agent.connected && (
                        <div className="kd-stack" style={{ gap: 8 }}>
                          {!agent.mailbox && (
                            <input
                              className="input"
                              type="email"
                              value={curMailbox}
                              onChange={(e) => setEdit({ mailbox: e.target.value })}
                              placeholder="Optional agent Workspace email (e.g. agent@example.com)"
                            />
                          )}
                          <div className="kd-row" style={{ gap: 8 }}>
                            <select className="select" value={curLayer} onChange={(e) => setEdit({ defaultLayer: e.target.value })}>
                              <option value="pulse">Feed → Live Pulse</option>
                              <option value="core">Feed → Core Canon</option>
                            </select>
                            <select className="select" value={curCategory} onChange={(e) => setEdit({ defaultCategory: e.target.value })}>
                              {Object.values(CATEGORY_META).map((c) => <option key={c.id} value={c.id}>{c.shortLabel}</option>)}
                            </select>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              style={{ marginLeft: 'auto' }}
                              disabled={connectingId === agent.projectId}
                              onClick={() => connectAgent(agent)}
                            >
                              {connectingId === agent.projectId ? 'Connecting…' : '1-Click Connect'}
                            </button>
                          </div>
                        </div>
                      )}

                      {agent.connected && (
                        <div className="kd-row" style={{ justifyContent: 'space-between', borderTop: '1px solid var(--border)', paddingTop: 8 }}>
                          <span className="muted" style={{ fontSize: '0.8rem' }}>
                            Ingested {agent.lastIngestedCount ?? 0} item(s) · Last sync: {agent.lastSyncAt ? formatRelativeTime(agent.lastSyncAt) : 'never'}
                          </span>
                          {agent.feederId && (
                            <div className="kd-row" style={{ gap: 6 }}>
                              <button
                                type="button"
                                className="btn btn-primary btn-xs"
                                disabled={engagingId === agent.feederId}
                                onClick={() => engageAgents(agent.feederId)}
                              >
                                {engagingId === agent.feederId ? 'Asking…' : 'Ask for Updates'}
                              </button>
                              <button type="button" className="btn btn-secondary btn-xs" disabled={syncing} onClick={() => syncAll(agent.feederId)}>
                                Sync Now
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Active Connected Feeders */}
          <section className="card kd-stack" style={{ gap: 12 }}>
            <div className="kd-row" style={{ justifyContent: 'space-between' }}>
              <h2 style={{ fontSize: '1.08rem' }}>Active Connected Feeders ({agentFeeders.length})</h2>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowCustomFeeder((v) => !v)}>
                {showCustomFeeder ? 'Close Custom Form' : '+ Connect Custom Mailbox Feeder'}
              </button>
            </div>

            {showCustomFeeder && (
              <form onSubmit={addCustomFeeder} className="kd-item-card" style={{ gap: 10, background: 'var(--surface-2)' }}>
                <div className="kd-row">
                  <input
                    className="input"
                    style={{ flex: 1.5, minWidth: 210 }}
                    type="email"
                    value={feederMailbox}
                    onChange={(e) => setFeederMailbox(e.target.value)}
                    placeholder="Workspace email (e.g. support@example.com)"
                    required
                  />
                  <input
                    className="input"
                    style={{ flex: 1, minWidth: 160 }}
                    value={feederAgentName}
                    onChange={(e) => setFeederAgentName(e.target.value)}
                    placeholder="Agent or Team Name"
                  />
                  <select className="select" value={feederLayer} onChange={(e) => setFeederLayer(e.target.value)}>
                    <option value="pulse">Feed into Live Pulse</option>
                    <option value="core">Feed into Core Canon</option>
                  </select>
                  <select className="select" value={feederCategory} onChange={(e) => setFeederCategory(e.target.value)}>
                    {Object.values(CATEGORY_META).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                  </select>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>+ Add Feeder</button>
                </div>
              </form>
            )}

            {agentFeeders.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>No feeders configured yet.</p>
            ) : agentFeeders.map((f) => {
              const cInfo = categoryInfo(f.defaultCategory);
              const cadenceValue = f.autoEngage === false ? 'manual' : String(f.engageIntervalHours || 24);
              return (
                <div key={f.id} className="kd-item-card">
                  <div className="kd-row" style={{ justifyContent: 'space-between' }}>
                    <div className="kd-row" style={{ gap: 6 }}>
                      <span className={`pill ${f.kind === 'curator_mailbox' ? 'pill-cyan' : 'pill-running'}`}>
                        {f.kind === 'curator_mailbox' ? 'Curator Direct Inbox' : (f.kind === 'spoke_agent' ? 'Spoke OIDC Push Feeder' : 'Agent Inbox Feeder')}
                      </span>
                      <span className={`pill ${cInfo.pillClass}`}>{cInfo.shortLabel}</span>
                      <span className="pill pill-subtle">{f.defaultLayer === 'pulse' ? 'Live Pulse' : 'Core Canon'}</span>
                    </div>
                    <div className="kd-row" style={{ gap: 6 }}>
                      {f.kind !== 'curator_mailbox' && (
                        <>
                          <select
                            className="select"
                            aria-label={`Auto-engage schedule for ${f.name}`}
                            value={cadenceValue}
                            disabled={busy}
                            onChange={(e) => updateFeederSchedule(f, e.target.value)}
                          >
                            <option value="6">Auto-Engage: Every 6h</option>
                            <option value="24">Auto-Engage: Every 24h</option>
                            <option value="168">Auto-Engage: Weekly</option>
                            <option value="manual">Auto-Engage: Manual Only</option>
                          </select>
                          <button
                            type="button"
                            className="btn btn-primary btn-xs"
                            disabled={engagingId === f.id}
                            onClick={() => engageAgents(f.id)}
                          >
                            {engagingId === f.id ? 'Asking…' : 'Ask for Updates'}
                          </button>
                        </>
                      )}
                      <button type="button" className="btn btn-secondary btn-xs" disabled={syncing} onClick={() => syncAll(f.id)}>
                        Sync Now
                      </button>
                      {f.kind !== 'curator_mailbox' && (
                        <button type="button" className="btn btn-ghost btn-xs" disabled={busy} onClick={() => removeFeeder(f.id)}>
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                  <div style={{ fontWeight: 650, fontSize: '1rem' }}>
                    {f.name} {f.mailbox ? <>· <code>{f.mailbox}</code></> : (f.spokeProjectId ? <>· <code>{f.spokeProjectId}</code></> : null)}
                  </div>
                  <div className="muted" style={{ fontSize: '0.82rem' }}>
                    Ingested {f.lastIngestedCount ?? 0} message(s) · Served {f.lastServedCount ?? 0} check-in item(s) · Last sync: {f.lastSyncAt ? formatRelativeTime(f.lastSyncAt) : 'never'} · Last check-in: {f.lastEngagedAt ? formatRelativeTime(f.lastEngagedAt) : 'never'}
                    {f.lastError && <span style={{ color: 'var(--danger)' }}> · Last error: {f.lastError}</span>}
                  </div>
                </div>
              );
            })}
          </section>

          {/* Bob <-> Agent Knowledge Check-ins */}
          <section className="card kd-stack" style={{ gap: 12 }}>
            <div className="kd-row" style={{ justifyContent: 'space-between' }}>
              <div>
                <h2 style={{ fontSize: '1.08rem' }}>Bob ↔ Agent Knowledge Check-ins ({engagements.length})</h2>
                <p className="muted" style={{ margin: '2px 0 0', fontSize: '0.84rem' }}>
                  Proactive check-ins sent to connected Paraclete agents and the updates or docs they served back for review.
                </p>
              </div>
              {agentFeeders.some((f) => f.kind !== 'curator_mailbox' && f.enabled !== false) && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={engagingId === '__all__'}
                  onClick={() => engageAgents()}
                >
                  {engagingId === '__all__' ? 'Checking In…' : 'Engage All Due / Connected'}
                </button>
              )}
            </div>

            {engagements.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>
                No check-ins sent yet. Click <strong>Ask for Updates</strong> on a connected agent above to start auto-engaging.
              </p>
            ) : engagements.map((eng) => {
              const servedCount = eng.servedSubmissions?.length || 0;
              const statusBadge = eng.status === 'responded'
                ? { label: `Served ${servedCount} Item${servedCount === 1 ? '' : 's'}`, pillClass: 'pill-running' }
                : (eng.status === 'nothing_new'
                  ? { label: 'Nothing New', pillClass: 'pill-subtle' }
                  : { label: 'Awaiting Agent', pillClass: 'pill-busy' });
              return (
                <div key={eng.id} className="kd-item-card" style={{ gap: 6 }}>
                  <div className="kd-row" style={{ justifyContent: 'space-between' }}>
                    <div className="kd-row" style={{ gap: 6 }}>
                      <span className={`pill ${statusBadge.pillClass}`}>{statusBadge.label}</span>
                      <span className="pill pill-cyan">{eng.targetAgentName || eng.feederId}</span>
                      <span className="pill pill-subtle">
                        {eng.deliveryChannel === 'spoke_wakeup' ? 'Spoke Thread Wakeup' : 'Agent Pull Queue'}
                      </span>
                    </div>
                    <span className="muted" style={{ fontSize: '0.78rem' }}>
                      {eng.id} · {formatRelativeTime(eng.updatedAt || eng.createdAt)}
                    </span>
                  </div>
                  <div className="muted" style={{ fontSize: '0.84rem' }}>
                    {String(eng.prompt || '').split('\n').slice(0, 2).join(' ')}
                  </div>
                  {eng.agentReplySummary && (
                    <div style={{ fontSize: '0.86rem' }}>
                      <strong>Agent response:</strong> {eng.agentReplySummary}
                    </div>
                  )}
                  {servedCount > 0 && (
                    <div className="kd-row" style={{ gap: 6, marginTop: 2 }}>
                      {eng.servedSubmissions.map((s) => (
                        <span key={s.submissionId} className="pill pill-subtle">
                          {s.submissionNumber}: {s.title}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </section>

          {/* Authoritative Drive Targets & Categorical Presets (moved here from Knowledge tab) */}
          <section className="card kd-stack" style={{ gap: 12 }}>
            <div className="kd-row" style={{ justifyContent: 'space-between' }}>
              <div>
                <h2 style={{ fontSize: '1.08rem' }}>Google Drive Sources &amp; Categorical Presets</h2>
                <p className="muted" style={{ margin: '2px 0 0', fontSize: '0.84rem' }}>
                  Connect authoritative Google Drive folders, Docs, or Q&amp;A Sheets, or seed recommended department reference slots.
                </p>
              </div>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowDrivePresets((v) => !v)}>
                {showDrivePresets ? 'Hide Presets' : '+ Connect Drive / Categorical Presets'}
              </button>
            </div>

            {showDrivePresets && (
              <div className="kd-stack" style={{ gap: 14 }}>
                <form onSubmit={connectDrive} className="kd-item-card" style={{ gap: 10, background: 'var(--surface-2)' }}>
                  <div style={{ fontWeight: 650, fontSize: '0.96rem' }}>Connect Authoritative Google Drive Folder, Doc, or Q&amp;A Sheet</div>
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
                          <div style={{ fontWeight: 650, fontSize: '0.98rem' }}>{cat.label}</div>
                          <div className="muted" style={{ fontSize: '0.8rem' }}>{cat.description}</div>
                        </div>
                        <span className="pill pill-subtle">SLA: {cat.coreFreshnessDays}d</span>
                      </div>
                      {cat.suggestedSources.map((preset) => (
                        <div key={preset.id} className="kd-item-card" style={{ padding: 12, background: 'var(--surface-2)' }}>
                          <div className="kd-row" style={{ justifyContent: 'space-between' }}>
                            <div>
                              <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>{preset.title}</div>
                              <div className="muted" style={{ fontSize: '0.78rem' }}>
                                {preset.knowledgeLayer === 'pulse' ? 'Live Pulse' : 'Core Canon'} · Owner role: {preset.ownerRole}
                              </div>
                            </div>
                            {preset.connected ? (
                              <span className="pill pill-running">Active</span>
                            ) : (
                              <button type="button" className="btn btn-secondary btn-xs" disabled={busy} onClick={() => addPresetSource(preset)}>
                                + Queue Preset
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
          </section>
        </div>
      )}
    </div>
  );
}
