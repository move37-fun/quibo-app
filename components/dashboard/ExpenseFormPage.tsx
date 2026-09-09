"use client";

/**
 * Rich's page of cards — the whole "check your main work costs" screen.
 *
 * Holds every card's draft answers in client state (keyed `${cardId}:${fieldId}`,
 * seeded from what the server already has), reveals each card's fields via
 * `visibleCardFields`, and posts a saved answer to `POST /api/dashboard/answers`
 * with the SAME body shape `LiveQuestionsFlow` uses (`{ leadId, answer }`) —
 * then calls `router.refresh()`, which re-runs `buildExpenseForm` server-side
 * and hands this component a fresh `form` prop. A failed save leaves the
 * customer's typed value on screen (the draft map is untouched) rather than
 * silently reverting it.
 *
 * Cards split into three groups, by `card.status`:
 *  - OPEN, always interactive: every `ready_for_draft` card, plus
 *    "Anything else?" unconditionally — see the resolution-2 note below.
 *  - HELD (`needs_answer` / `needs_review`, minus "Anything else?"), under
 *    `FORM_COPY.heldHeading`, collapsed by default. Still the SAME
 *    `ExpenseCardView` — expanding one answers it exactly like an open card —
 *    just grouped so a customer isn't asked to resolve a merchant we're
 *    already holding for review before the fields they CAN act on now.
 *  - EXCLUDED, in a plain collapsed list — nothing to answer, just a total.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { FORM_COPY, formatPence } from "@/lib/expense-form/copy";
import type {
  CardAnswerValue,
  CardStatus,
  ExpenseCard,
  ExpenseForm,
} from "@/lib/expense-form/types";
import type { AnswerDraft } from "@/lib/live-questions/types";
import { ExpenseCardView } from "./ExpenseCardView";

export interface ExpenseFormPageProps {
  leadId: string;
  form: ExpenseForm;
}

/** Every field's saved answer, keyed `${cardId}:${fieldId}` — the initial draft. */
function seedDrafts(form: ExpenseForm): Record<string, CardAnswerValue> {
  const out: Record<string, CardAnswerValue> = {};
  for (const card of form.cards) {
    for (const field of card.fields) {
      if (field.answer !== null) out[`${card.id}:${field.id}`] = field.answer;
    }
  }
  return out;
}

/** Rich's §6 "held" bucket — the two statuses `heldTotalPence` sums over. */
const HELD_STATUSES: ReadonlySet<CardStatus> = new Set([
  "needs_answer",
  "needs_review",
]);

/**
 * "Anything else?" is never held, however `buildExpenseForm` status-tags it.
 *
 * ⚠️ RESOLUTION 2. `editableAnswers` decides what a subbie may still change by
 * probing `buildQuestions`, and home working is no longer a question there —
 * it is reached only through this card's own `use_of_home_hours` field. If the
 * card disappeared into the collapsed "still being checked" bucket once the
 * rest of the form clears, an hours answer given through it would become
 * WRITE-ONCE: someone who typed 5 hours meaning 50 would have no route back,
 * costing them roughly £216 a year with nothing on screen to say so. The card
 * is optional and never "answered" in the outstanding sense, so it always
 * renders open — also truer to the product owner's page, where it sits at the
 * bottom unconditionally.
 */
function isAlwaysOpen(card: ExpenseCard): boolean {
  return card.id === "additional_expenses";
}

export function ExpenseFormPage({ leadId, form }: ExpenseFormPageProps) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  // Reset the whole draft map whenever a NEW `form` prop arrives (after a save
  // triggers `router.refresh()`) — same "reset on a fresh server prop" rule
  // QuestionRunner's own `questions` prop follows, and for the same reason:
  // the incoming `form` already reflects every answer that actually saved.
  const [seededFor, setSeededFor] = useState(form);
  const [drafts, setDrafts] = useState<Record<string, CardAnswerValue>>(() =>
    seedDrafts(form),
  );
  if (seededFor !== form) {
    setSeededFor(form);
    setDrafts(seedDrafts(form));
  }

  function valuesFor(card: ExpenseCard): ReadonlyMap<string, CardAnswerValue> {
    const prefix = `${card.id}:`;
    const out = new Map<string, CardAnswerValue>();
    for (const [key, value] of Object.entries(drafts)) {
      if (key.startsWith(prefix)) out.set(key.slice(prefix.length), value);
    }
    return out;
  }

  function handleChange(
    card: ExpenseCard,
    fieldId: string,
    value: CardAnswerValue | null,
  ) {
    const key = `${card.id}:${fieldId}`;
    setDrafts((prev) => {
      if (value === null) {
        const next = { ...prev };
        delete next[key];
        return next;
      }
      return { ...prev, [key]: value };
    });
  }

  async function handleSave(answer: AnswerDraft) {
    setError(null);
    try {
      const res = await fetch("/api/dashboard/answers", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ leadId, answer }),
      });
      if (!res.ok) {
        setError(
          "We couldn't save that answer — please try again, or come back later and we'll ask again.",
        );
        return;
      }
    } catch {
      setError(
        "Network error — please try again, or come back later and we'll ask again.",
      );
      return;
    }
    router.refresh();
  }

  const openCards = form.cards.filter(
    (c) => isAlwaysOpen(c) || c.status === "ready_for_draft",
  );
  const heldCards = form.cards.filter(
    (c) => !isAlwaysOpen(c) && HELD_STATUSES.has(c.status),
  );
  const excludedCards = form.cards.filter((c) => c.status === "excluded");

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="font-semibold text-xl">{FORM_COPY.title}</h1>
        <p className="text-muted-foreground text-sm">{FORM_COPY.subtitle}</p>
      </div>

      {error ? (
        <p role="alert" className="font-medium text-destructive text-sm">
          {error}
        </p>
      ) : null}

      {/* The confirmed total — NEVER combined with the held total below (see
          ExpenseForm.heldTotalPence's own doc for why there is no such figure). */}
      <p className="text-sm">
        Your total so far:{" "}
        <span className="font-semibold tabular-nums">
          {formatPence(form.draftTotalPence)}
        </span>
      </p>

      {openCards.map((card) => (
        <ExpenseCardView
          key={card.id}
          card={card}
          values={valuesFor(card)}
          onChange={(fieldId, value) => handleChange(card, fieldId, value)}
          onSave={(draft) => {
            void handleSave(draft);
          }}
        />
      ))}

      {heldCards.length > 0 ? (
        <section
          data-slot="held-expenses"
          className="flex flex-col gap-2 rounded-lg border border-border p-3"
        >
          <div>
            <h2 className="font-medium">{FORM_COPY.heldHeading}</h2>
            <p className="text-muted-foreground text-sm">
              {FORM_COPY.heldHelp}
            </p>
            {/* The second of the spec's TWO totals, which `buildExpenseForm`
                computed and nothing rendered. Shown here, inside the held
                section and under its own heading, so it can only be read as
                "not in the total above" — never added to `draftTotalPence`,
                which is the figure a return would carry. There is deliberately
                no combined number (see `ExpenseForm.heldTotalPence`). Zero
                earns no line: it means nothing held is quantifiable yet, and
                "£0.00 still being checked" reads as a decided nil. */}
            {form.heldTotalPence > 0 ? (
              <p className="text-sm">
                Held so far:{" "}
                <span className="font-semibold tabular-nums">
                  {formatPence(form.heldTotalPence)}
                </span>
              </p>
            ) : null}
          </div>
          {heldCards.map((card) => (
            <Collapsible key={card.id}>
              <CollapsibleTrigger className="flex w-full items-center justify-between gap-4 text-left text-sm">
                <span>{card.title}</span>
                <span className="shrink-0 text-muted-foreground tabular-nums">
                  {card.possiblePence !== null
                    ? formatPence(card.possiblePence)
                    : FORM_COPY.savedForChecking}
                </span>
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-2">
                <ExpenseCardView
                  card={card}
                  values={valuesFor(card)}
                  onChange={(fieldId, value) =>
                    handleChange(card, fieldId, value)
                  }
                  onSave={(draft) => {
                    void handleSave(draft);
                  }}
                />
              </CollapsibleContent>
            </Collapsible>
          ))}
        </section>
      ) : null}

      {excludedCards.length > 0 ? (
        <Collapsible data-slot="excluded-expenses">
          <CollapsibleTrigger className="text-muted-foreground text-sm underline underline-offset-4">
            Not counted as expenses ({excludedCards.length})
          </CollapsibleTrigger>
          <CollapsibleContent className="pt-2">
            <ul className="flex flex-col gap-1 text-sm">
              {excludedCards.map((card) => (
                <li key={card.id} className="flex justify-between gap-4">
                  <span>{card.title}</span>
                  <span className="shrink-0 text-muted-foreground tabular-nums">
                    {formatPence(card.statementTotalPence)}
                  </span>
                </li>
              ))}
            </ul>
          </CollapsibleContent>
        </Collapsible>
      ) : null}

      <div className="flex flex-col gap-1">
        {/* Confirms the FORM, never files anything (FORM_COPY is regulated
            copy — see its own module doc). Re-checking the server state is
            enough to move a fully-answered case on to authorisation. */}
        <Button onClick={() => router.refresh()}>{FORM_COPY.confirm}</Button>
        <p className="text-muted-foreground text-sm">
          {FORM_COPY.confirmFooter}
        </p>
      </div>
    </div>
  );
}
