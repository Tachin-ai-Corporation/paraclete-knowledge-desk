'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCopilot } from './CopilotContext.jsx';

export function NavShell({ children }) {
  const path = usePathname() || '/';
  const copilot = useCopilot();
  const syncBootstrapMeta = copilot?.syncBootstrapMeta;
  const [overview, setOverview] = useState(null);

  const loadOverview = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/overview');
      if (!res.ok) return;
      const d = await res.json();
      setOverview(d);
    } catch {
      // ignore transient error
    }
  }, []);

  useEffect(() => {
    loadOverview();
    const onRefresh = () => loadOverview();
    window.addEventListener('knowledge-desk:refresh', onRefresh);
    return () => window.removeEventListener('knowledge-desk:refresh', onRefresh);
  }, [loadOverview]);

  useEffect(() => {
    if (syncBootstrapMeta && overview) syncBootstrapMeta(overview);
  }, [syncBootstrapMeta, overview]);

  const curator = overview?.curator || {};
  const counts = overview?.counts || {};
  const agentName = overview?.org?.agentName || curator?.name || 'Bob';
  const online = curator.status === 'ready';
  const reviewCount = counts.pendingReviews || 0;
  const conflictCount = (counts.openConflicts || 0) + (counts.staleSources || 0);

  const navItems = [
    { href: '/', label: 'Overview', match: (p) => p === '/' },
    { href: '/sources', label: 'Core Canon', match: (p) => p.startsWith('/sources') || p.startsWith('/precedents') },
    { href: '/pulse', label: 'Live Pulse', badge: counts.recentPulseUpdates || 0, match: (p) => p.startsWith('/pulse') },
    { href: '/inbox', label: 'Inbox & Reviews', badge: reviewCount, match: (p) => p.startsWith('/inbox') || p.startsWith('/reviews') },
    { href: '/feeders', label: 'Feeders & Sync', match: (p) => p.startsWith('/feeders') },
    { href: '/conflicts', label: 'Conflicts', badge: conflictCount, warn: true, match: (p) => p.startsWith('/conflicts') },
    { href: '/audit', label: 'Audit', match: (p) => p.startsWith('/audit') },
  ];

  return (
    <>
      <header className="site-header">
        <div className="shell">
          <Link href="/" className="brand">
            <span className="orb" aria-hidden="true" />
            <span>Paraclete</span>
            <span className="brand-sub">Knowledge Desk</span>
          </Link>

          <nav className="nav" aria-label="Knowledge Desk">
            {navItems.map((item) => (
              <Link key={item.href} href={item.href} className={item.match(path) ? 'active' : ''}>
                <span>{item.label}</span>
                {item.badge > 0 && (
                  <span className={`kd-nav-badge ${item.warn ? 'is-warn' : ''}`}>{item.badge}</span>
                )}
              </Link>
            ))}
          </nav>

          <div className="header-actions">
            <span
              className={`pill ${online ? 'pill-running' : 'pill-busy'}`}
              title={`Curator VM status: ${curator.status || 'unknown'}`}
            >
              {agentName} · {online ? 'Ready' : (curator.status || 'Offline')}
            </span>
            {copilot && (
              <button
                type="button"
                className={`btn btn-sm ${copilot.isOpen ? 'btn-primary' : 'btn-secondary'}`}
                onClick={copilot.toggleOpen}
              >
                <span className="orb" style={{ width: 14, height: 14 }} aria-hidden="true" />
                <span>Ask {agentName}</span>
              </button>
            )}
          </div>
        </div>
      </header>
      <main className="shell" style={{ paddingTop: 24, paddingBottom: 56, flex: 1 }}>
        {children}
      </main>
    </>
  );
}
