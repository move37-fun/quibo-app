/** Section 6 — Worked example. TRADE. GATED identically to the calculator output.
 *
 *  While RATES_SIGNED_OFF is false this shows an inert "example coming soon" card
 *  with NO £ figure. Once signed off it computes an illustrative example through
 *  the same pure engine, using a fixed representative income (an example INPUT,
 *  not a stored tax figure) and the trade's signed-off expense rate.
 *
 *  The engine is pure and runs fine server-side, so this stays a server component. */

import { avgExpensePctFor, RATES_SIGNED_OFF } from "@/config/trade-rates";
import { type Trade, withArticle } from "@/config/trades";
import { calculateRefund } from "@/lib/engine/calculator";
import { formatGBP } from "@/lib/format";

// Illustrative income for the example. This is an example INPUT (what a subbie
// was paid), deliberately below the VAT threshold — NOT a tax figure or a rate.
const ILLUSTRATIVE_TOTAL = 38_000;

export function WorkedExample({ trade }: { trade: Trade }) {
  return (
    <section className="border-border bg-card/40 border-t">
      <div className="mx-auto w-full max-w-3xl px-5 py-14">
        <h2 className="text-2xl font-bold sm:text-3xl">A worked example</h2>

        {RATES_SIGNED_OFF ? (
          <SignedOffExample trade={trade} />
        ) : (
          <p className="text-muted-foreground mt-3 max-w-xl">
            We&rsquo;re finalising the conservative, accountant-set figures for{" "}
            {trade.name}s. A full worked example — every step from what you were
            paid to what you could be owed — will appear here once they&rsquo;re
            signed off. In the meantime, the estimate above is free to check.
          </p>
        )}
      </div>
    </section>
  );
}

/** Rendered only once RATES_SIGNED_OFF is true (so the £ figures are live). */
function SignedOffExample({ trade }: { trade: Trade }) {
  const example = calculateRefund({
    totalPaidBeforeDeductions: ILLUSTRATIVE_TOTAL,
    expenseRate: avgExpensePctFor(trade.id),
    trade: trade.id,
  });
  const { breakdown } = example;

  return (
    <>
      <p className="text-muted-foreground mt-2 max-w-xl">
        Say you were paid {formatGBP(ILLUSTRATIVE_TOTAL)} over the year as{" "}
        {withArticle(trade.name)}, with CIS deducted at the standard 20% and a
        typical {trade.name} expense profile. Here’s roughly how it works out.
      </p>

      <dl className="bg-muted mt-6 grid grid-cols-2 gap-3 rounded-2xl p-4 text-sm sm:grid-cols-3">
        <Row
          label="Paid before deductions"
          value={formatGBP(breakdown.totalPaidBeforeDeductions)}
        />
        <Row
          label="Expenses (trade avg)"
          value={formatGBP(breakdown.expenses)}
        />
        {/* Same three rows as the calculator's result panel, for the same reason:
            "Taxable profit" alone read as though no personal allowance had been
            given (James, 8 Sep 2026). Keep the two surfaces telling one story —
            this is the public page a subbie sees BEFORE they trust us with a
            figure. */}
        <Row label="Profit" value={formatGBP(breakdown.profit)} />
        <Row
          label="Tax-free allowance"
          value={`−${formatGBP(breakdown.personalAllowance)}`}
        />
        <Row
          label="Taxable income"
          value={formatGBP(breakdown.taxableIncome)}
        />
        <Row label="Tax + NIC due" value={formatGBP(breakdown.taxDue)} />
        <Row label="CIS deducted" value={formatGBP(breakdown.cisDeducted)} />
        <Row
          label="Estimated refund"
          value={`${formatGBP(example.low)}–${formatGBP(example.high)}`}
        />
      </dl>

      <p className="text-muted-foreground mt-3 text-xs">
        {example.disclaimer} Illustrative figures for a{" "}
        {formatGBP(ILLUSTRATIVE_TOTAL)} year — your real numbers will differ.
        Not a guarantee. You can also claim free at gov.uk.
      </p>
    </>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-semibold">{value}</dd>
    </div>
  );
}
