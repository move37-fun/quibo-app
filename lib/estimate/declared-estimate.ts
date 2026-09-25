/**
 * The estimate behind a declared monthly figure, for a subbie who never chose a trade.
 *
 * THE ONE DOOR the token-prefilled estimate page uses, and it is deliberately shared
 * by the server render and the editable field on top of it: the page shows a figure
 * before the browser has run any of its own JavaScript, and the same function
 * recomputes when the subbie corrects their monthly pay. Two call sites, one
 * arithmetic — so the figure cannot change meaning between the first paint and the
 * first keystroke.
 *
 * It is a thin wrapper over `estimateFrom`, NOT a second calculator: the gross-up,
 * both out-of-scope gates and the engine call all stay where they already live. What
 * this adds is the two defaults a Facebook lead cannot supply, and the reasoning for
 * them.
 *
 * Pure, and free of `server-only` on purpose — the client component imports it.
 */

import { DEFAULT_EXPENSE_RATE } from "@/config/tax-rates";
import { type EstimateOutcome, estimateFrom } from "@/lib/calculator/resume";

/**
 * The trade we pass the engine for a lead that never picked one.
 *
 * A Facebook lead form collects name, phone and email (and now monthly pay); the
 * trade is never asked, and `runLeadFormIntake` writes these rows with the same
 * product/source the imported Meta cohort carries. `trade` reaches the engine for
 * exactly one purpose — looking up `TRADE_EXPENSE_RATES[trade]` — so a value absent
 * from that table is correct rather than a fudge. It is named instead of inlined so
 * a reader can tell a deliberate "we don't know" from a typo'd trade id.
 */
export const NO_TRADE_DECLARED = "unknown";

/**
 * Derive the estimate from a declared monthly figure as a STRING, matching how the
 * calculator holds its money fields (`parseMoney` is the single source of truth for
 * what a valid figure is, and the editable field hands over whatever was typed).
 * A blank, junk or non-positive value comes back as `{ kind: "none" }`.
 *
 * The expense rate is passed EXPLICITLY rather than left to fall out of a failed
 * `TRADE_EXPENSE_RATES` lookup. Both routes reach the same 25% today, but only one
 * of them says so: were `NO_TRADE_DECLARED` ever added to that table, an implicit
 * lookup would silently start pricing these leads on a real trade's average.
 *
 * Every outcome the union carries is reachable here and the caller must render all
 * of them — in particular `kind: "vat"`, which is NOT theoretical. The £90k
 * threshold is crossed at £6,000 of monthly pay (90,000 x 0.8 / 12), well inside
 * what a gang leader might declare, and that subbie needs SA103F and a human rather
 * than a self-serve figure. `kind: "region"` is unreachable while no region is asked
 * (the estimate treats everyone as rest-of-UK, per decision 2) — handle it anyway,
 * because the day a region question returns is not the day to discover it was
 * dropped on the floor here.
 */
export type SavedEstimateInputs = Partial<
  Record<
    "cis" | "materials" | "expenses" | "assetPurchases" | "assetDisposals",
    number
  >
>;

export function declaredEstimateFrom(
  monthlyPay: string,
  saved?: SavedEstimateInputs,
): EstimateOutcome {
  return estimateFrom(
    {
      monthlyPay,
      // The five refinement fields the calculator can collect are unanswerable here:
      // the lead form asks one question. Blank means "not entered", so the engine
      // applies its own defaults — never 0, which would inflate the refund.
      cis: saved?.cis === undefined ? "" : String(saved.cis),
      materials: saved?.materials === undefined ? "" : String(saved.materials),
      expenses: saved?.expenses === undefined ? "" : String(saved.expenses),
      assetPurchases:
        saved?.assetPurchases === undefined ? "" : String(saved.assetPurchases),
      assetDisposals:
        saved?.assetDisposals === undefined ? "" : String(saved.assetDisposals),
    },
    { trade: NO_TRADE_DECLARED, expenseRate: DEFAULT_EXPENSE_RATE },
  );
}
