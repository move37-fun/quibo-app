"use client";

import { Button } from "@/components/ui/button";
import { TAX_YEAR } from "@/config/tax-rates";
import { type Trade, withArticle } from "@/config/trades";
import {
  multiYearBandFor,
  shouldShowLowFigureNudge,
} from "@/lib/engine/calculator";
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
  onEdit,
  onWantExact,
}: {
  estimate: RefundEstimate;
  trade: Trade;
  /** Chosen tax year, to caveat the estimate when it isn't the current (2025/26) year. */
  taxYear: string;
  /**
   * The monthly figure the subbie actually typed, as typed.
   *
   * Shown because "Income used" below is a number they never entered — we derived
   * it by grossing this up to a year (see `annualGrossFromMonthlyNet`). An
   * unexplained £45,000 against a remembered "£3,000" reads as us having got it
   * wrong, and quietly showing a derived figure as though it were theirs is the
   * kind of thing that costs trust on the one screen where trust is the product.
   */
  monthlyPay: string;
  /** True if the subbie entered an asset purchase/disposal — shows the note that
   *  those figures are recorded for the accountant but not in this estimate. */
  assetsEntered: boolean;
  onEdit: () => void;
  onWantExact: () => void;
}) {
  const { low, high, noRefundDue, breakdown } = estimate;
  // The typed monthly figure, normalised for display ("3,000" and "£3000" must both
  // render as £3,000). Null when it does not parse — see the guard on its caption.
  const monthlyNet = parseMoney(monthlyPay);
  // Illustrative 3–4 year total, derived from the single-year range. Null (and so
  // not rendered) when disabled in config or when there's no single-year refund.
  const band = multiYearBandFor(low, high);
  // Soft, honest steer when the single-year figure is low — never hides the
  // estimate; config decides the threshold/basis (see lowFigureNudge).
  const showNudge = shouldShowLowFigureNudge(low, high);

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
            due — so there may be little or nothing to reclaim. Real expenses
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
          {band && (
            <p className="text-muted-foreground mt-3 text-sm">
              Most CIS subbies claim 3–4 years back. If your other years look
              similar, that&rsquo;s roughly{" "}
              <span className="text-foreground font-semibold">
                {formatGBP(band.low)}–{formatGBP(band.high)}
              </span>{" "}
              in total — we work out each year separately on your real figures.
            </p>
          )}
          {showNudge && (
            <p className="text-muted-foreground mt-3 text-sm">
              At this level, once our fee comes off, the gain may be small —
              it&rsquo;s your call. The figure above is free and yours to check.
            </p>
          )}
        </>
      )}

      <dl className="bg-muted mt-5 grid grid-cols-2 gap-3 rounded-2xl p-4 text-sm">
        <Row
          label="Year's pay before CIS"
          value={formatGBP(breakdown.totalPaidBeforeDeductions)}
        />
        {/* Materials sits between "Income used" and "Expenses" in a list whose
            other rows DO subtract down to profit, so without the qualifier a
            subbie reads 40,000 − 10,000 − 7,500 and gets 22,500 where we show
            32,500. Since Aaron's 2026-08-13 ruling the figure is not a cost at
            all — it only tells us the labour element CIS was charged on — so the
            label has to say "not deducted" or the arithmetic looks broken. */}
        {breakdown.materials > 0 && (
          <Row
            label="Materials (no CIS — not deducted)"
            value={formatGBP(breakdown.materials)}
          />
        )}
        <Row label="Expenses" value={formatGBP(breakdown.expenses)} />
        {/* THE ALLOWANCE IS SHOWN, NOT IMPLIED. This row used to read "Taxable
            profit £32,400" with no allowance line, so the panel looked like we
            had taxed the whole profit and forgotten everyone's £12,570 (James,
            8 Sep 2026, reading it as a fundamental error). We hadn't — income
            tax has always been charged on profit − allowance — but a figure the
            subbie can't see is a figure they can't check, and this is the screen
            whose entire job is to be believed. Both figures come off the
            breakdown rather than being re-derived here, so the £12,570 stays in
            config/tax-rates.ts and cannot drift from the engine's. */}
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
          label="Est. refund"
          value={formatGBP(Math.max(0, breakdown.refund))}
        />
      </dl>

      {/* Shows our working for the one row the subbie did not type. Rendered only
          when the monthly figure parses, so a restored session that somehow lacks
          it degrades to silence rather than to "from £NaN a month".

          ⚠️ "AFTER CIS came off", not before: `monthlyNet` is the figure the subbie
          typed, which is pay AS RECEIVED — the contractor's 20% has already gone.
          It said "before" until 8 Sep 2026 (James), which described the grossed-up
          annual figure in the row above, not this one. EstimatePanel's version of
          this sentence names `totalPaidBeforeDeductions` and so correctly says
          "before" — the two captions are about different figures and must not be
          made to match. */}
      {monthlyNet !== null && (
        <p className="text-muted-foreground mt-2 text-xs">
          Worked out from {formatGBP(monthlyNet)} a month, after CIS came off.
          Not right? Edit your numbers below.
        </p>
      )}

      <p className="text-muted-foreground mt-3 text-xs">
        These figures are an estimate based on the information you provided —
        not a filed tax return.
      </p>

      {(estimate.expensesWereDefaulted || estimate.cisWasDefaulted) && (
        <p className="text-muted-foreground mt-3 text-xs">
          {estimate.expensesWereDefaulted &&
            `Expenses estimated using ${withArticle(trade.name)} average. `}
          {estimate.cisWasDefaulted && "CIS assumed at the standard 20%. "}
          Add your real figures for a tighter estimate.
        </p>
      )}

      <p className="text-muted-foreground mt-3 text-xs">
        This estimate is based only on the figures you&rsquo;ve entered and
        assumes no other personal circumstances apply. Things like the Marriage
        Allowance, other income, a pension or a student loan can change the
        final figure, and we&rsquo;ve not adjusted for any because you&rsquo;ve
        not told us about them. If any apply to you, your actual refund may
        differ.
      </p>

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
          We&rsquo;ve recorded your asset purchases/disposals for your
          accountant. They&rsquo;re not reflected in this estimate — capital
          items (e.g. the Annual Investment Allowance) are handled case by case.
        </p>
      )}

      <Button onClick={onWantExact} className="w-full mt-5">
        Want the exact figure? →
      </Button>
      <Button variant="subtle-link" onClick={onEdit} className="w-full mt-3">
        Edit my numbers
      </Button>

      <p className="text-muted-foreground mt-3 text-center text-xs">
        Not a guarantee. You can also claim free at gov.uk.
      </p>
    </div>
  );
}

/** One label→figure pair in the breakdown list. */
function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-semibold">{value}</dd>
    </div>
  );
}

export { ResultStep };
