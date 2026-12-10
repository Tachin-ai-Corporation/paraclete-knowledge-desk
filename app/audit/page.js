'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export default function LegacyAuditRedirect() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/conflicts?tab=audit');
  }, [router]);
  return null;
}
