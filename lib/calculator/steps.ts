/**
 * The calculator's journey steps — a runtime list plus the matching union.
 *
 * This lives outside components/Calculator.tsx because the resume logic
 * (lib/calculator/resume.ts) and the URL hook both have to validate an untrusted
 * step token from the query string, which a type-only union cannot do.
 */

// "vat" is the out-of-scope gate: at/above the VAT-registration threshold we show
// a "speak to us" screen instead of an estimate (see onCalculate).
// "region" is the OTHER out-of-scope gate: the subbie's main home is in a region we
// have no signed-off band table for (Scotland today — see isSupportedTaxRegion), so
// we say we don't cover them rather than estimate on the wrong schedule. Distinct
// from "vat" because the message is the opposite: "vat" promises a human who can
// help, "region" says we cannot help yet. Checked BEFORE "vat" in estimateFrom.
// "file_help" is the opt-in post-completion step reached FROM "done" — an intro to
// the HMRC self-assessment help; the flow already ended before it.
// "box_guide" is the box-by-box SA103S assist reached FROM "file_help": which figure
// from the estimate goes in which HMRC box. No PII, no submission — see HmrcBoxGuide.
// "prepare_return" is the PII-collection step also reached FROM "file_help": it collects the
// SA100 details and hands back a print-ready return. Gated behind the `paperPostEnabled` prop
// (server-derived from the PAPER_POST_FLOW_ENABLED env var in page.tsx; dark by default) and
// only offered when we hold real, non-defaulted expenses.
// "declaration" sits BETWEEN "file_help" and "prepare_return": the subbie must confirm the
// four fixed declaration statements (DeclarationGate) before we prepare the return. Same
// gating as "prepare_return"; the /api/prepared-return route re-checks the confirmation.
// "cis" is the CIS statement upload, reached FROM "capture": the monthly payment and
// deduction statements for the tax year (Rich's page 4). Files only — no UTR/NI/DOB,
// which components/cis-documents/CisUploadForm.tsx collects on the tokenised link
// instead — and skippable, like "upload". Note "upload" is the BANK-statement step
// (Rich's page 5) and keeps that name; renaming it would churn clampStep, resume and
// every live ?step=upload URL for no behavioural gain.
export const CALC_STEPS = [
  "input",
  "result",
  "vat",
  "region",
  "capture",
  "cis",
  "upload",
  "done",
  "file_help",
  "box_guide",
  "declaration",
  "prepare_return",
] as const;

export type Step = (typeof CALC_STEPS)[number];

/** The query parameter that carries the active step. */
export const STEP_PARAM = "step";

/**
 * The single sub-pane of "prepare_return": the finished return.
 *
 * That one step renders two screens — the SA100 form, then the finished return —
 * and they used to share ONE history entry. So the browser's Back gesture, which
 * is how you go "up" on a phone, left the step entirely and unmounted the form,
 * taking the subbie's name, UTR, NI number, date of birth, address and nine TR2
 * answers with it. None of that is recoverable by design:
 * `lib/calculator/resume.ts` enforces a no-PII allow-list, so this form
 * deliberately persists nothing. It is also the longest form in the product, and
 * the finished return is the screen we explicitly tell the subbie to leave in
 * order to go to HMRC.
 *
 * Giving the screen PAST the form its own entry makes Back walk ready -> form
 * without unmounting anything.
 *
 * WARNING: THIS WAS TWO PANES until 9 Sep 2026 — the filing route was a fork
 * (choose print-and-post or box-by-box online, then see one of them). Rich's
 * page 8 of 4 September asks for the opposite: "page with everything in it -
 * hmrc form with hmrc link + download". So the fork is gone and both routes sit
 * on one screen, `ReturnReadyView`. A stale pane token in someone's history
 * narrows to null through `parsePane` and lands them on the form, which is where
 * an unknown token has always led. Do not reintroduce the fork without taking it
 * back to Rich.
 *
 * The form itself has no token: it is the step's ground state, so an absent
 * `?pane=` means "the form". That keeps `?step=prepare_return` exactly as
 * unreachable as it was — `clampStep` still refuses it on a cold load, which is
 * the invariant the trap in .claude/rules/calculator.md exists to protect. A
 * pane is only ever honoured for a step already live in memory.
 */
export const PREPARE_PANES = ["ready"] as const;

export type PreparePane = (typeof PREPARE_PANES)[number];

/** The query parameter that carries the active pane within "prepare_return". */
export const PANE_PARAM = "pane";

/** Narrow an untrusted `?pane=` value, exactly as `parseStep` does for the step. */
export function parsePane(raw: string | null | undefined): PreparePane | null {
  if (!raw) return null;
  return (PREPARE_PANES as readonly string[]).includes(raw)
    ? (raw as PreparePane)
    : null;
}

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
