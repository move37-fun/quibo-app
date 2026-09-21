"use client";

import { useState } from "react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import type { LedgerRow } from "@/lib/dispositions/ledger";
import { formatPence } from "@/lib/expense-form/copy";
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

  // A single-merchant category has nothing worth a second click through —
  // render its card straight in, no nested trigger.
  const body =
    cards.length === 1
      ? view(cards[0])
      : cards.map((card) => (
          <MerchantSection key={card.id} card={card}>
            {view(card)}
          </MerchantSection>
        ));

  return (
    <Collapsible open={open} onOpenChange={setOpen} data-slot="category-group">
      <CollapsibleTrigger className="flex w-full cursor-pointer items-center justify-between gap-4 rounded-md px-2 py-1.5 text-left font-medium transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        <span>{title}</span>
        <span className="text-muted-foreground shrink-0 text-sm tabular-nums">
          {outstanding > 0 ? `${outstanding} to answer · ` : ""}
          {formatPence(total)}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-4 pt-2">
        {body}
      </CollapsibleContent>
    </Collapsible>
  );
}

/** One merchant's own collapsible, nested inside a category holding several. */
function MerchantSection({
  card,
  children,
}: {
  card: ExpenseCard;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(() => card.status === "needs_answer");
  const name = card.merchants[0] ?? card.title;
  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      data-slot="merchant-section"
    >
      <CollapsibleTrigger className="flex w-full cursor-pointer items-center justify-between gap-4 rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        <span>{name}</span>
        <span className="text-muted-foreground shrink-0 tabular-nums">
          {formatPence(card.statementTotalPence)}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-2">{children}</CollapsibleContent>
    </Collapsible>
  );
}
