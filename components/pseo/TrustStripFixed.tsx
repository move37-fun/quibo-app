/** Section 3 — Trust strip. FIXED.
 *  The exact four reassurance points specified for the pSEO pages. (Distinct from
 *  components/TrustStrip.tsx, whose wording — "Fixed fee from £49" — differs; these
 *  pages use the fixed pSEO copy "fixed fee, never a cut", which quotes no price
 *  and so needs no change when the bands move.) */

import { Check } from "lucide-react";

const POINTS = [
  "Conservative, accountant-set rules",
  "Fixed fee, never a cut",
  "Refund to your account",
  "Free to check",
];

export function TrustStripFixed() {
  return (
    <section className="mx-auto w-full max-w-3xl px-5 pt-5">
      <ul className="border-border bg-card/60 grid grid-cols-1 gap-x-6 gap-y-2.5 rounded-2xl border p-4 sm:grid-cols-2">
        {POINTS.map((point) => (
          <li
            key={point}
            className="text-muted-foreground flex items-center gap-2 text-sm"
          >
            {/* strokeWidth 4 so the tick still reads as solid at size-3 — see TrustStrip. */}
            <span
              aria-hidden
              className="bg-primary text-primary-foreground flex h-5 w-5 shrink-0 items-center justify-center rounded-full"
            >
              <Check className="size-3" strokeWidth={4} />
            </span>
            {point}
          </li>
        ))}
      </ul>
    </section>
  );
}
