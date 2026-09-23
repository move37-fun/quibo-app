/**
 * The calculator's journey steps — a runtime list plus the matching union.
 *
 * This lives outside components/Calculator.tsx because the resume logic
 * (lib/calculator/resume.ts) and the URL hook both have to validate an untrusted
 * step token from the query string, which a type-only union cannot do.
 *
 * Stage 1 ends the token-free journey at "capture", and what used to sit past it
 * did not all move to the same place. The CIS/bank-statement uploads and the done
 * screen moved behind the tokenised /upload/[token] link; the declaration gate and
 * the paper-post form (PrepareReturnForm, ReturnReadyView) moved behind the
 * session-gated /dashboard/return route instead, not the token; and the box guide
 * (HmrcBoxGuide) was deleted outright, it did not move anywhere. Those steps are
 * gone from the union rather than merely unreachable. Narrowing the union (instead
 * of leaving them as dead literals) is deliberate: the compiler flags every
 * remaining reference as an error instead of relying on a grep.
 */

// "vat" is the out-of-scope gate: at/above the VAT-registration threshold we show
// a "speak to us" screen instead of an estimate (see onCalculate).
// "region" is the OTHER out-of-scope gate: the subbie's main home is in a region we
// have no signed-off band table for (Scotland today — see isSupportedTaxRegion), so
// we say we don't cover them rather than estimate on the wrong schedule. Distinct
// from "vat" because the message is the opposite: "vat" promises a human who can
// help, "region" says we cannot help yet. Checked BEFORE "vat" in estimateFrom.
export const CALC_STEPS = [
  "input",
  "result",
  "vat",
  "region",
  "capture",
] as const;

export type Step = (typeof CALC_STEPS)[number];

/** The query parameter that carries the active step. */
export const STEP_PARAM = "step";

/**
 * The single sub-pane of the (now dashboard-only) prepared-return screen: the
 * finished return, distinct from the SA100 form itself.
 *
 * That screen renders two views — the SA100 form, then the finished return —
 * and they used to share ONE history entry there. The browser's Back gesture,
 * which is how you go "up" on a phone, left the step entirely and unmounted the
 * form, taking the subbie's name, UTR, NI number, date of birth, address and
 * nine TR2 answers with it. None of that is recoverable by design:
 * `lib/calculator/resume.ts` enforces a no-PII allow-list, so this form
 * deliberately persists nothing.
 *
 * Stage 1 removed the calculator's own "prepare_return" step and the URL-driven
 * pane plumbing (`PANE_PARAM`/`parsePane`) that used to sit here — that filing
 * screen is reachable only from the signed-in dashboard now
 * (`components/dashboard/PreparedReturnFlow.tsx`) and
 * `components/file-help/PrepareReturnForm.tsx`, both of which hold `pane` in
 * local component state rather than the address bar. `PREPARE_PANES` and
 * `PreparePane` stay here because both of those still import the type.
 *
 * WARNING: THIS WAS TWO PANES until 9 Sep 2026 — the filing route was a fork
 * (choose print-and-post or box-by-box online, then see one of them). Rich's
 * page 8 of 4 September asks for the opposite: "page with everything in it -
 * hmrc form with hmrc link + download". So the fork is gone and both routes sit
 * on one screen, `ReturnReadyView`. Do not reintroduce the fork without taking
 * it back to Rich.
 */
export const PREPARE_PANES = ["ready"] as const;

export type PreparePane = (typeof PREPARE_PANES)[number];

/**
 * Narrow an untrusted string (a query param — stale, shared or hand-edited) to a
 * Step. Exact match only, no trimming or case-folding, mirroring the vocabulary
 * checks in lib/admin/lead-status.ts. Returns null for anything unrecognised, so
 * the caller falls back to the default step rather than rendering a guarded
 * screen with nothing behind it.
 */
export function parseStep(raw: string | null | undefined): Step | null {
  if (!raw) return null;
  return (CALC_STEPS as readonly string[]).includes(raw) ? (raw as Step) : null;
}
