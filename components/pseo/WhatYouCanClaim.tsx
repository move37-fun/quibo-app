/** Section 5 — "What you can claim". TRADE.
 *  The trade's allowable-expense bullets, ordered (from trade_expenses). Renders
 *  nothing if the trade has no bullets (e.g. the config fallback in local dev). */

import { Badge } from "@/components/ui/badge";
import type { TradeExpense } from "@/lib/content/types";

export function WhatYouCanClaim({
  tradeName,
  expenses,
}: {
  tradeName: string;
  expenses: TradeExpense[];
}) {
  if (expenses.length === 0) return null;

  return (
    <section className="mx-auto w-full max-w-3xl px-5 py-14">
      <h2 className="text-2xl font-bold sm:text-3xl">
        What {tradeName}s can claim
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
            <Badge
              aria-hidden
              className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full p-0 text-[10px] font-bold"
            >
              ✓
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
