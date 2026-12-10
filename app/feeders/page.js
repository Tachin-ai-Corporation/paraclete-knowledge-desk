'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export default function LegacyFeedersRedirect() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/inbox?tab=feeders');
  }, [router]);
  return null;
}
