'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useDemoStore } from '../lib/demo/useDemoStore';
import { demoStore } from '../lib/demo/demoStore';

export function useRequireAuth(redirectUrl = '/auth') {
  const router = useRouter();
  const { activeUser, isInitialized } = useDemoStore();
  const [isVerifyingSession, setIsVerifyingSession] = useState(true);

  useEffect(() => {
    let isMounted = true;

    async function checkSession() {
      // If client demoStore already has active user, verification is complete
      if (activeUser) {
        if (isMounted) setIsVerifyingSession(false);
        return;
      }

      // Check authoritative server session via cookies
      try {
        const res = await fetch('/api/auth/session', { credentials: 'include' });
        if (res.ok) {
          const data = await res.json();
          if (data.authenticated && data.user && isMounted) {
            demoStore.setActiveUser({
              id: data.user.id,
              username: data.user.username,
              displayName: data.user.username,
              email: data.user.email || '',
              referralCode: `LIORA-${String(data.user.id).slice(0, 6).toUpperCase()}`,
              sponsorCode: null,
              walletAddress: data.wallets?.[0]?.address || null,
              isWalletVerified: Boolean(data.wallets?.length),
              registeredAt: new Date().toISOString(),
              kycTier: 'TIER_1_DEMO',
              role: data.user.role === 'ADMIN' ? 'ADMIN' : 'USER',
            });
            setIsVerifyingSession(false);
            return;
          }
        }
      } catch {
        // Network or server offline
      }

      if (isMounted) {
        setIsVerifyingSession(false);
        if (isInitialized && !activeUser) {
          router.push(redirectUrl);
        }
      }
    }

    if (isInitialized) {
      checkSession();
    }

    return () => {
      isMounted = false;
    };
  }, [activeUser, isInitialized, redirectUrl, router]);

  const isAuthorized = !!activeUser;
  return { activeUser, isAuthorized, isInitialized: isInitialized && !isVerifyingSession };
}

