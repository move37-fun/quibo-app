// lib/expense-form/copy.ts
/**
 * Every customer-facing string on the expense form, in one place.
 *
 * Taken from Rich's screenshot (`quibo-one-page-expenses.png`) and interactive
 * demo, which are the presentation authority. British English, per this repo's
 * convention.
 *
 * ⚠️ This is REGULATED COPY. "Confirm answers" confirms the form; it does not
 * file a return, and nothing here may imply that it does. An amount shown is
 * spending found, not an approved deduction.
 */
import type { VehicleKind } from "@/lib/live-questions/method-lock";
import type { ChoiceOption, PresentationCategory } from "./types";

// Hoisted so `accommodationTripCosts` can name this section by referencing the
// SAME constant `FORM_COPY.anythingElse` is built from, rather than retyping
// "Anything else?" a second time — a plain object literal can't reference a
// sibling property (`FORM_COPY.anythingElse`) while it is still being
// constructed, so this is the one place both can point at.
const ANYTHING_ELSE = "Anything else?";

export const FORM_COPY = {
  title: "Check your main work costs",
  subtitle: "These questions are based on the payments in your statements.",
  amountMeaning: "Spending found; not an approved tax deduction.",
  confirm: "Confirm answers",
  confirmFooter: "Only confirmed work costs will be included.",
  leftOut: "This group will be left out.",
  savedForChecking: "Saved for checking.",
  optional: "Optional",
  anythingElse: ANYTHING_ELSE,
  // Task 15: the highlight badge a card carries while its own question is
  // still outstanding — see `needsAnswer` in ExpenseCardView.tsx for what
  // counts (and the one card excluded from it).
  needsAnswerBadge: "Needs your answer",
  // The settled side of `CategoryCardGroup`'s trigger line: reused rather
  // than a hard-coded literal there, which is what the category-group's own
  // comment argues against elsewhere on this regulated screen. See that
  // component's doc for why this carries no digit.
  allAnswered: "All answered",
  // ⚠️ "We'll review it with you" IS THE POINT, not padding. `additional_expenses`
  // is RECORD-ONLY in this release: the items are stored on the case and read by
  // a human, and nothing wires them into `lib/recompute` — a free-text,
  // customer-declared cost with no evidence and no categorisation is an
  // allowability question for the accountant, and we do not have his sign-off.
  // So the wording must not imply the amount is included. A card that collects a
  // claim and silently drops it is worse than no card; if this is ever wired into
  // a figure, this sentence changes in the same commit.
  anythingElseHelp:
    "Add a work cost missing from these statements and we'll review it with you. It isn't included in the total yet. Leave this blank if there's nothing else.",
  addAnother: "+ Add another cost",
  /**
   * What qualifies as a work food cost, shown on the Food group's tooltip and
   * again inside the panel where the payments are actually ticked.
   *
   * ⚠️ ONE CONSTANT, TWO SURFACES, DELIBERATELY. The two used to be separate
   * literals in `CategoryCardGroup`, which is the drift this object's own
   * `allAnswered` comment argues against: subsistence is the grey area Aaron
   * flagged, so the sentence a subbie reads before opening the group and the
   * one they read while selecting payments must not be able to disagree.
   * The panel adds the instruction; the qualification itself stays here.
   */
  foodQualifies:
    "Meals while working away from your normal area may qualify. Regular lunches and household shopping do not.",
  foodSelectHint: "Select each eligible payment.",
  /**
   * ⛔ ORPHANED, NOT DEAD. No reader since the questions screen began bucketing
   * cards by category rather than by status (`ExpenseFormPage`), which deleted
   * the "Still being checked" section these two headed. Kept because
   * `cardStatusFor` still PRODUCES `needs_review` (lib/expense-form/status.ts)
   * and this is its only signed-off wording: a card-level hold becoming
   * reachable would otherwise need new regulated copy written under time
   * pressure. Do not delete them as unused.
   *
   * TODO(needs_review): that status currently has NO presentation of its own
   * in the grouped view — such a card renders inside its category like any
   * other, and the group trigger counts it as "answered". Whoever makes it
   * reachable owns giving `CategoryCardGroup`'s `statusSummary` a third phrase
   * as well as re-mounting these two strings. Grep `TODO(needs_review)` for
   * the full set: here, components/dashboard/CategoryCardGroup.tsx and
   * lib/expense-form/status.ts.
   */
  heldHeading: "Still being checked",
  heldHelp:
    "We've found these but can't include them yet. They're not in the total above.",
  /**
   * Shown INSTEAD of a bare £0.00 held total while questions are still open.
   *
   * ⚠️ £0.00 is arithmetically correct here, not a bug: `heldTotalPence` sums
   * `possiblePence` over held cards, and an unquantifiable hold contributes
   * `null`, deliberately, rather than inventing a figure — the fabrication
   * Rich forbids. A zero MEANS "we cannot put a figure on this yet", but a
   * bare £0.00 reads as "we worked it out and it's nothing".
   *
   * "Depends on your answers", not "still working this out" or "nothing we
   * can total yet": the former wrongly claims WE are the ones processing,
   * when what is actually missing is an answer only the subbie can give
   * (an apportionment percentage, a confirmation); the latter reintroduces
   * the exact "we worked it out and it's nothing" misreading this key
   * exists to kill, just spelled in words instead of digits. Deliberately
   * without "below" — `ClaimSummaryBanner` is a generic component, so a
   * spatial claim would silently go false the day it is mounted anywhere
   * its figures don't sit below this line.
   *
   * ⚠️ Today this key has exactly ONE reader, `ClaimSummaryBanner`
   * (`components/journey/ClaimSummaryBanner.tsx`), mounted only on the
   * token questions page. `ExpenseFormPage` — the dashboard's equivalent
   * surface — faces the identical zero-ambiguity and resolves it
   * differently: it suppresses the "Held so far" line entirely rather than
   * explaining it (`form.heldTotalPence > 0 ? (...) : null`), so the two
   * surfaces do NOT currently describe this state the same way. If
   * `ClaimSummaryBanner` (or this key) is ever mounted on a second surface,
   * that mount must read this SAME key rather than a second hand-kept
   * string — that is what this comment is guarding, not a shared
   * abstraction that already exists.
   */
  heldNotYetQuantified: "Depends on your answers",

  /**
   * ⚠️ TWO BUCKETS, TWO OWNERS — and this split is a bug fix, not a polish.
   *
   * `heldTotalPence` sums `needs_answer` AND `needs_review`, so both used to
   * render under "Still being checked": copy that describes OUR processing. But
   * `needs_answer` is waiting on the CUSTOMER, and in production it is the ONLY
   * one of the two that occurs — no caller supplies `reviewReasons` (see
   * lib/expense-form/status.ts), so that bucket was, in practice, ENTIRELY
   * questions we were telling the subbie to sit and wait for.
   *
   * Observed live 10 Sep 2026: a case with 19 proposals showed eleven cards
   * under "Still being checked", a £0.00 total, and one optional card open. The
   * tester concluded the parse had failed. It had completed perfectly.
   *
   * The count is part of the copy: "some things" moves nobody.
   *
   * ⚠️ TWO STRINGS RATHER THAN A FUNCTION, deliberately. The regulated-copy
   * scan in copy.test.ts walks `Object.values(FORM_COPY)` and lowercases each
   * one, so a function value would silently EXEMPT this heading from the check
   * that no customer-facing copy here promises a filing. `{count}` is
   * substituted at the call site.
   *
   * ✅ NO LONGER ORPHANED. Bucketing by category removed the section these
   * used to head, and for a while nothing read them; the count came back as a
   * PAGE-LEVEL line above the category groups (`ExpenseFormPage`), because
   * `/dashboard/questions` renders no `ClaimSummaryBanner` and so had no
   * aggregate count of remaining work until the confirm button was pressed.
   * They are read again rather than replaced, which is the point: the wording
   * is signed off, and inventing a second string for the same fact would have
   * put unapproved copy on a regulated screen to avoid touching this comment.
   *
   * ⚠️ `yoursHelp` below is STILL orphaned and stays, for the same reason as
   * `heldHeading` above. Do not delete it as unused; the scan in copy.test.ts
   * reads a key either way, so the reason is the sign-off, not the test.
   *
   * ⚠️ COUNTS CARDS, NOT RUNNER QUESTIONS, at that one call site. The token
   * page's banner shows "Left N" from `surface.questions` — the runner
   * remainder — and the two are deliberately different numbers.
   */
  yoursHeadingOne: "1 thing to check",
  yoursHeadingOther: "{count} things to check",

  /**
   * Said when "Confirm answers" is pressed with work still outstanding.
   *
   * ⚠️ THE BUTTON IS NOT BROKEN AND MUST NOT BE CHANGED TO FILE ANYTHING. It
   * calls `router.refresh()`, which is correct: the page's all-answered branch
   * owns the authorise control, so re-reading server state IS how a finished
   * form moves on. The defect was only that pressing it with questions
   * outstanding re-fetched, found the same state and said NOTHING —
   * indistinguishable from a dead button.
   */
  stillOutstandingOne: "1 question still to answer. It’s in the list above.",
  stillOutstandingOther:
    "{count} questions still to answer. They’re in the list above.",
  yoursHelp:
    "Quick questions about what we found. Answering them is what puts these costs in your total.",

  // ── Task 5: excluded-card copy — each exclusion reason's own control ───────
  excludedHeading: "Not counted as expenses",
  excludedHelp:
    "These aren't in your total. If we've got one wrong, put it right here.",
  // ⚠️ REGULATED WORDING. It must say what the deny list ASSUMED, never that the
  // customer may claim a cost the rules disallow. The phrase that matched is
  // substituted at the call site, so this stays a plain string and the
  // copy.test.ts scan over Object.values(FORM_COPY) still covers it.
  denyListWarning:
    "We left this out because the payment mentions “{matched}”, which usually means a fine, a tax payment or money you drew out, none of which can go on a tax return.",
  denyListCorrect: "That's not what this was",
  // ⚠️ THE HELP TEXT ON AN ALREADY-CORRECTED CARD, and it exists because the
  // three warnings below are written about a group we LEFT OUT. Once the
  // customer has put one into a real category it is no longer left out, so
  // `denyListWarning` in particular would be both untrue and rendered with a
  // literal `{matched}` in it (the card only substitutes that phrase while its
  // own `exclusionReason` is still `never_allowable`). Naming the route BACK is
  // the point: the correction has to be reversible, or a mis-tap puts a
  // non-deductible payment on the return with no way to take it off.
  correctionMade:
    "You told us what this payment really was. If that's not right, change it here, including putting it back to “not for the business”.",
  personalWarning:
    "This looked like personal or household spending, so we left it out.",
  cashWithdrawalPointer:
    "We've asked about this below, where you can tell us what the cash was spent on.",
  // ⚠️ THE GENERAL CASE OF THE SENTENCE ABOVE, and it exists because
  // `needs_answer` never meant "there is a control here". A card can be badged
  // "Needs your answer" and counted in "{n} questions still to answer — they're
  // in the list above" while the question actually keeping it open is asked by
  // the still-mounted question runner BELOW the form: a rescued group's
  // private-use share, the vehicle card's mileage-or-actuals choice, a cash
  // withdrawal's own category. Without a sentence saying so, such a card reads
  // as broken — the customer opens it, finds nothing to answer (or nothing that
  // clears the badge), and has no reason to scroll. Driven off
  // `ExpenseCard.askedBelow`, which walks the card's OWN fields against the
  // outstanding set, so it stops showing the moment a field can answer it.
  askedBelow:
    "One of the questions about this is further down the page, below these cards.",
  // ⚠️ For the sixth reason, `claimed_elsewhere` (see the `fieldsFor` dispatch).
  // It must NOT read as a refusal: the cost is being claimed, just not here, and
  // a customer who reads "not counted" about a cost that IS counted will try to
  // add it again. Say where it went.
  claimedElsewhere:
    "This is already included a different way (through the mileage rate or the working-from-home rate), so we've left it out here to avoid claiming it twice.",
  // Travel and Food have their own payment lists. This copy also gives a route
  // for a cost that did not appear on a statement at all.
  accommodationTripCosts: `Check any matching travel and Food payments in their sections. For costs we missed, use “${ANYTHING_ELSE}” below.`,
  // ⚠️ THE TWO MESSAGES THAT MAKE A REJECTED ENTRY VISIBLE. Before these, a
  // figure we could not use blanked BOTH linked boxes on every keystroke past
  // the limit and said nothing, so a subbie who remembers a bigger real spend
  // than our statements captured watched the screen empty itself. The maximum
  // is substituted at the call site, like `denyListWarning`'s `{matched}` and
  // for the same reason: it is a per-card runtime figure this file cannot
  // know, and a function value here would drop the string out of
  // copy.test.ts's scan over Object.values(FORM_COPY).
  //
  // Neither says the entry was WRONG. The subbie's number may well be right
  // and our found total short of it; what we can say is what this box accepts.
  workAmountOutOfRange:
    "We only found {max} of spending here, so we can't use a figure above that. If you spent more, it may be on a statement you haven't sent us yet.",
  // ⚠️ A SECOND AMOUNT MESSAGE, because one cannot cover both faults. The box
  // rejects an unreadable figure (a stray character, too many decimals, a
  // minus sign) by the same route as one above the total, and telling someone
  // who has simply mistyped that their spending may be on a statement they
  // have not sent asserts something untrue and sends them looking for a
  // document. This one says nothing about the total, so it carries no `{max}`.
  workAmountUnreadable: "Enter an amount in pounds, like 250 or 250.50.",
  workShareOutOfRange: "Enter a percentage between 0 and 100.",
} as const;

/** Category-level titles, per the screenshot. Merchants go in the helper text. */
export const CARD_TITLES: Record<PresentationCategory, string> = {
  tools_materials: "Tools & materials",
  clothing: "Boots & clothing",
  phone: "Phone",
  // Overridden per vehicle kind by `vehicleCardTitle` — "Van costs", "Car
  // costs", or this generic form when the kind is unknown. Rich: "If vehicle
  // type is unknown, say 'Vehicle costs' and confirm car/van rather than
  // guessing."
  vehicle: "Vehicle costs",
  accountancy: "Accountant",
  accommodation: "Overnight stay",
  travel: "Travel",
  subsistence: "Food",
  other: "Other work costs",
};

/**
 * "Van costs" / "Car costs" / "Vehicle costs". Never guesses a kind.
 *
 * Takes the REAL `VehicleKind` (car, van OR motorcycle), not a narrower
 * two-member union — a motorcycle is unusual enough here that a caller must
 * not be able to coerce it into "car" or "van" just to satisfy this
 * signature. `null` AND `"motorcycle"` both fall through to the generic
 * `CARD_TITLES.vehicle`: there is no signed-off "Motorcycle costs" copy (Aaron
 * ruled out building the motorcycle mileage rate on 2026-08-10 as "extremely
 * rare"), and "Vehicle costs" is accurate where "Van costs" would be a false
 * statement on a customer's screen. A dedicated motorcycle title would read
 * better, but customer-facing wording is Rich's call, not ours to invent.
 */
export function vehicleCardTitle(kind: VehicleKind | null): string {
  if (kind === "van") return "Van costs";
  if (kind === "car") return "Car costs";
  return CARD_TITLES.vehicle;
}

/**
 * Option values are Rich's reference code's (`not_sure`); the labels are his
 * demo's. His demo used `unknown` where the code used `not_sure` — the code is
 * the machine contract, so `not_sure` wins.
 */
export const CHOICE_OPTIONS = {
  toolsBusinessUse: [
    { value: "all", label: "All for work" },
    { value: "some", label: "Some for work" },
    { value: "none", label: "None for work" },
    { value: "not_sure", label: "Not sure" },
  ],
  qualifyingClothing: [
    { value: "all", label: "All of them" },
    { value: "some", label: "Some of them" },
    { value: "none", label: "None of them" },
    { value: "not_sure", label: "Not sure yet" },
  ],
  accountancyService: [
    { value: "business_accounts", label: "Business accounts / bookkeeping" },
    { value: "personal_tax_return", label: "Personal tax return" },
    { value: "both", label: "Both" },
    { value: "not_sure", label: "Not sure yet" },
  ],
  /**
   * ⚠️ NOTHING IS PRESELECTED, and that is still Rich's rule ("never
   * preselected as a fact") — it is now held by the CONTROL rather than by a
   * blank option. `ChoiceControl` passes `value={null}` until the customer
   * picks, which is Base UI's real "nothing chosen yet" state, so no option
   * renders selected.
   *
   * These two lists used to lead with an empty-valued "Choose, or leave for
   * checking" row, which was mandatory while these controls were native
   * `<select>`s (a select must display something) and became misleading once
   * they moved to radios: it rendered as a fifth radio that saved nothing
   * (`choiceAnswerDraft` returns null for ""), so a customer who picked it was
   * told "leave for checking" while the card went on badging "Needs your
   * answer" and counting itself in "{n} things to check". ⛔ Do not add one
   * back. "Another arrangement / not sure" is the real answer for a customer
   * who does not know: unlike the blank row it SAVES, as `not_sure`, and routes
   * to the owner-option follow-up that can still resolve the allowance.
   *
   * Hire purchase leads the real options deliberately, for this audience.
   */
  vehicleArrangement: [
    { value: "hp_or_finance", label: "Buying it with finance / hire purchase" },
    { value: "bought_outright", label: "I bought it outright" },
    { value: "ordinary_rental", label: "Rent / lease: I return the van" },
    { value: "other_or_not_sure", label: "Another arrangement / not sure" },
  ],
  vehicleKind: [{ value: "van", label: "A van" }],
  overnightWork: [
    { value: "yes", label: "Yes, I stayed away for work" },
    { value: "no", label: "No" },
    { value: "not_sure", label: "Not sure yet" },
  ],
  paymentWorkUse: [
    { value: "yes", label: "Yes, some were for work" },
    { value: "no", label: "No, none were for work" },
  ],
  /**
   * The phone card's confirmation. Two states only, plus "not sure": the work
   * SHARE is asked by the percentage field beside it, so there is no "some"
   * here to duplicate it — unlike tools or clothing, where "some" is what
   * reveals a work-amount box.
   */
  phoneBusinessUse: [
    { value: "yes", label: "Yes, I use this for work" },
    { value: "no", label: "No, this is personal" },
    { value: "not_sure", label: "Not sure yet" },
  ],
} satisfies Record<string, readonly ChoiceOption[]>;

const GBP = new Intl.NumberFormat("en-GB", {
  style: "currency",
  currency: "GBP",
});

/** Integer pence to a displayable pounds string. */
export function formatPence(pence: number): string {
  return GBP.format(pence / 100);
}

/**
 * The line under a card's control, per the screenshot.
 *
 * `confirmed` is whether the answer actually produced a claim — an "All for
 * work" whose group is still held reads "recorded for checking", not
 * "confirmed", because saying "confirmed" about a held amount would tell the
 * subbie their cost is in when it is not.
 */
export function statusLine(
  choice: string | null,
  pence: number,
  confirmed: boolean,
): string {
  if (choice === "none") return FORM_COPY.leftOut;
  if (choice === "not_sure" || choice === null)
    return FORM_COPY.savedForChecking;
  return confirmed
    ? `${formatPence(pence)} confirmed for work.`
    : `${formatPence(pence)} recorded for checking.`;
}
