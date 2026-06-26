/** Inert calculator state — shown while RATES_SIGNED_OFF is false.
 *
 *  Renders NO £ figure and never runs the engine. Mirrors the real Calculator's
 *  card so the page layout is identical pre- and post-sign-off. The CTA points at
 *  the page's final lead-capture entry (the real interactive calculator replaces
 *  this card the moment the gate flips). */

import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

export function CalculatorPlaceholder() {
  return (
    <Card className="gap-0 rounded-3xl p-5 shadow-xl shadow-black/10 sm:p-6">
      <span className="text-muted-foreground text-xs font-semibold uppercase tracking-widest">
        Estimate — confirm before you file.
      </span>
      <h2 className="mt-2 text-2xl font-bold">Estimate available soon</h2>
      <p className="text-muted-foreground mt-2 text-sm">
        We&rsquo;re finalising our conservative, accountant-set figures for this
        trade. Sign up now and we&rsquo;ll send your exact CIS refund figure as
        soon as it&rsquo;s ready — it&rsquo;s free to check.
      </p>

      {/* Disabled, no-figure placeholder where the result range will appear. */}
      <div
        aria-hidden
        className="bg-muted mt-5 flex h-20 items-center justify-center rounded-2xl text-sm font-semibold text-muted-foreground/70"
      >
        Your estimate will appear here
      </div>

      <Button
        asChild
        className="mt-5 h-auto w-full rounded-full py-3.5 text-base font-bold"
      >
        <a href="#final-cta">Sign up for your exact figure →</a>
      </Button>

      <p className="text-muted-foreground mt-3 text-center text-xs">
        Not a guarantee. You can also claim free at gov.uk.
      </p>
    </Card>
  );
}
