'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { CopilotDrawer } from './CopilotDrawer.jsx';

const AWAIT_REPLY_MS = 3 * 60_000;
const NOT_PICKED_UP_MS = 30_000;
const MESSAGES_POLL_MS = 3000;
const PRESENCE_POLL_MS = 4000;

const instant = (v) => Date.parse(v) || 0;

function byTime(a, b) {
  return instant(a.timestamp) - instant(b.timestamp) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

function mergeMessages(...lists) {
  const map = new Map();
  for (const list of lists) {
    for (const m of list || []) if (m?.id) map.set(m.id, m);
  }
  return [...map.values()].sort(byTime);
}

function computeReplyState({ messages, missions, sending, now }) {
  if (sending) return null;
  const active = (missions || []).find((m) => ['active', 'queued', 'planned', 'pending'].includes(m.status));
  if (active) return { kind: 'working', title: active.title };
  const last = messages[messages.length - 1];
  if (!last || last.from === 'agent') return null;
  const age = now - instant(last.timestamp);
  if (!last.processed) return age > NOT_PICKED_UP_MS ? { kind: 'not_picked_up', id: last.id } : { kind: 'thinking' };
  return age < AWAIT_REPLY_MS ? { kind: 'thinking' } : null;
}

const CopilotCtx = createContext(null);

export function CopilotProvider({ children }) {
  const [isOpen, setIsOpen] = useState(false);
  const [includeContext, setIncludeContext] = useState(true);
  const [viewContext, setViewContext] = useState(null);
  const [meta, setMeta] = useState({ agentName: 'Knowledge Curator', agentDashboardUrl: null, actor: null });
  const [messages, setMessages] = useState([]);
  const [missions, setMissions] = useState([]);
  const [pending, setPending] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [tickNow, setTickNow] = useState(() => Date.now());

  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const prevAgentCountRef = useRef(0);
  const prevMissionCountRef = useRef(0);
  const threadKey = viewContext?.threadId
    || (viewContext?.reviewId ? `kb-rev-${viewContext.reviewId}` : '')
    || (viewContext?.submissionId ? `kb-sub-${viewContext.submissionId}` : '')
    || (viewContext?.conflictId ? `kb-conf-${viewContext.conflictId}` : '');

  useEffect(() => {
    try {
      if (window.sessionStorage.getItem('kb_desk_copilot_open') === '1') setIsOpen(true);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    try {
      window.sessionStorage.setItem('kb_desk_copilot_open', isOpen ? '1' : '0');
    } catch {
      // ignore
    }
    if (typeof document !== 'undefined') {
      document.body.classList.toggle('copilot-docked', isOpen);
    }
    return () => {
      if (typeof document !== 'undefined') document.body.classList.remove('copilot-docked');
    };
  }, [isOpen]);

  useEffect(() => {
    setMessages([]);
    prevAgentCountRef.current = 0;
  }, [threadKey]);

  const syncBootstrapMeta = useCallback((overview) => {
    if (!overview) return;
    setMeta((prev) => ({
      agentName: overview.org?.agentName || overview.curator?.name || prev.agentName || 'Knowledge Curator',
      agentDashboardUrl: overview.org?.agentDashboardUrl ?? prev.agentDashboardUrl ?? null,
      actor: overview.actor || prev.actor,
    }));
  }, []);

  const refreshMessages = useCallback(async ({ initial = false } = {}) => {
    if (initial && messagesRef.current.length === 0) setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (threadKey) qs.set('threadId', threadKey);
      if (viewContext?.reviewId) qs.set('reviewId', viewContext.reviewId);
      if (viewContext?.submissionId) qs.set('submissionId', viewContext.submissionId);
      if (viewContext?.conflictId) qs.set('conflictId', viewContext.conflictId);
      const res = await fetch(`/api/v1/copilot/messages?${qs.toString()}`);
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      setError('');
      const next = mergeMessages(body.messages || []);
      const agentCount = next.filter((m) => m.from === 'agent').length;
      if (prevAgentCountRef.current > 0 && agentCount > prevAgentCountRef.current) {
        window.dispatchEvent(new CustomEvent('knowledge-desk:refresh'));
      }
      prevAgentCountRef.current = agentCount;
      setMessages(next);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [threadKey, viewContext?.reviewId, viewContext?.submissionId, viewContext?.conflictId]);

  const refreshPresence = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (threadKey) qs.set('threadId', threadKey);
      const res = await fetch(`/api/v1/copilot/presence?${qs.toString()}`);
      if (!res.ok) return;
      const body = await res.json();
      const nextMissions = body.missions || [];
      if (prevMissionCountRef.current > 0 && nextMissions.length < prevMissionCountRef.current) {
        window.dispatchEvent(new CustomEvent('knowledge-desk:refresh'));
      }
      prevMissionCountRef.current = nextMissions.length;
      setMissions(nextMissions);
    } catch {
      // background poll
    }
  }, [threadKey]);

  useEffect(() => {
    if (!isOpen) return;
    refreshMessages({ initial: true });
    refreshPresence();
    const mTimer = setInterval(() => refreshMessages(), MESSAGES_POLL_MS);
    const pTimer = setInterval(() => refreshPresence(), PRESENCE_POLL_MS);
    const tTimer = setInterval(() => setTickNow(Date.now()), 5000);
    return () => {
      clearInterval(mTimer);
      clearInterval(pTimer);
      clearInterval(tTimer);
    };
  }, [isOpen, refreshMessages, refreshPresence]);

  const sendMessage = useCallback(async (text) => {
    const clean = String(text || '').trim();
    if (!clean) return 'Message cannot be empty';
    setPending({
      id: `pending-${Date.now()}`,
      from: 'user',
      text: clean,
      timestamp: new Date().toISOString(),
      pending: true,
    });
    try {
      const res = await fetch('/api/v1/copilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: clean,
          threadId: threadKey || undefined,
          context: includeContext ? { ...(viewContext || {}), includeContext: true } : { includeContext: false },
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || `Send failed (${res.status})`);
      setPending(null);
      if (body.message) setMessages((prev) => mergeMessages(prev, [body.message]));
      setError('');
      return null;
    } catch (e) {
      setPending(null);
      return e.message;
    }
  }, [includeContext, threadKey, viewContext]);

  const openItemChat = useCallback((ctxObj) => {
    setViewContext(ctxObj);
    setIsOpen(true);
  }, []);

  const reply = useMemo(() => computeReplyState({
    messages,
    missions,
    sending: Boolean(pending),
    now: tickNow,
  }), [messages, missions, pending, tickNow]);

  const value = useMemo(() => ({
    isOpen,
    setIsOpen,
    toggleOpen: () => setIsOpen((v) => !v),
    openItemChat,
    includeContext,
    setIncludeContext,
    viewContext,
    setViewContext,
    agentName: meta.agentName,
    agentDashboardUrl: meta.agentDashboardUrl,
    actor: meta.actor,
    syncBootstrapMeta,
    messages,
    missions,
    pending,
    loading,
    error,
    reply,
    sendMessage,
    refreshMessages,
  }), [isOpen, openItemChat, includeContext, viewContext, meta, syncBootstrapMeta, messages, missions, pending, loading, error, reply, sendMessage, refreshMessages]);

  return (
    <CopilotCtx.Provider value={value}>
      {children}
      <CopilotDrawer />
    </CopilotCtx.Provider>
  );
}

export function useCopilot() {
  return useContext(CopilotCtx);
}
