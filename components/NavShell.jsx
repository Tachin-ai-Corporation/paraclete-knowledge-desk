'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCopilot } from './CopilotContext.jsx';

const NAV_ITEMS = [
  { href: '/', label: 'Overview', match: (p) => p === '/' },
  { href: '/inbox', label: 'Inbox', match: (p) => p.startsWith('/inbox') || p.startsWith('/reviews') },
  { href: '/conflicts', label: 'Conflicts & Chases', match: (p) => p.startsWith('/conflicts') },
  { href: '/sources', label: 'Sources', match: (p) => p.startsWith('/sources') },
  { href: '/precedents', label: 'Precedents', match: (p) => p.startsWith('/precedents') },
  { href: '/audit', label: 'Audit', match: (p) => p.startsWith('/audit') },
];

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
  const agentName = overview?.org?.agentName || curator?.name || 'Knowledge Curator';
  const online = curator.status === 'ready';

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
            {NAV_ITEMS.map((item) => (
              <Link key={item.href} href={item.href} className={item.match(path) ? 'active' : ''}>
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="header-actions">
            <span className={`pill ${online ? 'pill-ok' : 'pill-busy'}`} title={`Curator VM status: ${curator.status || 'unknown'}`}>
              {agentName}: {curator.status || 'unknown'}
            </span>
            {counts.pendingReviews > 0 && (
              <Link href="/inbox" className="pill pill-busy">
                {counts.pendingReviews} review{counts.pendingReviews === 1 ? '' : 's'}
              </Link>
            )}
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
      <main className="shell" style={{ paddingTop: 24, paddingBottom: 48, flex: 1 }}>
        {children}
      </main>
    </>
  );
}
