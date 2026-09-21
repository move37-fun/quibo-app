"use client";

import { ChevronDown } from "lucide-react";
import { useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import type { LedgerRow } from "@/lib/dispositions/ledger";
import { FORM_COPY, formatPence } from "@/lib/expense-form/copy";
import type { CardAnswerValue, ExpenseCard } from "@/lib/expense-form/types";
import type { AnswerOwnership } from "@/lib/live-questions/answer-ownership";
import type { AnswerDraft } from "@/lib/live-questions/types";
import { ExpenseCardView } from "./ExpenseCardView";

/**
 * One presentation category, collapsible, holding its merchants.
 *
 * WHY THIS EXISTS. `buildExpenseForm` emits one `ExpenseCard` per merchant
 * group but titles each CARD at the CATEGORY level (`CARD_TITLES[presentation]`),
 * so a subbie with three builders'-merchant cards sees three sibling cards
 * all headed "Tools & materials" with no way to tell them apart above the
 * fold. This groups every card sharing one `presentationCategory` under a
 * single trigger, nesting each merchant in its own collapsible — unless the
 * category holds exactly one card, in which case the merchant level is
 * flattened away rather than forcing a pointless two-click path to it.
 *
 * ⛔ GROUPING IS PRESENTATION ONLY. Each merchant keeps its own `ExpenseCard`,
 * its own `questionId`s and its own answer scope — nothing here merges two
 * groups' answers or invents a combined figure. `ExpenseCardView` is
 * rendered unmodified, once per card; this component only decides how many
 * collapsibles wrap it.
 *
 * OPEN STATE IS OWNED HERE, SEEDED ONCE per mount via `useState`'s lazy
 * initialiser — never re-derived from `cards` on every render, so a card a
 * subbie just answered does not collapse the instant its status flips.
 *
 * ⛔ SO IS THE WRAPPER'S SHAPE, AND FOR A SHARPER REASON. `MerchantSection` is
 * rendered UNCONDITIONALLY, with a `flatten` prop, rather than a ternary
 * choosing between a `MerchantSection` array and a bare card. A category CAN
 * lose a card while mounted: answering "not a business cost" pushes that group
 * to `excluded` (lib/live-questions/apply.ts), which `ExpenseFormPage` renders
 * in its own slot. With a ternary, a two-merchant category dropping to one
 * flips its children from a keyed array to a single element, React unmounts
 * the subtree, and the card the subbie NEVER TOUCHED is destroyed and rebuilt
 * one level up — the very defect this whole screen was reworked to remove,
 * inflicted on a bystander. Constant component identity is the fix; keys and
 * memoisation are not, because the element TYPE at that position is what
 * changed.
 */
export interface CategoryCardGroupProps {
  title: string;
  cards: readonly ExpenseCard[];
  valuesFor: (card: ExpenseCard) => ReadonlyMap<string, CardAnswerValue>;
  onChange: (
    card: ExpenseCard,
    fieldId: string,
    value: CardAnswerValue | null,
  ) => void;
  onSave: (draft: AnswerDraft) => void;
  onSavePair: (confirm: AnswerDraft, amount: AnswerDraft) => void;
  ledgerRows?: readonly LedgerRow[];
  ownership: AnswerOwnership;
}

export function CategoryCardGroup({
  title,
  cards,
  valuesFor,
  onChange,
  onSave,
  onSavePair,
  ledgerRows,
  ownership,
}: CategoryCardGroupProps) {
  // Starts open when the category still has something to answer, so a
  // subbie lands straight in the cards that need them.
  const [open, setOpen] = useState(() =>
    cards.some((card) => card.status === "needs_answer"),
  );
  const total = cards.reduce((sum, card) => sum + card.statementTotalPence, 0);
  const outstanding = cards.filter(
    (card) => card.status === "needs_answer",
  ).length;

  // STICKY, not `cards.length === 1`. Flattening is a cosmetic nicety for a
  // category that only ever held one merchant; recomputing it live would make
  // a two-merchant category that loses one flip its structure and remount the
  // survivor (see the ⛔ note above). Sticky in the other direction too: a
  // category that GAINS a second merchant (a deny-list correction rescuing a
  // group into it) must stop flattening, or two cards would render with no
  // merchant name on either, so the latch only ever turns flattening OFF.
  const everMultiple = useRef(cards.length > 1);
  if (cards.length > 1) everMultiple.current = true;
  const flatten = !everMultiple.current;

  // ⚠️ NEVER AN EMPTY STRING. A closed row showing only a title and a total
  // reads as a static summary line rather than a control, which is what the
  // all-answered screen shipped as. Every state says something.
  //
  // "N answered" is safe only because `needs_review` is unreachable in
  // production (no caller supplies `reviewReasons`, lib/expense-form/status.ts),
  // so `outstanding === 0` really does mean every card here is done. If that
  // status ever becomes reachable this needs a third phrase, because calling a
  // card we are holding "answered" would be a false statement on a subbie's
  // screen.
  const statusSummary =
    outstanding > 0 ? `${outstanding} to answer` : `${cards.length} answered`;
  // One card per merchant group, so the card count IS the merchant count.
  const merchantSummary =
    cards.length === 1 ? "1 merchant" : `${cards.length} merchants`;

  const view = (card: ExpenseCard) => (
    <ExpenseCardView
      key={card.id}
      card={card}
      values={valuesFor(card)}
      onChange={(fieldId, value) => onChange(card, fieldId, value)}
      onSave={onSave}
      onSavePair={onSavePair}
      ledgerRows={ledgerRows}
      ownership={ownership}
      // ⚠️ EQUALITY, NOT AN UNCONDITIONAL `true`. `card.title` is normally the
      // category title (`CARD_TITLES[presentationCategory]`), so repeating it
      // under this group's own trigger is pure noise — but a VEHICLE card
      // titles itself "Van costs" or "Car costs" (`vehicleCardTitle`) against
      // a generic "Vehicle costs" group, and hiding that would delete the one
      // word telling a subbie which vehicle they are looking at.
      hideTitle={card.title === title}
    />
  );

  return (
    <Collapsible open={open} onOpenChange={setOpen} data-slot="category-group">
      {/* ⛔ `group` IS LOAD-BEARING. Base UI stamps `data-panel-open` on the
          TRIGGER, never on the icon inside it, so a bare
          `data-[panel-open]:rotate-180` on the chevron matches nothing and the
          arrow stays frozen while the panel opens underneath it — reported on
          staging on 16 Sep 2026 and the reason `collapsible-section.tsx`
          exists. Same coupling here.
          An explicit `aria-label` because the two spans concatenate without
          whitespace, so the computed name was "Boots & clothing1 to answer". */}
      <CollapsibleTrigger
        className="group flex w-full cursor-pointer items-center justify-between gap-4 rounded-md px-2 py-1.5 text-left font-medium transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        aria-label={`${title}, ${merchantSummary}, ${statusSummary}, ${formatPence(total)}`}
      >
        <span className="flex min-w-0 items-center gap-2">
          <ChevronDown
            aria-hidden
            className="size-4 shrink-0 transition-transform group-data-[panel-open]:rotate-180"
          />
          <span className="truncate">{title}</span>
        </span>
        <span className="text-muted-foreground shrink-0 text-sm tabular-nums">
          {merchantSummary} · {statusSummary} · {formatPence(total)}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-4 pt-2">
        {cards.map((card) => (
          <MerchantSection key={card.id} card={card} flatten={flatten}>
            {view(card)}
          </MerchantSection>
        ))}
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * One merchant's own collapsible, nested inside a category holding several.
 *
 * ⚠️ `flatten` RENDERS THE CARD BARE, and this component is still what the
 * caller mounts in that case. A single-merchant category has nothing worth a
 * second click through, but the CHOICE has to live inside one constant
 * component rather than in a ternary at the call site — see the ⛔ note on
 * `CategoryCardGroup`. The caller latches `flatten` so it cannot flip under a
 * save, which is what keeps this hook order and this subtree stable.
 */
function MerchantSection({
  card,
  flatten,
  children,
}: {
  card: ExpenseCard;
  flatten: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(() => card.status === "needs_answer");
  const name = card.merchants[0] ?? card.title;
  // "Anything else?" never reaches a group (it has its own slot), so the
  // `additional_expenses` carve-out `ExpenseCardView` makes does not apply.
  const outstanding = card.status === "needs_answer";

  if (flatten) return children;

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      data-slot="merchant-section"
    >
      {/* Same `group`/`group-data-` coupling as the category trigger, and an
          explicit label for the same concatenation reason. */}
      <CollapsibleTrigger
        className="group flex w-full cursor-pointer items-center justify-between gap-4 rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        aria-label={`${name}, ${outstanding ? FORM_COPY.needsAnswerBadge : "answered"}, ${formatPence(card.statementTotalPence)}`}
      >
        <span className="flex min-w-0 items-center gap-2">
          <ChevronDown
            aria-hidden
            className="size-4 shrink-0 transition-transform group-data-[panel-open]:rotate-180"
          />
          <span className="truncate">{name}</span>
          {/* ⚠️ ONLY WHILE CLOSED. `ExpenseCardView` renders this badge itself,
              and Base UI unmounts a closed panel — so a collapsed merchant row
              carried no status at all, while an open one would show it twice
              if this were unconditional. */}
          {outstanding && !open ? (
            <Badge variant="secondary">{FORM_COPY.needsAnswerBadge}</Badge>
          ) : null}
        </span>
        <span className="text-muted-foreground shrink-0 tabular-nums">
          {formatPence(card.statementTotalPence)}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-2">{children}</CollapsibleContent>
    </Collapsible>
  );
}
