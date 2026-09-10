"use client";

/**
 * Meta Pixel, gated on consent. Renders NOTHING until the visitor opts into
 * analytics/ads — a fresh visit loads no facebook script and fires no event.
 *
 * On grant, next/script (afterInteractive) injects the standard fbq bootstrap,
 * initialises the pixel, and fires a single base PageView. On App Router client
 * navigation we re-fire PageView on pathname change while consent holds.
 *
 * This component fires PageView only. The other permitted event, Lead, fires at
 * successful lead capture (components/Calculator.tsx) behind the same consent
 * gate. HARD LIMITS (see config/consent.ts): PageView + Lead ONLY — no
 * CompleteRegistration / Purchase / custom events, and NEVER any monetary or tax
 * figures as event parameters (both are bare events). On revoke the choice is
 * persisted and the pixel simply doesn't load on the next page load
 * (reload-to-clear; no runtime teardown).
 *
 * There is deliberately NO route check here, and there are now TWO route lists
 * feeding the one gate this component reads. The provider forces
 * `analyticsGranted` false on internal staff routes AND on credential-bearing
 * routes — `/upload`, `/estimate`, `/connect`, whose URL is itself a token
 * (lib/consent/routes.ts). Both arrive through `analyticsGranted`, so this
 * component is already correct on all of them; a check here would duplicate a
 * list that is now longer and easier to get wrong.
 *
 * ⛔ THE SECOND LIST EXISTS BECAUSE OF WHAT THIS COMPONENT SENDS. PageView
 * carries the FULL DOCUMENT URL, so on a tokenised route it was handing Meta a
 * live 90-day credential to a subbie's own case — finding 15, 10 Sep 2026. The
 * two lists suppress different things (the internal one also hides the banner)
 * and must never be merged.
 *
 * THERE IS STILL NO RUNTIME TEARDOWN, and the honest version of that limit is:
 * on a soft navigation away from a public page `fbevents.js` stays resident, and
 * while no PageView of OURS fires, Meta's automatic collection can still
 * transmit the current URL. So the old claim here — "so no admin URL is
 * transmitted" — was never something this gate could deliver, and it is gone.
 * What makes it true instead is that no public page can soft-navigate into a
 * suppressed route: those links are plain `<a>`s, pinned by
 * test/no-soft-nav-into-internal-routes.test.ts. Teardown was considered and
 * REJECTED (24 Aug 2026) — fbevents has no uninstall API, so it cannot be
 * verified; closing the boundary can. See .claude/rules/consent.md.
 */

import { usePathname } from "next/navigation";
import Script from "next/script";
import * as React from "react";

import { CONSENT } from "@/config/consent";
import { useConsent } from "@/lib/consent/context";

declare global {
  interface Window {
    fbq?: (...args: unknown[]) => void;
  }
}

const PIXEL_ID = process.env.NEXT_PUBLIC_META_PIXEL_ID;

export function MetaPixel() {
  const { analyticsGranted } = useConsent();
  const pathname = usePathname();
  // The inline bootstrap fires the first PageView; skip the effect's initial run
  // so we don't double-count it.
  const primed = React.useRef(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `pathname` is an intentional dependency — the effect re-runs on client navigation to re-fire PageView, even though it isn't read in the body.
  React.useEffect(() => {
    if (!analyticsGranted || !PIXEL_ID) return;
    if (!primed.current) {
      primed.current = true;
      return;
    }
    window.fbq?.("track", CONSENT.PIXEL_EVENT);
  }, [pathname, analyticsGranted]);

  if (!analyticsGranted || !PIXEL_ID) return null;

  return (
    <>
      <Script id="meta-pixel-base" strategy="afterInteractive">
        {`!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?
n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;
n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;
t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,
document,'script','https://connect.facebook.net/en_US/fbevents.js');
fbq('init','${PIXEL_ID}');fbq('track','${CONSENT.PIXEL_EVENT}');`}
      </Script>
      <noscript>
        {/* biome-ignore lint/performance/noImgElement: required 1x1 Meta Pixel fallback; next/image cannot emit the tracking beacon */}
        <img
          height="1"
          width="1"
          style={{ display: "none" }}
          alt=""
          src={`https://www.facebook.com/tr?id=${PIXEL_ID}&ev=${CONSENT.PIXEL_EVENT}&noscript=1`}
        />
      </noscript>
    </>
  );
}
