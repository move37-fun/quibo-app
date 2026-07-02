"use client";

/**
 * Client-side consent state. First global provider in the app — mounted in
 * app/layout.tsx wrapping the whole tree so the banner, the Meta Pixel gate, and
 * the footer "Cookie settings" trigger all read one source of truth.
 *
 * `analyticsGranted` is what the pixel keys off. `decided` distinguishes a fresh
 * visitor (no cookie → show banner, load nothing) from someone who has chosen.
 */

import * as React from "react";
import { readConsent, writeConsent } from "@/lib/consent/cookie";

interface ConsentContextValue {
  /** True once a choice exists (cookie present). Fresh visit = false. */
  decided: boolean;
  /** Whether analytics/ads (the Meta Pixel) is allowed to load. */
  analyticsGranted: boolean;
  /** Whether the banner is currently on screen. */
  bannerOpen: boolean;
  acceptAll: () => void;
  rejectAll: () => void;
  savePreferences: (analyticsAds: boolean) => void;
  /** Re-open the banner (footer "Cookie settings"). */
  openSettings: () => void;
  closeBanner: () => void;
}

const ConsentContext = React.createContext<ConsentContextValue | null>(null);

export function CookieConsentProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [decided, setDecided] = React.useState(false);
  const [analyticsGranted, setAnalyticsGranted] = React.useState(false);
  // Start closed to avoid an SSR/first-paint flash; the mount effect opens it
  // for genuinely undecided visitors.
  const [bannerOpen, setBannerOpen] = React.useState(false);

  React.useEffect(() => {
    const stored = readConsent();
    if (stored) {
      setDecided(true);
      setAnalyticsGranted(stored.analytics_ads);
    } else {
      setBannerOpen(true);
    }
  }, []);

  const commit = React.useCallback((analyticsAds: boolean) => {
    writeConsent(analyticsAds);
    setAnalyticsGranted(analyticsAds);
    setDecided(true);
    setBannerOpen(false);
  }, []);

  const value = React.useMemo<ConsentContextValue>(
    () => ({
      decided,
      analyticsGranted,
      bannerOpen,
      acceptAll: () => commit(true),
      rejectAll: () => commit(false),
      savePreferences: (analyticsAds: boolean) => commit(analyticsAds),
      openSettings: () => setBannerOpen(true),
      closeBanner: () => setBannerOpen(false),
    }),
    [decided, analyticsGranted, bannerOpen, commit],
  );

  return (
    <ConsentContext.Provider value={value}>{children}</ConsentContext.Provider>
  );
}

export function useConsent(): ConsentContextValue {
  const ctx = React.useContext(ConsentContext);
  if (!ctx) {
    throw new Error("useConsent must be used within a CookieConsentProvider");
  }
  return ctx;
}
