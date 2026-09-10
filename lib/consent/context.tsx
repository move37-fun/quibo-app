"use client";

/**
 * Client-side consent state. First global provider in the app — mounted in
 * app/layout.tsx wrapping the whole tree so the banner, the Meta Pixel gate, and
 * the footer "Cookie settings" trigger all read one source of truth.
 *
 * `analyticsGranted` is what the pixel keys off. `decided` distinguishes a fresh
 * visitor (no cookie → show banner, load nothing) from someone who has chosen.
 * The provider is additionally route-aware: on internal staff routes (see
 * lib/consent/routes.ts) it reports analytics as not granted and keeps the
 * banner closed, without altering the stored cookie.
 */

import { usePathname } from "next/navigation";
import * as React from "react";
import { CONSENT } from "@/config/consent";
import { track } from "@/lib/analytics/track";
import { readConsent, writeConsent } from "@/lib/consent/cookie";
import {
  isCredentialBearingRoute,
  isInternalRoute,
} from "@/lib/consent/routes";

interface ConsentContextValue {
  /** True once a choice exists (cookie present). Fresh visit = false. */
  decided: boolean;
  /** Whether analytics/ads (the Meta Pixel) is allowed to load. */
  analyticsGranted: boolean;
  /** Whether the banner is currently on screen. */
  bannerOpen: boolean;
  /**
   * True on internal staff routes, where the consent layer does not apply.
   * When set, `analyticsGranted` and `bannerOpen` are both forced false
   * regardless of the stored cookie: this answers "may analytics load *here*",
   * not "what did the user choose". Consumers that render consent UI should
   * return null on it.
   */
  suppressed: boolean;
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

  // Derived every render from the live pathname and never persisted. The stored
  // choice must survive a visit to /admin, and the gate must re-evaluate on
  // client navigation — doing this inside the mount effect would fire once and
  // then miss every later navigation.
  const pathname = usePathname();
  const suppressed = isInternalRoute(pathname);
  /**
   * Analytics is ALSO withheld where the URL itself is a credential
   * (finding 15) — `/upload/<token>` and friends, whose full URL the Pixel
   * reports in its PageView payload.
   *
   * ⚠️ A SEPARATE DERIVATION, NOT FOLDED INTO `suppressed`. `suppressed` is
   * consumed by the banner — components/blocks/cookie-consent.tsx returns null
   * on it — and a subbie on their own upload page is the DATA SUBJECT, who must
   * still be offered a choice. Merging the two would silently stop collecting
   * consent from every customer who arrives on a token link.
   */
  const analyticsSuppressed = suppressed || isCredentialBearingRoute(pathname);

  React.useEffect(() => {
    const stored = readConsent();
    if (stored) {
      setDecided(true);
      setAnalyticsGranted(stored.analytics_ads);
    } else {
      setBannerOpen(true);
    }
  }, []);

  // The single door every choice passes through — `acceptAll`, `rejectAll` and
  // `savePreferences` all land here, which is why the analytics event is fired
  // here and not in the banner: a future fourth way to decide inherits it.
  const commit = React.useCallback((analyticsAds: boolean) => {
    // Read the stored choice BEFORE overwriting it. Re-opening the banner from
    // the footer and deciding again is one person changing their mind, not a
    // second visitor, and counting it as one would inflate the accept rate this
    // event exists to measure.
    const previous = readConsent();

    writeConsent(analyticsAds);
    setAnalyticsGranted(analyticsAds);
    setDecided(true);
    setBannerOpen(false);

    // Record the choice server-side. /api/events is NOT consent-gated, which is
    // precisely what lets this capture a REJECTION — `quibo_consent` is a
    // client-only cookie that never reaches us, so without this row the Pixel's
    // coverage is unmeasurable in both directions. Bare payload: the choice and
    // nothing else.
    //
    // Fired AFTER writeConsent, so `track()` resolves the session against the
    // choice just made: accepting mints and reports a joinable id from this row
    // onwards, rejecting reports an unstitched one and stores nothing. Getting
    // that order wrong would store an analytics cookie for someone who had just
    // declined analytics.
    track("consent_choice", {
      granted: analyticsAds,
      category: CONSENT.CATEGORIES.ANALYTICS_ADS,
      version: CONSENT.VERSION,
      changed: previous !== null,
    });
  }, []);

  const value = React.useMemo<ConsentContextValue>(
    () => ({
      decided,
      // `analyticsGranted` is the gate every consumer already reads, which is
      // why MetaPixel needs no route check — and it now answers a WIDER
      // question than the banner does: "may the pixel load HERE", which is true
      // of fewer places than "is this a staff page".
      analyticsGranted: analyticsGranted && !analyticsSuppressed,
      // ⚠️ STILL `suppressed`, NOT `analyticsSuppressed`. The banner must keep
      // rendering on a credential-bearing route: the subbie there is the data
      // subject. Do not "simplify" these two onto one flag.
      bannerOpen: bannerOpen && !suppressed,
      suppressed,
      acceptAll: () => commit(true),
      rejectAll: () => commit(false),
      savePreferences: (analyticsAds: boolean) => commit(analyticsAds),
      openSettings: () => setBannerOpen(true),
      closeBanner: () => setBannerOpen(false),
    }),
    [
      decided,
      analyticsGranted,
      bannerOpen,
      suppressed,
      analyticsSuppressed,
      commit,
    ],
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
