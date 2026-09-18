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
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Separator } from "@/components/ui/separator";
import type { LedgerRow } from "@/lib/dispositions/ledger";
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
  /**
   * Every payment in this case, across every merchant group — Task 13's
   * mount of the editable ledger behind a card's payment disclosure. Built
   * ONCE by the server page (the same `lineEditableMerchantKeys` computation
   * `POST /api/dashboard/dispositions` makes) and forwarded, unchanged, to
   * every `ExpenseCardView` this page renders, so it is derived once per page
   * rather than once per card.
   *
   * Defaulted to an empty array so every existing caller — including this
   * component's own test suite, none of which builds a ledger — keeps
   * rendering exactly as before: a group with no matching rows discloses
   * nothing behind its trigger.
   */
  ledgerRows?: readonly LedgerRow[];
  /** The token journey uses distinct sweep/interview beats; existing callers keep cards. */
  presentation?: "cards" | "sweep" | "interview";
}

/** Actionable statement cards in the order that protects the most value first. */
export function statementSweepCards(form: ExpenseForm): readonly ExpenseCard[] {
  return form.cards
    .filter(
      (card) =>
        card.id !== "additional_expenses" &&
        card.status === "needs_answer" &&
        !card.askedBelow &&
        // High-confidence proposal groups keep their existing batched
        // confirmation screen. Rendering them here as individual cards would
        // turn the quickest decisions back into one tap per merchant and make
        // the batch appear later as part of the interview.
        !card.fields.some((field) =>
          field.questionId?.startsWith("confirm_batch:"),
        ),
    )
    .sort((a, b) => b.statementTotalPence - a.statementTotalPence);
}

/**
 * The request bodies `POST /api/dashboard/answers` accepts, as a union.
 *
 * ⚠️ NOT `object`. The route checks `body.answers` FIRST and never falls back
 * to `body.answer`, so a body carrying a malformed `answers` is a hard 400 with
 * no second chance — see its own comment. A union makes the malformed body a
 * compile error here instead, which is the only place that can still choose.
 */
type AnswersRequest =
  | { ownership: AnswerOwnership; answer: AnswerDraft }
  | {
      ownership: AnswerOwnership;
      answers: readonly [AnswerDraft, AnswerDraft];
    };

/** The answers a request carries, whichever of the two shapes it is. */
function answersOf(body: AnswersRequest): readonly AnswerDraft[] {
  return "answers" in body ? body.answers : [body.answer];
}

/**
 * Which draft keys a set of answers covers — the fields whose `questionId` the
 * server has just been told about.
 *
 * ⚠️ KEYED BY QUESTION ID, NEVER BY THE CARD THE SAVE CAME FROM. The control
 * that fires a save is not always the field the answer lands on: the
 * home-working toggle has no `questionId` of its own and writes
 * `use_of_home_hours`. Card-scoped clearing looks equivalent and is not — it
 * would clear `additional_expenses:works_from_home` when the customer blurs an
 * ITEM ROW on that same card, so a "Yes" clicked but not yet given its hours
 * would be dropped by the next reseed and the hours field would re-hide. That
 * is this task's own bug, on a different field.
 *
 * A field with a null `questionId` matches nothing here and so stays dirty for
 * the session. `works_from_home` is the only one that can reach that state —
 * `trip_costs` is also null-`questionId` but renders as static text with no
 * `onChange`, so it never becomes dirty at all.
 *
 * The seed can disagree with such a draft only where the customer's own click
 * is the LATER statement, which is why leaving it dirty is the safe direction.
 * There is one reachable disagreement: click "Yes", then type `0` into the
 * hours box. `BoundedNumberControl` accepts 0 and posts `hoursPerMonth: 0`,
 * `buildExpenseForm` derives `worksFromHome` from `hours > 0` and seeds "no",
 * and the dirty draft still says "yes" — so the toggle reads Yes above a 0.
 * DISPLAY-ONLY, no claim effect: the toggle posts nothing by itself, and
 * `useOfHomeMonthlyRate` withholds the allowance below the 25-hour floor on
 * either reading. A reload corrects the display, because `dirtyKeys` is
 * component state and no client state survives a navigation.
 */
function draftKeysForAnswers(
  form: ExpenseForm,
  answers: readonly AnswerDraft[],
): readonly string[] {
  const answered = new Set(answers.map((a) => a.questionId));
  const keys: string[] = [];
  for (const card of form.cards) {
    for (const field of card.fields) {
      if (field.questionId !== null && answered.has(field.questionId)) {
        keys.push(`${card.id}:${field.id}`);
      }
    }
  }
  return keys;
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

export function ExpenseFormPage({
  ownership,
  form,
  ledgerRows = [],
  presentation = "cards",
}: ExpenseFormPageProps) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  /**
   * Whether "Confirm answers" has been pressed since outstanding work last
   * went to zero. The VISIBLE message is a derived value below
   * (`showOutstanding`), not this flag directly — see Task 16.
   */
  const [pressedWithOutstanding, setPressedWithOutstanding] = useState(false);
  const [lastSweepCardId, setLastSweepCardId] = useState<string | null>(null);
  const [revisitingLast, setRevisitingLast] = useState(false);
  /** The "your questions" section, so the button can move focus into it. */
  const yourQuestionsRef = useRef<HTMLElement | null>(null);

  // Re-seed the draft map whenever a NEW `form` prop arrives (after a save
  // triggers `router.refresh()`) — the same "re-seed on a fresh server prop"
  // rule QuestionRunner's own `questions` prop follows, and for the same
  // reason: the incoming `form` reflects every answer that actually saved.
  // MERGED rather than replaced — see the branch below.
  const [seededFor, setSeededFor] = useState(form);
  const [drafts, setDrafts] = useState<Record<string, CardAnswerValue>>(() =>
    seedDrafts(form),
  );
  /**
   * The draft keys the customer has TOUCHED since the last successful save —
   * the only ones a fresh server seed does not overwrite.
   *
   * ⛔ "STALE" MEANS "NOT TOUCHED SINCE THE LAST SAVE", NOT "THE SERVER HAS AN
   * OPINION". The first rule here was the latter, and it reproduced the
   * reported bug on any group already stored as ALL: the customer picks "Some
   * for work" (which deliberately saves nothing), ANY other card's save fires
   * `router.refresh()`, the seed still says "all" because that is what is
   * stored, the server "wins", and the choice snaps back with the amount box
   * gone — verbatim the customer's report, on a page where working down the
   * cards fires refreshes constantly. A draft made one interaction ago is not
   * stale.
   *
   * Cleared per key by `post` when a request carrying that field's question
   * lands, so a saved answer goes back to being the server's to own.
   */
  const [dirtyKeys, setDirtyKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  if (seededFor !== form) {
    setSeededFor(form);
    // ⚠️ MERGE, NOT REPLACE — and the merge is keyed on DIRTINESS, not on what
    // the server happens to hold. A saved answer is the truth and an untouched
    // draft must lose to it, including when the server's answer is now NOTHING:
    // a group whose lines changed has its answers demoted to `field.suggestion`
    // (`splitByScope`), and preserving the old draft through that would show
    // "you previously said X — please check it again" above a control already
    // showing X, with the old figure still in the money box for a blur to
    // re-post against the new scope.
    //
    // A key the customer has touched since their last save is a different
    // thing entirely: it is what they are in the middle of saying. "Some for
    // work" lives exactly there — it reveals the amount box and stores nothing
    // until the figure arrives (`choiceAnswerDraft`) — so a reseed that drops
    // it re-hides the box the customer was about to type in.
    setDrafts((prev) => {
      const seeded = seedDrafts(form);
      for (const key of dirtyKeys) {
        const value = prev[key];
        if (value !== undefined) seeded[key] = value;
      }
      return seeded;
    });
    // ⚠️ `pressedWithOutstanding` is NOT reset here, and that is the fix. This
    // branch exists to reseed DRAFTS from a fresh server prop; clearing the
    // message with it made the count flash and vanish on the very refresh the
    // button itself triggers — indistinguishable from a dead button, which is
    // exactly the defect this line was added to fix in the first place. It
    // clears below, when the outstanding count actually reaches zero
    // (`showOutstanding` is derived from `yourCards.length`, not stored).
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
    // Touched, whichever way — this is the ONLY thing that marks a key dirty,
    // so "dirty" means precisely "the customer has changed this since their
    // last save". A cleared field (`value === null`) leaves no draft to
    // preserve, so marking it changes nothing today; it is marked anyway
    // because the alternative is a definition of "touched" with an exception
    // in it.
    setDirtyKeys((prev) => new Set(prev).add(key));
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
  async function post(body: AnswersRequest) {
    setError(null);
    try {
      const res = await fetch("/api/dashboard/answers", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        setError(
          "We couldn't save that answer. Please try again, or come back later and we'll ask again.",
        );
        return;
      }
    } catch {
      setError(
        "Network error. Please try again, or come back later and we'll ask again.",
      );
      return;
    }
    // SAVED, so these keys go back to being the server's to own — the refresh
    // below will re-seed them from what actually landed. Only on success: a
    // failed save must leave the customer's value on screen AND still winning
    // the next reseed, or a refresh triggered elsewhere would silently revert
    // the value they can see the error about.
    //
    // ⚠️ KNOWN, NARROW RACE, deliberately left open: the keys are cleared here,
    // BEFORE this request's own refresh has produced a form. A refresh already
    // in flight from an EARLIER card's save can land in that window, reseed
    // from a form that does not yet contain what was just posted, and — the
    // keys no longer being dirty — close the amount box. It needs the customer
    // to act on two cards inside one server round trip, unlike the reset this
    // task fixed, which was deterministic. Closing it properly means clearing a
    // key only once a form ARRIVES carrying its answer, which is a bigger
    // change to how the reseed is driven than belongs alongside the fix; it is
    // recorded here rather than rediscovered as a mystery.
    const saved = draftKeysForAnswers(form, answersOf(body));
    setDirtyKeys((prev) => {
      const next = new Set(prev);
      for (const key of saved) next.delete(key);
      return next;
    });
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

  // ⚠️ Task 14: "Anything else?" NO LONGER shares this bucket — it is its own
  // slot below, rendered last of the answerable sections (spec §6.1: open →
  // your questions → held → "Anything else?" → excluded). Splitting it out is
  // a REORDER only; `isAlwaysOpen` still decides whether it renders open at
  // all, and that must keep returning true (see its own doc — a collapsed
  // "Anything else?" makes an hours answer write-once).
  const openCards = form.cards.filter(
    (c) => !isAlwaysOpen(c) && c.status === "ready_for_draft",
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
  // The one always-open card, in its own slot now — see the reorder note
  // above. `find`, not `filter`: `isAlwaysOpen` matches exactly one card id.
  const anythingElseCard = form.cards.find(isAlwaysOpen) ?? null;
  // DERIVED, not stored. The flag records only that the button was pressed
  // while something was outstanding; the message shows while that is true AND
  // work is genuinely still outstanding, so an answer landing (which shrinks
  // `yourCards` on the next `form` prop) clears it with no second piece of
  // state to keep in step.
  const showOutstanding = pressedWithOutstanding && yourCards.length > 0;

  const sweepCards = statementSweepCards(form);
  const [initialSweepTotal] = useState(sweepCards.length);
  const sweepTotal = Math.max(initialSweepTotal, sweepCards.length);
  const normalSweepCard = sweepCards[0] ?? null;
  const previousSweepCard = lastSweepCardId
    ? (form.cards.find((card) => card.id === lastSweepCardId) ?? null)
    : null;
  const sweepCard = revisitingLast ? previousSweepCard : normalSweepCard;

  if (presentation === "sweep") {
    if (!sweepCard) return null;
    const position = Math.max(1, sweepTotal - sweepCards.length + 1);
    const save = (draft: AnswerDraft) => {
      setLastSweepCardId(sweepCard.id);
      setRevisitingLast(false);
      void handleSave(draft);
    };
    const savePair = (confirm: AnswerDraft, amount: AnswerDraft) => {
      setLastSweepCardId(sweepCard.id);
      setRevisitingLast(false);
      void handleSavePair(confirm, amount);
    };

    return (
      <section
        className="flex flex-col gap-4"
        aria-label="Statement spending review"
      >
        <div className="flex items-center justify-between gap-4 text-sm font-medium">
          <span>
            {position} of {sweepTotal}
          </span>
          <span>{sweepCards.length} left</span>
        </div>
        <div
          role="progressbar"
          aria-label="Statement decisions"
          aria-valuemin={0}
          aria-valuemax={sweepTotal}
          aria-valuenow={Math.max(0, position - 1)}
          className="bg-muted h-2 overflow-hidden rounded-full"
        >
          <div
            className="bg-primary h-full rounded-full transition-[width] motion-reduce:transition-none"
            style={{ width: `${((position - 1) / sweepTotal) * 100}%` }}
          />
        </div>
        {error ? (
          <p role="alert" className="font-medium text-destructive text-sm">
            {error}
          </p>
        ) : null}
        {lastSweepCardId && !revisitingLast ? (
          <div
            className="bg-muted flex items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm"
            role="status"
          >
            <span>Answer saved.</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setRevisitingLast(true)}
            >
              Undo
            </Button>
          </div>
        ) : null}
        {revisitingLast ? (
          <Button
            type="button"
            variant="ghost"
            className="self-start"
            onClick={() => setRevisitingLast(false)}
          >
            Back to review
          </Button>
        ) : null}
        <ExpenseCardView
          card={sweepCard}
          values={valuesFor(sweepCard)}
          onChange={(fieldId, value) => handleChange(sweepCard, fieldId, value)}
          onSave={save}
          onSavePair={savePair}
          ledgerRows={ledgerRows}
          ownership={ownership}
        />
      </section>
    );
  }

  if (presentation === "interview") {
    if (!anythingElseCard) return null;
    return (
      <section className="flex flex-col gap-4" aria-label="Other costs">
        <ExpenseCardView
          card={anythingElseCard}
          values={valuesFor(anythingElseCard)}
          onChange={(fieldId, value) =>
            handleChange(anythingElseCard, fieldId, value)
          }
          onSave={(draft) => void handleSave(draft)}
          onSavePair={(confirm, amount) => void handleSavePair(confirm, amount)}
          ledgerRows={ledgerRows}
          ownership={ownership}
        />
      </section>
    );
  }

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
          ledgerRows={ledgerRows}
          ownership={ownership}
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
      {yourCards.length > 0 ? <Separator /> : null}
      {yourCards.length > 0 ? (
        <section
          ref={yourQuestionsRef}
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
              ledgerRows={ledgerRows}
              ownership={ownership}
            />
          ))}
        </section>
      ) : null}

      {heldCards.length > 0 ? <Separator /> : null}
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
                  ledgerRows={ledgerRows}
                  ownership={ownership}
                />
              </CollapsibleContent>
            </Collapsible>
          ))}
        </section>
      ) : null}

      {/* Task 14 — spec §6.1's own order: "Anything else?" sits LAST of the
          answerable cards, immediately before the excluded section, never
          folded into `openCards` where it used to render first. Still always
          open (`isAlwaysOpen`, unchanged) — see that function's own doc for
          why: this is a REORDER, never a change to whether the card is
          collapsible. */}
      {anythingElseCard !== null ? (
        <>
          <Separator />
          <ExpenseCardView
            key={anythingElseCard.id}
            card={anythingElseCard}
            values={valuesFor(anythingElseCard)}
            onChange={(fieldId, value) =>
              handleChange(anythingElseCard, fieldId, value)
            }
            onSave={(draft) => {
              void handleSave(draft);
            }}
            onSavePair={(confirm, amount) => {
              void handleSavePair(confirm, amount);
            }}
            ledgerRows={ledgerRows}
            ownership={ownership}
          />
        </>
      ) : null}

      {/* Rich's own screenshot: excluded groups get their own cards, with the
          payments behind them and a way to put a wrong exclusion right —
          never a bare list of title-and-amount. Still collapsed by default:
          this is the one section with nothing outstanding. */}
      {excludedCards.length > 0 ? <Separator /> : null}
      {excludedCards.length > 0 ? (
        <Collapsible data-slot="excluded-expenses">
          <CollapsibleTrigger className="text-muted-foreground text-sm underline underline-offset-4">
            {FORM_COPY.excludedHeading} ({excludedCards.length})
          </CollapsibleTrigger>
          <CollapsibleContent className="flex flex-col gap-4 pt-2">
            <p className="text-muted-foreground text-sm">
              {FORM_COPY.excludedHelp}
            </p>
            {excludedCards.map((card) => (
              <ExpenseCardView
                key={card.id}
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
                ledgerRows={ledgerRows}
                ownership={ownership}
              />
            ))}
          </CollapsibleContent>
        </Collapsible>
      ) : null}

      <div className="flex flex-col gap-1">
        {/* Confirms the FORM, never files anything (FORM_COPY is regulated
            copy — see its own module doc). Re-checking the server state is
            enough to move a fully-answered case on to authorisation. */}
        <Button
          onClick={() => {
            // ⚠️ ENABLED, NOT DISABLED, deliberately. A disabled button tells
            // the customer they are stuck without telling them why, and the
            // reasons — one per outstanding card, however many that is — are
            // off-screen. `router.refresh()` stays — that is
            // how a completed form reaches the all-answered branch that owns
            // authorisation, and this button files nothing. Moving focus
            // turns the same information (count + highlighted cards) into an
            // action instead.
            router.refresh();
            setPressedWithOutstanding(yourCards.length > 0);
            // The first card's ACTUAL question control — never its first
            // focusable element. `ExpenseCardView` renders `GroupLines`
            // (a "See the N payments" disclosure `<button>`) BEFORE the
            // field controls, and a production group always has at least
            // one line (`GroupLines`'s own invariant), so an unscoped
            // selector lands there on every real card, not on anything the
            // customer can answer. Scoping to the first card, then to a
            // `data-slot="field"` wrapper (only `FieldRow`'s own `<Field>`
            // carries it — `GroupLines` and its `StatementLink` button do
            // not), reaches past that disclosure. `[role="radio"]` is
            // required because Base UI's radio puts that role on a `<span>`,
            // never on the hidden native `<input>`. `focus()` rather than
            // `scrollIntoView()`: it scrolls too, and unlike a scroll it also
            // works for someone using a keyboard or a screen reader, who get
            // nothing from a scroll alone.
            yourQuestionsRef.current
              ?.querySelector<HTMLElement>('[data-slot="expense-card"]')
              ?.querySelector<HTMLElement>(
                '[data-slot="field"] :is(input, select, button, [role="radio"], [role="combobox"])',
              )
              ?.focus();
          }}
        >
          {FORM_COPY.confirm}
        </Button>
        {showOutstanding ? (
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
