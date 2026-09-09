/** Section 5 — "What you can claim". TRADE.
 *  The trade's allowable-expense bullets, ordered (from trade_expenses). Renders
 *  nothing if the trade has no bullets (e.g. the config fallback in local dev). */

import { Check } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { TradeExpense } from "@/lib/content/types";

export function WhatYouCanClaim({
  tradeName,
  expenses,
  heading,
}: {
  tradeName: string;
  expenses: TradeExpense[];
  /** Overrides the default "What {tradeName}s can claim". The landing page asks
   *  for no trade (Rich, 4 Sep 2026), so it passes the trade-less "What you can
   *  claim" from his mockup rather than naming a trade the visitor never chose. */
  heading?: string;
}) {
  if (expenses.length === 0) return null;

  return (
    <section className="mx-auto w-full max-w-3xl px-5 py-14">
      <h2 className="text-2xl font-bold sm:text-3xl">
        {heading ?? `What ${tradeName}s can claim`}
      </h2>
      <p className="text-muted-foreground mt-2 max-w-xl">
        The everyday costs of being on the tools come off your taxable profit —
        and most of these get missed. That&rsquo;s where your refund hides.
      </p>

      <ul className="mt-7 grid gap-3 sm:grid-cols-2">
        {expenses.map((item) => (
          <li
            key={item.label}
            className="border-border bg-card flex items-start gap-3 rounded-2xl border p-4"
          >
            {/* strokeWidth 4 so the tick still reads as solid at size-3 — see TrustStrip. */}
            <Badge
              aria-hidden
              className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full p-0"
            >
              <Check className="size-3" strokeWidth={4} />
            </Badge>
            <div>
              <p className="font-semibold">{item.label}</p>
              {item.description && (
                <p className="text-muted-foreground mt-1 text-sm">
                  {item.description}
                </p>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
