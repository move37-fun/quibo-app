"use client";

import { InfoIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
/**
 * One of Rich's cards: title, the amount found, per-field questions, and the
 * status line that says what (if anything) is currently claimed.
 *
 * PRESENTATIONAL PLUS ONE JOB: turning a raw control value into the
 * `CardAnswerValue` this card renders back (via `onChange`, purely local —
 * feeds `visibleCardFields` so a reveal like "How much was for work?" is
 * instant) and into the `AnswerDraft` the server actually stores (via
 * `onSave`, fired once a control settles on a real value). It owns no
 * persistence itself — `ExpenseFormPage` supplies both callbacks and is the
 * one place that POSTs and calls `router.refresh()`.
 *
 * Base UI polymorphism uses the `render` prop, not `asChild` (design-system
 * rule); the payment disclosure uses it to render a shadcn Button.
 */
import {
  RevisionFields,
  useRevisionContext,
} from "@/components/return-revisions/RevisionContext";
import {
  ExpenseTable,
  ExpenseTableRow,
} from "@/components/shadcn-studio/table/table-01";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { VehicleFinanceType } from "@/config/capital-allowances";
import type { ExpenseCategoryId } from "@/config/expense-categories";
import type { LedgerRow } from "@/lib/dispositions/ledger";
import type { DispositionEdit } from "@/lib/dispositions/store";
import type { MerchantGroup } from "@/lib/expense-categorize/types";
import {
  isChoiceAllValue,
  isChoiceNoneValue,
  isChoiceSomeValue,
} from "@/lib/expense-form/build";
import { FORM_COPY, formatPence, statusLine } from "@/lib/expense-form/copy";
import { visibleCardFields } from "@/lib/expense-form/fields";
import type { ReviewCostGroupId } from "@/lib/expense-form/manual-costs";
import { categoryForReviewGroup } from "@/lib/expense-form/manual-costs";
import {
  excludablePaymentCategory,
  requiresPaymentSelection,
} from "@/lib/expense-form/payment-selection";
import {
  applyWorkUse,
  asWorkUsePercent,
  type WorkUsePercent,
  workUseFromPence,
} from "@/lib/expense-form/percent";
import {
  REVIEW_CATEGORY_OPTIONS,
  reviewGroupForCard,
} from "@/lib/expense-form/review-groups";
import { NOT_BUSINESS } from "@/lib/expense-form/transaction-categories";
import {
  ALWAYS_OPEN_CARD_ID,
  type CardAnswerValue,
  type CardField,
  type ChoiceOption,
  type ExpenseCard,
} from "@/lib/expense-form/types";
import { type AnswerDraft, questionId } from "@/lib/live-questions/types";
import { parseAmountToPence } from "@/lib/statement-parse/money";
import type { CaseOwnership } from "@/lib/upload/case-ownership";
import { cn } from "@/lib/utils";
import { CategoryOptions, categorySelectItems } from "./CategoryOptions";
import { CurrencyInput } from "./CurrencyInput";
import { MerchantAmountSummary } from "./MerchantAmountSummary";
import {
  MerchantPaymentButton,
  VehicleMerchantPayments,
} from "./MerchantPaymentDisclosure";
import { PaymentInclusion } from "./PaymentInclusion";
import { PaymentSelection } from "./PaymentSelection";
import {
  FormValidationField,
  useFormValidation,
} from "./QuestionsFormNavigation";
import { StatementCell, TransactionLedger } from "./TransactionLedger";

/** Food and travel share a visible category while retaining their tax context. */
function reviewGroupOnAnswer(group: ReviewCostGroupId) {
  return group === "food" || group === "travel_and_accommodation"
    ? group
    : undefined;
}

function fixedWorkCategory(category: ExpenseCategoryId): boolean {
  return (
    !requiresPaymentSelection(category) && category !== "phone_and_internet"
  );
}

export interface ExpenseCardViewProps {
  card: ExpenseCard;
  /** Extra classes on the outer shadcn Card surface. */
  className?: string;
  /**
   * This card's LOCAL draft, by field id — seeded from each field's saved
   * `answer` and updated as the subbie interacts, so `visibleCardFields` can
   * react before anything has actually saved.
   */
  values: ReadonlyMap<string, CardAnswerValue>;
  /** Record a field's value locally (or clear it, on `null`). Never saves. */
  onChange: (fieldId: string, value: CardAnswerValue | null) => void;
  /** Persist one field's answer. The caller owns the POST and the refresh. */
  onSave: (draft: AnswerDraft) => void | Promise<boolean>;
  /**
   * Persist a group's confirmation AND its work amount as ONE request — the
   * only pair `POST /api/dashboard/answers` accepts.
   *
   * Fired by the money box when the share it belongs to is still an unsaved
   * "Some for work" draft (see `pendingConfirmDraft`). ⛔ Never two `onSave`
   * calls instead: a confirmation that lands while the amount fails reads back
   * as ALL and claims the group's full total from a customer who declared part
   * of it — the route's `parseAnswerPair` doc spells out both orders.
   */
  onSavePair: (confirm: AnswerDraft, amount: AnswerDraft) => void;
  /** Open this merchant's payment disclosure after choosing Some work. */
  onRequestOpenPayments?: () => void;
  /** Merchant identity, provenance, and totals for the compact review header. */
  merchantHeading?: ReactNode;
  /**
   * Every payment in this CASE, across every merchant group — Task 13's mount
   * of the editable ledger behind a card's payment disclosure.
   *
   * ⚠️ DELIBERATELY THE WHOLE CASE, NOT ONE GROUP'S OWN LINES. `buildLedger`
   * is run ONCE, upstream (the questions page, over the same five reads
   * `POST /api/dashboard/dispositions` makes), and `GroupLedgerDisclosure`
   * below narrows it to this group via `TransactionLedger`'s own
   * `initialFilter` — never re-derived per card, which would mean re-running
   * `applyAnswers` once per card on a page that can hold a dozen of them.
   *
   * Defaulted to an empty array so every existing caller — including every
   * fixture in this file's own test suite, none of which builds a ledger —
   * keeps compiling and rendering exactly as before: a group with no
   * matching rows here simply discloses nothing behind its trigger.
   */
  ledgerRows?: readonly LedgerRow[];
  /** Development preview can save payment corrections without a case token. */
  onSaveDispositions?: (edits: readonly DispositionEdit[]) => Promise<boolean>;
  /**
   * How this caller may act on the case, passed straight through to
   * `TransactionLedger`. Absent means READ-ONLY — that component's own
   * contract — which is the safe default: a caller with no ownership proof
   * to hand over gets a disclosure with no control, never one that would
   * 404/409 the moment it tries to save.
   */
  ownership?: CaseOwnership;
  /**
   * Suppress this card's own `<CardTitle>`.
   *
   * ⚠️ PURELY DE-DUPLICATION, and OPTIONAL so every existing mounter keeps
   * rendering exactly what it renders today. `card.title` is a CATEGORY-level
   * string (`CARD_TITLES[presentationCategory]`), so once `CategoryCardGroup`
   * puts three merchants' cards under one category trigger the same words
   * appear four times in a column. The group passes this only where the card's
   * title genuinely repeats the group's — never blindly — because a vehicle
   * card titles itself "Van costs" against a "Vehicle costs" group and that
   * difference is information, not noise.
   */
  hideTitle?: boolean;
  paymentSelection?: boolean;
  showSelectionInstruction?: boolean;
  showQuestionBelowHint?: boolean;
  financeProvider?: string | null;
  /** Review layout replaces the legacy item rows. */
  manualCostsControl?: ReactNode;
  /** Use the merchant row above as the header in the reference review. */
  compact?: boolean;
  /** Controlled by the merchant section's shadcn Collapsible. */
  paymentDisclosureOpen?: boolean;
}

/**
 * The individual payments behind a merchant group, as an EDITABLE ledger —
 * replaces `GroupLines`' read-only list at this ONE call site (Task 13).
 * `GroupLines` itself is unchanged and still mounted elsewhere (the
 * authorisation summary, the sweep screens), where a read-only list is still
 * the right disclosure.
 *
 * Same `Collapsible` shape and the same merchant-naming `aria-label`
 * `GroupLines` carried — Aaron's 10 Aug 2026 condition (a subbie must be able
 * to inspect the individual payments before answering) still holds, and a
 * screen-reader user listing every trigger on the page still needs each one
 * to name its own merchant. The difference is entirely inside the
 * disclosure: `TransactionLedger`, narrowed to this group's own
 * `merchantKey` via its `initialFilter`, so a payment can be corrected
 * without leaving the question it sits inside.
 */
function GroupLedgerDisclosure({
  group,
  rows,
  ownership,
  onSaveDispositions,
  onDeclineMerchant,
  ownerCardId,
  paymentCategory,
  excludableCategory,
  readOnlyPayments = false,
  selectedLineKeys,
  onSelectionChange,
  selectionLocked = false,
  financeProvider,
  counted,
  confirmationAnswered,
  onConfirm,
  inline = false,
  showSelectionInstruction = true,
}: {
  group: MerchantGroup;
  rows: readonly LedgerRow[];
  ownership: CaseOwnership | undefined;
  onSaveDispositions?: (edits: readonly DispositionEdit[]) => Promise<boolean>;
  onDeclineMerchant?: () => Promise<boolean>;
  // The enclosing `ExpenseCard`'s own id — see `TransactionLedger`'s
  // `ownerCardId` doc comment. Always the card this group lives on, even for
  // a vehicle-aggregated card whose id is the vehicle's, not this group's
  // own merchant key.
  //
  // `undefined` where that card has nothing to point at: a card with zero
  // VISIBLE fields (not merely an `askedBelow` card, see the call site's
  // comment for why those two are not the same set) has no control for a
  // pointer aimed here to land on.
  ownerCardId: string | undefined;
  paymentCategory?: ExpenseCategoryId;
  /**
   * Set instead of `paymentCategory` for `excludablePaymentCategory`
   * categories (materials, tools & equipment, clothing, phone, professional
   * fees, "other") — mounts `PaymentInclusion`, the default-CHECKED sibling of
   * `PaymentSelection`. The two are mutually exclusive by construction (see
   * `excludablePaymentCategory`'s own doc): a category is never in both
   * lists, so never more than one of these two props is set at once.
   */
  excludableCategory?: ExpenseCategoryId;
  readOnlyPayments?: boolean;
  selectedLineKeys?: ReadonlySet<string>;
  onSelectionChange?: (keys: readonly string[]) => Promise<boolean>;
  selectionLocked?: boolean;
  financeProvider?: string | null;
  counted: boolean;
  confirmationAnswered?: boolean;
  onConfirm?: () => Promise<boolean>;
  /** The merchant row itself owns the payment disclosure in review mode. */
  inline?: boolean;
  showSelectionInstruction?: boolean;
}) {
  // Same invariant `GroupLines` relies on: a production group always has at
  // least one line, so an empty one is a fixture or a bug, and a disclosure
  // opening onto nothing is worse than no disclosure.
  if (group.lines.length === 0) return null;

  const count = group.lines.length;
  if (paymentCategory && ownership) {
    return (
      <PaymentSelection
        rows={rows.filter((row) => row.merchantKey === group.merchantKey)}
        category={paymentCategory}
        merchantName={group.exampleDescription}
        claimConfirmed={counted}
        confirmationAnswered={confirmationAnswered}
        onConfirm={onConfirm}
        financeProvider={financeProvider}
        ownership={ownership}
        onSave={onSaveDispositions}
        showInstruction={showSelectionInstruction}
        selectedLineKeys={selectedLineKeys}
        onSelectionChange={onSelectionChange}
      />
    );
  }
  if (excludableCategory && ownership) {
    return (
      <PaymentInclusion
        rows={rows.filter((row) => row.merchantKey === group.merchantKey)}
        category={excludableCategory}
        merchantName={group.exampleDescription}
        claimConfirmed={counted}
        ownership={ownership}
        onSave={onSaveDispositions}
        onDeclineMerchant={onDeclineMerchant}
        selectedLineKeys={selectedLineKeys}
        onSelectionChange={onSelectionChange}
        selectionLocked={selectionLocked}
        showInstruction={!inline}
      />
    );
  }
  if (readOnlyPayments) {
    return (
      <ExpenseTable
        caption={`Payments from ${group.exampleDescription}`}
        showSelectionColumn={false}
      >
        {rows
          .filter((row) => row.merchantKey === group.merchantKey)
          .map((row) => (
            <ExpenseTableRow
              key={row.lineKey}
              showSelectionColumn={false}
              date={row.date}
              description={row.description}
              source={
                <StatementCell
                  fileIndex={row.sourceFileIndex}
                  sourceBatchId={row.sourceBatchId}
                />
              }
              amountPence={row.amountPence}
              countedPence={
                counted
                  ? Math.round((row.amountPence * row.workUsePercent) / 100)
                  : 0
              }
            />
          ))}
      </ExpenseTable>
    );
  }

  const ledger = (
    <TransactionLedger
      rows={rows}
      initialFilter={{ merchantKey: group.merchantKey }}
      ownership={ownership}
      onSave={onSaveDispositions}
      ownerCardId={ownerCardId}
      merchantTable={
        inline ? { name: group.exampleDescription, counted } : undefined
      }
    />
  );
  if (inline) return ledger;

  return (
    <Collapsible data-slot="group-lines">
      <CollapsibleTrigger
        className="text-sm text-muted-foreground underline underline-offset-4"
        // Same reasoning as `GroupLines`: the visible text is
        // merchant-agnostic ("See the 3 payments"), fine with one trigger on
        // screen but ambiguous once a page carries several.
        aria-label={`See the ${count} payment${count === 1 ? "" : "s"} from ${group.exampleDescription}`}
      >
        See the {count} payment{count === 1 ? "" : "s"}
      </CollapsibleTrigger>
      <CollapsibleContent>{ledger}</CollapsibleContent>
    </Collapsible>
  );
}

/**
 * `questionId` is always `${kind}:${key}` (lib/live-questions/types.ts
 * `questionId`) for every field this reads a key off — the merchant key or
 * vehicle id is everything after the first colon.
 */
function keyFromQuestionId(id: string): string {
  return id.slice(id.indexOf(":") + 1);
}

/** A merchant with one source transaction needs only a whole-work or personal choice. */
function hasSingleMerchantTransaction(
  card: ExpenseCard,
  field: CardField,
): boolean {
  const merchantKey = field.questionId
    ? keyFromQuestionId(field.questionId)
    : null;
  const group =
    card.groups.find((group) => group.merchantKey === merchantKey) ??
    (card.groups.length === 1 ? card.groups[0] : undefined);
  return group?.lines.length === 1;
}

/** Rich's vehicle-arrangement choices → the `VehicleFinanceType` the server stores. */
const VEHICLE_ARRANGEMENT_TO_FINANCE_TYPE: Record<
  string,
  VehicleFinanceType | undefined
> = {
  hp_or_finance: "hire_purchase",
  bought_outright: "outright",
  ordinary_rental: "lease",
  other_or_not_sure: "not_sure",
};

/**
 * The confirmation a confirm-backed choice field stores — THE ONE
 * CONSTRUCTION, deliberately shared.
 *
 * `choiceAnswerDraft` uses it for every value that saves on selection;
 * `MoneyControl`'s blur uses it for the "some" that deliberately does not (see
 * `pendingConfirmDraft`). Hand-rolling the second copy is how the pair's two
 * halves drift into disagreeing about the kind or the category the group was
 * confirmed under.
 *
 * ⚠️ THE KIND IS READ OFF THE QUESTION ID, NEVER HARDCODED. `build.ts`'s
 * `confirmQuestionIdForOutcome` resolves a field's questionId to whichever
 * confirm question `buildQuestions` is actually waiting on —
 * `confirm_batch:<key>` for a high-confidence proposal, `confirm_group:<key>`
 * otherwise — so the saved `Answer.kind` must match the id it is stored under,
 * the same discipline `QuestionRunner`'s `ConfirmQuestion` follows. Sending
 * the wrong kind under the right id would make the append-only
 * `question_submissions` entry lie about which question it answers.
 *
 * ⚠️ `accepted` IS DECIDED BY `isChoiceNoneValue`, NEVER a hardcoded
 * `"none"`/`"no"` literal (Task 19). Every presentation's decline value is
 * looked up from `CHOICE_FIELD_BY_PRESENTATION` via `card.presentationCategory`
 * — accountancy's is `"personal_tax_return"`, not `"none"`/`"no"` — so a
 * literal comparison here would save `accepted: true` for a customer who just
 * said the fee was entirely personal, claiming 100% of it. See that
 * function's doc (build.ts) for why this must stay a lookup, not a second
 * hand-copied literal.
 */
export function confirmAnswerDraft(
  card: ExpenseCard,
  confirmQuestionId: string,
  rawValue: string,
): Extract<AnswerDraft, { kind: "confirm_batch" | "confirm_group" }> {
  return {
    questionId: confirmQuestionId,
    kind: confirmQuestionId.startsWith("confirm_batch:")
      ? "confirm_batch"
      : "confirm_group",
    accepted:
      card.presentationCategory === "vehicle" && rawValue === "no"
        ? false
        : !isChoiceNoneValue(card.presentationCategory, rawValue),
    category: card.claimCategory,
  };
}

/**
 * The pair `choiceAnswerDraft` returns for a correction TO this presentation's
 * ALL value — see that function's Task 20 branch. Shares the same shape
 * `MoneyControl`'s blur already builds for "Some for work"'s confirm+amount
 * pair, so `ChoiceControl.handleSelect` can hand either one to `onSavePair`
 * without a second construction site.
 */
interface AnswerDraftPair {
  confirm: AnswerDraft;
  amount: AnswerDraft;
}

/**
 * A choice control's raw value → the `AnswerDraft` to save, the confirm+amount
 * PAIR to save (Task 20 — correcting to this presentation's ALL value), or
 * `null` when nothing should be saved.
 *
 * `values` is the card's LIVE draft map, and the ALL branch below reads the
 * money field's current value out of it rather than off `card.fields` — see
 * that branch's ⚠️ for the blur-then-click race the persisted read lost to.
 *
 * `null` covers two genuinely different cases, both safe in the same
 * direction (leave the question outstanding rather than invent a claim):
 * a field with no `questionId` of its own; and "not sure" on any of
 * the confirm-style fields — `priorAnswersForGroup`'s own read-back table
 * (lib/expense-form/build.ts) only ever reconstructs none/some/all from a
 * stored `confirm_group`, so there is no fourth stored state a "not sure"
 * answer could round-trip through.
 *
 */
function choiceAnswerDraft(
  card: ExpenseCard,
  field: CardField,
  rawValue: string,
  values: ReadonlyMap<string, CardAnswerValue>,
): AnswerDraft | AnswerDraftPair | null {
  if (field.questionId === null) return null;
  // No choice list offers an empty value any more (see CHOICE_OPTIONS), so the
  // `""` half is now only Base UI handing back a cleared selection — kept
  // because clearing must stay a no-op, not because a blank option exists.
  if (rawValue === "" || rawValue === "not_sure") return null;

  if (card.presentationCategory === "phone" && rawValue === "all") {
    const shareField = card.fields.find(
      (candidate) => candidate.id === "work_use_percent",
    );
    const fullWork = asWorkUsePercent(100);
    if (!shareField?.questionId || fullWork === null) return null;
    return {
      confirm: confirmAnswerDraft(card, field.questionId, rawValue),
      amount: workUsePercentAnswerDraft(shareField.questionId, fullWork),
    };
  }

  if (field.id === "vehicle_kind") {
    if (rawValue === "none") {
      return {
        questionId: field.questionId,
        kind: "vehicle_roster",
        vehicles: [],
      };
    }
    // A new vehicle gets a correctable generic label until the user supplies
    // its details. The no-van choice above records an empty roster so motor
    // spending cannot be claimed as work vehicle costs by accident.
    const kind = rawValue as "car" | "van";
    return {
      questionId: field.questionId,
      kind: "vehicle_roster",
      vehicles: [{ id: null, label: kind === "van" ? "Van" : "Car", kind }],
    };
  }

  if (field.id === "vehicle_arrangement") {
    const financeType = VEHICLE_ARRANGEMENT_TO_FINANCE_TYPE[rawValue];
    if (!financeType) return null;
    return {
      questionId: field.questionId,
      kind: "vehicle_finance_type",
      vehicleId: keyFromQuestionId(field.questionId),
      financeType,
    };
  }

  // ⚠️ "SOME" SAVES NOTHING BY ITSELF, and this is the fix for the reported
  // reset. A stored `confirm{accepted:true}` with no `group_work_amount` is
  // indistinguishable from ALL (`priorAnswersForGroup`, build.ts), so saving on
  // selection meant the very next `router.refresh()` read the group back as
  // "All for work" and re-hid the amount box the customer was about to type in.
  // The share and the figure are ONE answer to this form; they are posted
  // together by `onSavePair` when the amount arrives (see MoneyControl's blur).
  //
  // ⚠️ CHECKED VIA `isChoiceSomeValue`, NEVER a hardcoded `"some"` literal
  // (Task 19). This used to test the raw literal `"some"`, which reaches
  // tools/materials, clothing and "other" but NOT accountancy — its
  // some-equivalent is `"both"`. A bare literal let `"both"` fall through to
  // `confirmAnswerDraft` below and save `accepted: true` on selection alone,
  // reading back as ALL and claiming the customer's personal-tax-return
  // portion of the fee. The lookup covers every presentation's own label by
  // construction, including a future one, rather than needing a second
  // hand-copied literal per presentation.
  if (isChoiceSomeValue(card.presentationCategory, rawValue)) return null;

  // ⚠️ TASK 20 — CORRECTING TO "ALL" MUST OVERWRITE A STORED PARTIAL AMOUNT,
  // NOT JUST RE-CONFIRM. `group_work_amount` is append-only and latest-wins
  // per question id, so once "Some for work" has posted a partial figure,
  // `priorAnswersForGroup` (build.ts) reads the group back as SOME forever —
  // a bare confirmation here would leave the old partial figure on record and
  // understate the claim by the difference, the reported reset's mirror
  // image. The fix posts the pair — the confirmation AND a NEW
  // `group_work_amount` equal to the whole statement total — through the same
  // `onSavePair` machinery "Some for work" already uses to keep its two
  // halves atomic.
  //
  // ⛔ We do NOT null or delete the earlier partial answer: this table is
  // append-only by design, and inventing a delete path for one field would be
  // a second way to change history. Posting a corrected figure alongside the
  // confirmation is the honest move — the log still shows both answers, in
  // order, which is exactly what an append-only table sold as HMRC-enquiry
  // evidence is for.
  //
  // ⚠️ CHECKED VIA `isChoiceAllValue`, NEVER a hardcoded `"all"` literal — the
  // same reason `isChoiceSomeValue`/`isChoiceNoneValue` exist: a raw literal
  // would silently skip accountancy's `"business_accounts"` and clothing.
  //
  // Skipped when this presentation has no money field at all: accommodation
  // (`overnight_work`'s "yes") never gets a `work_amount_minor`/
  // `business_fee_minor` field on its card (see `CHOICE_FIELD_BY_PRESENTATION`
  // in build.ts — its `amountFieldId` is null), so there is nothing to
  // correct and this falls through to the ordinary confirm-only save below.
  //
  // ⚠️ ONLY WHEN AN AMOUNT IS CURRENTLY HELD FOR THE MONEY FIELD, i.e. only
  // for an actual CORRECTION. A fresh "All for work" (never touched "Some")
  // has nothing to overwrite, and a bare confirmation already claims the whole
  // group correctly (`declaredWorkPence` returns null, which `claimFrom` reads
  // as the full total) — so it still falls through to the ordinary save below,
  // posting no amount at all. This is also what keeps the money box HIDDEN for
  // a fresh ALL selection: `priorAnswersForGroup` reads a correction back as
  // ALL too now, and its money field only stays visible via `CardField.when`'s
  // `equalsIfAnswered` when `answers.has(fieldId)` — true for a correction (an
  // amount is held), false for a fresh selection (none ever was).
  //
  // ⚠️ FIX ROUND 2 — THE DISCRIMINANT IS THE DRAFT MAP, NEVER THE PERSISTED
  // `amountField.answer`. Drafts are re-seeded only when a fresh `form` prop
  // arrives after `router.refresh()` (`ExpenseFormPage`), so between a "Some
  // for work → £50" blur-save and that refresh landing, `amountField.answer`
  // is still null. Clicking "All for work" in one gesture blurs the input
  // (firing the £50 save) and then runs this against the STALE card — on the
  // persisted read that posted a bare confirmation, leaving the £50 on record
  // and claiming £50 of a £200 group. The draft map carries BOTH the seeded
  // persisted answer (`seedDrafts` folds every `field.answer` into it) and an
  // in-session typed figure, and is still empty for a genuinely fresh ALL, so
  // it is strictly better in both directions. Matched on `kind === "money"`
  // rather than mere key presence: a non-money value under a money field's id
  // would be a programming error, and narrowing keeps the read honest.
  //
  // ⚠️ THE INVARIANT THIS BRANCH RELIES ON: `card.presentationCategory` here
  // must never be one that ALSO needs customer apportionment (`vehicle`,
  // `phone`) — `claimFrom` (apply.ts) disables apportionment entirely once a
  // `group_work_amount` answer exists, so posting one here for an apportioned
  // group would silently convert its apportioned claim into a full-total one.
  // Guarded by the `amountField` lookup immediately below: `phone` DOES carry
  // a `CHOICE_FIELD_BY_PRESENTATION` entry now (11 Sep 2026, so a phone card
  // can ask the confirmation that gates it), but its spec is
  // `amountFieldId: null` and its card has no money field, so this branch
  // finds nothing to write and falls through to a confirm-only save. See
  // `canPostGroupWorkAmount`'s own doc (build.ts) before giving `phone` or
  // `vehicle` a money field, and build.test.ts's invariant test, which fails
  // the moment that changes.
  if (isChoiceAllValue(card.presentationCategory, rawValue)) {
    const amountField = card.fields.find((f) => f.control === "money");
    if (
      amountField &&
      amountField.questionId !== null &&
      values.get(amountField.id)?.kind === "money"
    ) {
      return {
        confirm: confirmAnswerDraft(card, field.questionId, rawValue),
        amount: {
          questionId: amountField.questionId,
          kind: "group_work_amount",
          merchantKey: keyFromQuestionId(amountField.questionId),
          workPence: card.statementTotalPence,
        },
      };
    }
  }

  // The uniform mapping for every confirm-backed choice field (business_use,
  // qualifying_clothing, service, overnight_work): this presentation's OWN
  // none-equivalent declines the group (`isChoiceNoneValue` inside
  // `confirmAnswerDraft`), everything else (including accountancy's
  // category-only options, which have no decline state at all) accepts it.
  // Constructed by `confirmAnswerDraft`, which the pair path shares — see its
  // doc for why the kind comes off the question id.
  return confirmAnswerDraft(card, field.questionId, rawValue);
}

/** A work-use draft for the field's own questionId — apportionment or per-vehicle. */
function workUsePercentAnswerDraft(
  questionId: string,
  percent: WorkUsePercent,
): AnswerDraft {
  if (questionId.startsWith("vehicle_private_use:")) {
    return {
      questionId,
      kind: "vehicle_work_use",
      vehicleId: keyFromQuestionId(questionId),
      workUsePercent: percent,
    };
  }
  return {
    questionId,
    kind: "apportionment_work_use",
    merchantKey: keyFromQuestionId(questionId),
    workUsePercent: percent,
  };
}

/** What a group-scoped suggestion says, for the "you previously said…" banner. */
function describeSuggestion(field: CardField, value: CardAnswerValue): string {
  switch (value.kind) {
    case "choice":
      return (
        field.options?.find((o) => o.value === value.value)?.label ??
        value.value
      );
    case "money":
      return formatPence(value.pence);
    case "work_use_percent":
      return `${value.percent}% for work`;
    default:
      return "an earlier answer";
  }
}

/**
 * ⚠️ RADIO, NOT SELECT — and the reason the rest of this file hand-rolls a
 * native `<select>` does not apply. `RadioGroup` is built on Base UI
 * **Radio**; only Base UI's **Select** positions through Floating UI, which
 * needs the layout measurements jsdom does not provide. A radio group also
 * cannot be dismissed, so there is no dismiss path that can lose a half-made
 * choice.
 *
 * ⚠️ This is NOT what fixed "Some work" resetting to "All work". That
 * was the server read-back (spec §1.1): the fix is `choiceAnswerDraft`
 * declining to save a bare "some", `pendingConfirmDraft` carrying it to the
 * money box instead, and `ExpenseFormPage`'s reseed MERGING rather than
 * replacing the draft map. A control swap alone would have left it.
 *
 * Nor is `onSavePair` here what fixes Task 20's mirror-image bug — that is
 * `choiceAnswerDraft` deciding to post a corrected `group_work_amount`
 * alongside the confirmation. This control only routes whichever shape it
 * gets to the right callback.
 */
function ChoiceControl({
  id,
  card,
  field,
  value,
  values,
  onChange,
  onChangeWorkShare,
  onSave,
  onSavePair,
  onSelectSomeWork,
  disabled = false,
}: {
  id: string;
  card: ExpenseCard;
  field: CardField;
  value: CardAnswerValue | null;
  /**
   * The whole card's draft map, not just this field's value — the ALL-
   * correction branch of `choiceAnswerDraft` has to read the MONEY field's
   * current draft, which is a different key from this control's own.
   */
  values: ReadonlyMap<string, CardAnswerValue>;
  onChange: (value: CardAnswerValue | null) => void;
  onChangeWorkShare?: (value: CardAnswerValue | null) => void;
  onSave: (draft: AnswerDraft) => void;
  onSavePair: (confirm: AnswerDraft, amount: AnswerDraft) => void;
  onSelectSomeWork?: (rawValue: string) => void;
  disabled?: boolean;
}) {
  const current = value?.kind === "choice" ? value.value : "";
  const options = (field.options ?? []).filter(
    (option) =>
      option.label !== "Some work" ||
      !hasSingleMerchantTransaction(card, field),
  );
  // Generic all/some/none choices now use Rich's three short labels and fit
  // on a wrapping row. Longer category-specific lists of 4+ stay vertical;
  // no list has a blank placeholder (see CHOICE_OPTIONS).
  const asVerticalList = options.length >= 4;

  function handleSelect(raw: string | null) {
    if (disabled) return;
    const next = raw ?? "";
    onChange(next === "" ? null : { kind: "choice", value: next });
    if (
      onSelectSomeWork &&
      isChoiceSomeValue(card.presentationCategory, next)
    ) {
      onSelectSomeWork(next);
      return;
    }
    if (card.presentationCategory === "phone" && next === "some")
      onChangeWorkShare?.(null);
    const draft = choiceAnswerDraft(card, field, next, values);
    if (draft === null) return;
    // A correction to "All for work" (Task 20) returns the confirm+amount
    // PAIR — see `choiceAnswerDraft`'s own doc for why a bare confirmation
    // would leave a stale partial figure on record.
    if ("confirm" in draft) {
      onSavePair(draft.confirm, draft.amount);
      return;
    }
    onSave(draft);
  }

  const renderOption = (option: ChoiceOption) => {
    const optionId = `${id}-${option.value}`;
    return (
      <Field
        key={option.value}
        orientation="horizontal"
        data-disabled={disabled || undefined}
        className="w-auto"
      >
        <RadioGroupItem
          id={optionId}
          value={option.value}
          aria-label={option.label}
          disabled={disabled}
        />
        <FieldLabel
          htmlFor={optionId}
          className={disabled ? "font-normal" : "leading-none"}
        >
          {option.label}
        </FieldLabel>
      </Field>
    );
  };

  // A `<div role="radiogroup">` isn't a labelable element the way a
  // `<select>` was, so `FieldRow`'s `<label htmlFor>` can't reach it —
  // `aria-label` carries the accessible name instead (same reasoning as
  // `ChoiceRow` on the paper-post form).
  if (asVerticalList) {
    return (
      <RadioGroup
        id={id}
        aria-label={field.label}
        // Base UI's "nothing chosen yet" contract: `null`, never a default —
        // a preselected option would state something the customer never said.
        value={current === "" ? null : current}
        onValueChange={handleSelect}
      >
        {options.map(renderOption)}
      </RadioGroup>
    );
  }

  return (
    <RadioGroup
      id={id}
      aria-label={field.label}
      value={current === "" ? null : current}
      onValueChange={handleSelect}
      className="flex flex-wrap items-center gap-x-4 gap-y-2"
    >
      {options.map(renderOption)}
    </RadioGroup>
  );
}

/**
 * Excluded merchants default to "Not for the business" and remain editable.
 * The category list is shared with QuestionRunner and the transaction ledger.
 */
/**
 * The `Answer` kind a `category` control's field saves under — read off the
 * field's OWN `questionId` prefix, exactly like `confirmAnswerDraft` reads the
 * confirm kind off its id, never hardcoded. A stored row must not lie about
 * which question it answers: `personal_category`, `deny_list_category` and
 * `place_unknown_category` (fields.ts) are the only fields this control ever
 * renders for, and each carries a `questionId` of the matching shape.
 */
export function categoryAnswerDraft(
  fieldQuestionId: string,
  category: ExpenseCategoryId | null,
): AnswerDraft {
  const kind = fieldQuestionId.slice(0, fieldQuestionId.indexOf(":"));
  switch (kind) {
    case "personal_spend":
      return { questionId: fieldQuestionId, kind: "personal_spend", category };
    case "deny_list_correction":
      return {
        questionId: fieldQuestionId,
        kind: "deny_list_correction",
        category,
      };
    case "place_unknown":
      return { questionId: fieldQuestionId, kind: "place_unknown", category };
    default:
      // Unreachable for any field `fieldsFor` actually builds — see the doc
      // above. Throwing rather than silently coercing to one of the three
      // means a future fourth `category` field is caught here, not by a wrong
      // entry landing in `question_submissions`.
      throw new Error(
        `unexpected category-control questionId: ${fieldQuestionId}`,
      );
  }
}

function CategoryControl({
  id,
  field,
  value,
  onChange,
  onSave,
}: {
  id: string;
  field: CardField;
  value: CardAnswerValue | null;
  onChange: (value: CardAnswerValue | null) => void;
  onSave: (draft: AnswerDraft) => void;
}) {
  // Missing exclusion answers display the same safe default that Questions
  // saves automatically; a customer's correction always takes precedence.
  const current =
    value?.kind === "category"
      ? (value.category ?? NOT_BUSINESS)
      : NOT_BUSINESS;

  return (
    <Select
      value={current || null}
      items={categorySelectItems("Not for the business")}
      onValueChange={(raw) => {
        // Nothing chosen: clear the local draft, save nothing.
        if (raw === null) {
          onChange(null);
          return;
        }
        const category =
          raw === NOT_BUSINESS ? null : (raw as ExpenseCategoryId);
        onChange({ kind: "category", category });
        // Every field this control renders for carries a real questionId
        // (fields.ts never gives a `category` control a null one) — the guard
        // is type narrowing, not a runtime possibility.
        if (field.questionId === null) return;
        onSave(categoryAnswerDraft(field.questionId, category));
      }}
    >
      <SelectTrigger id={id} aria-label={field.label} className="w-full">
        <SelectValue placeholder="Choose one" />
      </SelectTrigger>
      <SelectContent>
        <CategoryOptions notBusinessLabel="Not for the business" />
      </SelectContent>
    </Select>
  );
}

function CashWithdrawalControl({
  id,
  field,
  value,
  onChange,
  onSave,
}: {
  id: string;
  field: CardField;
  value: CardAnswerValue | null;
  onChange: (value: CardAnswerValue | null) => void;
  onSave: (draft: AnswerDraft) => void;
}) {
  const saved = value?.kind === "cash_withdrawal" ? value : null;
  const savedCategory = saved ? (saved.category ?? NOT_BUSINESS) : NOT_BUSINESS;
  const savedAmount = saved?.category
    ? (saved.spentPence / 100).toFixed(2)
    : "";
  const [category, setCategory] = useState<
    ExpenseCategoryId | typeof NOT_BUSINESS | ""
  >(savedCategory);
  const [amount, setAmount] = useState(savedAmount);
  useEffect(() => {
    setCategory(savedCategory);
    setAmount(savedAmount);
  }, [savedCategory, savedAmount]);

  const forWork = category !== "" && category !== NOT_BUSINESS;
  const spentPence = amount.trim() === "" ? null : parseAmountToPence(amount);
  const valid =
    category === NOT_BUSINESS ||
    (forWork && spentPence !== null && spentPence >= 0);

  function save() {
    if (field.questionId === null) return;
    const answer =
      category === NOT_BUSINESS
        ? { kind: "cash_withdrawal" as const, category: null, spentPence: 0 }
        : category !== "" && spentPence !== null && spentPence >= 0
          ? { kind: "cash_withdrawal" as const, category, spentPence }
          : null;
    if (answer === null) return;
    onChange(answer);
    onSave({ questionId: field.questionId, ...answer });
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <Select
        value={category || null}
        items={categorySelectItems("Not for the business")}
        onValueChange={(raw) =>
          setCategory(
            (raw ?? "") as ExpenseCategoryId | typeof NOT_BUSINESS | "",
          )
        }
      >
        <SelectTrigger id={id} aria-label={field.label} className="w-full">
          <SelectValue placeholder="Choose one" />
        </SelectTrigger>
        <SelectContent>
          <CategoryOptions notBusinessLabel="Not for the business" />
        </SelectContent>
      </Select>
      {forWork ? (
        <CurrencyInput
          aria-label="Business amount of this cash withdrawal"
          inputMode="decimal"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          placeholder="0.00"
        />
      ) : null}
      <Button
        type="button"
        size="sm"
        className="self-start"
        disabled={!valid}
        onClick={save}
      >
        Save cash withdrawal
      </Button>
    </div>
  );
}

function MoneyControl({
  id,
  field,
  value,
  percentageOnly,
  selectedTotalPence,
  selectedPaymentAmountsPence,
  pendingConfirm,
  onChange,
  onSave,
  onSavePair,
}: {
  id: string;
  field: CardField;
  value: CardAnswerValue | null;
  percentageOnly?: boolean;
  selectedTotalPence?: number;
  selectedPaymentAmountsPence?: readonly number[];
  /**
   * The card's unsaved "Some for work" confirmation, or null when the share
   * needs no companion save (`pendingConfirmDraft`).
   */
  pendingConfirm: AnswerDraft | null;
  onChange: (value: CardAnswerValue | null) => void;
  onSave: (draft: AnswerDraft) => void;
  onSavePair: (confirm: AnswerDraft, amount: AnswerDraft) => void;
}) {
  // Local text, decoupled from the parsed value, so a mid-typing state like
  // "12." doesn't get clobbered by round-tripping through a number.
  const total = field.linkedShareTotalPence;
  const selectedTotal = selectedTotalPence ?? total;
  const selectedDiffers = total !== undefined && selectedTotal !== total;
  const selectedAmountsKey = selectedPaymentAmountsPence?.join(",") ?? "";
  const displayPence = (storedPence: number): number => {
    if (!selectedDiffers || total === undefined || selectedTotal === undefined)
      return storedPence;
    const share = workUseFromPence(storedPence, total);
    return share === null
      ? storedPence
      : linkedAmountForShare(selectedTotal, share, selectedPaymentAmountsPence);
  };
  const [text, setText] = useState(() =>
    value?.kind === "money"
      ? selectedDiffers
        ? amountTextFromPence(displayPence(value.pence))
        : String(value.pence / 100)
      : "",
  );
  // The linked share box (`linkedShareTotalPence`), which on THIS control is
  // the derived one: pence is what gets stored, so the share is only ever a
  // second way to reach it. Held as its own text so a half-typed "12." here
  // survives too, and seeded from whatever amount is already on record.
  const [shareText, setShareText] = useState(() =>
    value?.kind === "money" && total !== undefined
      ? shareTextFromPence(value.pence, total)
      : "",
  );
  // ⚠️ ONE SLOT PER BOX, NEVER ONE BETWEEN THEM. Both inputs used to write a
  // single `invalid`, so flagging the amount and then mistyping the share
  // OVERWROTE the amount's fault: its `aria-invalid` cleared while it still
  // held the rejected figure, and the only message left was the share's. See
  // `LinkedShareError` for why an unusable entry is not treated as a cleared
  // one, and `LinkedBoxProblem` for why the two amount faults differ.
  const [amountProblem, setAmountProblem] = useState<AmountProblem | null>(
    null,
  );
  const [shareProblem, setShareProblem] = useState<ShareProblem | null>(null);
  useLinkedInputValidation(
    id,
    amountProblem,
    shareProblem,
    selectedTotal ?? field.maxMinor ?? 0,
  );
  // Narrowed once so the handlers below can close over a non-null total rather
  // than re-proving it inside every callback.
  const linkedTotal = total !== undefined && total > 0 ? total : null;
  const selectedLinkedTotal =
    selectedTotal !== undefined && selectedTotal > 0 ? selectedTotal : null;
  const parsedPence = text.trim() === "" ? null : parseAmountToPence(text);
  // The ceiling this box is judged against, whichever path it is on: the
  // linked group total, or `maxMinor` alone on the unlinked accountancy box.
  const overBound = (pence: number) =>
    linkedTotal !== null
      ? pence > (selectedTotal ?? linkedTotal)
      : field.maxMinor !== undefined && pence > field.maxMinor;

  // ⚠️ THE DERIVED BOX FOLLOWS THE TOTAL. Both texts are seeded once, so a
  // card left open while another statement lands kept showing a share worked
  // out against the OLD total. Adjusting state during render (React's
  // documented "props changed" idiom) rather than keying `FieldRow` on the
  // total, because a remount would destroy in-progress typing on every
  // `router.refresh()`. A changed payment selection also re-derives the
  // displayed amount from the stored merchant share. Other refreshes leave
  // an in-progress amount edit alone.
  const [totalsSeen, setTotalsSeen] = useState({
    total,
    selectedTotal,
    selectedAmountsKey,
  });
  if (
    total !== totalsSeen.total ||
    selectedTotal !== totalsSeen.selectedTotal ||
    selectedAmountsKey !== totalsSeen.selectedAmountsKey
  ) {
    setTotalsSeen({ total, selectedTotal, selectedAmountsKey });
    if (total !== totalsSeen.total && linkedTotal !== null) {
      const storedPence =
        selectedDiffers && value?.kind === "money" ? value.pence : parsedPence;
      const share =
        storedPence === null
          ? ""
          : shareTextFromPence(storedPence, linkedTotal);
      // An amount still above the NEW total has no share to express it as, and
      // `shareTextFromPence` says so with "". Blanking the box on that would
      // withdraw an entry over a refresh the subbie did not ask for, which is
      // the one thing an unusable figure must never do.
      if (share !== "") setShareText(share);
    }
    const previouslyExcluded =
      totalsSeen.total !== undefined &&
      totalsSeen.selectedTotal !== totalsSeen.total;
    if (
      value?.kind === "money" &&
      (selectedAmountsKey !== totalsSeen.selectedAmountsKey ||
        ((selectedDiffers || previouslyExcluded) &&
          selectedTotal !== totalsSeen.selectedTotal))
    ) {
      setText(amountTextFromPence(displayPence(value.pence)));
      setAmountProblem(null);
    }
    // A figure rejected against the old total can be perfectly good against
    // the new one, so the fault must not outlive the bound that produced it.
    if (
      amountProblem === "amount_over_total" &&
      parsedPence !== null &&
      !overBound(parsedPence)
    ) {
      setAmountProblem(null);
    }
  }
  // Bounded above by the group total, mirroring the server's own check
  // (answerScope in app/api/dashboard/answers/route.ts) — a work part cannot
  // exceed what was actually spent.
  const valid =
    parsedPence !== null &&
    parsedPence >= 0 &&
    (field.maxMinor === undefined || parsedPence <= field.maxMinor) &&
    (selectedTotal === undefined || parsedPence <= selectedTotal);

  // Both boxes save one merchant-level amount. When payments are excluded,
  // convert the selected-payment amount back to the original merchant base.
  const commit = () => {
    // ⚠️ AN UNRESOLVED BOX BLOCKS THE SAVE, and the alternative is worse than
    // it looks. Leaving an out-of-range entry alone (rather than blanking its
    // sibling) means the sibling still holds the last good figure, so
    // committing here would store THAT while the box the subbie is looking at
    // shows the number they actually typed. On a tax figure, refusing and
    // leaving the message up is the safer half of the trade: they fix the
    // entry, blur again, and it saves.
    if (amountProblem !== null || shareProblem !== null) return;
    if (!valid || field.questionId === null || parsedPence === null) return;
    const selectedShare =
      selectedDiffers && selectedLinkedTotal !== null
        ? workUseFromPence(parsedPence, selectedLinkedTotal)
        : null;
    // When bills are excluded, the displayed amount is derived. The draft
    // still holds the original-group figure, including a share that rounds
    // to £0.00 across a tiny or empty selection.
    const storedPence =
      selectedDiffers && value?.kind === "money"
        ? value.pence
        : selectedShare !== null && linkedTotal !== null
          ? applyWorkUse(linkedTotal, selectedShare)
          : parsedPence;
    const amount: AnswerDraft = {
      questionId: field.questionId,
      kind: "group_work_amount",
      merchantKey: keyFromQuestionId(field.questionId),
      workPence: storedPence,
    };
    // THE MOMENT THE PAIR BECOMES STORABLE. The share ("Some for work")
    // saved nothing on selection, because stored alone it reads back as
    // ALL — so this blur is the first point at which either half can go in,
    // and both go in ONE request. Without a pending confirmation (the
    // accountancy fee box, gated on "both", or an amount re-edited after
    // the share is already stored) nothing has changed: one answer, one
    // POST.
    if (pendingConfirm !== null) {
      onSavePair(pendingConfirm, amount);
      return;
    }
    onSave(amount);
  };

  // Each box points at ITS OWN message, so a screen reader tabbing back to the
  // amount reads the amount's fault rather than whichever was written last.
  // `aria-invalid` alone says something is wrong without saying what.
  const amountErrorId = `${id}-amount-error`;
  const shareErrorId = `${id}-share-error`;

  const amountInput = (
    <CurrencyInput
      id={id}
      inputMode="decimal"
      placeholder="0.00"
      value={text}
      disabled={linkedTotal !== null && selectedLinkedTotal === null}
      aria-invalid={amountProblem !== null ? true : undefined}
      aria-describedby={amountProblem !== null ? amountErrorId : undefined}
      onChange={(e) => {
        const next = e.target.value;
        setText(next);
        const pence = next.trim() === "" ? null : parseAmountToPence(next);
        // ⚠️ THE UNLINKED PATH: the accountancy fee box, which has no sibling.
        // It used to set no problem at all, so an entry above `maxMinor`
        // updated the draft and then `commit` returned silently on `!valid` —
        // the box looked filled in and accepted while nothing was saved. It
        // still cannot STORE a wrong figure; what was missing was saying so.
        if (linkedTotal === null) {
          if (next.trim() === "") {
            setAmountProblem(null);
            onChange(null);
            return;
          }
          // Unusable withdraws nothing here either, so the last good draft
          // stands rather than being silently blanked mid-correction.
          if (pence === null || pence < 0) {
            setAmountProblem("amount_unreadable");
            return;
          }
          if (overBound(pence)) {
            setAmountProblem("amount_over_total");
            return;
          }
          setAmountProblem(null);
          onChange({ kind: "money", pence });
          return;
        }
        if (next.trim() === "") {
          // Withdrawn, so the share goes with it — and with the share goes any
          // fault it was holding, which is now about a box that reads empty.
          setShareText("");
          setAmountProblem(null);
          setShareProblem(null);
          onChange(null);
          return;
        }
        // Unusable withdraws nothing: the share box and the draft both stand,
        // and the message says why this figure was not taken. Which message
        // depends on WHICH fault, so the two are kept apart here rather than
        // collapsed into one "could not use that". The SHARE's fault is left
        // alone, because this entry has not rewritten that box.
        if (pence === null) {
          setAmountProblem("amount_unreadable");
          return;
        }
        const share =
          selectedLinkedTotal === null
            ? null
            : workUseFromPence(pence, selectedLinkedTotal);
        if (share === null) {
          setAmountProblem("amount_over_total");
          return;
        }
        // Usable, so the share box is REWRITTEN from it — which is why this
        // clears the share's fault too: that fault was about a figure the box
        // no longer holds.
        setAmountProblem(null);
        setShareProblem(null);
        setShareText(String(share));
        onChange({
          kind: "money",
          pence: selectedDiffers ? applyWorkUse(linkedTotal, share) : pence,
        });
      }}
      onBlur={commit}
    />
  );

  // A group total of zero has no share to express an amount as, so the second
  // box is withheld rather than rendered as a permanently dead 0%. The fee can
  // still be out of range on this path, so the message comes with it — that
  // silence was the whole fault.
  if (linkedTotal === null) {
    return (
      <div className="space-y-1">
        {amountInput}
        <LinkedShareError
          id={amountErrorId}
          problem={amountProblem}
          total={field.maxMinor ?? 0}
        />
      </div>
    );
  }

  const shareInput = (
    <Input
      id={percentageOnly ? id : `${id}-share`}
      aria-label={LINKED_SHARE_LABEL}
      type="number"
      inputMode="decimal"
      min={0}
      max={100}
      value={shareText}
      aria-invalid={shareProblem !== null ? true : undefined}
      aria-describedby={shareProblem !== null ? shareErrorId : undefined}
      onChange={(e) => {
        const next = e.target.value;
        setShareText(next);
        if (next.trim() === "") {
          // Withdrawn, so the amount goes with it, and both faults go
          // with the figures that caused them.
          setText("");
          setAmountProblem(null);
          setShareProblem(null);
          onChange(null);
          return;
        }
        const share = asWorkUsePercent(Number(next));
        if (share === null) {
          // Out of range rewrites nothing, so the AMOUNT's fault stands:
          // that box still holds whatever it was flagged for.
          setShareProblem("share_out_of_range");
          return;
        }
        // Usable, so the amount box is rewritten from it and its fault
        // clears with the figure it was about.
        setShareProblem(null);
        setAmountProblem(null);
        // The share is not stored; it is turned into the amount that IS.
        const pence = applyWorkUse(linkedTotal, share);
        setText(
          amountTextFromPence(
            linkedAmountForShare(
              selectedTotal ?? linkedTotal,
              share,
              selectedPaymentAmountsPence,
            ),
          ),
        );
        onChange({ kind: "money", pence });
      }}
      onBlur={commit}
    />
  );
  const shareProblemMessage = (
    <LinkedShareError
      id={shareErrorId}
      problem={shareProblem}
      total={selectedTotal ?? linkedTotal}
    />
  );
  if (percentageOnly) {
    const share =
      shareText.trim() === "" ? null : asWorkUsePercent(Number(shareText));
    const selectedPence = selectedTotal ?? linkedTotal;
    const isAccountancyFee = field.id === "business_fee_minor";
    // A stored fee such as £200 of £600 reads back as 33.33%. Reapplying that
    // rounded display percentage gives £199.98, although the saved claim is
    // still £200. Keep the saved pennies in the summary until the share edits.
    const countedPence =
      isAccountancyFee &&
      value?.kind === "money" &&
      selectedPence === linkedTotal &&
      share === workUseFromPence(value.pence, linkedTotal)
        ? value.pence
        : share === null
          ? null
          : linkedAmountForShare(
              selectedPence,
              share,
              selectedPaymentAmountsPence,
            );
    return (
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1">
            <div className="w-20">{shareInput}</div>
            <span className="text-sm text-muted-foreground">%</span>
          </div>
        </div>
        {share !== null && (
          <p aria-live="polite" className="text-sm text-muted-foreground">
            {share}%{" "}
            {isAccountancyFee ? "of this fee" : "of every ticked payment"}{" "}
            counts: {formatPence(countedPence ?? 0)} of{" "}
            {formatPence(linkedTotal)} found.
          </p>
        )}
        {shareProblemMessage}
      </div>
    );
  }

  return (
    <div className="space-y-1">
      <LinkedShareRow primary={amountInput} secondary={shareInput} />
      <LinkedShareError
        id={amountErrorId}
        problem={amountProblem}
        total={selectedTotal ?? linkedTotal}
      />
      {shareProblemMessage}
    </div>
  );
}

/** "£ [ ] or [ ] %" — the two ways into one answer, on one row. */
function LinkedShareRow({
  primary,
  secondary,
}: {
  primary: ReactNode;
  secondary: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="min-w-32 flex-1">{primary}</div>
      <span className="text-sm text-muted-foreground">or</span>
      <div className="flex items-center gap-1">
        <div className="max-w-24">{secondary}</div>
        <span className="text-sm text-muted-foreground">%</span>
      </div>
    </div>
  );
}

/**
 * The label the linked box carries for assistive tech and for
 * `getByLabelText`. One constant for both controls: the box means the same
 * thing on each, and the field's own `FieldLabel` already says which cost is
 * being asked about.
 */
const LINKED_SHARE_LABEL = "Percentage of these payments that was for work";
const LINKED_AMOUNT_LABEL = "Amount of these payments that was for work";

/**
 * Why a linked box is currently holding something we cannot use.
 *
 * ⚠️ THE TWO AMOUNT FAULTS ARE SEPARATE MEMBERS ON PURPOSE. Both reach the
 * same rejection (`parseAmountToPence` returning null, and a parsed figure
 * above the group total, are indistinguishable once you only keep "unusable"),
 * but they need opposite sentences: one points at a statement we have not been
 * sent, the other at a typo. Folding them back together tells a subbie who
 * mistyped a decimal point that their spending may be missing from our
 * records, which is untrue and sends them looking for a document.
 */
type AmountProblem = "amount_over_total" | "amount_unreadable";
type ShareProblem = "share_out_of_range";
type LinkedBoxProblem = AmountProblem | ShareProblem;

/**
 * The message for whichever linked box currently holds a figure we cannot use.
 *
 * ⚠️ THE DISTINCTION THIS EXISTS TO DRAW: clearing a box WITHDRAWS the entry,
 * so its sibling should clear too, while typing a figure out of range withdraws
 * nothing. Both controls used to treat the two alike, so a single keystroke
 * past the limit blanked BOTH boxes (and the "% private" remainder) with no
 * explanation, and kept doing it on every further character. Nothing was ever
 * saved, so the damage was purely that the screen emptied itself and said
 * nothing about why.
 *
 * It is reachable on an ordinary entry, not a silly one: the total we found is
 * only as complete as the statements a subbie has sent us, so a remembered
 * £500 phone bill against our £456 is a plausible thing to type. That is also
 * why the copy does not call their figure wrong (copy.test.ts pins that) and
 * points at the missing statement instead.
 */
function LinkedShareError({
  id,
  problem,
  total,
}: {
  /** Wired to the owning box's `aria-describedby`, so the message is reachable. */
  id: string;
  problem: LinkedBoxProblem | null;
  total: number;
}) {
  if (problem === null) return null;
  return (
    <FieldError id={id}>
      {problem === "amount_over_total"
        ? FORM_COPY.workAmountOutOfRange.replace("{max}", formatPence(total))
        : problem === "amount_unreadable"
          ? FORM_COPY.workAmountUnreadable
          : FORM_COPY.workShareOutOfRange}
    </FieldError>
  );
}

function useLinkedInputValidation(
  id: string,
  amountProblem: AmountProblem | null,
  shareProblem: ShareProblem | null,
  total: number,
) {
  useFormValidation(() =>
    [amountProblem, shareProblem].flatMap((problem) =>
      problem
        ? [
            {
              target: `validation-${id}`,
              message:
                problem === "amount_over_total"
                  ? FORM_COPY.workAmountOutOfRange.replace(
                      "{max}",
                      formatPence(total),
                    )
                  : problem === "amount_unreadable"
                    ? FORM_COPY.workAmountUnreadable
                    : FORM_COPY.workShareOutOfRange,
            },
          ]
        : [],
    ),
  );
}

/** A derived amount, as input text. Two decimals, because it is money. */
function amountTextFromPence(pence: number): string {
  return (pence / 100).toFixed(2);
}

/** Match the claim path's rounding once per included payment. */
function linkedAmountForShare(
  totalPence: number,
  share: WorkUsePercent,
  paymentAmountsPence?: readonly number[],
): number {
  return paymentAmountsPence
    ? paymentAmountsPence.reduce(
        (sum, amountPence) => sum + applyWorkUse(amountPence, share),
        0,
      )
    : applyWorkUse(totalPence, share);
}

/** A derived share, as input text. Empty when no share is defined. */
function shareTextFromPence(pence: number, total: number): string {
  const share = workUseFromPence(pence, total);
  return share === null ? "" : String(share);
}

/** The one field this control is built for — the work-use share, "20% private" and all. */
function WorkUsePercentControl({
  id,
  field,
  value,
  percentageOnly,
  defaultPercent,
  showCountedSummary = true,
  selectedTotalPence,
  selectedPaymentAmountsPence,
  pendingConfirm,
  onChange,
  onSave,
  onSavePair,
}: {
  id: string;
  field: CardField;
  value: CardAnswerValue | null;
  percentageOnly?: boolean;
  defaultPercent?: number;
  showCountedSummary?: boolean;
  selectedTotalPence?: number;
  selectedPaymentAmountsPence?: readonly number[];
  pendingConfirm: AnswerDraft | null;
  onChange: (value: CardAnswerValue | null) => void;
  onSave: (draft: AnswerDraft) => void;
  onSavePair: (confirm: AnswerDraft, share: AnswerDraft) => void;
}) {
  // Seed an editable starting point only when no saved or draft share exists.
  const initialPercent =
    value?.kind === "work_use_percent"
      ? value.percent
      : defaultPercent === undefined
        ? null
        : asWorkUsePercent(defaultPercent);
  const [text, setText] = useState(() =>
    initialPercent === null ? "" : String(initialPercent),
  );
  // The linked amount box. Here it is the DERIVED one: this card's claim is a
  // share of a total that grows as more statements land, so the share is what
  // gets stored and the amount is only a second way to reach it.
  const total = selectedTotalPence ?? field.linkedShareTotalPence;
  const [amountText, setAmountText] = useState(() =>
    initialPercent !== null && total !== undefined
      ? amountTextFromPence(
          linkedAmountForShare(
            total,
            initialPercent,
            selectedPaymentAmountsPence,
          ),
        )
      : "",
  );
  // One slot per box, never one between them — see `MoneyControl`'s own note
  // and `LinkedShareError`.
  const [amountProblem, setAmountProblem] = useState<AmountProblem | null>(
    null,
  );
  const [shareProblem, setShareProblem] = useState<ShareProblem | null>(null);
  const linkedTotal = total !== undefined && total > 0 ? total : null;
  const percent = text.trim() === "" ? null : asWorkUsePercent(Number(text));
  useLinkedInputValidation(id, amountProblem, shareProblem, total ?? 0);
  const amountErrorId = `${id}-amount-error`;
  const shareErrorId = `${id}-share-error`;

  // ⚠️ THE DERIVED BOX FOLLOWS THE TOTAL, and on THIS card it is the money
  // one — the harmful direction. The stored answer is the SHARE, so a card
  // left open while another statement lands showed an amount that is no longer
  // what the answer claims. Re-derived from the share currently ON SCREEN, so
  // the two boxes always agree, and only the derived box is written: whatever
  // the subbie is part-way through typing in the percentage survives.
  // See `MoneyControl` for why this is not a remount key.
  const selectedAmountsKey = selectedPaymentAmountsPence?.join(",") ?? "";
  const [basisSeen, setBasisSeen] = useState({ total, selectedAmountsKey });
  if (
    total !== basisSeen.total ||
    selectedAmountsKey !== basisSeen.selectedAmountsKey
  ) {
    setBasisSeen({ total, selectedAmountsKey });
    if (linkedTotal !== null && percent !== null) {
      setAmountText(
        amountTextFromPence(
          linkedAmountForShare(
            linkedTotal,
            percent,
            selectedPaymentAmountsPence,
          ),
        ),
      );
      // The amount box was just rewritten with a figure derived from a share
      // in range, so any fault it held is about a figure it no longer shows.
      setAmountProblem(null);
    } else if (
      total === 0 &&
      (field.linkedShareTotalPence ?? 0) > 0 &&
      percent !== null
    ) {
      setAmountText("0.00");
      setAmountProblem(null);
    }
  }
  // A vehicle card with no named vehicle yet has a null questionId here (the
  // field is display-only until the subbie names it — fields.ts's own rule).
  const disabled = field.questionId === null;

  // Shared by both boxes. The SNAP is the point: the amount box is re-derived
  // from the share that is about to be stored, so what the subbie is left
  // looking at is the figure this answer actually claims. Typing £2,000 of a
  // £7,860 group stores 25.45% and settles at £2,000.37 — showing the £2,000
  // they typed would be showing a figure no part of the return will ever use.
  const commit = () => {
    // Same rule as `MoneyControl`'s own commit: an unresolved box blocks the
    // save, so an out-of-range amount cannot quietly store the percentage that
    // preceded it (nor snap the box back to it, hiding that it was rejected).
    if (amountProblem !== null || shareProblem !== null) return;
    if (disabled || percent === null || field.questionId === null) return;
    if (linkedTotal !== null) {
      setAmountText(
        amountTextFromPence(
          linkedAmountForShare(
            linkedTotal,
            percent,
            selectedPaymentAmountsPence,
          ),
        ),
      );
    }
    const share = workUsePercentAnswerDraft(field.questionId, percent);
    if (
      (pendingConfirm?.kind === "confirm_batch" ||
        pendingConfirm?.kind === "confirm_group") &&
      !pendingConfirm.accepted
    ) {
      onSave(pendingConfirm);
    } else if (pendingConfirm !== null) onSavePair(pendingConfirm, share);
    else onSave(share);
  };

  const percentInput = (
    <Input
      id={id}
      type="number"
      inputMode="decimal"
      min={0}
      max={100}
      disabled={disabled}
      value={text}
      aria-invalid={shareProblem !== null ? true : undefined}
      aria-describedby={shareProblem !== null ? shareErrorId : undefined}
      onChange={(e) => {
        const next = e.target.value;
        setText(next);
        if (next.trim() === "") {
          // Withdrawn, so the amount goes with it, and both faults go with the
          // figures that caused them.
          if (linkedTotal !== null) setAmountText("");
          setShareProblem(null);
          setAmountProblem(null);
          onChange(null);
          return;
        }
        const parsed = asWorkUsePercent(Number(next));
        if (parsed === null) {
          // Out of 0..100, which withdraws nothing and rewrites nothing: the
          // amount box, the draft AND the amount's own fault all stand.
          setShareProblem("share_out_of_range");
          return;
        }
        // Usable, so the amount box is rewritten from it and its fault clears
        // with the figure it was about.
        setShareProblem(null);
        setAmountProblem(null);
        if (linkedTotal !== null) {
          setAmountText(
            amountTextFromPence(
              linkedAmountForShare(
                linkedTotal,
                parsed,
                selectedPaymentAmountsPence,
              ),
            ),
          );
        }
        onChange({ kind: "work_use_percent", percent: parsed });
      }}
      onBlur={commit}
      className="max-w-24"
    />
  );

  // Display-only remainder — the value POSTED is the work share; the server
  // converts (percent.ts).
  const privateRemainder =
    percent !== null ? (
      <span className="text-sm text-muted-foreground">
        {100 - percent}% private
      </span>
    ) : null;

  if (percentageOnly) {
    return (
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1">
            <div className="w-20">{percentInput}</div>
            <span className="text-sm text-muted-foreground">%</span>
          </div>
        </div>
        {showCountedSummary && percent !== null && total !== undefined && (
          <p aria-live="polite" className="text-sm text-muted-foreground">
            {percent}% of the included payments counts:{" "}
            {formatPence(
              linkedAmountForShare(total, percent, selectedPaymentAmountsPence),
            )}{" "}
            of {formatPence(field.linkedShareTotalPence ?? total)} found.
          </p>
        )}
        {!showCountedSummary && privateRemainder}
        <LinkedShareError id={shareErrorId} problem={shareProblem} total={0} />
      </div>
    );
  }

  // A group total of zero has no amount to express a share as, so the second
  // box is withheld rather than rendered as a permanently dead £0.00. The
  // percentage can still be out of range here, so the message comes too: the
  // two boxes share one handler, and suppressing it would be extra code to
  // make this path worse.
  if (linkedTotal === null && (field.linkedShareTotalPence ?? 0) > 0) {
    return (
      <div className="space-y-1">
        <LinkedShareRow
          primary={
            <CurrencyInput
              id={`${id}-amount`}
              aria-label={LINKED_AMOUNT_LABEL}
              inputMode="decimal"
              value={amountText}
              disabled
            />
          }
          secondary={percentInput}
        />
        {privateRemainder}
      </div>
    );
  }

  if (linkedTotal === null) {
    return (
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          {percentInput}
          {privateRemainder}
        </div>
        <LinkedShareError id={shareErrorId} problem={shareProblem} total={0} />
      </div>
    );
  }

  return (
    <div className="space-y-1">
      <LinkedShareRow
        primary={
          <CurrencyInput
            id={`${id}-amount`}
            aria-label={LINKED_AMOUNT_LABEL}
            inputMode="decimal"
            placeholder="0.00"
            disabled={disabled}
            value={amountText}
            aria-invalid={amountProblem !== null ? true : undefined}
            aria-describedby={
              amountProblem !== null ? amountErrorId : undefined
            }
            onChange={(e) => {
              const next = e.target.value;
              setAmountText(next);
              if (next.trim() === "") {
                // Withdrawn, so the share goes with it, and both faults go
                // with the figures that caused them.
                setText("");
                setAmountProblem(null);
                setShareProblem(null);
                onChange(null);
                return;
              }
              // Unusable withdraws nothing and rewrites nothing: the
              // percentage box, the "% private" remainder, the draft AND the
              // percentage's own fault all stand. The two amount faults are
              // kept apart so the message matches the one that happened.
              const pence = parseAmountToPence(next);
              if (pence === null) {
                setAmountProblem("amount_unreadable");
                return;
              }
              // The amount is not stored; it is turned into the share that IS.
              const share = workUseFromPence(pence, linkedTotal);
              if (share === null) {
                setAmountProblem("amount_over_total");
                return;
              }
              // Usable, so the percentage box is rewritten from it and its
              // fault clears with the figure it was about.
              setAmountProblem(null);
              setShareProblem(null);
              setText(String(share));
              onChange({ kind: "work_use_percent", percent: share });
            }}
            onBlur={commit}
          />
        }
        secondary={percentInput}
      />
      {privateRemainder}
      <LinkedShareError
        id={amountErrorId}
        problem={amountProblem}
        total={linkedTotal}
      />
      <LinkedShareError
        id={shareErrorId}
        problem={shareProblem}
        total={linkedTotal}
      />
    </div>
  );
}

/**
 * Rich's "Anything else?" rows — item + work cost, appended freely.
 *
 * ⚠️ SEEDED FROM THE STORED LIST, WHICH IS WHAT MAKES SAVING NON-DESTRUCTIVE.
 * `commit` posts the WHOLE list rebuilt from these rows, and `listAnswers` is
 * latest-wins — so with the rows starting empty (as they did), a subbie who
 * saved "Site radio £45", came back and added "Ladder £120" posted
 * `items: [Ladder]` and the radio was simply gone. Two ordinary visits, no
 * error, nothing on screen to notice. Seeding the earlier items means a later
 * save carries them, which is a merge in the only sense this answer shape
 * allows.
 */
function ItemAmountRowsControl({
  id,
  field,
  value,
  onSave,
}: {
  id: string;
  field: CardField;
  value: CardAnswerValue | null;
  onSave: (draft: AnswerDraft) => void;
}) {
  const defaultMonth = field.taxYear
    ? `${Number(field.taxYear.slice(0, 4)) + 1}-03`
    : new Date().toISOString().slice(0, 7);
  const [rows, setRows] = useState<
    {
      id: string;
      label: string;
      amount: string;
      month: string;
      group: ReviewCostGroupId;
    }[]
  >(() => {
    const stored =
      value?.kind === "items"
        ? value.items.map((i) => ({
            id: i.id,
            label: i.label,
            // Pence back to the pounds text the inputs carry — the same
            // conversion MoneyControl seeds itself with.
            amount: String(i.workPence / 100),
            month: i.month,
            group: i.group,
          }))
        : [];
    // Always one empty row at the end to type the NEXT item into, so an
    // existing list is extended rather than edited over.
    return [
      ...stored,
      {
        id: crypto.randomUUID(),
        label: "",
        amount: "",
        month: defaultMonth,
        group: "other",
      },
    ];
  });

  function commit(next: typeof rows) {
    if (field.questionId === null) return;
    onSave({
      questionId: field.questionId,
      kind: "additional_expenses",
      items: next
        .filter((r) => r.label.trim().length > 0)
        .map((r) => ({
          id: r.id,
          label: r.label.trim(),
          group: r.group,
          category: categoryForReviewGroup(r.group),
          month: r.month,
          workPence: parseAmountToPence(r.amount) ?? 0,
        })),
    });
  }

  return (
    <div id={id} className="flex flex-col gap-2">
      {rows.map((row, i) => (
        <div key={row.id} className="flex gap-2">
          <Input
            aria-label="Item"
            placeholder="What was it?"
            value={row.label}
            onChange={(e) =>
              setRows((prev) =>
                prev.map((r, j) =>
                  j === i ? { ...r, label: e.target.value } : r,
                ),
              )
            }
            onBlur={() => commit(rows)}
          />
          <CurrencyInput
            aria-label="Work cost"
            inputMode="decimal"
            placeholder="0.00"
            value={row.amount}
            onChange={(e) =>
              setRows((prev) =>
                prev.map((r, j) =>
                  j === i ? { ...r, amount: e.target.value } : r,
                ),
              )
            }
            onBlur={() => commit(rows)}
          />
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() =>
          setRows((prev) => [
            ...prev,
            {
              id: crypto.randomUUID(),
              label: "",
              amount: "",
              month: defaultMonth,
              group: "other",
            },
          ])
        }
      >
        {FORM_COPY.addAnother}
      </Button>
    </div>
  );
}

function FieldRow({
  card,
  field,
  value,
  values,
  percentageOnly,
  selectedTotalPence,
  selectedPaymentAmountsPence,
  pendingConfirm,
  onChange,
  onChangeWorkShare,
  onSave,
  onSavePair,
  onSelectSomeWork,
  disabled = false,
}: {
  card: ExpenseCard;
  field: CardField;
  value: CardAnswerValue | null;
  /**
   * The whole card's draft map — passed through to the choice control, whose
   * ALL-correction branch needs the MONEY field's current draft, a different
   * key from `value` above.
   */
  values: ReadonlyMap<string, CardAnswerValue>;
  percentageOnly?: boolean;
  selectedTotalPence?: number;
  selectedPaymentAmountsPence?: readonly number[];
  /** The card's unsaved "some" confirmation — only the money control uses it. */
  pendingConfirm: AnswerDraft | null;
  onChange: (value: CardAnswerValue | null) => void;
  onChangeWorkShare?: (value: CardAnswerValue | null) => void;
  onSave: (draft: AnswerDraft) => void;
  onSavePair: (confirm: AnswerDraft, amount: AnswerDraft) => void;
  onSelectSomeWork?: (rawValue: string) => void;
  disabled?: boolean;
}) {
  const id = `${card.id}-${field.id}`;

  let control: ReactNode;
  switch (field.control) {
    case "choice":
      control = (
        <ChoiceControl
          id={id}
          card={card}
          field={field}
          value={value}
          values={values}
          onChange={onChange}
          onChangeWorkShare={onChangeWorkShare}
          onSave={onSave}
          onSavePair={onSavePair}
          onSelectSomeWork={onSelectSomeWork}
          disabled={disabled}
        />
      );
      break;
    case "money":
      control = (
        <MoneyControl
          id={id}
          field={field}
          value={value}
          percentageOnly={percentageOnly}
          selectedTotalPence={selectedTotalPence}
          selectedPaymentAmountsPence={selectedPaymentAmountsPence}
          pendingConfirm={pendingConfirm}
          onChange={onChange}
          onSave={onSave}
          onSavePair={onSavePair}
        />
      );
      break;
    case "percentage":
      // Work-use percentages remain separate from monetary amounts.
      control = (
        <WorkUsePercentControl
          id={id}
          field={field}
          value={value}
          percentageOnly={percentageOnly}
          defaultPercent={
            percentageOnly && card.presentationCategory === "phone"
              ? 50
              : undefined
          }
          showCountedSummary={card.presentationCategory !== "vehicle"}
          selectedTotalPence={selectedTotalPence}
          selectedPaymentAmountsPence={selectedPaymentAmountsPence}
          pendingConfirm={pendingConfirm}
          onChange={onChange}
          onSave={onSave}
          onSavePair={onSavePair}
        />
      );
      break;
    case "item_amount_rows":
      control = (
        <ItemAmountRowsControl
          id={id}
          field={field}
          value={value}
          onSave={onSave}
        />
      );
      break;
    case "short_text":
      // Not built by any field the library currently produces — kept so a
      // future `short_text` field degrades to a plain input rather than a
      // silent gap.
      control = (
        <Input
          id={id}
          value={value?.kind === "text" ? value.text : ""}
          onChange={(e) => onChange({ kind: "text", text: e.target.value })}
        />
      );
      break;
    case "category":
      control = (
        <CategoryControl
          id={id}
          field={field}
          value={value}
          onChange={onChange}
          onSave={onSave}
        />
      );
      break;
    case "cash_withdrawal":
      control = (
        <CashWithdrawalControl
          id={id}
          field={field}
          value={value}
          onChange={onChange}
          onSave={onSave}
        />
      );
      break;
  }

  // The deny-list card's ONE field carries a warning, not plain help text —
  // the phrase that matched is substituted into `FORM_COPY.denyListWarning`
  // HERE, at the call site, never inside `copy.ts`: `copy.test.ts` scans
  // every `Object.values(FORM_COPY)` and lowercases it looking for
  // filing-adjacent language, and a function value there would silently
  // exempt this regulated string from that check. Showing the trigger phrase
  // is what makes the correction informed — a customer who sees we objected
  // to "payment on account" can tell us it was their builders' merchant.
  const isDenyListWarning =
    field.control === "category" && card.exclusionReason === "never_allowable";
  const percentageQuestion =
    percentageOnly &&
    card.presentationCategory !== "vehicle" &&
    ((field.control === "money" && field.linkedShareTotalPence !== undefined) ||
      field.id === "work_use_percent");
  // Other views still use the field guidance; the compact merchant review
  // omits these repeated sentences beside the same merchant summary.
  const hideMerchantHelp =
    percentageOnly &&
    (isDenyListWarning ||
      (card.presentationCategory === "vehicle" &&
        field.id.startsWith("motor_confirm:")) ||
      (card.presentationCategory === "tools_materials" &&
        field.id === "business_use") ||
      (card.presentationCategory === "phone" &&
        field.id === "phone_business_use") ||
      (card.presentationCategory === "clothing" &&
        field.id === "qualifying_clothing") ||
      (card.presentationCategory === "accountancy" && field.id === "service") ||
      percentageQuestion);

  return (
    // `Field` gives us the same vertical wrapper `FieldRow` hand-rolled
    // before; `FieldLabel` still wraps a plain `<label htmlFor>` (it wraps
    // `components/ui/label.tsx`'s `Label`), so `getByLabelText` keeps working
    // unchanged. The `suggestion` banner is NOT a `FieldDescription` — it is
    // a "you previously said…" prompt, not this field's help text — so it
    // stays a plain paragraph between the description and the control.
    <FormValidationField id={`validation-${card.id}-${field.id}`}>
      <Field>
        <FieldLabel htmlFor={id}>
          {percentageQuestion
            ? card.presentationCategory === "accountancy"
              ? "What percentage of this accountant's fee was for work?"
              : "How much of each bill is for work?"
            : field.label}
        </FieldLabel>
        {hideMerchantHelp ? null : isDenyListWarning ? (
          <Alert role="note" className="bg-muted/30 px-3 py-2.5">
            <InfoIcon
              aria-hidden="true"
              className="size-4 text-muted-foreground"
            />
            <AlertTitle>Why we left this out</AlertTitle>
            <AlertDescription data-testid="field-help">
              {FORM_COPY.denyListWarning.replace(
                "{matched}",
                card.matchedPhrase ?? "",
              )}
            </AlertDescription>
          </Alert>
        ) : (
          <FieldDescription data-testid="field-help">
            {percentageQuestion
              ? card.presentationCategory === "accountancy"
                ? "Enter the share for business accounts or bookkeeping."
                : card.presentationCategory === "phone"
                  ? "Use one percentage for this merchant's phone and internet bills."
                  : "Use one percentage for this merchant. Untick any payment that should not count."
              : field.help}
          </FieldDescription>
        )}
        {field.suggestion !== null ? (
          <Alert
            role="note"
            className="border-primary/40 bg-primary/5 px-3 py-2.5"
          >
            <InfoIcon
              aria-hidden="true"
              className="size-4 text-muted-foreground"
            />
            <AlertTitle>Previous answer</AlertTitle>
            <AlertDescription>
              You previously said{" "}
              <span className="text-foreground">
                {describeSuggestion(field, field.suggestion)}
              </span>
              {": "}
              this group has changed since then, so please check it again.
            </AlertDescription>
          </Alert>
        ) : null}
        <RevisionFields>{control}</RevisionFields>
      </Field>
    </FormValidationField>
  );
}

/**
 * The primary confirm-style choice field on this card, if it has one
 * (vehicle/phone don't). "Primary" is the ungated one — a `when` field is
 * revealed BY a choice, never the choice itself.
 */
function primaryChoiceField(card: ExpenseCard): CardField | null {
  return (
    card.fields.find((f) => f.control === "choice" && f.when === null) ?? null
  );
}

/** That field's SAVED value — the server's answer, not the local draft. */
function primaryChoiceValue(card: ExpenseCard): string | null {
  const primary = primaryChoiceField(card);
  return primary?.answer?.kind === "choice" ? primary.answer.value : null;
}

/**
 * The confirmation this card's money box must carry WITH it, or `null`.
 *
 * Non-null exactly when the primary choice's LOCAL draft is THIS
 * PRESENTATION'S some-equivalent value (`isChoiceSomeValue` — "some" for
 * tools/materials, clothing and "other"; "both" for accountancy). That choice
 * deliberately stores nothing on selection (see `choiceAnswerDraft`), because
 * a lone `confirm{accepted:true}` reads back as ALL — so the amount's blur is
 * the first moment either half is storable, and `onSavePair` puts both in one
 * request.
 *
 * ⚠️ Reads the DRAFT map, never `field.answer`: the whole point is that the
 * server has nothing for this key yet.
 *
 * ⚠️ MUST STAY A LOOKUP, NEVER a hardcoded `"some"` literal (Task 19). This
 * used to compare `draft.value !== "some"` directly, which is never true for
 * accountancy's "Both" option (draft value `"both"`) — so choosing "Both" and
 * typing the business-accounts figure left this null, `MoneyControl` saved
 * the amount alone via `onSave` (never `onSavePair`), and the server refused
 * it `400 not_answerable` because no confirmation had ever been saved for the
 * group. The business part of an accountancy fee was unclaimable as a result.
 *
 * A share ALREADY stored as this presentation's some-equivalent (confirmation
 * and amount both on record) still matches, so re-editing the amount re-posts
 * the identical confirmation. That is harmless rather than intended:
 * `question_submissions` is append-only and latest-wins per question id, so
 * an unchanged value cannot change anything, and MoneyControl's blur already
 * re-saves an unchanged amount the same way.
 */
function pendingConfirmDraft(
  card: ExpenseCard,
  values: ReadonlyMap<string, CardAnswerValue>,
): AnswerDraft | null {
  const primary = primaryChoiceField(card);
  if (primary === null || primary.questionId === null) return null;
  const draft = values.get(primary.id);
  if (draft?.kind !== "choice") return null;
  // ⚠️ CHECKED VIA `isChoiceSomeValue`, NEVER a hardcoded `"some"` literal
  // (Task 19). This used to test the raw literal `"some"`, which is never the
  // draft value accountancy's "Both" option writes ("both") — so a customer
  // who chose "Both" and typed the business-accounts figure had this stay
  // null, `MoneyControl`'s blur posted the amount alone (`onSave`, not
  // `onSavePair`), and the server refused it `400 not_answerable` because no
  // confirmation had ever been saved for the group. The business part of an
  // accountancy fee was therefore unclaimable, on top of the over-claim
  // `choiceAnswerDraft`/`confirmAnswerDraft` already fixed for "Both"'s
  // selection-time save.
  if (!isChoiceSomeValue(card.presentationCategory, draft.value)) return null;
  return confirmAnswerDraft(card, primary.questionId, draft.value);
}

/**
 * The line under a card's controls.
 *
 * The "Anything else?" card is never answered in the outstanding sense (see
 * `ExpenseFormPage`'s resolution 2), so it gets `FORM_COPY.optional` rather
 * than a claim/hold sentence. Every other card falls back to "all" once
 * `ready_for_draft` with no local choice field of its own — which now means
 * the VEHICLE card only. The PHONE card left that set on 11 Sep 2026, when it
 * gained the confirmation control that gates it, so it now carries a real
 * choice answer and reads it back through `primaryChoiceValue` like any other.
 *
 * ⚠️ It used to cover a third case — a `confirm_batch`-confirmed group whose
 * card read its answer back under `confirm_group` and so rendered an empty
 * control above a confirmed figure. That was a defect, not a presentation
 * case, and this fallback was papering over it; `priorAnswersForGroup`
 * (lib/expense-form/build.ts) now reads the confirmation under the id it was
 * asked under, so such a card carries a real choice answer. Do not widen this
 * fallback again to cover a blank control — a blank control means the answer
 * is not being read.
 */
function cardStatusLine(card: ExpenseCard): string {
  if (card.id === ALWAYS_OPEN_CARD_ID) return FORM_COPY.optional;
  const explicit = primaryChoiceValue(card);
  const choice = explicit ?? (card.status === "ready_for_draft" ? "all" : null);
  const pence = card.claimablePence ?? card.possiblePence ?? 0;
  return statusLine(choice, pence, card.status === "ready_for_draft");
}

/**
 * The explanation for `claimed_elsewhere`, the exclusion reason `fieldsFor`
 * gives no field at all when the mileage method already covers this spend. Every other reason explains itself through a
 * field's own help text (`personal`, `never_allowable`, `place_unknown`) or
 * needs no explanation at all (`declined` — the customer's own reversible
 * choice control is still right there). `null` for every other reason,
 * including a claimable card, so this renders nothing by default.
 */
function exclusionOnlyCopy(
  card: ExpenseCard,
  showQuestionBelowHint: boolean,
): string | null {
  if (card.exclusionReason === "claimed_elsewhere") {
    // Existing household proposals are excluded without claiming an allowance.
    if (card.claimCategory === "use_of_home")
      return "Household costs are not included as expenses.";
    return FORM_COPY.claimedElsewhere;
  }
  // `askedBelow` also covers a case-wide gate that temporarily withholds this
  // merchant's own question. Only a concrete runner question warrants this copy.
  if (showQuestionBelowHint && card.questionBelow) return FORM_COPY.askedBelow;
  return null;
}

/**
 * Whether a card should draw the "still needs an answer" highlight (Task 15
 * — Rich's customer: "hard to tell which ones still need to be completed").
 *
 * ONE DERIVATION, consumed wherever a card renders, rather than a class
 * string repeated per call site (`ExpenseFormPage` renders this same
 * component from four different sections). Amber `primary` is the single
 * brand hue — nothing new is added to `config/theme.ts` or `app/globals.css`.
 *
 * ⚠️ "Anything else?" is `needs_answer` by construction
 * (`ExpenseFormPage`'s resolution 2 — it is optional and never "answered" in
 * the outstanding sense, so it always reports that status to stay always
 * open) and is EXCLUDED here. Badging it would tell every customer they have
 * an unanswered question they do not have.
 */
function needsAnswer(card: ExpenseCard): boolean {
  return card.status === "needs_answer" && card.id !== ALWAYS_OPEN_CARD_ID;
}

/** An individually unticked bill is outside the base for the merchant's share. */
function selectedPaymentBasis(
  field: CardField,
  rows: readonly LedgerRow[],
): { totalPence: number; amountsPence?: readonly number[] } | undefined {
  const total = field.linkedShareTotalPence;
  if (total === undefined || field.questionId === null) return undefined;
  const merchantKey = keyFromQuestionId(field.questionId);
  const matching = rows.filter((row) => row.merchantKey === merchantKey);
  const isLeftOut = (row: LedgerRow) =>
    row.category === null &&
    row.source === "line" &&
    row.notEditableReason === null;
  const leftOut = matching.filter(isLeftOut);
  const leftOutPence = leftOut.reduce((sum, row) => sum + row.amountPence, 0);
  const totalPence = Math.max(0, total - leftOutPence);
  const includedAmounts = matching
    .filter((row) => !isLeftOut(row))
    .map((row) => row.amountPence);
  return {
    totalPence,
    ...(leftOut.length > 0 &&
    includedAmounts.reduce((sum, amount) => sum + amount, 0) === totalPence
      ? { amountsPence: includedAmounts }
      : {}),
  };
}

export function ExpenseCardView({
  card,
  className,
  values,
  onChange,
  onSave,
  onSavePair,
  onRequestOpenPayments,
  merchantHeading,
  ledgerRows = [],
  onSaveDispositions,
  ownership,
  hideTitle = false,
  paymentSelection = false,
  showSelectionInstruction = true,
  showQuestionBelowHint = true,
  financeProvider = null,
  manualCostsControl,
  compact = false,
  paymentDisclosureOpen = false,
}: ExpenseCardViewProps) {
  const { editable } = useRevisionContext();
  const usePaymentDecision =
    compact &&
    paymentSelection &&
    ownership !== undefined &&
    (card.presentationCategory === "travel" ||
      card.presentationCategory === "subsistence" ||
      card.presentationCategory === "accommodation") &&
    // Rescued merchants keep their category-correction question and save
    // payment choices as dispositions, without a merchant confirmation.
    card.fields.some(
      (field) =>
        field.questionId?.startsWith("confirm_batch:") ||
        field.questionId?.startsWith("confirm_group:"),
    ) &&
    card.groups.length === 1 &&
    card.groups[0].lines.length > 0 &&
    ledgerRows.some((row) => row.merchantKey === card.groups[0].merchantKey);
  const cardReviewGroup = reviewGroupForCard(card);
  const displayReviewGroup =
    cardReviewGroup === "food" ? "travel_and_accommodation" : cardReviewGroup;
  const [selectedCategory, setSelectedCategory] =
    useState<ReviewCostGroupId>(displayReviewGroup);
  const phonePercentageMode =
    compact &&
    card.presentationCategory === "phone" &&
    categoryForReviewGroup(selectedCategory) === "phone_and_internet";
  const visible = visibleCardFields(card.fields, values).filter((field) => {
    if (compact && card.presentationCategory === "phone") {
      if (field.id === "phone_business_use" && phonePercentageMode)
        return false;
      if (field.id === "work_use_percent") return phonePercentageMode;
    }
    if (manualCostsControl && field.control === "item_amount_rows")
      return false;
    if (
      compact &&
      card.stayAwayExcluded &&
      (field.questionId?.startsWith("confirm_batch:") ||
        field.questionId?.startsWith("confirm_group:"))
    )
      return false;
    if (
      compact &&
      card.presentationCategory === "vehicle" &&
      (field.id === "vehicle_kind" || field.id === "work_use_percent")
    )
      return false;
    if (
      compact &&
      paymentSelection &&
      card.groups.some((group) =>
        ledgerRows.some((row) => row.merchantKey === group.merchantKey),
      ) &&
      card.presentationCategory !== "vehicle" &&
      card.presentationCategory !== "phone" &&
      field.control === "money"
    )
      return false;
    if (
      usePaymentDecision &&
      field.control === "choice" &&
      (field.questionId?.startsWith("confirm_batch:") ||
        field.questionId?.startsWith("confirm_group:"))
    )
      return false;
    // A corrected full-work answer retains its amount for save validation,
    // but the compact review has no percentage left to ask the customer for.
    const gate = field.when && values.get(field.when.field);
    if (
      compact &&
      field.control === "money" &&
      gate?.kind === "choice" &&
      gate.value === field.when?.equalsIfAnswered
    ) {
      return false;
    }
    return true;
  });
  // Computed once for the card, from the SAME draft map `visibleCardFields`
  // reads — so the box the "some" draft reveals is the box that carries that
  // draft's confirmation to the server.
  const confirmField = card.fields.find(
    (field) =>
      field.control === "choice" &&
      field.when === null &&
      (field.questionId?.startsWith("confirm_batch:") ||
        field.questionId?.startsWith("confirm_group:")),
  );
  const phoneShare = values.get("work_use_percent");
  const pendingConfirm =
    phonePercentageMode &&
    confirmField?.questionId &&
    phoneShare?.kind === "work_use_percent"
      ? confirmAnswerDraft(
          card,
          confirmField.questionId,
          phoneShare.percent === 0
            ? "none"
            : phoneShare.percent === 100
              ? "all"
              : "some",
        )
      : pendingConfirmDraft(card, values);
  const outstanding = needsAnswer(card);
  const paymentConfirmQuestionId = confirmField?.questionId;
  // Van costs already expose a category control inside each merchant section.
  const canChangeMerchantCategory =
    compact &&
    card.presentationCategory !== "vehicle" &&
    confirmField !== undefined &&
    card.groups.length === 1 &&
    card.merchants.length === 1;
  const vehicleMerchantReview =
    compact &&
    card.presentationCategory === "vehicle" &&
    card.groups.length > 0;
  const vehicleMerchantBlocked =
    vehicleMerchantReview && card.exclusionReason === "claimed_elsewhere";
  const [vanCategories, setVanCategories] = useState<
    ReadonlyMap<string, ReviewCostGroupId>
  >(() => new Map());
  const merchantRows =
    card.groups.length === 1
      ? ledgerRows.filter(
          (row) => row.merchantKey === card.groups[0].merchantKey,
        )
      : [];
  const [selectedMerchantLines, setSelectedMerchantLines] = useState<
    ReadonlySet<string>
  >(
    () =>
      new Set(
        confirmField?.answer === null
          ? []
          : merchantRows
              .filter((row) => row.category !== null)
              .map((row) => row.lineKey),
      ),
  );
  const [merchantMode, setMerchantMode] = useState<
    "all" | "some" | "none" | null
  >(() => {
    const answer = confirmField?.answer;
    if (answer?.kind !== "choice") return null;
    if (isChoiceNoneValue(card.presentationCategory, answer.value))
      return "none";
    if (isChoiceSomeValue(card.presentationCategory, answer.value))
      return "some";
    return "all";
  });
  const selectionSaveInFlight = useRef(false);
  const queuedSelection = useRef<{
    keys: readonly string[];
    pendingSome: boolean;
  } | null>(null);
  const ordinaryMerchantSelection =
    compact &&
    canChangeMerchantCategory &&
    fixedWorkCategory(categoryForReviewGroup(selectedCategory)) &&
    card.presentationCategory !== "vehicle" &&
    merchantRows.length > 0;
  async function saveMerchantSelection(
    keys: readonly string[],
    pendingSome = false,
  ): Promise<boolean> {
    if (!confirmField?.questionId) return false;
    const allKeys = merchantRows.map((row) => row.lineKey);
    const selected = new Set(keys);
    const mode = pendingSome
      ? "some"
      : selected.size === 0
        ? "none"
        : selected.size === allKeys.length
          ? "all"
          : "some";
    // Keep the latest click visible and queue its whole selection. Only one
    // request runs at a time, so a slower older response cannot win the race.
    setSelectedMerchantLines(selected);
    setMerchantMode(mode);
    queuedSelection.current = { keys, pendingSome };
    if (selectionSaveInFlight.current) return true;
    selectionSaveInFlight.current = true;
    let savedSelection = selectedMerchantLines;
    let savedMode = merchantMode;
    try {
      while (queuedSelection.current) {
        const next = queuedSelection.current;
        queuedSelection.current = null;
        const nextSelected = new Set(next.keys);
        const nextMode = next.pendingSome
          ? "some"
          : nextSelected.size === 0
            ? "none"
            : nextSelected.size === allKeys.length
              ? "all"
              : "some";
        const option = confirmField.options?.find((candidate) =>
          nextMode === "none"
            ? candidate.label === "All personal"
            : nextMode === "all"
              ? candidate.label === "All work"
              : candidate.label === "Some work",
        );
        const answer = confirmAnswerDraft(
          card,
          confirmField.questionId,
          option?.value ?? (nextMode === "none" ? "none" : "all"),
        );
        if (answer.kind !== "confirm_batch" && answer.kind !== "confirm_group")
          throw new Error("invalid_merchant_answer");
        const saved = await Promise.resolve(
          saveWithCategory({
            ...answer,
            accepted: nextMode !== "none",
            selectedLineKeys: next.keys,
            ...(card.claimCategory === "travel_and_subsistence"
              ? { paymentsConfirmed: true }
              : {}),
          }),
        );
        if (saved === false) throw new Error("save_failed");
        savedSelection = nextSelected;
        savedMode = nextMode;
      }
      return true;
    } catch {
      queuedSelection.current = null;
      setSelectedMerchantLines(savedSelection);
      setMerchantMode(savedMode);
      return false;
    } finally {
      selectionSaveInFlight.current = false;
    }
  }
  useEffect(
    () => setSelectedCategory(displayReviewGroup),
    [displayReviewGroup],
  );
  const saveVanMerchantCategory = (
    draft: AnswerDraft,
    selected: ReviewCostGroupId,
  ) => {
    if (vehicleMerchantBlocked && selected === "van") return;
    if (draft.kind !== "confirm_batch" && draft.kind !== "confirm_group")
      return onSave(draft);
    const merchantKey = keyFromQuestionId(draft.questionId);
    const targetCategory = categoryForReviewGroup(selected);
    const answer = {
      ...draft,
      accepted: selected === "van" ? draft.accepted : false,
      category: targetCategory,
      reviewGroup: reviewGroupOnAnswer(selected),
      ...(selected !== "van" && fixedWorkCategory(targetCategory)
        ? { selectedLineKeys: [] }
        : {}),
      paymentsConfirmed:
        targetCategory === "travel_and_subsistence" ? false : undefined,
    };
    // Moving a confirmed van merchant to phone needs the same full-work
    // apportionment the ordinary merchant category control writes atomically.
    if (targetCategory === "phone_and_internet" && answer.accepted) {
      onSavePair(answer, {
        questionId: questionId("apportionment", merchantKey),
        kind: "apportionment_work_use",
        merchantKey,
        workUsePercent: 100,
      });
      return;
    }
    return onSave(answer);
  };
  const saveWithCategory = (draft: AnswerDraft) => {
    if (
      !canChangeMerchantCategory ||
      (draft.kind !== "confirm_batch" && draft.kind !== "confirm_group")
    )
      return onSave(draft);
    const targetCategory = categoryForReviewGroup(selectedCategory);
    const answer = {
      ...draft,
      category: targetCategory,
      reviewGroup: reviewGroupOnAnswer(selectedCategory),
      paymentsConfirmed:
        draft.paymentsConfirmed ??
        (targetCategory === "travel_and_subsistence" &&
        (card.claimCategory !== "travel_and_subsistence" ||
          card.paymentSelectionConfirmed === false)
          ? false
          : undefined),
    };
    if (
      targetCategory === "phone_and_internet" &&
      card.presentationCategory !== "phone" &&
      draft.accepted
    ) {
      onSavePair(answer, {
        questionId: questionId("apportionment", card.groups[0].merchantKey),
        kind: "apportionment_work_use",
        merchantKey: card.groups[0].merchantKey,
        workUsePercent: 100,
      });
      return;
    }
    return onSave(answer);
  };
  const savePairWithCategory = (confirm: AnswerDraft, amount: AnswerDraft) => {
    const targetCategory = categoryForReviewGroup(selectedCategory);
    let storedAmount: AnswerDraft =
      canChangeMerchantCategory &&
      card.presentationCategory === "phone" &&
      fixedWorkCategory(targetCategory) &&
      amount.kind === "apportionment_work_use"
        ? {
            questionId: questionId(
              "group_work_amount",
              card.groups[0].merchantKey,
            ),
            kind: "group_work_amount" as const,
            merchantKey: card.groups[0].merchantKey,
            workPence: Math.round(
              (card.statementTotalPence * amount.workUsePercent) / 100,
            ),
          }
        : amount;
    if (
      canChangeMerchantCategory &&
      targetCategory === "phone_and_internet" &&
      card.presentationCategory !== "phone" &&
      amount.kind === "group_work_amount"
    ) {
      const share = workUseFromPence(
        amount.workPence,
        card.statementTotalPence,
      );
      storedAmount = {
        questionId: questionId("apportionment", card.groups[0].merchantKey),
        kind: "apportionment_work_use",
        merchantKey: card.groups[0].merchantKey,
        workUsePercent: share ?? 0,
      };
    }
    onSavePair(
      canChangeMerchantCategory &&
        (confirm.kind === "confirm_batch" || confirm.kind === "confirm_group")
        ? {
            ...confirm,
            category: targetCategory,
            reviewGroup: reviewGroupOnAnswer(selectedCategory),
            paymentsConfirmed:
              targetCategory === "travel_and_subsistence" &&
              (card.claimCategory !== "travel_and_subsistence" ||
                card.paymentSelectionConfirmed === false)
                ? false
                : undefined,
          }
        : confirm,
      storedAmount,
    );
  };
  const answerFields = visible.map((field) => {
    if (ordinaryMerchantSelection && field.id === confirmField?.id) {
      return (
        <FormValidationField
          key={field.id}
          id={`validation-${card.id}-${field.id}`}
        >
          <Field>
            <FieldLabel>Were these payments for work?</FieldLabel>
            <RadioGroup
              aria-label={`Work payments from ${card.merchants[0]}`}
              value={merchantMode}
              onValueChange={(mode) => {
                if (mode === "some") {
                  onRequestOpenPayments?.();
                  void saveMerchantSelection([], true);
                } else {
                  void saveMerchantSelection(
                    mode === "all"
                      ? merchantRows.map((row) => row.lineKey)
                      : [],
                  );
                }
              }}
              className="flex flex-wrap items-center gap-x-4 gap-y-2"
            >
              {(
                [
                  ["all", "All work"],
                  ["some", "Some work"],
                  ["none", "All personal"],
                ] as const
              )
                .filter(
                  ([value]) =>
                    value !== "some" ||
                    !hasSingleMerchantTransaction(card, field),
                )
                .map(([value, label]) => (
                  <Field
                    key={value}
                    orientation="horizontal"
                    className="w-auto"
                  >
                    <RadioGroupItem
                      id={`${card.id}-merchant-${value}`}
                      value={value}
                    />
                    <FieldLabel htmlFor={`${card.id}-merchant-${value}`}>
                      {label}
                    </FieldLabel>
                  </Field>
                ))}
            </RadioGroup>
          </Field>
        </FormValidationField>
      );
    }
    // Accountancy saves a group_work_amount, but the one-page review asks for
    // a merchant percentage like the other partial-work cards. Link its
    // existing amount answer to the statement total for this view only.
    const reviewField =
      compact &&
      card.presentationCategory === "accountancy" &&
      field.id === "business_fee_minor"
        ? { ...field, linkedShareTotalPence: card.statementTotalPence }
        : field;
    const selected = selectedPaymentBasis(reviewField, ledgerRows);
    return (
      <FieldRow
        key={field.id}
        card={card}
        field={reviewField}
        value={values.get(field.id) ?? null}
        values={values}
        percentageOnly={compact}
        selectedTotalPence={selected?.totalPence}
        selectedPaymentAmountsPence={selected?.amountsPence}
        pendingConfirm={pendingConfirm}
        onChange={(value) => onChange(field.id, value)}
        onChangeWorkShare={
          card.presentationCategory === "phone" &&
          field.id === "phone_business_use"
            ? (value) => onChange("work_use_percent", value)
            : undefined
        }
        onSave={
          vehicleMerchantReview && field.id.startsWith("motor_confirm:")
            ? (draft) =>
                saveVanMerchantCategory(
                  draft,
                  vanCategories.get(keyFromQuestionId(draft.questionId)) ??
                    "van",
                )
            : saveWithCategory
        }
        onSavePair={savePairWithCategory}
        disabled={
          vehicleMerchantBlocked && field.id.startsWith("motor_confirm:")
        }
        onSelectSomeWork={
          compact && canChangeMerchantCategory && field.control === "choice"
            ? (rawValue) => {
                onRequestOpenPayments?.();
                if (!field.questionId) return;
                const amountField = card.fields.find(
                  (candidate) =>
                    candidate.control === "money" &&
                    candidate.linkedShareTotalPence !== undefined,
                );
                const shareField = card.fields.find(
                  (candidate) => candidate.id === "work_use_percent",
                );
                const priorAmount = amountField
                  ? values.get(amountField.id)
                  : null;
                const priorShare = shareField
                  ? values.get(shareField.id)
                  : null;
                const total = amountField?.linkedShareTotalPence ?? 0;
                const savedShare =
                  priorShare?.kind === "work_use_percent"
                    ? priorShare.percent
                    : priorAmount?.kind === "money" && total > 0
                      ? workUseFromPence(priorAmount.pence, total)
                      : null;
                const share = asWorkUsePercent(
                  savedShare !== null && savedShare > 0 && savedShare < 100
                    ? savedShare
                    : 50,
                );
                if (share === null) return;
                const confirm = confirmAnswerDraft(
                  card,
                  field.questionId,
                  rawValue,
                );
                if (shareField?.questionId) {
                  onChange(shareField.id, {
                    kind: "work_use_percent",
                    percent: share,
                  });
                  savePairWithCategory(
                    confirm,
                    workUsePercentAnswerDraft(shareField.questionId, share),
                  );
                } else if (amountField?.questionId && total > 0) {
                  const workPence = applyWorkUse(total, share);
                  onChange(amountField.id, { kind: "money", pence: workPence });
                  savePairWithCategory(confirm, {
                    questionId: amountField.questionId,
                    kind: "group_work_amount",
                    merchantKey: keyFromQuestionId(amountField.questionId),
                    workPence,
                  });
                }
              }
            : undefined
        }
      />
    );
  });
  const paymentDetails = card.groups.map((group) => (
    <GroupLedgerDisclosure
      key={group.merchantKey}
      group={group}
      rows={ledgerRows}
      ownership={ownership}
      onSaveDispositions={onSaveDispositions}
      onDeclineMerchant={
        group.merchantKey === card.groups[0]?.merchantKey &&
        canChangeMerchantCategory &&
        confirmField?.questionId
          ? async () => {
              const personal = confirmField.options?.find(
                (option) => option.label === "All personal",
              );
              if (!personal) return false;
              onChange(confirmField.id, {
                kind: "choice",
                value: personal.value,
              });
              const answer = choiceAnswerDraft(
                card,
                confirmField,
                personal.value,
                values,
              );
              if (!answer || "confirm" in answer) return false;
              return (await saveWithCategory(answer)) !== false;
            }
          : undefined
      }
      financeProvider={financeProvider}
      counted={card.status === "ready_for_draft"}
      confirmationAnswered={
        vehicleMerchantReview
          ? card.paymentSelectionConfirmedByMerchantKey?.[group.merchantKey] ===
            true
          : card.paymentSelectionConfirmed === true
      }
      onConfirm={
        (usePaymentDecision || vehicleMerchantReview) &&
        (vehicleMerchantReview
          ? card.fields.find(
              (field) => field.id === `motor_confirm:${group.merchantKey}`,
            )?.questionId
          : paymentConfirmQuestionId)
          ? async () =>
              (await Promise.resolve(
                saveWithCategory({
                  ...confirmAnswerDraft(
                    card,
                    vehicleMerchantReview
                      ? (card.fields.find(
                          (field) =>
                            field.id === `motor_confirm:${group.merchantKey}`,
                        )?.questionId ?? "")
                      : (paymentConfirmQuestionId ?? ""),
                    "yes",
                  ),
                  ...(vehicleMerchantReview ? {} : { paymentsConfirmed: true }),
                }),
              )) !== false
          : undefined
      }
      inline={compact}
      showSelectionInstruction={
        showSelectionInstruction && !vehicleMerchantReview
      }
      paymentCategory={
        paymentSelection &&
        requiresPaymentSelection(card.claimCategory) &&
        (usePaymentDecision ||
          ledgerRows.some(
            (row) =>
              row.merchantKey === group.merchantKey &&
              row.notEditableReason === null,
          ))
          ? card.claimCategory
          : undefined
      }
      excludableCategory={
        paymentSelection &&
        excludablePaymentCategory(card.claimCategory) &&
        (ordinaryMerchantSelection ||
          ledgerRows.some(
            (row) =>
              row.merchantKey === group.merchantKey &&
              row.notEditableReason === null,
          ))
          ? card.claimCategory
          : undefined
      }
      readOnlyPayments={card.claimCategory === "phone_and_internet"}
      selectedLineKeys={
        ordinaryMerchantSelection || usePaymentDecision
          ? selectedMerchantLines
          : undefined
      }
      onSelectionChange={
        ordinaryMerchantSelection || usePaymentDecision
          ? saveMerchantSelection
          : undefined
      }
      // A pointer is useful only where this card has a focusable question.
      ownerCardId={visible.length === 0 ? undefined : card.id}
    />
  ));
  const paymentCount = card.groups.reduce(
    (sum, group) => sum + group.lines.length,
    0,
  );
  // A vehicle card combines several merchant groups, so pair each group's
  // own confirmation field with its payment table inside one review surface.
  const sharedAnswerFields =
    vehicleMerchantReview ||
    (!compact &&
      card.presentationCategory === "vehicle" &&
      card.exclusionReason === "claimed_elsewhere")
      ? answerFields.filter(
          (_, index) => !visible[index].id.startsWith("motor_confirm:"),
        )
      : answerFields;
  const merchantName =
    card.merchants.length === 1 ? card.merchants[0] : card.title;

  return (
    <Card
      data-slot="expense-card"
      data-card-id={card.id}
      // Real DOM id, not just the `data-card-id` marker: this is what lets
      // a same-page `href="#${ownerCardId}"` (the ledger's "go to that
      // question" pointer, `TransactionLedger.tsx`, targeting THIS card's
      // own id) fragment-navigate here when the card happens to already be
      // mounted.
      id={card.id}
      className={cn(
        outstanding && "border-primary/60 bg-primary/[0.03]",
        compact &&
          "overflow-visible rounded-none bg-transparent py-0 ring-0 shadow-none [--card-spacing:0]",
        className,
      )}
    >
      {compact ? null : (
        <CardHeader>
          <div className="flex items-baseline justify-between gap-4">
            <div className="flex items-center gap-2">
              {/* Default is unchanged: every caller that passes nothing still
                gets the title. Only a grouped mount suppresses it, and only
                when the group heading already says the same words. */}
              {hideTitle ? null : <CardTitle>{card.title}</CardTitle>}
              {outstanding ? (
                <Badge variant="secondary">{FORM_COPY.needsAnswerBadge}</Badge>
              ) : null}
            </div>
            {/* The amount found — ALWAYS shown, whatever the status. */}
            <span className="shrink-0 font-semibold text-lg tabular-nums">
              {formatPence(card.statementTotalPence)}
            </span>
          </div>
          <CardDescription>{card.amountMeaning}</CardDescription>
        </CardHeader>
      )}
      <CardContent className={cn("flex flex-col gap-4", compact && "px-0")}>
        <RevisionFields>{manualCostsControl}</RevisionFields>
        {compact ? null : paymentDetails}
        {/* The two exclusion reasons with no field at all (see the function's
            own doc) still owe the customer a truthful sentence. */}
        {card.stayAwayExcluded ? (
          <Alert role="note" className="bg-muted/30 px-3 py-2.5">
            <InfoIcon />
            <AlertTitle>These payments are not counted</AlertTitle>
            <AlertDescription>
              You told us you do not stay away for work. You can inspect these
              payments and move a merchant to another category if we classified
              it incorrectly.
            </AlertDescription>
          </Alert>
        ) : exclusionOnlyCopy(card, showQuestionBelowHint) !== null ? (
          <p className="text-sm text-muted-foreground">
            {exclusionOnlyCopy(card, showQuestionBelowHint)}
          </p>
        ) : null}
        <div
          data-slot={merchantHeading ? "merchant-review-header" : undefined}
          className={cn("min-w-0", merchantHeading && "flex flex-col gap-4")}
        >
          {merchantHeading}
          {sharedAnswerFields.length > 0 ? (
            <div className="flex min-w-0 flex-col gap-4">
              {sharedAnswerFields}
            </div>
          ) : null}
          {compact && paymentCount > 0 && !vehicleMerchantReview ? (
            <>
              <MerchantPaymentButton
                open={paymentDisclosureOpen}
                count={paymentCount}
                merchantName={merchantName}
                id={card.id}
              />
              <CollapsibleContent className="border-border border-t pt-4">
                <div className="flex flex-col gap-4">
                  {paymentDisclosureOpen &&
                  paymentSelection &&
                  ownership &&
                  (excludablePaymentCategory(card.claimCategory) ||
                    card.presentationCategory === "subsistence") &&
                  (ordinaryMerchantSelection ||
                    usePaymentDecision ||
                    merchantRows.some(
                      (row) => row.notEditableReason === null,
                    )) ? (
                    <p className="text-muted-foreground text-sm">
                      {/* Food guidance belongs to each merchant's payment list. */}
                      {card.presentationCategory === "subsistence"
                        ? "Tick only food expenses that happened while you stayed overnight."
                        : ordinaryMerchantSelection || usePaymentDecision
                          ? "Tick each payment that was wholly for work."
                          : "Untick anything here that was not for work."}
                    </p>
                  ) : null}
                  {paymentDetails}
                </div>
              </CollapsibleContent>
            </>
          ) : null}
          <div className="flex min-w-0 flex-col gap-4">
            {canChangeMerchantCategory && confirmField ? (
              <div className="flex min-w-0 flex-col gap-4">
                <Field>
                  <FieldLabel htmlFor={`${card.id}-merchant-category`}>
                    Category
                  </FieldLabel>
                  <Select
                    disabled={!editable}
                    value={selectedCategory}
                    items={REVIEW_CATEGORY_OPTIONS.map((category) => ({
                      value: category.id,
                      label: category.label,
                    }))}
                    onValueChange={(raw) => {
                      if (raw === null) return;
                      const category = raw as ReviewCostGroupId;
                      setSelectedCategory(category);
                      if (card.stayAwayExcluded) return;
                      if (category === displayReviewGroup) return;
                      const saved = confirmField.answer;
                      const local = values.get(confirmField.id);
                      if (
                        confirmField.questionId === null ||
                        saved?.kind !== "choice" ||
                        (local?.kind === "choice" &&
                          local.value !== saved.value)
                      ) {
                        return;
                      }
                      const targetCategory = categoryForReviewGroup(category);
                      const answer = {
                        ...confirmAnswerDraft(
                          card,
                          confirmField.questionId,
                          saved.value,
                        ),
                        category: targetCategory,
                        reviewGroup: reviewGroupOnAnswer(category),
                        paymentsConfirmed:
                          targetCategory === "travel_and_subsistence" &&
                          (card.claimCategory !== "travel_and_subsistence" ||
                            card.paymentSelectionConfirmed === false)
                            ? false
                            : undefined,
                      };
                      if (
                        fixedWorkCategory(targetCategory) &&
                        paymentSelection &&
                        merchantRows.length > 0
                      ) {
                        const needsFreshSelection =
                          !fixedWorkCategory(card.claimCategory) ||
                          card.fields.some(
                            (field) =>
                              field.control === "money" &&
                              field.answer !== null,
                          );
                        void onSave({
                          ...answer,
                          accepted: needsFreshSelection
                            ? false
                            : answer.accepted,
                          selectedLineKeys: needsFreshSelection
                            ? []
                            : [...selectedMerchantLines],
                        });
                        return;
                      }
                      if (
                        targetCategory === "phone_and_internet" &&
                        card.presentationCategory !== "phone" &&
                        saved.value !== "none"
                      ) {
                        const currentAmount = card.fields.find(
                          (field) => field.control === "money",
                        );
                        const storedAmount = currentAmount
                          ? values.get(currentAmount.id)
                          : null;
                        const share = isChoiceAllValue(
                          card.presentationCategory,
                          saved.value,
                        )
                          ? 100
                          : storedAmount?.kind === "money"
                            ? workUseFromPence(
                                storedAmount.pence,
                                card.statementTotalPence,
                              )
                            : null;
                        if (share === null) return;
                        onSavePair(answer, {
                          questionId: questionId(
                            "apportionment",
                            card.groups[0].merchantKey,
                          ),
                          kind: "apportionment_work_use",
                          merchantKey: card.groups[0].merchantKey,
                          workUsePercent: share,
                        });
                        return;
                      }
                      if (
                        card.presentationCategory === "phone" &&
                        fixedWorkCategory(targetCategory) &&
                        saved.value !== "none"
                      ) {
                        const share = values.get("work_use_percent");
                        if (share?.kind !== "work_use_percent") return;
                        onSavePair(answer, {
                          questionId: questionId(
                            "group_work_amount",
                            card.groups[0].merchantKey,
                          ),
                          kind: "group_work_amount",
                          merchantKey: card.groups[0].merchantKey,
                          workPence: Math.round(
                            (card.statementTotalPence * share.percent) / 100,
                          ),
                        });
                        return;
                      }
                      onSave({
                        ...answer,
                      });
                    }}
                  >
                    <SelectTrigger
                      id={`${card.id}-merchant-category`}
                      aria-label={`Category for ${card.merchants[0]}`}
                      className="w-full"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {REVIEW_CATEGORY_OPTIONS.map((category) => (
                        <SelectItem key={category.id} value={category.id}>
                          {category.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {selectedCategory !== displayReviewGroup &&
                  (confirmField.answer === null ||
                    (card.presentationCategory === "phone" &&
                      fixedWorkCategory(
                        categoryForReviewGroup(selectedCategory),
                      ) &&
                      values.get("work_use_percent")?.kind !==
                        "work_use_percent")) ? (
                    <p className="text-muted-foreground text-xs" role="status">
                      Choose a work option to save this category.
                    </p>
                  ) : null}
                  {card.stayAwayExcluded &&
                  selectedCategory !== displayReviewGroup &&
                  confirmField.questionId ? (
                    <Button
                      disabled={!editable}
                      type="button"
                      size="sm"
                      variant="outline"
                      className="self-start"
                      onClick={() => {
                        const target = categoryForReviewGroup(selectedCategory);
                        void onSave({
                          ...confirmAnswerDraft(
                            card,
                            confirmField.questionId ?? "",
                            "no",
                          ),
                          accepted: false,
                          category: target,
                          reviewGroup: reviewGroupOnAnswer(selectedCategory),
                          ...(fixedWorkCategory(target)
                            ? { selectedLineKeys: [] }
                            : {}),
                        });
                      }}
                    >
                      Move to{" "}
                      {
                        REVIEW_CATEGORY_OPTIONS.find(
                          (group) => group.id === selectedCategory,
                        )?.label
                      }
                    </Button>
                  ) : null}
                </Field>
              </div>
            ) : null}
          </div>
        </div>
        {vehicleMerchantReview ? (
          <div className="flex min-w-0 flex-col gap-4">
            {card.groups.map((group, index) => {
              const fieldIndex = visible.findIndex(
                (field) => field.id === `motor_confirm:${group.merchantKey}`,
              );
              const chosenCategory = vanCategories.get(group.merchantKey);
              return (
                <section
                  key={group.merchantKey}
                  data-slot="vehicle-merchant-section"
                  data-merchant-key={group.merchantKey}
                  aria-label={`${group.exampleDescription} vehicle costs`}
                  className="border-border bg-card flex min-w-0 flex-col gap-4 rounded-lg border p-4"
                >
                  <div className="flex min-w-0 flex-col gap-2 text-sm sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="min-w-0 text-base font-semibold leading-snug break-words">
                        {group.exampleDescription}
                      </span>
                      <span className="text-muted-foreground text-xs">
                        {group.lines.length}{" "}
                        {group.lines.length === 1 ? "payment" : "payments"}
                      </span>
                    </div>
                    <MerchantAmountSummary
                      foundPence={group.totalPence}
                      countedPence={
                        card.countedPenceByMerchantKey?.[group.merchantKey] ?? 0
                      }
                    />
                  </div>
                  <FormValidationField
                    id={`validation-${card.id}-motor_confirm:${group.merchantKey}`}
                  >
                    <VehicleMerchantPayments
                      merchantKey={group.merchantKey}
                      merchantName={group.exampleDescription}
                      count={group.lines.length}
                    >
                      {paymentDetails[index]}
                    </VehicleMerchantPayments>
                  </FormValidationField>
                  {fieldIndex >= 0 ? (
                    <Field>
                      <FieldLabel
                        htmlFor={`${card.id}-${group.merchantKey}-merchant-category`}
                      >
                        Category
                      </FieldLabel>
                      <Select
                        disabled={!editable}
                        value={chosenCategory ?? "van"}
                        items={REVIEW_CATEGORY_OPTIONS.map((category) => ({
                          value: category.id,
                          label: category.label,
                        }))}
                        onValueChange={(raw) => {
                          if (raw === null) return;
                          const category = raw as ReviewCostGroupId;
                          setVanCategories((previous) =>
                            new Map(previous).set(group.merchantKey, category),
                          );
                          if (vehicleMerchantBlocked) return;
                          const field = visible[fieldIndex];
                          const saved = field.answer;
                          const local = values.get(field.id);
                          if (
                            field.questionId === null ||
                            saved?.kind !== "choice" ||
                            (local?.kind === "choice" &&
                              local.value !== saved.value)
                          )
                            return;
                          saveVanMerchantCategory(
                            confirmAnswerDraft(
                              card,
                              field.questionId,
                              saved.value,
                            ),
                            category,
                          );
                        }}
                      >
                        <SelectTrigger
                          id={`${card.id}-${group.merchantKey}-merchant-category`}
                          aria-label={`Category for ${group.exampleDescription}`}
                          className="w-full"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {REVIEW_CATEGORY_OPTIONS.map((category) => (
                            <SelectItem key={category.id} value={category.id}>
                              {category.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {chosenCategory !== undefined &&
                      chosenCategory !== "van" &&
                      visible[fieldIndex].questionId &&
                      (vehicleMerchantBlocked ||
                        visible[fieldIndex].answer === null) ? (
                        <Button
                          disabled={!editable}
                          type="button"
                          size="sm"
                          variant="outline"
                          className="self-start"
                          onClick={() => {
                            const questionId = visible[fieldIndex].questionId;
                            if (!questionId) return;
                            saveVanMerchantCategory(
                              confirmAnswerDraft(card, questionId, "yes"),
                              chosenCategory,
                            );
                          }}
                        >
                          Move {group.exampleDescription} to{" "}
                          {
                            REVIEW_CATEGORY_OPTIONS.find(
                              (category) => category.id === chosenCategory,
                            )?.label
                          }
                        </Button>
                      ) : null}
                    </Field>
                  ) : null}
                </section>
              );
            })}
          </div>
        ) : null}
      </CardContent>
      {compact ? null : (
        <CardFooter>
          <p
            className="text-sm text-muted-foreground"
            aria-live="polite"
            aria-atomic="true"
          >
            {cardStatusLine(card)}
          </p>
        </CardFooter>
      )}
    </Card>
  );
}
