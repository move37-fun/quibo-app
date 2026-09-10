"use client";

/**
 * Rich's page of cards — the whole "check your main work costs" screen.
 *
 * Holds every card's draft answers in client state (keyed `${cardId}:${fieldId}`,
 * seeded from what the server already has), reveals each card's fields via
 * `visibleCardFields`, and posts a saved answer to `POST /api/dashboard/answers`
 * with the SAME body shape `LiveQuestionsFlow` uses (`{ ownership, answer }`) —
 * then calls `router.refresh()`, which re-runs `buildExpenseForm` server-side
 * and hands this component a fresh `form` prop. A failed save leaves the
 * customer's typed value on screen (the draft map is untouched) rather than
 * silently reverting it.
 *
 * ⚠️ ONE EXCEPTION TO "one answer per POST": a group's "Some for work"
 * confirmation and its work amount go together, as `{ ownership, answers }`
 * (`handleSavePair`). Selecting "some" saves NOTHING on its own, because a
 * stored confirmation with no amount reads back as ALL — which is what made
 * the amount box vanish a beat after the click.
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
import type { AnswerOwnership } from "@/lib/live-questions/answer-ownership";
import type { AnswerDraft } from "@/lib/live-questions/types";
import { ExpenseCardView } from "./ExpenseCardView";

export interface ExpenseFormPageProps {
  /**
   * How this caller proves it may write to the case — a signed-in session
   * carrying its claimed lead, or the case's upload token.
   *
   * ⚠️ THIS COMPONENT'S OWN CLAIM, exactly like the request body it becomes.
   * The route re-derives and checks ownership before writing anything; this
   * component is display only, and passing the wrong value here can only ever
   * produce a 404, never a write to someone else's case.
   */
  ownership: AnswerOwnership;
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

/**
 * Rich's §6 "held" bucket is the two statuses `heldTotalPence` sums over, and
 * that FIGURE still spans both. The PRESENTATION does not, and splitting it is
 * a bug fix rather than a refinement.
 *
 * ⛔ THE OLD SINGLE BUCKET TOLD SUBBIES TO WAIT FOR THEIR OWN HOMEWORK.
 * `needs_answer` means the CUSTOMER must answer; `needs_review` means we must.
 * Both rendered under "Still being checked" — "We've found these but can't
 * include them yet" — which describes OUR processing. And in production only
 * one of the two occurs: no caller supplies `reviewReasons`
 * (lib/expense-form/status.ts), so that bucket was ENTIRELY questions waiting on
 * the subbie, collapsed behind copy telling them not to bother.
 *
 * Observed live 10 Sep 2026: 19 proposals, eleven cards under that heading, a
 * £0.00 total, one optional card open — read as a failed parse by the person who
 * built the pipeline. It had completed perfectly.
 *
 * ⛔ DO NOT MERGE THESE TWO SETS BACK. One word covering a customer obligation
 * and an internal hold is the defect itself.
 */
const AWAITING_CUSTOMER: ReadonlySet<CardStatus> = new Set(["needs_answer"]);
const AWAITING_US: ReadonlySet<CardStatus> = new Set(["needs_review"]);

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

export function ExpenseFormPage({ ownership, form }: ExpenseFormPageProps) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  /**
   * Whether "Confirm answers" was last pressed while questions were still
   * outstanding. Drives the line under the button.
   *
   * Reset by the same `form`-identity check below as the drafts: a fresh server
   * prop means the refresh brought new state, so a stale "still to answer" must
   * not survive an answer that has just landed.
   */
  const [pressedWithOutstanding, setPressedWithOutstanding] = useState(false);

  // Re-seed the draft map whenever a NEW `form` prop arrives (after a save
  // triggers `router.refresh()`) — the same "re-seed on a fresh server prop"
  // rule QuestionRunner's own `questions` prop follows, and for the same
  // reason: the incoming `form` reflects every answer that actually saved.
  // MERGED rather than replaced — see the branch below.
  const [seededFor, setSeededFor] = useState(form);
  const [drafts, setDrafts] = useState<Record<string, CardAnswerValue>>(() =>
    seedDrafts(form),
  );
  if (seededFor !== form) {
    setSeededFor(form);
    // ⚠️ MERGE, NOT REPLACE. The server seed wins on every field it has an
    // answer for — a saved answer is the truth, and a local draft contradicting
    // it must lose. But a field the server has NOTHING for is either untouched
    // or mid-answer, and "Some for work" is now deliberately in that state
    // (`choiceAnswerDraft`): it reveals the amount box and saves nothing until
    // the figure arrives. Replacing the map wholesale discarded exactly that,
    // re-hiding the box the customer was about to type in — the reported bug,
    // surviving its own fix.
    setDrafts((prev) => {
      const seeded = seedDrafts(form);
      for (const [key, value] of Object.entries(prev)) {
        if (!(key in seeded)) seeded[key] = value;
      }
      return seeded;
    });
    // Same rule, same reason: the incoming form already reflects every answer
    // that saved, so a "still to answer" line from before that save would be
    // reporting a state the server has already moved past.
    setPressedWithOutstanding(false);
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

  /**
   * ONE POST for any number of answers that must land together.
   *
   * `handleSave` and `handleSavePair` both go through here so a single place
   * owns the error copy and the refresh. Never two `handleSave` calls for a
   * pair: a confirmation that lands while the amount fails reads back as "All
   * for work" and claims the group's full total — see the route's
   * `parseAnswerPair`.
   */
  async function post(body: object) {
    setError(null);
    try {
      const res = await fetch("/api/dashboard/answers", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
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

  /** One field's answer — every control on the page except the paired money box. */
  async function handleSave(answer: AnswerDraft) {
    await post({ ownership, answer });
  }

  /**
   * A group's confirmation AND its work amount, atomically. The route folds
   * both into one rebuild before judging either, and inserts them through a
   * single multi-row statement, so a partial write is impossible.
   */
  async function handleSavePair(confirm: AnswerDraft, amount: AnswerDraft) {
    await post({ ownership, answers: [confirm, amount] });
  }

  const openCards = form.cards.filter(
    (c) => isAlwaysOpen(c) || c.status === "ready_for_draft",
  );
  // Waiting on the SUBBIE. Rendered open, under their own heading — never
  // collapsed behind copy that says we are handling it.
  const yourCards = form.cards.filter(
    (c) => !isAlwaysOpen(c) && AWAITING_CUSTOMER.has(c.status),
  );
  // Waiting on US. Unreachable in production today (no caller supplies
  // `reviewReasons`), kept because `cardStatusFor` still implements it and a
  // future card-level hold has to land somewhere.
  const heldCards = form.cards.filter(
    (c) => !isAlwaysOpen(c) && AWAITING_US.has(c.status),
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
          onSavePair={(confirm, amount) => {
            void handleSavePair(confirm, amount);
          }}
        />
      ))}

      {/* THE SUBBIE'S OWN QUESTIONS, open and named as theirs.
          Rendered exactly like the open cards above — a plain ExpenseCardView
          list, no Collapsible — because the defect this fixes was discoverability:
          eleven answerable cards sat collapsed behind a heading saying we were
          handling them, on rows with no hover, cursor, focus ring or chevron.
          Gabriel, 10 Sep 2026: "I didn't even know they could be clicked!"

          Long is fine. Eleven questions IS eleven questions, and a long page
          beats an invisible one. */}
      {yourCards.length > 0 ? (
        <section
          data-slot="your-questions"
          className="flex flex-col gap-4 rounded-lg border border-border p-3"
        >
          <div>
            <h2 className="font-medium">
              {yourCards.length === 1
                ? FORM_COPY.yoursHeadingOne
                : FORM_COPY.yoursHeadingOther.replace(
                    "{count}",
                    String(yourCards.length),
                  )}
            </h2>
            <p className="text-muted-foreground text-sm">
              {FORM_COPY.yoursHelp}
            </p>
            {/* THE HELD TOTAL LIVES HERE NOW, and it has to: it spans both
                statuses, and the bucket it used to sit in is unreachable in
                production — so leaving it there deleted the figure from every
                real screen. ⚠️ If `needs_review` ever becomes reachable, this
                figure covers BOTH sections and must be split or moved to a
                neutral position rather than left attributed to this one. */}
            {form.heldTotalPence > 0 ? (
              <p className="text-sm">
                Held so far:{" "}
                <span className="font-semibold tabular-nums">
                  {formatPence(form.heldTotalPence)}
                </span>
              </p>
            ) : null}
          </div>
          {yourCards.map((card) => (
            <ExpenseCardView
              key={card.id}
              card={card}
              values={valuesFor(card)}
              onChange={(fieldId, value) => handleChange(card, fieldId, value)}
              onSave={(draft) => {
                void handleSave(draft);
              }}
              onSavePair={(confirm, amount) => {
                void handleSavePair(confirm, amount);
              }}
            />
          ))}
        </section>
      ) : null}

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
            {/* ONLY when the section above did not already show it. The figure
                spans both statuses, so rendering it twice would read as two
                different held totals. */}
            {form.heldTotalPence > 0 && yourCards.length === 0 ? (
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
              {/* AFFORDANCES, not decoration. This trigger shipped carrying
                  layout classes only — no hover, no cursor, no focus ring, no
                  chevron — while the EXCLUDED collapsible below it had an
                  underline. The one bucket needing no action looked more
                  interactive than the ones that did. */}
              <CollapsibleTrigger className="flex w-full cursor-pointer items-center justify-between gap-4 rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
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
                  onSavePair={(confirm, amount) => {
                    void handleSavePair(confirm, amount);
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
        <Button
          onClick={() => {
            // UNCHANGED, and deliberately so: re-reading server state is how a
            // completed form reaches the all-answered branch that owns
            // authorisation. This button files nothing.
            router.refresh();
            // What was missing. With questions outstanding the refresh finds
            // the same state and the screen used to say nothing at all, which
            // reads as a dead button — see FORM_COPY.stillOutstandingOne.
            setPressedWithOutstanding(yourCards.length > 0);
          }}
        >
          {FORM_COPY.confirm}
        </Button>
        {pressedWithOutstanding ? (
          <p role="status" className="text-sm font-medium">
            {yourCards.length === 1
              ? FORM_COPY.stillOutstandingOne
              : FORM_COPY.stillOutstandingOther.replace(
                  "{count}",
                  String(yourCards.length),
                )}
          </p>
        ) : null}
        <p className="text-muted-foreground text-sm">
          {FORM_COPY.confirmFooter}
        </p>
      </div>
    </div>
  );
}
