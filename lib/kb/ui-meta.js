// lib/kb/ui-meta.js: Human-friendly labels, visual accents, layer descriptions, and formatting helpers.

export const LAYER_META = {
  core: {
    id: 'core',
    label: 'Core Canon',
    longLabel: 'Strong Internal Core',
    description: 'Verified policies, technical standards, playbooks, and approved Q&A precedents.',
    pillClass: 'pill-cyan',
  },
  pulse: {
    id: 'pulse',
    label: 'Live Pulse',
    longLabel: "Live Pulse · What's Going On",
    description: 'Recent updates, release notes, operational signals, and cross-agent inbox digests.',
    pillClass: 'pill-running',
  },
};

export const CATEGORY_META = {
  strategy: { id: 'strategy', label: 'Company & Strategy', shortLabel: 'Strategy', tag: 'OKRs · Leadership', pillClass: 'pill-subtle' },
  product: { id: 'product', label: 'Product & Engineering', shortLabel: 'Product & Eng', tag: 'Specs · Releases', pillClass: 'pill-cyan' },
  security: { id: 'security', label: 'Security & Trust', shortLabel: 'Security', tag: 'Controls · SLAs', pillClass: 'pill-running' },
  privacy: { id: 'privacy', label: 'Privacy & Data Governance', shortLabel: 'Privacy', tag: 'GDPR · DPA', pillClass: 'pill-cyan' },
  legal: { id: 'legal', label: 'Legal & Commercial', shortLabel: 'Legal', tag: 'Contracts · Playbooks', pillClass: 'pill-subtle' },
  customer: { id: 'customer', label: 'Customer & Support', shortLabel: 'Customer', tag: 'Support · Escalations', pillClass: 'pill-busy' },
  finance: { id: 'finance', label: 'Finance & Procurement', shortLabel: 'Finance', tag: 'Pricing · Vendors', pillClass: 'pill-created' },
  operations: { id: 'operations', label: 'Operations & People', shortLabel: 'Operations', tag: 'Runbooks · SOPs', pillClass: 'pill-subtle' },
  general: { id: 'general', label: 'General Reference', shortLabel: 'General', tag: 'Cross-functional', pillClass: 'pill-subtle' },
};

export const ORIGIN_LABELS = {
  upload_drop: 'Drag & Drop Upload',
  email_intake: 'Email + Attachments',
  agent_feeder: 'Agent Inbox Feeder',
  agent_engagement: 'Agent Served',
  vanta_connector: 'Vanta Connector',
  drive_watch: 'Google Drive Watch',
  legal_desk: 'Legal Desk Spoke',
  support_desk: 'Support Desk Spoke',
  chat_intake: 'Google Chat',
  manual: 'Manual Entry',
};

export const SUBMISSION_STATUS_META = {
  needs_curator_review: { label: 'Ready for Approval', pillClass: 'pill-busy' },
  pending_agent: { label: 'Waiting for Curator', pillClass: 'pill-cyan' },
  agent_triaging: { label: 'Curator Triaging', pillClass: 'pill-cyan' },
  approved: { label: 'Published', pillClass: 'pill-running' },
  merged: { label: 'Merged into Canon', pillClass: 'pill-running' },
  rejected: { label: 'Declined', pillClass: 'pill-subtle' },
  quarantine: { label: 'Quarantined', pillClass: 'pill-failed' },
};

export function layerInfo(layer) {
  return LAYER_META[String(layer || '').toLowerCase() === 'pulse' ? 'pulse' : 'core'];
}

export function categoryInfo(cat) {
  return CATEGORY_META[String(cat || 'general').toLowerCase()] || CATEGORY_META.general;
}

export function originLabel(origin) {
  return ORIGIN_LABELS[origin] || origin || 'Manual Entry';
}

export function submissionStatusInfo(status) {
  return SUBMISSION_STATUS_META[status] || { label: status || 'unknown', pillClass: 'pill-subtle' };
}

export function isRejectRecommended(review) {
  if (!review) return false;
  if (review.actionType === 'reject_submission') return true;
  if (review.recommendedOptionId === 'opt_reject') return true;
  const rec = (review.options || []).find((o) => o.id === review.recommendedOptionId);
  return rec?.action === 'reject';
}

export function formatRelativeTime(iso) {
  const ms = Date.parse(iso || '');
  if (!Number.isFinite(ms)) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'just now';
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const days = Math.floor(hr / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(ms).toLocaleDateString();
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
