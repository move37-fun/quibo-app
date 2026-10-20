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
import {
  annualGrossFromMonthlyNet,
  DEFAULT_TAX_REGION,
  isSupportedTaxRegion,
  isTaxRegion,
  isTaxYearOption,
  type TaxRegion,
  VAT_REGISTRATION_THRESHOLD,
} from "@/config/tax-rates";
import type { Step } from "@/lib/calculator/steps";
import { calculateRefund } from "@/lib/engine/calculator";
import type { RefundEstimate } from "@/lib/engine/types";
import { parseMoney } from "@/lib/format";

/**
 * Versioned so a shape change can't half-restore an older payload.
 *
 * ⚠️ BUMPED v1 → v2 ON 2026-09-03, AND THE BUMP IS THE SAFETY, NOT HOUSEKEEPING.
 * The primary money field changed meaning: `total` held the year's pay before CIS,
 * `monthlyPay` holds one month's pay after it. Reusing the old key would have let a
 * session stored minutes before the deploy be read back under the new meaning and
 * multiplied by 12 × 1.2 — a refund roughly 14× too big, shown mid-journey to a
 * subbie who had already seen the right one, with nothing anywhere reporting an
 * error. Both the key AND the `v` literal move, so a stale v1 payload is never
 * read: it is simply orphaned and dies with the tab (sessionStorage, not local).
 *
 * ⚠️ BUMPED v2 → v3 ON 2026-09-14. `leadId` and `accountReady` are gone: the
 * calculator ends at capture, so nothing downstream of it runs in this browser,
 * and the lead id was the handle that let /api/case/progress and
 * /api/upload/parse-status answer without a token. `captured` stayed at that bump
 * so a reload after a capture showed the acknowledgement rather than a blank form.
 *
 * ⚠️ `captured` IS NO LONGER WRITTEN OR READ (15 Sep 2026), and is kept only as an
 * optional key so payloads stored before that deploy still parse. See its own note
 * on the field below. NO version bump: optional is what keeps v3 valid in both
 * directions, and bumping would have cleared storage under every subbie mid-journey
 * to retire a field that no longer does anything.
 *
 * Both the key AND the `v` literal move again, for the same reason as the v1 → v2
 * bump above: a stale v2 payload is never read. It is simply orphaned and dies
 * with the tab.
 */
export const RESUME_STORAGE_KEY = "qb_calc_v3";

/**
 * The money fields exactly as the input form holds them — strings, because that's
 * what the user typed ("42,000", "£8,400") and parseMoney is the single source of
 * truth for what a valid figure is. Optional fields survive only for previously
 * submitted snapshots; the current form collects monthlyPay alone.
 */
const figuresSchema = z.strictObject({
  // One month's pay, as received (net of CIS) — NOT the year, and NOT gross. See
  // the version note on RESUME_STORAGE_KEY for why the rename mattered.
  monthlyPay: z.string(),
  cis: z.string(),
  materials: z.string(),
  expenses: z.string(),
  assetPurchases: z.string(),
});

const resumeStateSchema = z.strictObject({
  v: z.literal(3),
  /** The trade (or trade/town) page that wrote this — see readResumeState. */
  slug: z.string(),
  figures: figuresSchema,
  // Constrained to the years the UI actually offers (config/tax-rates.ts), not a
  // bare string: a hand-edited storage value would otherwise flow straight into
  // <Select value={taxYear}> (which renders empty for an unknown value) and on
  // to /api/leads — which now REJECTS a year off the list (it is NOT NULL on the lead
  // and decides which year's rules a claim runs under), so a stale storage value would
  // otherwise fail capture at the last step. The check itself is `isTaxYearOption`, the
  // same predicate that route uses, so storage and the API can't drift apart.
  // A `.refine` rather than `z.enum(TAX_YEAR_OPTIONS)` deliberately
  // keeps the inferred TS type as `string` (matching the `taxYear` state in
  // Calculator.tsx, a plain useState<string>) while still rejecting a foreign
  // value at runtime — TAX_YEAR_OPTIONS is the single source for both the UI and
  // this validation, so the two can't drift apart.
  taxYear: z.string().refine((v) => isTaxYearOption(v), {
    message: "taxYear must be one of the years the calculator offers",
  }),
  // Which income tax regime the subbie picked. OPTIONAL, and that is load-bearing:
  // this schema is a strictObject that CLEARS storage on any parse failure, so a
  // required key would wipe every session written before the region question
  // existed — mid-journey, on the deploy that shipped it. Optional keeps the
  // version valid in both directions, so it needed no bump of its own (the v1 → v2
  // bump above is a separate matter, forced by a field CHANGING MEANING rather than
  // a field being added). A missing value reads
  // as DEFAULT_TAX_REGION, which is what those sessions were estimated against.
  // Validated against the same TAX_REGION_OPTIONS the UI renders, for the reason
  // spelled out on taxYear above.
  // The predicate form of `.refine` narrows the inferred type to TaxRegion, which
  // (unlike taxYear, free-form follow-up metadata) is what the engine demands — so
  // a restored value flows into calculateRefund with no cast.
  region: z
    .string()
    .refine((v): v is TaxRegion => isTaxRegion(v), {
      message: "region must be one of the regions the calculator offers",
    })
    .optional(),
  // Legacy storage only: the optional editing form has been removed.
  showAdvanced: z.boolean().optional(),
  /**
   * ⛔ NO LONGER WRITTEN OR READ. Retained as OPTIONAL for one reason only: to
   * keep payloads stored before 15 Sep 2026 parsing, so a subbie mid-journey on
   * the deploy that ships this keeps their figures instead of having storage
   * cleared under them. `resumeStateSchema` is a `strictObject` that wipes
   * storage on any parse failure, so simply deleting the key would do exactly
   * that. Same reasoning as `region` above, and the same reason neither needed a
   * version bump: optional keeps the version valid in both directions.
   *
   * It meant "a lead was captured in this session", and the restore effect turned
   * it into the generic acknowledgement. Two things killed it. Its stated purpose
   * (stop a refresh creating a SECOND LEAD) stopped being true when web capture
   * deduplicated on 15 Sep 2026: re-submitting an address already on file inserts
   * nothing, re-enters the returning branch and, under the ten-minute throttle,
   * does not even send a second SMS. And the screen it selected was the WRONG one:
   * `CaptureAcknowledgement` says "we will be in touch shortly with a link", which
   * is the no-token fallback's wording, so a subbie whose capture had minted a
   * token perfectly well was told a link was coming that they already had, on a
   * screen with no link, no back and no way to ask for one again.
   *
   * A reload now lands on the capture FORM, which is the RECOVERY path: submitting
   * the same address again re-enters the returning branch and answers with "we
   * have sent your link to the mobile ending ...". That is the behaviour the
   * returning branch already relied on, and it is why that branch deliberately
   * stored nothing. Do not reintroduce this flag to "remember" a capture.
   */
  captured: z.boolean().optional(),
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
 * What a set of figures supports: nothing at all, either of the two out-of-scope
 * gates, or a real estimate. A discriminated union rather than `RefundEstimate | null`
 * so the caller cannot confuse "no figures" with "figures we refuse to estimate on" —
 * and so the two refusals stay distinguishable, because they need opposite copy.
 *
 * `vat`    — at/above the VAT-registration threshold: in scope as a customer, out of
 *            scope for a self-serve estimate. The screen offers a human.
 * `region` — main home in a region with no signed-off band table (Scotland today).
 *            NOT in scope at all, so the screen must NOT offer a human: there is no
 *            accountant who will vouch for those bands.
 */
export type EstimateOutcome =
  | { kind: "none" }
  | { kind: "vat" }
  | { kind: "region"; region: TaxRegion }
  | { kind: "estimate"; estimate: RefundEstimate };

/**
 * Derive the estimate from raw figure strings, grossing the one monthly answer up
 * to the annual pre-CIS figure the engine takes.
 *
 * THE single path from figures to an estimate — the live calculate and the
 * post-reload restore both call this, which is what guarantees a restored result
 * can't drift from the one the subbie actually saw. Pure and deterministic.
 *
 * capture-only and never enter the engine, because capital assets have no single
 * tax treatment. See the note in Calculator.onCalculate.
 */
export function estimateFrom(
  figures: ResumeFigures,
  opts: { trade: string; expenseRate?: number; region?: TaxRegion },
): EstimateOutcome {
  const monthly = parseMoney(figures.monthlyPay);
  if (monthly === null || monthly <= 0) return { kind: "none" };

  // THE ONLY PLACE the one monthly answer becomes the year the engine works on.
  // Both callers — the live calculate and the post-reload restore — come through
  // here, which is what stops a restored estimate drifting from the one the subbie
  // saw. Everything below this line, the VAT gate included, is annual and before CIS.
  const total = annualGrossFromMonthlyNet(monthly);

  // REGION GATE, and it deliberately runs BEFORE the VAT check below.
  //
  // We have no signed-off band table for this region, so any figure we produced
  // would be computed on the wrong schedule — plausible on screen, quietly generous,
  // and unspottable by eye. Refuse instead.
  //
  // WHY IT BEATS THE VAT GATE ON ORDER: a Scottish subbie above the VAT threshold is
  // out of scope twice over, and the VAT screen's offer of a human ("get in touch and
  // we'll work it out with you properly") is a promise we cannot keep for a region we
  // do not cover — there is no accountant who will vouch for those bands. Reversing
  // these two lines would make the product promise help it has already decided not to
  // give, which is worse than either refusal on its own.
  const region = opts.region ?? DEFAULT_TAX_REGION;
  if (!isSupportedTaxRegion(region)) return { kind: "region", region };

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
      // Undefined here means the engine's DEFAULT_TAX_REGION (rest-of-UK) — the
      // right reading both for a session stored before the question existed and
      // for a caller that never asks it (the pSEO worked example).
      region: opts.region,
      trade: opts.trade,
    }),
  };
}

/**
 * What a rehydrated session can actually support. Rebuilt from storage before the
 * clamp runs, never read from the URL.
 *
 * `outcome` carries the SAME union `estimateFrom` returns, rather than flattening
 * it into an `estimate: RefundEstimate | null` + `vatGated: boolean` pair. Two
 * booleans-and-a-nullable would let a future context builder recompute `vatGated`
 * independently of `estimate` and land on an illegal fourth state (gated AND
 * holding an estimate) — silently rendering a refund figure to a subbie the
 * product refuses to estimate for. Carrying the union makes that state
 * unrepresentable instead of relying on a comment.
 */
export interface ResumeContext {
  /** What the stored figures support: nothing, either out-of-scope gate, or an estimate. */
  outcome: EstimateOutcome;
}

/**
 * Reduce a requested step to the deepest step the restored session can legitimately
 * show.
 *
 * Every screen past "input" is guarded on state the URL doesn't carry, so an
 * unclamped token renders an empty card at best. Two properties hold (both tested
 * in clamp-step.test.ts): the function is IDEMPOTENT, so rewriting the URL to its
 * result can't oscillate; and its output is always a step the live flow could have
 * reached with the same context ("restore ⊆ reachable").
 */
export function clampStep(requested: Step, ctx: ResumeContext): Step {
  // A submitted estimate is final within this session: Back and old URLs cannot
  // reopen the retired editing flow. A fresh visitor can still enter monthly pay.
  if (requested === "input")
    return ctx.outcome.kind === "estimate" ? "result" : "input";

  // The floor. With no rebuildable estimate the only screens the live flow could be
  // showing are one of the two out-of-scope gates — VAT (total at/above the threshold)
  // or region (main home somewhere we hold no signed-off bands) — or the input form.
  // The two gates are mutually exclusive by construction: estimateFrom returns at most
  // one `kind`, and it checks region first, so a Scottish subbie above the VAT
  // threshold floors to "region" here exactly as the live flow sent them there.
  const floor: Step =
    ctx.outcome.kind === "vat"
      ? "vat"
      : ctx.outcome.kind === "region"
        ? "region"
        : ctx.outcome.kind === "estimate"
          ? "result"
          : "input";
  // A gate token is only honest when the figures really were gated by THAT gate;
  // otherwise it's stale. Sending both tokens to `floor` rather than honouring the
  // token itself is what stops a hand-edited `?step=region` showing the "we don't
  // cover Scotland" screen to a rest-of-UK subbie whose figures estimate fine — and,
  // in the other direction, stops a stale `?step=vat` surviving a region switch.
  if (requested === "region") return floor;
  // A "vat" token is only honest when the figures really were gated; otherwise
  // it's stale. Must be decided BEFORE the no-estimate check below, so a stale
  // "vat" token in a context that DOES hold an estimate still floors to "result"
  // rather than reaching the final `return requested` below, which would hand
  // the stale gate token straight back instead of flooring it.
  if (requested === "vat") return floor;
  if (ctx.outcome.kind !== "estimate") return floor;

  // An estimate exists, so whatever is left — "result" or "capture", the only
  // two members of Step not already handled above — is legitimate. "capture"
  // renders the live form on a cold load whatever happened before it; the only
  // acknowledgement that survives a reload is none, which is the component's
  // decision, not this one's. Everything that used to sit past "capture" now
  // lives behind the upload token instead of the Step union, so there is no
  // longer a step here to floor to.
  return requested;
}
