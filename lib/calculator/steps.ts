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
export const CALC_STEPS = [
  "input",
  "result",
  "vat",
  "region",
  "capture",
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
