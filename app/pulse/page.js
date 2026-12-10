'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export default function LegacyPulseRedirect() {
  const router = useRouter();
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const out = new URLSearchParams({ layer: 'pulse' });
    if (sp.get('category')) out.set('category', sp.get('category'));
    router.replace(`/knowledge?${out.toString()}`);
  }, [router]);
  return null;
}
