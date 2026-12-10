'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export default function LegacySourcesRedirect() {
  const router = useRouter();
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const out = new URLSearchParams({ layer: 'core' });
    if (sp.get('category')) out.set('category', sp.get('category'));
    if (sp.get('tab')) out.set('view', sp.get('tab'));
    router.replace(`/knowledge?${out.toString()}`);
  }, [router]);
  return null;
}
