/** Section 2 — Hero. TRADE (+TOWN).
 *  h1 from the trade's hero_headline with `{town}` interpolated; subhead; real
 *  trade photo. The signature brand glow sits behind it. */

import { Badge } from "@/components/ui/badge";
import { interpolateTown } from "./interpolate";

export function Hero({
  headline,
  subhead,
  photoUrl,
  photoAlt,
  tradePlural,
  town,
}: {
  /** Raw hero_headline, may contain a `{town}` token. */
  headline: string;
  subhead: string;
  photoUrl: string;
  photoAlt: string;
  /** Plural trade label for the eyebrow badge ("electricians"). */
  tradePlural: string;
  /** Town display name on a town page; undefined on the canonical page. */
  town?: string;
}) {
  const h1 = interpolateTown(headline, town);

  return (
    <section className="relative">
      {/* Brand glow behind the hero */}
      <div
        aria-hidden
        className="tb-glow pointer-events-none absolute inset-x-0 top-0 h-[420px]"
      />
      <div className="relative mx-auto w-full max-w-3xl px-5 pt-6 pb-2 sm:pt-10">
        <Badge
          variant="outline"
          className="border-primary/30 bg-primary/10 px-3 py-1 text-xs font-semibold uppercase tracking-widest capitalize"
        >
          CIS refund · {tradePlural}
          {town ? ` · ${town}` : ""}
        </Badge>

        <h1 className="mt-5 text-4xl font-bold sm:text-5xl">{h1}</h1>
        <p className="text-muted-foreground mt-4 max-w-xl text-lg">{subhead}</p>

        {/* Real trade photo — never an AI-generated "builder" image. */}
        <div className="border-border mt-7 overflow-hidden rounded-3xl border shadow-sm shadow-black/5">
          {/* eslint-disable-next-line @next/next/no-img-element -- static trade photo served from /public; on Cloudflare/OpenNext we avoid the next/image loader */}
          <img
            src={photoUrl}
            alt={photoAlt}
            className="h-48 w-full object-cover sm:h-64"
            loading="eager"
          />
        </div>
      </div>
    </section>
  );
}
