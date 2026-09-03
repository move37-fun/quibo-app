/** Section 2 — Hero. TRADE (+TOWN).
 *  h1 from the trade's hero_headline with `{town}` interpolated; subhead. The
 *  signature brand glow sits behind it. */

import { TypicalRefundPill } from "@/components/site/TypicalRefundPill";
import { Badge } from "@/components/ui/badge";
import { interpolateTown } from "./interpolate";

export function Hero({
  headline,
  subhead,
  tradePlural,
  town,
}: {
  /** Raw hero_headline, may contain a `{town}` token. */
  headline: string;
  subhead: string;
  /** Plural trade label for the eyebrow badge ("electricians"). */
  tradePlural: string;
  /** Town display name on a town page; undefined on the canonical page. */
  town?: string;
}) {
  const h1 = interpolateTown(headline, town);

  return (
    <section className="relative">
      {/* The signature glow is rendered once at the top of the page (behind the
          navbar + hero) by TradeCalculatorPage, so the hero adds none of its own. */}
      <div className="relative mx-auto w-full max-w-3xl px-5 pt-6 pb-2 sm:pt-10">
        <Badge
          variant="outline"
          className="border-primary/30 bg-primary/10 px-3 py-1 text-xs font-semibold uppercase tracking-widest capitalize"
        >
          CIS refund · {tradePlural}
          {town ? ` · ${town}` : ""}
        </Badge>

        <h1 className="mt-5 text-4xl font-bold sm:text-5xl">{h1}</h1>

        {/* THE FIGURE SITS BETWEEN THE HEADLINE AND THE SUBHEAD, not after both.
            Every published hero_headline is of the form "[Trade] in {town}: that
            20% isn't your tax bill" and every subhead ends "Check what you're owed
            in 60 seconds — free": not one of the six mentions a figure, which is
            exactly what Rich objected to. Putting it here means the page names
            money immediately after the headline WITHOUT waiting on new copy —
            headline and subhead are Supabase content and drop in without a deploy,
            so this component is the half that had to be built. */}
        <TypicalRefundPill className="mt-5" />

        <p className="text-muted-foreground mt-4 max-w-xl text-lg">{subhead}</p>
      </div>
    </section>
  );
}
