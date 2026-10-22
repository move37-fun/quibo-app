// HARD BOUNDARY — Aaron-owned tax-correctness artifact.
// The SA103S box NUMBERS below were confirmed by Aaron against the 2025/26 SA103S form
// (see the box map). They stay behind HMRC_BOXES_SIGNED_OFF until the flag is flipped to
// true as a separate, deliberate go-live step — while it is false the assist still renders
// the "box number to be confirmed" state and never presents a number as final.
// Aaron cannot open .ts files — send him the mapping as a plain table for any re-sign-off.

import type { RefundEstimate } from "@/lib/engine/types";

/**
 * ============================================================================
 *  SA103S BOX MAPPING — SIGN-OFF GATE
 * ============================================================================
 *
 *  The box-by-box HMRC self-assessment assist tells a subbie which Quibo figure
 *  goes in which numbered box of the HMRC SA103S (Self-employment, short) form so
 *  they can fill in the real HMRC online form themselves. We never submit and
 *  collect no new PII — the assist works purely from the engine's RefundBreakdown.
 *
 *  WHICH figure maps to WHICH box number is a regulated, Aaron-owned decision,
 *  exactly like the trade rates (config/trade-rates.ts) and the declaration copy
 *  (config/declaration.ts). It lives here behind a sign-off gate, mirroring the
 *  `RATES_SIGNED_OFF` pattern.
 *
 *  ----------------------------------------------------------------------------
 *  AARON'S SIGN-OFF (2025/26 SA103S, simplified <£90k route):
 *    - Box 9  — turnover (gross, includes labour + materials).
 *    - Box 20 — TOTAL allowable expenses as a SINGLE figure. Under £90k turnover
 *               the total goes straight in box 20 rather than being broken down
 *               across boxes 11–19. Every Quibo user is under £90k (the calculator
 *               hard-gates at VAT_REGISTRATION_THRESHOLD = £90,000), so this
 *               simplified route applies to ALL in-scope subbies. Boxes 11
 *               (materials) and 19 (other expenses) are NOT populated as separate
 *               filing entries — materials is folded into the box-20 total.
 *    - Box 21 — net profit, computed as box 9 − box 20 (NOT summed from individual
 *               expense lines).
 *    - Box 28 — net business profit for tax purposes = box 21 (see below).
 *    - Box 31 — total taxable profits from this business = box 28 (see below).
 *    - Box 38 — CIS deductions.
 *
 *  AARON'S SECOND PASS (email, 3 Aug 2026 — reviewing the generated PDF): boxes 28 and
 *  31 "must be entered — the form says to complete them if positive. These are just
 *  totals so can be done via a formula." Both formulas are printed on the form itself:
 *      box 28 = box 21 + box 26 + box 27 − (boxes 22 to 25.2)
 *      box 31 = box 28 + box 30 − box 29
 *  THE COLLAPSE THIS BLOCK USED TO DESCRIBE IS GONE. It read "this simplified route
 *  populates NONE of boxes 22–27, 29 or 30, so both collapse to box 21", with the
 *  condition on it: "if any of those boxes ever gains a value, `computeSa103sBoxes`
 *  must implement the real sums instead." That condition has FIRED TWICE — box 25 on
 *  7 Aug 2026 (a car on actual costs) and box 24.1 on 18 Aug 2026 (the 100% allowance
 *  on a new, unused zero-emission car) — and the real sums are implemented:
 *      box 28 = box 21 − box 24.1 − box 25
 *      box 31 = box 28
 *  Box 31 still collapses, because boxes 29 and 30 remain unwritten. Box 28 does NOT.
 *  `computeSa103sBoxes` stays the authority on the live sums — this block records what
 *  Aaron approved and why a formula was safe here, so keep the two in step by hand.
 *
 *  OVERRIDING RULE (Aaron): the trade-average expense % must NEVER feed the filing
 *  return. Box 20 must be the subbie's REAL expenses only. The assist has no expense
 *  input of its own — it reflects the estimate — so when the estimate defaulted
 *  expenses to a trade average (`expensesWereDefaulted`) we hold NO real figure and
 *  must not fabricate one: box 20 (and the box-21 net profit that depends on it)
 *  degrade to "you enter this yourself". See `deriveSa103sValues` below.
 *  ----------------------------------------------------------------------------
 *  GOING LIVE: flip `HMRC_BOXES_SIGNED_OFF` to `true`. That is the one-line change;
 *  the confirmed box numbers are already in `SA103S_BOX_MAP`.
 *  ----------------------------------------------------------------------------
 */

/**
 * Global gate. While `false`, the box guide shows a "numbers being finalised"
 * notice and a "box number to be confirmed" state on every row — never a box
 * number. Flipping this to `true` is the one-line go-live change. Mirrors
 * `RATES_SIGNED_OFF`. Now `true`: Aaron signed off the box mapping (boxes 9/20/21/38,
 * 2025/26 SA103S), so the guide presents the confirmed box numbers as final.
 */
export const HMRC_BOXES_SIGNED_OFF = true;

/**
 * The SA103S form year this mapping is valid for. Box numbering can shift between
 * form years, so a mapping is tied to a version the way `DECLARATION_VERSION` ties
 * the declaration copy to its wording. Bump when re-confirming against a new form.
 */
export const SA103S_FORM_VERSION = "2025-26";

/**
 * THE ACCOUNTING BASIS THIS FLOW USES. Cash basis, for everyone, with no
 * alternative offered — Aaron, 7 Aug 2026 22:52: "we should use the cash basis for
 * everyone", and "the software should refuse traditional accounting outright rather
 * than half-support it."
 *
 * A named constant rather than a comment because most of this decision's consequences
 * are still met BY OMISSION: `SA103S_BOX_MAP` simply does not list box 8 or boxes 23,
 * 24, 25.1, 25.2 or 26, so they come out unticked and empty because nothing writes
 * them. Boxes 25 and 24.1 are the TWO EXCEPTIONS — a car claimed on actual costs writes
 * one or the other deliberately, via `computeSa103sBoxes` — so box 25 has left
 * `SA103S_CASH_BASIS_EMPTY_BOXES` below while the rest stay on the list. Box 24.1 was
 * never ON that list to leave it: an unconsidered blank rather than a deliberate one,
 * even though this docblock's own "boxes 23, 24, 25.1, 25.2 or 26" reads as covering it.
 * Trust the list, not the prose around it. Nothing stated the requirement and nothing
 * tested it, so a future change adding one of the REMAINING boxes would have silently
 * altered a declaration the subbie signs.
 *
 * "Refuse traditional accounting" is enforced as an ABSENCE OF ANY PATH TO IT, not
 * as a rejected input: nothing in the flow asks the subbie for a basis, so there is
 * no field to reject. What is enforced mechanically is the output —
 * `SA103S_CASH_BASIS_EMPTY_BOXES` below, the guard in `prepareSa103sReturn`, and the
 * tests that assert on a derived return.
 */
export const SA103S_ACCOUNTING_BASIS = "cash";

/**
 * The SA103S boxes that MUST stay empty on the cash basis, as box numbers.
 *
 * Aaron, 7 Aug 2026 22:52, giving the form-level consequences: "On the form that
 * means box 8 on the SA103S must be left unticked (ticking it declares traditional
 * accounting — unticked is cash basis), and the capital allowances boxes 23 to 25.2
 * and the balancing charges box 26 all stay empty."
 *
 * BOX 8'S POLARITY IS THE TRAP HERE, and it is verified against the template rather
 * than remembered. The 2025-26 form prints "If you've used traditional accounting
 * rather than cash basis to calculate your income and expenses, put 'X' in the box"
 * — so a tick declares ACCRUALS and blank declares cash. On the pre-April-2024
 * SA103S the same box meant the OPPOSITE (cash basis was the opt-in), because the
 * cash basis only became the default for sole traders from 6 April 2024. A session
 * working from the older form would read this invariant as backwards and "fix" it by
 * ticking box 8 — which would declare traditional accounting on a cash-basis return,
 * a false statement that renders perfectly and reconciles against every figure.
 *
 * The other six are the capital-allowance block and the balancing charge, printed on
 * the form as: 23 Annual Investment Allowance, 24 Allowance for small balance of
 * unrelieved expenditure, 25 Other capital allowances, 25.1 The Structures and
 * Buildings Allowance, 25.2 Freeport and Investment Zones Structures, 26 Total
 * balancing charges.
 *
 * WHY THIS IS LOAD-BEARING RATHER THAN TIDY. The form's real sums are
 *     box 28 = box 21 + box 26 + box 27 − (boxes 22 to 25.2)
 *     box 31 = box 28 + box 30 − box 29
 * and `computeSa103sBoxes` implements them properly rather than assuming they collapse
 * to box 21 — because on this list, ALL the remaining terms are still forced to zero.
 * Before Aaron's ruling that was an ASSUMPTION about a simplified route; his cash-basis
 * decision makes it a RULE for every term except box 25, which is what turns each
 * remaining shortcut from lucky into correct by construction.
 *
 * BOX 25 HAS LEFT THIS LIST, and the reason is the whole of the car-on-actuals
 * feature. A car cannot be expensed under the cash basis, so its relief is a
 * capital allowance in box 25 (Aaron, 7 Aug 2026). That is the ONLY box to have
 * left, and it left together with the box-28 fix in `computeSa103sBoxes` — the
 * two were never separable, because the OLD shortcut `box 28 = box 21` was correct
 * only while boxes 22–25.2, 26, 27, 29 and 30 were ALL empty. Boxes 23 (AIA — cars
 * do not qualify), 24, 25.1, 25.2 and 26 (balancing charges, which arise on
 * disposal of a pooled car and are not built) all remain forbidden.
 */
export const SA103S_CASH_BASIS_EMPTY_BOXES: readonly string[] = [
  "8",
  "23",
  "24",
  "25.1",
  "25.2",
  "26",
] as const;

/**
 * The tax year `SA103S_FORM_VERSION` covers, as ISO calendar dates. Taken from the form's
 * own printed heading ("Tax year 6 April 2025 to 5 April 2026") and from the wording of
 * boxes 5Q/6Q ("start after 5 April 2025", "cease before 6 April 2026"), so the bounds a
 * trading date is validated against come from the form rather than from a magic literal.
 * Bump alongside SA103S_FORM_VERSION.
 */
export const SA103S_TAX_YEAR_START = "2025-04-06";
export const SA103S_TAX_YEAR_END = "2026-04-05";

/**
 * THE TWO STATUTORY FILING DEADLINES for `SA103S_FORM_VERSION`'s tax year, as the display
 * strings the customer-facing screens print.
 *
 * HMRC's rule, which is what these are derived from: a PAPER return is due by 31 October
 * following the end of the tax year, an ONLINE return by the following 31 January. For the
 * 2025/26 year (`SA103S_TAX_YEAR_END` = 5 April 2026) that is 31 October 2026 and 31 January
 * 2027.
 *
 * BUMP THESE TOGETHER WITH `SA103S_FORM_VERSION` (and the tax-year bounds above) — that is
 * the whole reason they live here rather than as literals in FilingRouteChoice. The dates
 * carry a YEAR precisely because the unyeared "31 October" the cards used to print becomes a
 * PASSED deadline on 1 November next to a live Download button, and a subbie who follows it
 * files late (£100 minimum penalty). A stale year here is the same defect, so the constants
 * sit beside the year they belong to and `config/hmrc-boxes.test.ts` asserts they agree with
 * it.
 *
 * DISPLAY STRINGS, not dates to compute with: nothing in this flow compares them to a clock.
 * `lib/filing/` is pure and deterministic, and the paper route stays offered after 31 October
 * because we cannot know when the subbie will post — the copy tells them what changes instead.
 */
export const SA_PAPER_FILING_DEADLINE = "31 October 2026";
export const SA_ONLINE_FILING_DEADLINE = "31 January 2027";

/**
 * Turnover ceiling for the SHORT self-employment page. The form prints it twice — "Business
 * income – if your annual business turnover was below £90,000" and box 20's "If your annual
 * turnover was below £90,000 you may just put your total expenses in box 20" — and HMRC
 * sized box 9's comb to match (5 whole-pound cells, so £99,999 is the most that physically
 * fits). Above this a subbie needs SA103F (full), which this flow does not generate.
 *
 * Deliberately NOT `VAT_REGISTRATION_THRESHOLD`: that is a different rule which happens to
 * share the same figure today, and a change to one must not silently move the other.
 */
export const SA103S_SHORT_FORM_TURNOVER_LIMIT = 90_000;

/**
 * Stable identity for each box we help with. Decouples the box ROW (label/hint/number,
 * below) from how its VALUE is derived (`deriveSa103sValues`), so the guide never indexes
 * a raw breakdown field for the computed boxes (20/21/28/31).
 */
export type Sa103sBoxKey =
  | "turnover" // box 9
  | "otherBusinessIncome" // box 10 — disposal proceeds; NOT part of CIS turnover
  | "totalAllowableExpenses" // box 20 — single figure, real expenses only
  | "netProfit" // box 21 — box 9 + box 10 − box 20
  | "netLoss" // box 22 — excess of box 20 over boxes 9 and 10
  | "capitalAllowances" // box 25 — writing-down allowances on a car on actual costs
  | "zeroEmissionCarAllowance" // box 24.1 — the 100% FYA on a new, unused electric car
  | "netBusinessProfit" // box 28 — = box 21 − box 24.1 − box 25; only if positive
  | "totalTaxableProfits" // box 31 — = box 28 on this route; only if positive
  | "netBusinessLoss" // box 32 — trading loss after capital allowances
  | "cisDeducted"; // box 38

/** A single SA103S box we help the subbie fill in. */
export interface Sa103sBox {
  /** SA103S box number, e.g. "20". Confirmed by Aaron for SA103S 2025/26. */
  box: string;
  /** Stable key linking this row to its derived value (see `deriveSa103sValues`). */
  key: Sa103sBoxKey;
  /** Human label as printed on the SA103S form. */
  label: string;
  /** Short plain-English help shown under the box. */
  hint: string;
}

/**
 * Ordered mapping of the four SA103S boxes we help with, in the reading order of the
 * short form (turnover → total expenses → net profit → CIS deducted). Box numbers are
 * Aaron-confirmed for the 2025/26 form; while `HMRC_BOXES_SIGNED_OFF` is false the UI
 * still hides them behind the "to be confirmed" state.
 *
 * Materials (SA103S box 11) and "other expenses" (box 19) are deliberately NOT rows here:
 * on the simplified <£90k route their total goes into box 20 as one figure. Materials is
 * folded into box 20 via the engine's net-profit maths (box 20 = turnover − net profit),
 * so there is no separate materials box for the subbie to fill.
 *
 * Order is the form's own reading order: 9 → 20 (SES 1), then 21 → 25 → 28 → 31 → 38 (SES 2).
 * Box 25 sits where the form prints it — the capital-allowances block comes after the net
 * profit and before the taxable-profit calculation that subtracts it.
 *
 * ALL FOUR gaps found against Aaron's test return are now CLOSED. Boxes 28/31 and 5Q/6Q by his
 * email of 3 Aug 2026; the remaining two by his review of 5 Aug 2026:
 *   - SES 1 box 7 ("date your books or accounts are made up to") — "fill it automatically as
 *     05/04/2026. On the cash basis with tax-year reporting it's 5 April for these returns
 *     (31 March to 5 April are treated the same), so no need to ask the subcontractor." WITH ONE
 *     EXCEPTION, his: when 6Q is answered Yes, box 7 carries the box 6 final date of trading
 *     instead. Derived by `accountingDateFor` in lib/filing/sa103s-return.ts — never asked, and
 *     never a constant, because a ceased business making its accounts up to 5 April would be a
 *     wrong date that renders perfectly.
 *   - TR1 "HM Revenue and Customs office address" — "your wording is fine, keep it." No code
 *     change was needed; see HMRC_OFFICE_ADDRESS in config/hmrc-pdf-layout.ts for why his own
 *     copy was blank.
 * He also confirmed the same day that boxes 28/31 are "both correct at £31,776" and that 5Q/6Q
 * are "working correctly, ticks are in the right boxes".
 *
 * SES 1 box 2 (postcode of the business address) was added in the same change, at his request.
 */
export const SA103S_BOX_MAP: readonly Sa103sBox[] = [
  {
    box: "9",
    key: "turnover",
    label:
      "Your turnover: the total takings, fees, sales or money earned by your business",
    hint: "The total you were paid before CIS tax was deducted, including materials.",
  },
  {
    box: "10",
    key: "otherBusinessIncome",
    // The form's own printed heading, read off the 2025-26 template: SES 1 prints
    // "10 Any other business income not included in box 9", in the right column
    // beside box 9.
    label: "Any other business income not included in box 9",
    // Same hazard as box 25's hint — never invite the subbie to supply their own
    // figure — and here it is sharper: `deriveSa103sValues` (orphaned now that its only
    // production consumer, HmrcBoxGuide, was deleted — see the note by its declaration)
    // never asks about a disposal, so it always marks this box `notApplicable`. The hint
    // still has to hold if that path is ever revived.
    hint: "Money from your business that isn't in your CIS turnover, for example selling tools or equipment you'd already claimed as an expense. Where we've worked out a figure, it's shown above; where no amount is shown, the box stays empty.",
  },
  {
    box: "20",
    key: "totalAllowableExpenses",
    label: "Total allowable expenses",
    hint: "Your own real work expenses for the year: tools, travel, gear, materials and other job costs. Use your actual figures, not an estimate.",
  },
  {
    box: "21",
    key: "netProfit",
    label: "Net profit",
    hint: "What's left after taking your costs and expenses off your turnover.",
  },
  {
    box: "22",
    key: "netLoss",
    label: "Net loss",
    hint: "The amount your allowable expenses exceed your business income. This is a comparison figure, not an extra expense to enter.",
  },
  {
    box: "24.1",
    key: "zeroEmissionCarAllowance",
    // The form's own printed heading, read off the 2025-26 template: SES 2 prints
    // "24.1 Zero-emission car allowance", directly ABOVE box 25 in the left column.
    label: "Zero-emission car allowance",
    // Same hazard as box 25's hint, and the same resolution: never invite the subbie to
    // supply their own figure. `deriveSa103sValues` (orphaned since HmrcBoxGuide, its only
    // consumer, was deleted — see the note by its declaration) always marks this box
    // `notApplicable`, since the calculator asks nothing about a vehicle, so the sentence
    // must stay true where no figure exists as well as where one does.
    hint: "Tax relief for a brand-new electric car, bought new and unused. Where we've worked out a figure, it's shown above; where no amount is shown, the box stays empty.",
  },
  {
    box: "25",
    key: "capitalAllowances",
    // The form's own printed heading, read off the 2025-26 template rather than
    // remembered: SES 2 prints "25 Other capital allowances".
    label: "Other capital allowances",
    // THE HINT MUST NEVER INVITE THE SUBBIE TO SUPPLY THEIR OWN FIGURE, and this row is
    // the one place in the map where that is a live hazard. The invariant used to be TWO
    // surfaces sharing this hint; since HmrcBoxGuide was deleted, the online handover
    // (where we DO supply a figure) is the ONLY surface that renders it today. The
    // `notApplicable` branch below (box 25 with no vehicle question) is no longer reachable
    // from any live surface — `deriveSa103sValues`, the function that produced it, is now
    // orphaned rather than removed (see the note by its declaration) — but the wording still
    // has to hold for it, since reviving that function is the obvious way a later stage's
    // estimate-based preview gets built. An earlier wording ended "leave it blank if you
    // have no vehicle claim" — which reads, to a subbie who HAS one, as an invitation to
    // write their own number in. They would then copy OUR box 28, computed with
    // `capitalAllowances: 0`, and post a return whose box 28 does not reconcile against the
    // box 25 above it. So: state what the box is, say the figure is ours, and instruct only
    // in the safe direction (no amount shown ⇒ empty).
    //
    // "WE WORK THIS FIGURE OUT FROM WHAT YOU TOLD US" IS GONE, deliberately: that clause was
    // imprecise for the orphaned `notApplicable` branch, where nothing about a vehicle is
    // EVER asked — box 25 is `notApplicable` there, not a computed nil, so "from what you
    // told us" describes a conversation that never happened. The replacement holds for both
    // shapes without claiming a question was asked: on the handover it says a real figure is
    // shown when there is one; in the orphaned branch there is never a figure, so the
    // sentence is vacuously true rather than false.
    hint: "Tax relief for a vehicle. A car can't go in your expenses, so its relief comes here instead. Where we've worked out a figure, it's shown above; where no amount is shown, the box stays empty.",
  },
  {
    box: "28",
    key: "netBusinessProfit",
    label: "Net business profit for tax purposes",
    // MUST HOLD WHETHER OR NOT A CAPITAL ALLOWANCE EXISTS. The old wording ("you have no
    // adjustments or capital allowances to apply") was true only while nothing could ever
    // populate box 25 — the moment a car on actual costs could, this sentence sat directly
    // beneath a box 25 that just printed a figure, telling the subbie the opposite of what
    // the row above it showed. Someone who trusts this hint over the printed box 25 copies
    // box 21 into box 28 by hand, reinstating exactly the over-statement box 25 exists to
    // remove. The complete-if-positive instruction is the form's own rule and is unchanged.
    hint: "Box 21, minus any capital allowances shown in boxes 24.1 and 25 above. Leave it blank if the result is not a profit.",
  },
  {
    box: "31",
    key: "totalTaxableProfits",
    label: "Total taxable profits from this business",
    hint: "The same profit as box 28. Nothing is added or taken off after that figure. Leave it blank if box 28 is blank.",
  },
  {
    box: "32",
    key: "netBusinessLoss",
    label: "Net business loss for tax purposes",
    hint: "Your business loss after capital allowances, including when those allowances exceed a small profit. HMRC asks you separately how to use a loss; this figure does not choose relief for you.",
  },
  {
    box: "38",
    key: "cisDeducted",
    // Quotes HMRC's own printed label for box 38, which the box guide asks the
    // subbie to match against their paper SA103S. The form uses a hyphen here,
    // so this keeps one: the repo-wide ban is on the em dash, and repunctuating
    // a label we don't own would make it stop matching the form on the desk.
    label: "Deductions on payments from contractors - CIS subcontractors only",
    hint: "The CIS tax already taken off your payments",
  },
] as const;

/**
 * Stable identity for each NON-FIGURE box the online handover shows.
 *
 * Distinct from `Sa103sBoxKey`, which names the seven boxes carrying money. These six carry
 * a description, a postcode, two Yes/No answers, a date and one box that must stay empty —
 * so they have no `Sa103sBoxValue` and are never fed to `computeSa103sBoxes`.
 */
export type Sa103sDetailBoxKey =
  | "businessDescription" // box 1
  | "businessPostcode" // box 2
  | "startedInYear" // box 5Q (and box 5's date on a Yes)
  | "ceasedInYear" // box 6Q (and box 6's date on a Yes)
  | "accountingDate" // box 7
  | "accountingBasis"; // box 8 — stays EMPTY on the cash basis

/** One non-figure SA103S box, as printed on the form. */
export interface Sa103sDetailBox {
  /** SA103S box number, e.g. "5Q". */
  box: string;
  key: Sa103sDetailBoxKey;
  /** Human label as printed on the SA103S form. */
  label: string;
  /** Short plain-English help shown under the box. */
  hint: string;
}

/**
 * The six non-figure boxes the online journey asks for, in the short form's reading order.
 *
 * WHY THESE NEED NO FRESH SIGN-OFF. Every one was reviewed by Aaron on the GENERATED PDF on
 * 5 Aug 2026 — 5Q/6Q "working correctly, ticks are in the right boxes"; box 7 "fill it
 * automatically as 05/04/2026" on his own instruction; box 2 added at his request ("please add
 * that as a question too"); and box 8 left unticked as the form-level consequence of his
 * cash-basis ruling of 7 Aug 2026. `SA103S_PDF_LAYOUT_SIGNED_OFF` is true, so these numbers are
 * already asserted on a return a subbie signs and posts — showing the same number on screen
 * asserts strictly less than printing it did.
 *
 * Labels are quoted from the form's printed wording — a checkable source rather than a remembered one.
 * Five of the six (boxes 1, 2, 5Q, 6Q, 7) are reproduced verbatim in config/hmrc-pdf-layout.ts's
 * field docs. Box 8's label comes from the SA103S_CASH_BASIS_EMPTY_BOXES doc block above in this file.
 *
 * Box 8's POLARITY is the trap: the 2025-26 form prints the label below, so a tick declares
 * ACCRUALS and blank declares cash. On the pre-April-2024 form it meant the opposite. The hint
 * must therefore tell the subbie to LEAVE IT ALONE, never to tick it. See SA103S_CASH_BASIS_EMPTY_BOXES.
 */
export const SA103S_DETAIL_BOX_MAP: readonly Sa103sDetailBox[] = [
  {
    box: "1",
    key: "businessDescription",
    label: "Description of business",
    hint: "What you do: the trade you told us, in a few words.",
  },
  {
    box: "2",
    key: "businessPostcode",
    label: "Postcode of your business address",
    hint: "If you work from home, this is your home postcode.",
  },
  {
    box: "5Q",
    key: "startedInYear",
    // Verbatim SES 1 wording, dash included (config/hmrc-pdf-layout.ts:622).
    // A hyphen, for the same reason as box 38: the ban is on the em dash, and
    // the subbie is matching this against the printed form in front of them.
    label:
      "Did this business start after 5 April 2025? - you must put 'X' in one box",
    hint: "You must answer this one. Leaving it blank makes the return incomplete.",
  },
  {
    box: "6Q",
    key: "ceasedInYear",
    // Verbatim SES 1 wording, as for 5Q (config/hmrc-pdf-layout.ts:634).
    label:
      "Did this business cease before 6 April 2026? - you must put 'X' in one box",
    hint: "You must answer this one too, even though most people answer No.",
  },
  {
    box: "7",
    key: "accountingDate",
    label: "Date your books or accounts are made up to",
    hint: "5 April, the end of the tax year, unless you stopped trading, when it's your last day.",
  },
  {
    box: "8",
    key: "accountingBasis",
    label:
      "If you've used traditional accounting rather than cash basis to calculate your income and expenses, put 'X' in the box",
    hint: "Leave this one empty. Empty means the cash basis, which is what your figures use; ticking it would say the opposite.",
  },
] as const;

/**
 * Reason a box has no figure.
 * - `needsRealExpenses` — we hold only a trade-average estimate, so the subbie must enter
 *   their own real figure (Aaron's overriding rule).
 * - `onlyIfPositive` — the FORM says to complete the box only if the figure is positive
 *   (boxes 28 and 31). Nothing for the subbie to do: the box stays blank.
 * - `notApplicable` — the box is outside what THIS surface covers, so there is no figure
 *   to hold back and nothing for the subbie to supply either (box 25, in the now-orphaned
 *   `deriveSa103sValues`: the calculator has no vehicle question at all).
 *
 * DELIBERATELY THREE REASONS AND NOT TWO. `notApplicable` reads like `onlyIfPositive` — both
 * end in a blank box — but they state different things to the subbie, and reusing the latter
 * would put the form's complete-if-positive instruction against a box the form never says
 * that about. A wrong instruction on a box a subbie fills in by hand is exactly the class of
 * error this file exists to avoid.
 */
export type Sa103sUnavailableReason =
  | "needsRealExpenses"
  | "onlyIfPositive"
  | "notApplicable";

/** The whole-pound value for a box, or `null` when the subbie must enter it themselves. */
export interface Sa103sBoxValue {
  /** Whole-pound figure to show/copy, or `null` when we can't supply it. */
  value: number | null;
  /** Present iff `value` is null — why we can't supply it. */
  unavailableReason?: Sa103sUnavailableReason;
}

/** Raw filing figures (whole or fractional £) that map onto the SA103S boxes. */
export interface Sa103sFigures {
  /** Turnover (→ box 9) — gross, includes labour + materials (£). */
  turnover: number;
  /**
   * Other business income (→ box 10), in POUNDS. Today this is the sale proceeds
   * of kit the subbie previously expensed.
   *
   * Aaron, 2026-08-18: "Put the proceeds into other business income rather than
   * turnover. Keep it separate from the normal CIS turnover figure… Don't add it
   * to the CIS sales/turnover figure."
   *
   * REQUIRED, never optional with a default, on the same reasoning as
   * `capitalAllowances`: every call site states its figure and `0` is a real nil.
   */
  otherBusinessIncome: number;
  /** Total allowable expenses (→ box 20) — single figure, the subbie's REAL expenses (£). */
  totalAllowableExpenses: number;
  /** CIS tax deducted (→ box 38) (£). */
  cisDeducted: number;
  /**
   * Capital allowances for box 25, in POUNDS. REQUIRED, never optional with a
   * default: every call site must state its figure, and `0` is a real nil (the
   * calculator estimate and the box guide have no vehicle at all, so they can
   * never yield one).
   *
   * WRITING-DOWN ALLOWANCES ONLY since 2026-08-19 — main rate and special rate. The
   * 100% first-year zero-emission allowance has its own box below.
   */
  capitalAllowances: number;
  /**
   * The 100% first-year allowance on a NEW AND UNUSED zero-emission car, for box
   * 24.1, in POUNDS.
   *
   * Aaron, 2026-08-18: "box 24.1 for the 100% zero-emission car allowance; box 25
   * for the normal writing-down allowances on cars. So please change the current
   * build."
   *
   * REQUIRED and separate rather than folded into `capitalAllowances`, because box
   * 28 subtracts them BOTH and the two are different boxes on the page. Folding
   * them would print the whole relief in box 25, which is the misdeclaration his
   * ruling corrects — and it would reconcile against every other figure.
   */
  zeroEmissionCarAllowance: number;
}

/** The SA103S box figures, each a whole-pound integer ready for the form. */
export interface Sa103sBoxFigures {
  /** Box 9 — turnover. */
  box9: number;
  /**
   * Box 10 — any other business income not included in box 9. `null` when nil, so
   * the comb stays untouched rather than printing a 0 nobody asserted.
   */
  box10: number | null;
  /** Box 20 — total allowable expenses. */
  box20: number;
  /** Box 21 — net profit. THE FORM'S OWN SUM: box 9 + box 10 − box 20. */
  box21: number;
  /** Box 22 — positive loss amount when expenses exceed income; otherwise blank. */
  box22: number | null;
  /**
   * Box 24.1 — the 100% first-year allowance on a NEW AND UNUSED zero-emission
   * car. `null` when nil, on the same reasoning as box 25: a printed 0 asserts a
   * nil allowance nobody made, and the filler's "absent => skip" branch leaves
   * the cells alone.
   *
   * Aaron, 2026-08-18: "box 24.1 for the 100% zero-emission car allowance; box 25
   * for the normal writing-down allowances on cars."
   */
  box24_1: number | null;
  /**
   * Box 25 — other capital allowances. `null` when nil, so the comb stays
   * untouched rather than printing a 0 the subbie never asserted. Cars only:
   * they do not qualify for AIA (box 23), and under the cash basis nothing else
   * reaches a capital-allowance box at all.
   */
  box25: number | null;
  /**
   * Box 28 — net business profit for tax purposes. `null` when box 21 is not positive,
   * because the form says to complete this box only if the figure is positive.
   */
  box28: number | null;
  /** Box 31 — total taxable profits. `null` on the same "only if positive" rule as box 28. */
  box31: number | null;
  /** Box 32 — positive loss after capital allowances; otherwise blank. */
  box32: number | null;
  /** Box 38 — CIS deducted. */
  box38: number;
}

/**
 * HMRC'S ROUNDING RULE, always in the taxpayer's favour — the instruction printed
 * on the form itself, and confirmed by Aaron on 2026-08-10 ("A is correct",
 * against a recommendation to follow the form's own rule).
 *
 * Income rounds DOWN, costs and tax already paid round UP. Every one of those
 * moves the return in the same direction: a smaller declared profit, or a larger
 * credit for tax withheld.
 *
 * WHY THIS REPLACED Math.round, which was wrong in both directions roughly half
 * the time. The materiality is about £1 per box — trivially small, and that is
 * exactly why it is worth pinning: the form STATES the rule, so a return of ours
 * that rounds the other way is visibly not following the instruction printed on
 * the page it is filed on. Nothing downstream would ever flag it, because the
 * figure reconciles perfectly either way.
 *
 * Two boundaries worth stating, because both are load-bearing:
 *  - These are used ONLY for whole-pound boxes. SA110 carries pence and is
 *    unaffected — do not apply them there (`moneyCombChars` handles that form).
 *  - Derived boxes are NOT rounded again. box21 = box9 + box10 − box20 is
 *    computed from three already-rounded integers, so it inherits the favourable
 *    direction for free (both income terms floored, costs ceiled ⇒ profit at its
 *    smallest). Rounding it a second time could only push it back the other way.
 *    Box 10 is INCOME and so is floored like box 9 — rounding it up would be the
 *    one direction that breaks the argument, not just the formula.
 */
export function roundIncomeDown(value: number): number {
  return Math.floor(value);
}

/**
 * Costs and tax already paid round UP — see `roundIncomeDown` for the rule and
 * why it is not `Math.round`. Separate named function rather than one helper
 * taking a direction flag, so a call site reads as the tax rule it is
 * implementing and cannot pass the wrong direction by getting an argument order
 * wrong.
 */
export function roundCostUp(value: number): number {
  return Math.ceil(value);
}

/**
 * THE single definition of the SA103S box arithmetic, over RAW figures (no RefundEstimate).
 * Both `deriveSa103sValues` (now orphaned — see the note by its declaration) and the
 * paper-return generator (`lib/filing/sa103s-return.ts`, the one with a live consumer
 * today) call this, so the box→field mapping and the net-profit formula live in ONE place
 * and can never drift, whichever of the two is exercised. Figures are rounded to whole
 * pounds (HMRC's boxes take a bare whole-pound number).
 *
 *   box 9  = turnover
 *   box 10 = other business income (disposal proceeds of previously-expensed kit; null
 *            when nil). INCOME, so it is a term in box 21 — not a box-30 addition.
 *   box 20 = total allowable expenses (real expenses only — NEVER a trade average)
 *   box 21 = box 9 + box 10 − box 20   ← the net-profit formula, defined once, here
 *   box 22 = box 20 − box 9 − box 10, when that amount is positive
 *   box 24.1 = the 100% first-year allowance on a new, unused zero-emission car
 *   box 25 = writing-down allowances (a car claimed on actual costs; null when nil)
 *   box 28 = box 21 − box 24.1 − box 25  ← the form's real sum. Its printed term is
 *            "(boxes 22 to 25.2)", so BOTH allowance boxes are inside it. Its remaining
 *            terms stay empty on the profit route. Box 22 is populated only
 *            when box 21 is negative, so box 28 is blank then. Only if positive.
 *   box 31 = box 28           ← collapses because boxes 29 and 30 are absent; only if positive
 *   box 32 = box 24.1 + box 25 − box 21, when that amount is positive
 *   box 38 = CIS deducted
 *
 * Callers own the "is this a real figure?" decision: `deriveSa103sValues` withholds
 * box 20/21 when the estimate defaulted expenses; the generator only ever receives real,
 * user-supplied figures. This helper just does the arithmetic on what it's given.
 */
export function computeSa103sBoxes(figures: Sa103sFigures): Sa103sBoxFigures {
  // HMRC's OWN rounding rule, printed on the form and signed off by Aaron on
  // 2026-08-10 ("A is correct"): round in the taxpayer's favour every time.
  // Income DOWN, expenses and tax paid UP. See roundIncomeDown / roundCostUp.
  const box9 = roundIncomeDown(figures.turnover);
  // BOX 10 IS INCOME, so it rounds DOWN like box 9 — never up. Null rather than 0
  // when nil, so the filler's "absent => skip" branch leaves the comb alone.
  const box10 =
    figures.otherBusinessIncome > 0
      ? roundIncomeDown(figures.otherBusinessIncome)
      : null;
  const box20 = roundCostUp(figures.totalAllowableExpenses);
  const box38 = roundCostUp(figures.cisDeducted);
  // Net profit, computed as THE FORM'S OWN PRINTED SUM — not summed from expense
  // lines, not read from any pre-computed profit. All integers already, so this
  // reconciles.
  //
  // ⚠️ BOX 10 IS A TERM HERE, and leaving it out is invisible. SES 1 prints "21 Net
  // profit – if your business income is more than your expenses (if box 9 + box 10
  // minus box 20 is positive)". Filling box 10 while computing box 21 as box 9 −
  // box 20 would understate profit by exactly the other income, and every figure
  // BELOW box 21 — boxes 28, 31, the tax — would follow it consistently. Nothing on
  // the page would look wrong.
  const box21 = box9 + (box10 ?? 0) - box20;
  const box22 = box21 < 0 ? -box21 : null;

  // BOX 10.1 IS NOT WRITTEN BY ANYTHING HERE, and the form gives box 28 a SECOND
  // formula when it is completed: "Or if you've completed box 10.1 (box 21 + box 26
  // + box 27 minus box 10.1)". The trading income allowance is an alternative to
  // deducting expenses at all, so it cannot coexist with the box 20 figure this
  // route always produces — which is why we never populate it and the branch below
  // implements only the primary sum. Named rather than left as an unexplained
  // absence, because a subbie CAN write 10.1 on a printed return by hand, and doing
  // so puts their box 28 on the other formula.

  // BOX 25 — capital allowances on a car claimed on actual costs. The ONE
  // exception to the cash basis's otherwise-empty capital-allowance block:
  // a car cannot be expensed, so its relief comes this way instead (Aaron,
  // 7 Aug 2026). Null rather than 0 when nil, so the filler's "absent ⇒ skip"
  // branch leaves the cells alone — a printed 0 is an assertion nobody made.
  //
  // Rounds UP like every other cost: a larger allowance is a smaller profit,
  // which is the taxpayer's favour, and that is the rule printed on the form.
  const box25 =
    figures.capitalAllowances > 0
      ? roundCostUp(figures.capitalAllowances)
      : null;

  // BOX 24.1 — the 100% first-year allowance on a new, unused zero-emission car
  // (Aaron, 2026-08-18). Same shape as box 25: null rather than 0 when nil, and
  // rounded UP because a larger allowance is a smaller profit, which is the
  // taxpayer's favour and the rule printed on the form.
  const box24_1 =
    figures.zeroEmissionCarAllowance > 0
      ? roundCostUp(figures.zeroEmissionCarAllowance)
      : null;

  // Boxes 28 and 31 (Aaron, 3 Aug 2026). The form's printed formulas are
  //   box 28 = box 21 + box 26 + box 27 − (boxes 22 to 25.2)
  //   box 31 = box 28 + box 30 − box 29
  //
  // THIS USED TO COLLAPSE TO `box28 = box21`, and that was correct only while
  // every one of those boxes stayed empty. Box 25 can now carry a figure, so
  // the real subtraction is implemented. Getting this wrong is invisible: box
  // 28 would over-state profit by the whole allowance and still reconcile
  // against box 21, so neither the page nor the old tests would show it.
  //
  // Boxes 22–24, 25.1, 25.2, 26, 27, 29 and 30 remain structurally empty on the
  // cash basis (SA103S_CASH_BASIS_EMPTY_BOXES), which is why they are not terms
  // here — add one to the form and it must be added to this sum.
  // BOTH allowance boxes are subtracted. The form's printed term is "(boxes 22 to
  // 25.2)", and 24.1 is inside that range — subtracting only box 25 would
  // over-state profit by the whole zero-emission allowance and still reconcile
  // against box 21, which is the failure mode this whole feature is guarded
  // against.
  const netForTax = box21 - (box24_1 ?? 0) - (box25 ?? 0);

  // Both boxes are "complete if positive" on the form, so a nil or negative
  // figure leaves them BLANK rather than printing a 0 (or a minus sign).
  const box28 = netForTax > 0 ? netForTax : null;
  const box31 = box28;
  const box32 = netForTax < 0 ? -netForTax : null;

  return {
    box9,
    box10,
    box20,
    box21,
    box22,
    box24_1,
    box25,
    box28,
    box31,
    box32,
    box38,
  };
}

/**
 * Derive the whole-pound figure for each SA103S box from a finished estimate — the bridge
 * from the estimate to the shared box arithmetic (`computeSa103sBoxes`), kept pure and
 * framework-free so it's unit-tested.
 *
 * - Box 9 (turnover) and box 38 (CIS) are read straight from the breakdown — always real.
 * - Box 20 (total allowable expenses) = turnover − net profit, i.e. every allowable cost
 *   the engine deducted (labour-side expenses + materials) folded into ONE figure per
 *   Aaron's simplified route. CRITICAL: when the estimate defaulted expenses to a trade
 *   average (`expensesWereDefaulted`), we hold no real figure — the trade average must
 *   never feed the filing return — so box 20 (and box 21, which depends on it) return
 *   `null` with `needsRealExpenses`, and the guide asks the subbie to enter their own.
 * - Box 21 (net profit) is box 9 − box 20 (via `computeSa103sBoxes`), so the three figures
 *   reconcile on screen the way HMRC expects.
 * - Boxes 28/31 both equal box 21 on this route, so they inherit box 21's fate exactly:
 *   withheld with the same reason when expenses were defaulted, and blank (`onlyIfPositive`)
 *   whenever box 21 isn't a profit.
 */
/**
 * Box 25's value in `deriveSa103sValues`, in BOTH branches below.
 *
 * The calculator asks nothing about a vehicle — no vehicle, no method, no acquisition date —
 * so this box is not merely nil for a given subbie, it is outside what the estimate covers.
 * `notApplicable` rather than `onlyIfPositive` for that reason: the form gives boxes 28/31 a
 * complete-if-positive instruction and says no such thing about box 25, so borrowing that
 * reason would print a rule the form does not contain. And not `needsRealExpenses` either —
 * entering a real expenses figure would not produce a capital allowance, so asking for one
 * would be an instruction the subbie cannot act on.
 */
const NOT_APPLICABLE_ON_THE_ESTIMATE: Sa103sBoxValue = {
  value: null,
  unavailableReason: "notApplicable",
};

/**
 * ⛔ ORPHANED, NOT DEAD — DO NOT DELETE. HmrcBoxGuide.tsx was this function's only
 * production consumer; since that component was deleted, `deriveSa103sValues` is reachable
 * only from its own test (config/hmrc-boxes.test.ts). It derives SA103S box values straight
 * from a `RefundEstimate` — no `PreparedReturn`, no PII — which is very likely what a later
 * stage's watermarked-return preview will need. It is also regulated-adjacent, the same
 * class of code the traps elsewhere in this file exist to protect, and no task in this
 * stage owns a decision to remove or repurpose it. Leave it as a flagged follow-up rather
 * than deleting it or reviving a caller unasked.
 */
export function deriveSa103sValues(
  estimate: RefundEstimate,
): Record<Sa103sBoxKey, Sa103sBoxValue> {
  const b = estimate.breakdown;
  // Box 20 folds materials + labour-side expenses into one figure: turnover − net profit.
  const boxes = computeSa103sBoxes({
    turnover: b.totalPaidBeforeDeductions,
    totalAllowableExpenses: b.totalPaidBeforeDeductions - b.profit,
    cisDeducted: b.cisDeducted,
    // The estimate asks nothing about selling kit, so it can never yield other
    // business income either — a real nil, like the two allowance figures below.
    otherBusinessIncome: 0,
    // The estimate has no vehicle, method or acquisition question at all, so it
    // can never yield a capital allowance — this is a real nil, not a stand-in.
    capitalAllowances: 0,
    zeroEmissionCarAllowance: 0,
  });

  // The trade-average default must never become a filing figure (Aaron). Without a real
  // expenses figure we cannot supply box 20 — and therefore not box 21, 28 or 31 either.
  if (estimate.expensesWereDefaulted) {
    const withheld: Sa103sBoxValue = {
      value: null,
      unavailableReason: "needsRealExpenses",
    };
    return {
      turnover: { value: boxes.box9 },
      totalAllowableExpenses: withheld,
      netProfit: withheld,
      netLoss: withheld,
      netBusinessProfit: withheld,
      totalTaxableProfits: withheld,
      netBusinessLoss: withheld,
      cisDeducted: { value: boxes.box38 },
      capitalAllowances: NOT_APPLICABLE_ON_THE_ESTIMATE,
      otherBusinessIncome: NOT_APPLICABLE_ON_THE_ESTIMATE,
      zeroEmissionCarAllowance: NOT_APPLICABLE_ON_THE_ESTIMATE,
    };
  }

  // A null box 28/31 here is the form's own "complete if positive" rule, not a missing
  // figure — the box is meant to stay empty, so the reason distinguishes it from the
  // "enter this one yourself" state above.
  const ifPositive = (value: number | null): Sa103sBoxValue =>
    value === null
      ? { value: null, unavailableReason: "onlyIfPositive" }
      : { value };

  return {
    turnover: { value: boxes.box9 },
    totalAllowableExpenses: { value: boxes.box20 },
    netProfit: ifPositive(boxes.box21 > 0 ? boxes.box21 : null),
    netLoss: ifPositive(boxes.box22),
    netBusinessProfit: ifPositive(boxes.box28),
    totalTaxableProfits: ifPositive(boxes.box31),
    netBusinessLoss: ifPositive(boxes.box32),
    cisDeducted: { value: boxes.box38 },
    capitalAllowances: NOT_APPLICABLE_ON_THE_ESTIMATE,
    otherBusinessIncome: NOT_APPLICABLE_ON_THE_ESTIMATE,
    zeroEmissionCarAllowance: NOT_APPLICABLE_ON_THE_ESTIMATE,
  };
}
