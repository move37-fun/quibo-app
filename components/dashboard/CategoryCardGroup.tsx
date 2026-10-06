"use client";

import { ChevronDown, Info } from "lucide-react";
import { useEffect, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import type { LedgerRow } from "@/lib/dispositions/ledger";
import type { DispositionEdit } from "@/lib/dispositions/store";
import { FORM_COPY, formatPence } from "@/lib/expense-form/copy";
import type { ExcludedMerchantSummary } from "@/lib/expense-form/excluded-review-summary";
import {
  type ManualCostItem,
  manualCostMonthLabel,
  type ReviewCostGroupId,
} from "@/lib/expense-form/manual-costs";
import { requiresPaymentSelection } from "@/lib/expense-form/payment-selection";
import type { ReviewGroupSummary } from "@/lib/expense-form/review-group-summary";
import { sourceFamiliesForCard } from "@/lib/expense-form/source-families";
import type { CardAnswerValue, ExpenseCard } from "@/lib/expense-form/types";
import type { AnswerOwnership } from "@/lib/live-questions/answer-ownership";
import type { AnswerDraft } from "@/lib/live-questions/types";
import { ExpenseCardView } from "./ExpenseCardView";
import { MerchantAmountSummary } from "./MerchantAmountSummary";
import { PAYMENT_SELECTION_INSTRUCTION } from "./PaymentSelection";
import {
  useStatementFileFamilies,
  useStatementFileFamiliesByBatch,
} from "./StatementOpener";

const REVIEW_GROUP_HELP: Record<ReviewCostGroupId, string> = {
  tools_and_equipment:
    "Tools count in the year you paid for them, however big the purchase.",
  materials:
    "Only materials you paid for yourself. Anything the contractor supplied should not be here.",
  van: "Your van method and work-use answers decide how much of these costs is counted.",
  protective_clothing:
    "Safety boots, protective clothing, and uniforms can count. Everyday clothes do not, even if worn on site.",
  phone_and_internet:
    "Only the work share of phone and internet bills counts, including calls and data.",
  travel_and_accommodation:
    "Getting to a job and staying over can count. Your normal commute to one regular place does not.",
  food: FORM_COPY.foodQualifies,
  professional_fees:
    "Accountancy, trade body membership and public liability count. Personal advice does not. Tick only payments for business accounts or bookkeeping.",
  other:
    "Tick only payments that were wholly for work. Leave mixed personal and work payments unticked if you cannot separate the work cost.",
};

/**
 * One presentation category, collapsible, holding its merchants.
 *
 * WHY THIS EXISTS. `buildExpenseForm` emits one `ExpenseCard` per merchant
 * group but titles each CARD at the CATEGORY level (`CARD_TITLES[presentation]`),
 * so a subbie with three builders'-merchant cards sees three sibling cards
 * all headed "Tools & materials" with no way to tell them apart above the
 * fold. This groups every card sharing one `presentationCategory` under a
 * single trigger. In review mode, each merchant keeps its answer controls
 * visible while a labeled button below the answers shows only payments. The non-review layout
 * flattens the merchant trigger for a single-card category.
 *
 * ⛔ GROUPING IS PRESENTATION ONLY. Each merchant keeps its own `ExpenseCard`,
 * its own `questionId`s and its own answer scope — nothing here merges two
 * groups' answers or invents a combined figure. `ExpenseCardView` still
 * renders once per card; this component controls its disclosure boundary.
 *
 * OPEN STATE IS OWNED HERE, SEEDED ONCE per mount via `useState`'s lazy
 * initialiser — never re-derived from `cards` on every render, so a card a
 * subbie just answered does not collapse the instant its status flips.
 *
 * ⛔ SO IS THE WRAPPER'S SHAPE, AND FOR A SHARPER REASON. `MerchantSection` is
 * rendered UNCONDITIONALLY, keyed by card id, with a `flatten` prop — never a
 * ternary choosing between a `MerchantSection` array and a bare card. A
 * category's card count moves in BOTH directions while mounted: answering
 * "not a business cost" pushes that group to `excluded`
 * (lib/live-questions/apply.ts), which `ExpenseFormPage` renders in its own
 * slot, and re-answering the same question `accepted: true` brings it back
 * (`applyAnswers` is last-write-wins). Either flip, under a ternary, changes
 * the element TYPE at that position, so React unmounts the subtree and the
 * card the subbie NEVER TOUCHED is destroyed and rebuilt — the very defect
 * this whole screen was reworked to remove, inflicted on a bystander.
 * Constant component identity is the fix; keys and memoisation are not,
 * because the type is what changed. `MerchantSection` carries the same
 * discipline one level down.
 */
export interface CategoryCardGroupProps {
  title: string;
  description?: string;
  cards: readonly ExpenseCard[];
  reviewGroupId?: ReviewCostGroupId;
  summary?: ReviewGroupSummary;
  vanPurchasePence?: number;
  excluded?: boolean;
  excludedRows?: readonly ExcludedMerchantSummary[];
  manualCosts?: readonly ManualCostItem[];
  revealCardId?: string | null;
  forceOpen?: boolean;
  valuesFor: (card: ExpenseCard) => ReadonlyMap<string, CardAnswerValue>;
  onChange: (
    card: ExpenseCard,
    fieldId: string,
    value: CardAnswerValue | null,
  ) => void;
  onSave: (draft: AnswerDraft) => void | Promise<boolean>;
  onSavePair: (confirm: AnswerDraft, amount: AnswerDraft) => void;
  ledgerRows?: readonly LedgerRow[];
  onSaveDispositions?: (edits: readonly DispositionEdit[]) => Promise<boolean>;
  ownership: AnswerOwnership;
  paymentSelection?: boolean;
  financeProvider?: string | null;
  gate?: React.ReactNode;
  vehicleQuestionsHere?: boolean;
  showDetails?: boolean;
  initiallyOpen?: boolean;
}

export function CategoryCardGroup({
  title,
  description,
  cards,
  reviewGroupId,
  summary,
  vanPurchasePence = 0,
  excluded = false,
  excludedRows = [],
  manualCosts = [],
  revealCardId = null,
  forceOpen = false,
  valuesFor,
  onChange,
  onSave,
  onSavePair,
  ledgerRows,
  onSaveDispositions,
  ownership,
  paymentSelection = false,
  financeProvider = null,
  gate,
  vehicleQuestionsHere = false,
  showDetails = true,
  initiallyOpen,
}: CategoryCardGroupProps) {
  // Starts open when the category still has something to answer, so a
  // subbie lands straight in the cards that need them.
  const [open, setOpen] = useState(
    () =>
      initiallyOpen ??
      (Boolean(reviewGroupId) ||
        cards.some((card) => card.status === "needs_answer")),
  );
  useEffect(() => {
    if (forceOpen) setOpen(true);
  }, [forceOpen]);
  const manualTotal = manualCosts.reduce(
    (sum, item) => sum + item.workPence,
    0,
  );
  const cardTotal =
    cards.reduce((sum, card) => sum + card.statementTotalPence, 0) +
    manualTotal;
  const cardCounted =
    cards.reduce((sum, card) => sum + (card.claimablePence ?? 0), 0) +
    manualTotal;
  const cardWaiting = cards.reduce(
    (sum, card) =>
      sum +
      (card.status === "needs_answer" || card.status === "needs_review"
        ? (card.possiblePence ?? card.statementTotalPence)
        : 0),
    0,
  );
  const total = summary?.foundPence ?? cardTotal;
  const leftOut =
    excluded && excludedRows.length
      ? excludedRows.reduce((sum, row) => sum + row.leftOutPence, 0)
      : total;
  const putBack = excludedRows.reduce(
    (sum, row) => sum + row.rescuedPaymentCount,
    0,
  );
  const counted = summary?.countedPence ?? cardCounted;
  const waiting = summary?.waitingPence ?? cardWaiting;
  const outstanding = cards.filter(
    (card) => card.status === "needs_answer",
  ).length;

  // LIVE, and safe to be live: `MerchantSection` keeps the same element type
  // whether or not it flattens (see its own doc), so a category gaining or
  // losing a merchant changes what the row LOOKS like without rebuilding the
  // card inside it. An earlier version latched this in a ref precisely because
  // the shape used to flip; that latch is gone, and with it the one
  // render-phase ref mutation in this file.
  const flatten = !reviewGroupId && cards.length === 1;

  // ⛔ KEYED OFF THE PRESENTATION CATEGORY, NEVER OFF `title`. `title` is
  // `CARD_TITLES[presentation]`, display copy that has already been renamed
  // once this release ("Food & shopping" to "Food"); matching it by string
  // means the next rename silently drops the guidance on the one grey-area
  // category that most needs it, with nothing failing to say so.
  const isFood = cards.some(
    (card) => card.presentationCategory === "subsistence",
  );
  const hasNeverAllowableCard = cards.some(
    (card) => card.exclusionReason === "never_allowable",
  );
  const firstFoodIndex = cards.findIndex(
    (card) => card.presentationCategory === "subsistence",
  );
  const hasPaymentSelection =
    paymentSelection &&
    cards.some((card) => requiresPaymentSelection(card.claimCategory));

  // ⚠️ NEVER AN EMPTY STRING. A closed row showing only a title and a total
  // reads as a static summary line rather than a control, which is what the
  // all-answered screen shipped as. Every state says something.
  //
  // ⛔ NO DIGIT ON EITHER SIDE, DELIBERATELY, AND DO NOT "RESTORE" ONE ON
  // EITHER BRANCH. This used to read `${cards.length} answered` on the
  // settled side, which put a CARD count beside a MERCHANT count in the same
  // line: a vehicle category read "3 merchants · 1 answered · £372.00", from
  // which a subbie can only conclude that two of three merchants are still
  // outstanding when the truth is one card, fully answered. Counting
  // merchants here instead would be a different lie, because merchants
  // inside an aggregated vehicle card are not individually answerable.
  // ⚠️ THE OUTSTANDING SIDE CARRIED THE SAME LIE AND WAS MISSED FIRST TIME:
  // `${outstanding} to answer` counts CARDS too, so the identical
  // multi-merchant vehicle category (one card, still `needs_answer`)
  // rendered "3 merchants · 1 to answer · £372.00", which reads as two of
  // three merchants done when NONE of the aggregated spend has been
  // answered. That is the worse direction (it UNDER-states outstanding
  // work), and the card can never leave this branch to make the earlier fix
  // "usually right" the way the settled side was. So neither branch carries
  // a count any more: the outstanding side reuses `FORM_COPY.needsAnswerBadge`
  // (the same phrase the card's own badge shows) and the settled side reuses
  // `FORM_COPY.allAnswered`, both non-numeric, so there is no ratio a
  // subbie could misread against `merchantSummary`.
  //
  // TODO(needs_review): "All answered" is safe only because that status is
  // unreachable in production (no caller supplies `reviewReasons`,
  // lib/expense-form/status.ts), so `outstanding === 0` really does mean every
  // card here is done. Making it reachable needs a THIRD phrase here, because
  // calling a card we are holding "answered" would be a false statement on a
  // subbie's screen. Same marker in lib/expense-form/copy.ts and
  // lib/expense-form/status.ts.
  const statusSummary =
    outstanding > 0 ? FORM_COPY.needsAnswerBadge : FORM_COPY.allAnswered;
  // ⚠️ NOT `cards.length`. One card USUALLY holds one merchant group, but a
  // VEHICLE card aggregates several — fuel, garage, insurer and DVLA all
  // categorise as `motor_and_fuel` and arrive separately (see `ExpenseCard`'s
  // own doc). A subbie with Shell, a garage and the DVLA was being told
  // "Vehicle costs, 1 merchant". `Math.max(1, …)` because a card with no
  // named merchant (the fixtures' bare groups) is still one thing to look at.
  const merchantCount =
    manualCosts.length +
    cards.reduce((n, card) => n + Math.max(1, card.merchants.length), 0);
  const merchantSummary =
    merchantCount === 0 && vanPurchasePence > 0
      ? "Van bought outright"
      : merchantCount === 1
        ? "1 merchant"
        : `${merchantCount} merchants`;

  const view = (
    card: ExpenseCard,
    paymentDisclosureOpen: boolean,
    openPayments: () => void,
    merchantHeading?: React.ReactNode,
  ) => (
    <ExpenseCardView
      key={card.id}
      card={card}
      values={valuesFor(card)}
      onChange={(fieldId, value) => onChange(card, fieldId, value)}
      onSave={onSave}
      onSavePair={onSavePair}
      ledgerRows={ledgerRows}
      onSaveDispositions={onSaveDispositions}
      ownership={ownership}
      paymentSelection={paymentSelection}
      showSelectionInstruction={!hasPaymentSelection}
      showQuestionBelowHint={!vehicleQuestionsHere}
      financeProvider={financeProvider}
      // Outside review mode, a vehicle title can distinguish the vehicle from
      // a generic group title. Review mode supplies the Van costs heading.
      hideTitle={card.title === title}
      compact={Boolean(reviewGroupId)}
      paymentDisclosureOpen={paymentDisclosureOpen}
      onRequestOpenPayments={openPayments}
      merchantHeading={merchantHeading}
    />
  );

  return (
    // ⚠️ A REAL SURFACE, NOT BARE ROWS ON THE PAGE GROUND. This used to render
    // as an unstyled trigger directly on the canvas, so a category read as a
    // line of text rather than an object a subbie acts on. Border and radius
    // group the work without raising this surface above the nested rows.
    <Collapsible
      open={forceOpen || open}
      onOpenChange={setOpen}
      data-slot="category-group"
      className="bg-card border-border overflow-hidden rounded-xl border"
    >
      {/* ⛔ `group` IS LOAD-BEARING. Base UI stamps `data-panel-open` on the
          TRIGGER, never on the icon inside it, so a bare
          `data-[panel-open]:rotate-180` on the chevron matches nothing and the
          arrow stays frozen while the panel opens underneath it — reported on
          staging on 16 Sep 2026 and the reason `collapsible-section.tsx`
          exists. Same coupling here. The icon-only button needs an explicit
          accessible name that includes the group's status and amount. */}
      {/* ⛔ THE TOOLTIP TRIGGER IS A SIBLING OF THE COLLAPSIBLE TRIGGER, NEVER A
          CHILD OF IT. Both render a <button>, and a button inside a button is
          invalid HTML that React will not nest reliably — the inner one
          swallows the click, so tapping "what counts?" would toggle the panel
          instead of explaining anything. */}
      <div className="flex items-center gap-1 px-3 py-1">
        <CollapsibleTrigger
          // ⛔ THE HOOK `ExpenseFormPage` FOCUSES ITS OUTSTANDING CATEGORY BY.
          // It used to find this with `:scope > [data-slot=
          // "collapsible-trigger"]`, a DIRECT child of the group — which the
          // tooltip's wrapper below silently broke, leaving the Confirm button
          // focusing nothing (the exact dead-button report that focus move
          // exists to answer). An explicit marker survives re-wrapping, and
          // unlike the direct-child form it still cannot match the merchant
          // disclosures nested deeper in the panel, because only this trigger
          // carries it.
          data-category-trigger=""
          render={<Button variant="ghost" size="icon" />}
          className="group shrink-0"
          aria-label={
            excluded
              ? `${title}, ${merchantSummary}, ${formatPence(leftOut)} left out, ${putBack} put back`
              : reviewGroupId
                ? `${title}, ${merchantSummary}, ${formatPence(counted)} counted of ${formatPence(total)} found${summary?.countedPercentLabel ? `, ${summary.countedPercentLabel}` : ""}, ${formatPence(waiting)} waiting`
                : `${title}, ${merchantSummary}, ${statusSummary}, ${formatPence(total)}`
          }
        >
          <ChevronDown
            aria-hidden
            className="size-4 transition-transform group-data-[panel-open]:rotate-180"
          />
        </CollapsibleTrigger>
        <div className="flex min-w-0 flex-1 flex-row items-center justify-between gap-2 py-3 pr-2">
          <span className="min-w-0">
            <span className="block text-lg font-semibold leading-snug break-words">
              {title}
            </span>
            <span
              data-slot="category-merchants"
              className="text-muted-foreground block text-xs"
            >
              {merchantSummary}
            </span>
          </span>
          {/* Keep the title and totals in one row; the found figure is quieter
              than the counted figure, as it is on each merchant card. */}
          <span className="flex min-w-0 max-w-[60%] shrink-0 flex-col items-end text-right leading-tight">
            {reviewGroupId && !excluded ? (
              <span
                data-slot="category-total"
                className="flex flex-col items-end"
              >
                <span className="text-muted-foreground text-xs font-medium tabular-nums sm:text-sm">
                  {formatPence(total)} found
                </span>
                <span className="text-foreground text-sm font-semibold tabular-nums sm:text-base">
                  {formatPence(counted)} counted
                  {summary?.countedPercentLabel ? (
                    <span className="text-muted-foreground text-xs font-normal">
                      {` (${summary.countedPercentLabel})`}
                    </span>
                  ) : null}
                </span>
              </span>
            ) : (
              <span
                data-slot="category-total"
                className="text-foreground text-sm font-semibold tabular-nums sm:text-base"
              >
                {excluded
                  ? `${formatPence(leftOut)} left out`
                  : formatPence(total)}
              </span>
            )}
            {reviewGroupId && !excluded ? null : (
              <span
                data-slot="category-meta"
                className="text-muted-foreground text-xs"
              >
                {excluded
                  ? `${formatPence(total)} found${putBack ? ` · ${putBack} put back` : ""}`
                  : statusSummary}
              </span>
            )}
          </span>
        </div>
        {/* This info button must open on tap as well as hover. Base UI tooltips
            close on click and are unavailable on touch, so use its popover. */}
        {!excluded && (isFood || reviewGroupId) ? (
          <Popover>
            <PopoverTrigger
              openOnHover
              render={
                <button
                  type="button"
                  aria-label={`What counts as ${title}?`}
                  className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 shrink-0 cursor-pointer rounded-md p-1.5 transition-colors focus-visible:outline-none focus-visible:ring-3"
                >
                  <Info aria-hidden className="size-4" />
                </button>
              }
            />
            <PopoverContent side="top" align="end">
              <PopoverTitle className="sr-only">
                What counts as {title}?
              </PopoverTitle>
              <PopoverDescription className="text-popover-foreground">
                {reviewGroupId
                  ? REVIEW_GROUP_HELP[reviewGroupId]
                  : FORM_COPY.foodQualifies}
              </PopoverDescription>
            </PopoverContent>
          </Popover>
        ) : null}
      </div>
      <CollapsibleContent className="border-border flex flex-col gap-4 border-t px-3 pb-3 pt-3">
        {gate}
        {showDetails ? (
          <>
            {reviewGroupId === "van" && gate && cards.length > 0 ? (
              <Separator />
            ) : null}
            {hasPaymentSelection ? (
              reviewGroupId === "van" ? (
                <Alert role="note" className="-mb-2">
                  <Info aria-hidden="true" />
                  <AlertDescription>
                    {PAYMENT_SELECTION_INSTRUCTION}
                  </AlertDescription>
                </Alert>
              ) : (
                <p className="text-muted-foreground text-sm">
                  {PAYMENT_SELECTION_INSTRUCTION}
                </p>
              )
            ) : null}
            {description && hasNeverAllowableCard ? (
              <Alert role="note" className="bg-muted/30 px-3 py-2.5">
                <Info
                  aria-hidden="true"
                  className="size-4 text-muted-foreground"
                />
                <AlertDescription data-slot="category-description">
                  {description}
                </AlertDescription>
              </Alert>
            ) : description ? (
              <p
                data-slot="category-description"
                className="text-muted-foreground text-sm leading-relaxed"
              >
                {description}
              </p>
            ) : null}
            {cards.map((card, index) => (
              <div key={card.id} className="space-y-4">
                {index === firstFoodIndex && !excluded ? (
                  <Alert role="note">
                    <Info aria-hidden="true" />
                    <AlertDescription>
                      Tick only food expenses that happened while you stayed
                      overnight.
                    </AlertDescription>
                  </Alert>
                ) : null}
                <MerchantSection
                  card={card}
                  flatten={flatten}
                  flatVehicleReview={
                    reviewGroupId === "van" &&
                    card.presentationCategory === "vehicle"
                  }
                  review={Boolean(reviewGroupId)}
                  excluded={excluded}
                  excludedSummary={excludedRows.find((row) =>
                    card.groups.some(
                      (group) => group.merchantKey === row.merchantKey,
                    ),
                  )}
                  forceOpen={revealCardId === card.id}
                >
                  {(paymentDisclosureOpen, openPayments, merchantHeading) =>
                    view(
                      card,
                      paymentDisclosureOpen,
                      openPayments,
                      merchantHeading,
                    )
                  }
                </MerchantSection>
              </div>
            ))}
            {manualCosts.map((item) => (
              <div
                id={`manual-cost-${item.id}`}
                data-manual-cost-id={item.id}
                tabIndex={-1}
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 px-3 py-3 text-sm"
              >
                <div className="min-w-0">
                  <p className="font-medium">{item.label}</p>
                  <p className="text-muted-foreground">
                    {manualCostMonthLabel(item.month)} ·{" "}
                    <Badge variant="secondary">Added by you</Badge>
                  </p>
                </div>
                <span className="font-semibold tabular-nums">
                  {formatPence(item.workPence)} counted
                </span>
              </div>
            ))}
            {vanPurchasePence > 0 ? (
              <div className="border-border bg-muted/30 flex items-center justify-between gap-3 rounded-lg border px-3 py-3 text-sm">
                <span>Van bought outright, after its work-use share</span>
                <strong className="shrink-0 tabular-nums">
                  {formatPence(vanPurchasePence)}
                </strong>
              </div>
            ) : null}
          </>
        ) : null}
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * One merchant's payment disclosure, nested inside its category.
 *
 * Review mode shows the answer controls and places the payment trigger after
 * them. The van's aggregated card has no extra merchant header or surface;
 * its individual merchants sit below the setup divider. In non-review mode,
 * `flatten` suppresses the merchant trigger when a category has one card;
 * its `Collapsible` stays mounted and open.
 *
 * ⚠️ THAT IS THE WHOLE POINT, NOT A DETAIL. A category's card count moves in
 * BOTH directions while mounted. Answering "not a business cost" pushes a
 * group to `excluded` and the category drops a card; re-answering the same
 * question `accepted: true` un-excludes it (`applyAnswers` is last-write-wins)
 * and the category gains one back. Any version where `flatten` decides between
 * two different element types — a bare card at the call site, or an early
 * `return children` here — makes that flip unmount the subtree and REBUILD A
 * CARD THE SUBBIE NEVER TOUCHED, which is the exact bystander defect this
 * screen was reworked to remove. A constant type is what makes
 * `ExpenseFormPage`'s narrowed invariant literally true rather than nearly
 * true: a card moves only where the subbie's own answer moved it.
 *
 * Open state is seeded ONCE per mount, and seeded `true` while flattening so
 * the flip in either direction leaves the panel open and the card in place.
 */
function MerchantSection({
  card,
  flatten,
  flatVehicleReview = false,
  review = false,
  excluded = false,
  excludedSummary,
  forceOpen = false,
  children,
}: {
  card: ExpenseCard;
  flatten: boolean;
  flatVehicleReview?: boolean;
  review?: boolean;
  excluded?: boolean;
  excludedSummary?: ExcludedMerchantSummary;
  forceOpen?: boolean;
  children: (
    paymentDisclosureOpen: boolean,
    openPayments: () => void,
    merchantHeading?: React.ReactNode,
  ) => React.ReactNode;
}) {
  const fileFamilies = useStatementFileFamilies();
  const familiesByBatch = useStatementFileFamiliesByBatch();
  const sourceFamilies = sourceFamiliesForCard(
    card,
    fileFamilies,
    familiesByBatch,
  );
  const [open, setOpen] = useState(
    () =>
      flatten ||
      (review &&
        ["accommodation", "travel", "subsistence"].includes(
          card.presentationCategory,
        )) ||
      (!review && card.status === "needs_answer"),
  );
  useEffect(() => {
    if (forceOpen) setOpen(true);
  }, [forceOpen]);
  // ⚠️ THE FIRST MERCHANT NAMES THE ROW ONLY WHEN IT IS THE ONLY ONE. A
  // vehicle card aggregates several groups, so `merchants[0]` would label a
  // row covering Shell, a garage and the DVLA as "Shell" — in the visible
  // text AND in the accessible name. Its `title` ("Van costs") is the honest
  // label for the set.
  const name = card.merchants.length === 1 ? card.merchants[0] : card.title;
  const paymentCount = card.groups.reduce(
    (sum, group) => sum + group.lines.length,
    0,
  );
  // "Anything else?" never reaches a group (it has its own slot), so the
  // `additional_expenses` carve-out `ExpenseCardView` makes does not apply.
  const outstanding = card.status === "needs_answer";

  if (review) {
    const merchantHeading = (
      <div
        data-merchant-focus={card.id}
        tabIndex={-1}
        className="flex min-w-0 flex-col gap-2 text-sm sm:flex-row sm:items-start sm:justify-between sm:gap-4"
      >
        {/* The merchant summary gets a full row above the answer controls. */}
        <div className="flex min-w-0 flex-col gap-2">
          <span className="min-w-0 text-base font-semibold leading-snug break-words">
            {name}
          </span>
          <span className="text-muted-foreground flex flex-wrap items-center gap-1 text-xs">
            <span>
              {paymentCount} payment{paymentCount === 1 ? "" : "s"}
            </span>
            {sourceFamilies.length > 0 ? (
              sourceFamilies.map((family) => (
                <Badge key={family} variant="secondary">
                  {family === "bank" ? "Bank" : "Card"}
                </Badge>
              ))
            ) : (
              <Badge variant="secondary">
                {card.groups.length > 0 ? "Statement" : "Your answers"}
              </Badge>
            )}
            <Badge
              variant={
                (excluded && !excludedSummary?.rescuedPaymentCount) ||
                card.exclusionReason === "declined"
                  ? "destructive"
                  : card.exclusionReason === "claimed_elsewhere"
                    ? "secondary"
                    : outstanding
                      ? "warning"
                      : "success"
              }
            >
              {excluded
                ? excludedSummary?.rescuedPaymentCount
                  ? `${excludedSummary.rescuedPaymentCount} put back`
                  : "Not counted"
                : card.exclusionReason === "declined"
                  ? "All personal · not counted"
                  : card.exclusionReason === "claimed_elsewhere"
                    ? "Counted another way"
                    : outstanding
                      ? "Still to sort"
                      : "Sorted"}
            </Badge>
          </span>
        </div>
        <span className="flex min-w-0 flex-col items-end">
          <MerchantAmountSummary
            foundPence={card.statementTotalPence}
            countedPence={card.claimablePence ?? 0}
            leftOutPence={
              excluded
                ? (excludedSummary?.leftOutPence ?? card.statementTotalPence)
                : undefined
            }
          />
          {excludedSummary?.destinationGroupIds.map((groupId) => (
            <a
              key={groupId}
              href={`#review-${groupId}`}
              className="text-primary text-xs underline underline-offset-2"
            >
              View in {groupId.replaceAll("_", " ")}
            </a>
          ))}
        </span>
      </div>
    );
    return (
      <Collapsible
        open={flatVehicleReview || flatten || forceOpen || open}
        onOpenChange={setOpen}
        data-slot="merchant-section"
        className={
          flatVehicleReview
            ? "border-0 bg-transparent p-0"
            : "border-border bg-card rounded-lg border p-4"
        }
      >
        {children(
          flatVehicleReview || flatten || forceOpen || open,
          () => setOpen(true),
          flatVehicleReview ? undefined : merchantHeading,
        )}
      </Collapsible>
    );
  }

  return (
    <Collapsible
      // `flatten ||`, not just the seed: a category DROPPING to one card
      // flattens a row whose panel may be closed, and with the trigger gone
      // there would be nothing left to open it with — the card would simply
      // vanish.
      open={flatten || forceOpen || open}
      onOpenChange={setOpen}
      data-slot="merchant-section"
    >
      {/* A flattened merchant has no trigger and stays open. */}
      {flatten ? null : (
        <div className="flex items-center justify-between gap-4 px-4 py-1.5 text-sm">
          <div className="flex min-w-0 items-center gap-1">
            <CollapsibleTrigger
              render={<Button variant="ghost" size="icon" />}
              className="group shrink-0"
              aria-label={`${name}, ${outstanding ? FORM_COPY.needsAnswerBadge : "answered"}, ${formatPence(card.statementTotalPence)}`}
            >
              <ChevronDown
                aria-hidden
                className="size-4 transition-transform group-data-[panel-open]:rotate-180"
              />
            </CollapsibleTrigger>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="truncate font-medium">{name}</span>
              {outstanding ? (
                !open ? (
                  <Badge className="shrink-0" variant="secondary">
                    {FORM_COPY.needsAnswerBadge}
                  </Badge>
                ) : null
              ) : (
                <span className="text-muted-foreground shrink-0 text-xs">
                  Answered
                </span>
              )}
            </div>
          </div>
          <span className="text-muted-foreground shrink-0 text-left tabular-nums sm:text-right">
            {formatPence(card.statementTotalPence)}
          </span>
        </div>
      )}
      <CollapsibleContent className={flatten ? undefined : "pt-2"}>
        {children(flatten || forceOpen || open, () => setOpen(true))}
      </CollapsibleContent>
    </Collapsible>
  );
}
