/** Section 10 — Final CTA. FIXED.
 *  "Check your number free" → the calculator widget (the lead-capture entry lives
 *  inside it). Anchors back up to #calculator. */

import { Button } from "@/components/ui/button";

export function FinalCta() {
  return (
    <section
      id="final-cta"
      className="mx-auto w-full max-w-3xl scroll-mt-6 px-5 pb-14"
    >
      <div className="border-border bg-card relative overflow-hidden rounded-3xl border p-8 text-center shadow-sm shadow-black/5 sm:p-12">
        <div
          aria-hidden
          className="tb-glow pointer-events-none absolute inset-x-0 top-0 h-full"
        />
        <div className="relative">
          <h2 className="text-2xl font-bold sm:text-3xl">
            Check your number free
          </h2>
          <p className="text-muted-foreground mx-auto mt-3 max-w-md">
            No sign-up to see your estimate. You&rsquo;ve nothing to lose but
            the tax you overpaid.
          </p>
          <Button
            asChild
            className="mt-6 h-auto rounded-full px-7 py-3.5 text-base font-bold"
          >
            <a href="#calculator">Check your number free →</a>
          </Button>
        </div>
      </div>
    </section>
  );
}
