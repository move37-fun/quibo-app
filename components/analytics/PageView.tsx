"use client";

/**
 * Landing-page visit counter — renders nothing, fires one `page_view`.
 *
 * WHY THIS EXISTS. `page_view` sat in the TrackEvent union with no call site
 * anywhere, so we held no first-party count of arrivals. Two things depend on
 * it: cost-per-visit against Meta spend (the Pixel can't supply it — it is gated
 * on the opt-in analytics_ads category, so it sees only consenting visitors),
 * and any future judgement about a gate at the TOP of the funnel, which is
 * measured by exactly one number — how many arrivals it turns away.
 *
 * MOUNTED ON THE TRADE/TOWN PAGES ONLY, deliberately, not in the root layout.
 * This event is the denominator for cost-per-visit, and the ads point at trade
 * and town pages; counting /about, /privacy, /login and the admin shell would
 * inflate it and silently deflate every conversion rate computed against it.
 *
 * ⚠️ COUNT THESE ROWS, JOIN THEM ONLY WHERE `sessionKnown` IS TRUE. `track()`
 * resolves the id, and without analytics consent that id is minted for this row
 * alone — so on a page where most visitors have not accepted, most rows are
 * unjoinable by design. `sessionKnown` says which. Deriving "distinct visitors"
 * from these ids without filtering on it would badly over-count.
 */

import { useEffect, useRef } from "react";
import { track } from "@/lib/analytics/track";

export function PageView({
  product,
  source,
  town,
}: {
  /** Trade id, matching the `product` field on every other bare event. */
  product: string;
  /** Full trade slug, e.g. "plumber-tax-calculator". */
  source: string;
  /** Town slug on a town variant; absent on the canonical trade page. */
  town?: string;
}) {
  // Keyed on the page identity rather than a bare boolean: a re-render must not
  // re-fire (this is a denominator — inflating it deflates every rate computed
  // against it), but a client-side navigation to a DIFFERENT trade or town is a
  // genuine second visit and would otherwise go uncounted, since the App Router
  // can reuse this component across that transition without remounting it.
  const firedFor = useRef<string | null>(null);

  useEffect(() => {
    const key = town ? `${source}/${town}` : source;
    if (firedFor.current === key) return;
    firedFor.current = key;

    // No session id is passed: `track()` resolves one, and only mints a cookie
    // for it where analytics consent has been given. This fires on a cold
    // landing page, at the exact moment a visitor may be about to reject
    // analytics, so it must never be the thing that stores an identifier.
    track("page_view", { product, source, town });
  }, [product, source, town]);

  return null;
}
