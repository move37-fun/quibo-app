/**
 * Resume state for the calculator journey.
 *
 * The URL carries only a coarse step token; the figures behind it live here, in
 * sessionStorage. That split is deliberate and load-bearing: `fbq` sends the full
 * document URL in its PageView payload, and app/cookie-policy/page.tsx promises
 * Meta never receives a subbie's income, CIS deductions or refund estimate — so a
 * money figure in the query string would silently falsify published copy.
 *
 * sessionStorage (not localStorage) mirrors the qb_sid session cookie in
 * lib/session.ts: it survives reloads within the browser session and is gone when
 * the tab closes.
 *
 * WHAT IS PERSISTED IS AN ALLOW-LIST, AND IT CONTAINS NO PII. No name, mobile,
 * email, UTR, NI, address or bank details — ever. resume.test.ts asserts the
 * written key set, so adding one fails CI rather than shipping quietly.
 */

import { z } from "zod";

import { VAT_REGISTRATION_THRESHOLD } from "@/config/tax-rates";
import { calculateRefund } from "@/lib/engine/calculator";
import type { RefundEstimate } from "@/lib/engine/types";
import { parseMoney } from "@/lib/format";

/** Versioned so a shape change can't half-restore an older payload. */
export const RESUME_STORAGE_KEY = "qb_calc_v1";

/**
 * The money fields exactly as the input form holds them — strings, because that's
 * what the user typed ("42,000", "£8,400") and parseMoney is the single source of
 * truth for what a valid figure is. Mirrors the shape of `InputValues` in
 * components/Calculator.tsx.
 */
const figuresSchema = z.strictObject({
  total: z.string(),
  cis: z.string(),
  materials: z.string(),
  expenses: z.string(),
  assetPurchases: z.string(),
  assetDisposals: z.string(),
});

const resumeStateSchema = z.strictObject({
  v: z.literal(1),
  /** The trade (or trade/town) page that wrote this — see readResumeState. */
  slug: z.string(),
  figures: figuresSchema,
  taxYear: z.string(),
  showAdvanced: z.boolean(),
  /** A lead was captured in this session. */
  captured: z.boolean(),
  /** Present only when the capture returned an id; needed to bind the upload step. */
  leadId: z.string().optional(),
});

export type ResumeFigures = z.infer<typeof figuresSchema>;
export type ResumeState = z.infer<typeof resumeStateSchema>;

/**
 * Read the stored state for `slug`, or null.
 *
 * Every failure mode degrades to null: no storage (SSR), storage that throws
 * (Safari private mode), nothing stored, malformed JSON, a payload from another
 * version, an unknown key, or a payload written by a different page. A corrupt or
 * stale payload is also deleted, so the browser self-heals on the next load.
 *
 * A slug mismatch does NOT delete: the other page's session is still valid if the
 * subbie navigates back to it. There is one slot, so the next write there wins.
 */
export function readResumeState(slug: string): ResumeState | null {
  if (typeof window === "undefined") return null;

  let raw: string | null;
  try {
    raw = window.sessionStorage.getItem(RESUME_STORAGE_KEY);
  } catch {
    // Private-mode browsers throw on any storage access. Resume is a
    // convenience, never a requirement.
    return null;
  }
  if (!raw) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    clearResumeState();
    return null;
  }

  const result = resumeStateSchema.safeParse(parsed);
  if (!result.success) {
    clearResumeState();
    return null;
  }

  return result.data.slug === slug ? result.data : null;
}

/** Persist the resumable slice. Silently a no-op if storage is unavailable. */
export function writeResumeState(state: ResumeState): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(RESUME_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Private mode or quota exhaustion — never break the flow over resume.
    return;
  }
}

/** Drop the stored state (used on a corrupt or out-of-version payload). */
export function clearResumeState(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(RESUME_STORAGE_KEY);
  } catch {
    // As above.
    return;
  }
}

/**
 * What a set of figures supports: nothing at all, the out-of-scope VAT gate, or a
 * real estimate. A discriminated union rather than `RefundEstimate | null` so the
 * caller cannot confuse "no figures" with "figures we refuse to estimate on".
 */
export type EstimateOutcome =
  | { kind: "none" }
  | { kind: "vat" }
  | { kind: "estimate"; estimate: RefundEstimate };

/**
 * Derive the estimate from raw figure strings.
 *
 * THE single path from figures to an estimate — the live calculate and the
 * post-reload restore both call this, which is what guarantees a restored result
 * can't drift from the one the subbie actually saw. Pure and deterministic.
 *
 * Capital items (assetPurchases/assetDisposals) are deliberately absent: they are
 * capture-only and never enter the engine, because capital assets have no single
 * tax treatment. See the note in Calculator.onCalculate.
 */
export function estimateFrom(
  figures: ResumeFigures,
  opts: { trade: string; expenseRate?: number },
): EstimateOutcome {
  const total = parseMoney(figures.total);
  if (total === null || total <= 0) return { kind: "none" };

  // VAT gate: at or above the registration threshold the subbie is out of scope
  // for a self-serve estimate, so the engine is never run (this mirrors
  // Calculator.onCalculate, and stays out of calculateRefund, a pure calculator).
  if (total >= VAT_REGISTRATION_THRESHOLD) return { kind: "vat" };

  return {
    kind: "estimate",
    estimate: calculateRefund({
      totalPaidBeforeDeductions: total,
      // Blank optional fields mean "not entered", so the engine applies its own
      // defaults — never 0, which would inflate the refund.
      cisDeducted: parseMoney(figures.cis) ?? undefined,
      materials: parseMoney(figures.materials) ?? undefined,
      annualExpenses: parseMoney(figures.expenses) ?? undefined,
      expenseRate: opts.expenseRate,
      trade: opts.trade,
    }),
  };
}
