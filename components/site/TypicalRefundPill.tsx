/**
 * The typical-refund figure, as one component so it cannot drift between pages.
 *
 * WHY IT IS A COMPONENT AND NOT A LITERAL IN TWO PLACES. This is a published
 * claim about money, made to people who are deciding whether to trust us with a
 * tax return. It was inline in app/page.tsx only, whose comment called it "the one
 * hard number the brief says to lead with everywhere" — and yet the pSEO trade and
 * town pages, which are the pages the ads actually point at, did not show it at
 * all. That was Rich's diagnosis of why campaign 2 failed, on being shown the page
 * traffic landed on (2026-09-02, 00:21:06): "It's got nothing about money, money
 * saving, two to three grand, average save, average money back or anything else,
 * has it?" Two copies of a figure like this is one edit away from the homepage and
 * the landing pages quoting different numbers.
 *
 * ⚠️ THE FIGURE IS NOT A CALCULATED OUTPUT and must not be derived from one. It is
 * a marketing claim carried over verbatim from the homepage, NOT the engine's
 * estimate, not an average of real refunds (we have paid none), and not a tax
 * figure — so it needs no `RATES_SIGNED_OFF`-style gate, and equally it must never
 * be presented as a personalised figure. The calculator immediately below it is
 * what produces a number for *this* subbie, and its own range carries
 * "Estimate — confirm before you file."
 *
 * If the claim itself is ever challenged, it changes HERE, once.
 */

import { cn } from "@/lib/utils";

/** The claim, verbatim from the homepage where it was first published. */
export const TYPICAL_REFUND_RANGE = "£2,000–£3,000";

export function TypicalRefundPill({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        // Visual identity is fixed here so both pages read as the same claim; only
        // placement is the caller's, because the homepage hero is centred and the
        // trade hero is left-aligned.
        "border-border bg-card inline-flex items-baseline gap-2 rounded-3xl border px-5 py-3 shadow-sm shadow-black/5",
        className,
      )}
    >
      <span className="text-muted-foreground text-sm">Typical refund</span>
      <span className="bg-[image:var(--brand-gradient)] bg-clip-text text-2xl font-bold text-transparent sm:text-3xl">
        {TYPICAL_REFUND_RANGE}
      </span>
    </div>
  );
}
