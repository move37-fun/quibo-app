"use client";

import { Button } from "@/components/ui/button";
import { TAX_YEAR } from "@/config/tax-rates";
import { type Trade, withArticle } from "@/config/trades";
import { shouldShowLowFigureNudge } from "@/lib/engine/calculator";
import type { RefundEstimate } from "@/lib/engine/types";
import { formatGBP, parseMoney } from "@/lib/format";

/**
 * Screen 2b — the result range.
 *
 * Presentational only: the container owns the engine call and the `calc_done` event,
 * and nothing in this file may call `track()` or `calculateRefund()`.
 *
 * Most of what follows the figure is caveats, and they are load-bearing — the output is
 * an ESTIMATE, and each paragraph names something it does not account for. See
 * ResultStep.test.tsx, which pins the conditional ones.
 */

function ResultStep({
  estimate,
  trade,
  taxYear,
  monthlyPay,
  assetsEntered,
  onWantExact,
}: {
  estimate: RefundEstimate;
  trade: Trade;
  /** Chosen tax year, to caveat the estimate when it isn't the current (2025/26) year. */
  taxYear: string;
  /**
   * The monthly figure the subbie actually typed, as typed.
   *
   * Kept beside the result so the subbie can check which input produced it.
   */
  monthlyPay: string;
  /** True if the subbie entered an asset purchase — shows the note that
   *  those figures are recorded for the accountant but not in this estimate. */
  assetsEntered: boolean;
  onWantExact: () => void;
}) {
  const { low, high, noRefundDue } = estimate;
  // The typed monthly figure, normalised for display ("3,000" and "£3000" must both
  // render as £3,000). Null when it does not parse — see the guard on its caption.
  const monthlyNet = parseMoney(monthlyPay);
  // Soft, honest steer when the single-year figure is low — never hides the
  // estimate; config decides the threshold/basis (see lowFigureNudge).
  const showNudge = shouldShowLowFigureNudge(low, high);
  // Join conditional notes into one paragraph without empty sentences or spacing gaps.
  const estimateNotes = [
    monthlyNet !== null
      ? `Worked out from ${formatGBP(monthlyNet)} a month, after CIS came off.`
      : null,
    "This is an estimate based on the information you provided, not a filed tax return.",
    estimate.expensesWereDefaulted
      ? `Expenses estimated using ${withArticle(trade.name)} average.`
      : null,
    estimate.cisWasDefaulted ? "CIS assumed at the standard 20%." : null,
    "We haven’t adjusted for Marriage Allowance, other income, pensions, student loans or other personal circumstances, which may change your actual refund.",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div>
      <span className="text-muted-foreground text-xs font-semibold uppercase tracking-widest">
        {estimate.disclaimer}
      </span>

      {noRefundDue ? (
        <>
          <h2 className="mt-2 text-2xl font-bold">
            No refund showing on these figures
          </h2>
          <p className="text-muted-foreground mt-2 text-sm">
            Based on what you entered, your CIS deductions roughly match the tax
            due, so there may be little or nothing to reclaim. Real expenses
            often change this. Want us to check properly?
          </p>
        </>
      ) : (
        <>
          <h2 className="text-muted-foreground mt-2 text-sm font-semibold">
            You could be owed around
          </h2>
          <p className="mt-1 text-4xl font-bold tracking-tight sm:text-5xl">
            {formatGBP(low)} <span className="text-muted-foreground">–</span>{" "}
            {formatGBP(high)}
          </p>
          {showNudge && (
            <p className="text-muted-foreground mt-3 text-sm">
              At this level, once our fee comes off, the gain may be small.
              It&rsquo;s your call. The figure above is free and yours to check.
            </p>
          )}
        </>
      )}

      <p className="text-muted-foreground mt-3 text-xs">{estimateNotes}</p>

      {/* The engine only holds the signed-off current-year (2025/26) rates, so an
          earlier claim year is estimated on those as a guide. Be honest about it;
          when the chosen year IS the current year, no caveat is needed. */}
      {taxYear !== TAX_YEAR && (
        <p className="text-muted-foreground mt-3 text-xs">
          This estimate is calculated using current-year ({TAX_YEAR}) rates as a
          guide. Your exact figure for {taxYear} will be confirmed on that
          year’s rates.
        </p>
      )}

      {assetsEntered && (
        <p className="text-muted-foreground mt-3 text-xs">
          We&rsquo;ve recorded your asset purchases for your accountant.
          They&rsquo;re not reflected in this estimate. Capital items (e.g. the
          Annual Investment Allowance) are handled case by case.
        </p>
      )}

      <Button onClick={onWantExact} className="w-full mt-5">
        Want the exact figure? →
      </Button>

      <p className="text-muted-foreground mt-3 text-center text-xs">
        Not a guarantee. You can also claim free at gov.uk.
      </p>
    </div>
  );
}

export { ResultStep };
