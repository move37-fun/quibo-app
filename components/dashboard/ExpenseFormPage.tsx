"use client";

import { ChevronDown } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { LiveQuestionsFlow } from "@/components/dashboard/QuestionRunner";
import {
  ConfirmAnswersAction,
  type FormIssue,
  FormValidationField,
  FormValidationScope,
  QuestionsFormNavigation,
  useFormNavigation,
  useFormValidation,
} from "@/components/dashboard/QuestionsFormNavigation";
import {
  RevisionFields,
  useRevisionFetch,
} from "@/components/return-revisions/RevisionContext";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { VanSetup } from "@/components/upload/VanSetup";
import type { LedgerRow } from "@/lib/dispositions/ledger";
import type { DispositionEdit } from "@/lib/dispositions/store";
import type { Proposal } from "@/lib/expense-categorize/types";
import { CARD_TITLES, FORM_COPY, formatPence } from "@/lib/expense-form/copy";
import { excludedReviewSummary } from "@/lib/expense-form/excluded-review-summary";
import { visibleCardFields } from "@/lib/expense-form/fields";
import {
  REVIEW_COST_GROUPS,
  type ReviewCostGroupId,
} from "@/lib/expense-form/manual-costs";
import { asWorkUsePercent } from "@/lib/expense-form/percent";
import {
  mergeTravelFoodSummaries,
  reviewGroupSummaries,
} from "@/lib/expense-form/review-group-summary";
import {
  excludedReviewGroups,
  isAiExcludedCard,
  mergeTravelFoodGroups,
  reviewGroupForCard,
  reviewGroups,
  TRAVEL_FOOD_LABEL,
} from "@/lib/expense-form/review-groups";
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
 * ⛔ CARDS ARE BUCKETED BY `presentationCategory`, NEVER BY `card.status`.
 * They used to split three ways on status (open / the subbie's own questions /
 * held), which made every save move a card between two rendered sections: the
 * refresh above hands down a form where the answered card is `ready_for_draft`
 * instead of `needs_answer`, so it left one section, appeared in another, and
 * jumped up the page away from the control that had just been used. A card's
 * category is decided by the classifier and no answer can change it, so
 * bucketing on it keeps a card where the subbie left it.
 *
 * A customer's "All personal" answer stays in its original category, with a
 * zero-counted flag and the same control available to reverse it. Only AI-origin
 * exclusions move to the separate "Not counted as expenses" section.
 *
 * Two slots stay OUTSIDE the category groups, both because they are
 * cross-category and would lose their meaning filed under one heading:
 *  - "Anything else?" — independently expandable, last of the answerable cards.
 *  - EXCLUDED, in its own collapsed section — nothing to answer, just a total.
 */
import { reviewProgress } from "@/lib/expense-form/review-progress";
import { reviewTotals } from "@/lib/expense-form/review-totals";
import { statementSweepCards } from "@/lib/expense-form/sweep";
import {
  ALWAYS_OPEN_CARD_ID,
  type CardAnswerValue,
  type CardField,
  type ExpenseCard,
  type ExpenseForm,
  type PresentationCategory,
} from "@/lib/expense-form/types";
import type { AnswerOwnership } from "@/lib/live-questions/answer-ownership";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import type { Vehicle } from "@/lib/live-questions/method-lock";
import type { AnswerDraft, Question } from "@/lib/live-questions/types";
import type { VanDetailsAnswer } from "@/lib/live-questions/van-setup";
import { CategoryCardGroup } from "./CategoryCardGroup";
import {
  categoryAnswerDraft,
  confirmAnswerDraft,
  ExpenseCardView,
} from "./ExpenseCardView";
import { ManualCostsControl } from "./ManualCostsControl";
import { QuestionSection } from "./QuestionSection";
import { type QuestionStep, QuestionSteps } from "./QuestionSteps";
import { ReviewSummaryRail } from "./ReviewSummaryRail";
import { StayAwayQuestion } from "./StayAwayQuestion";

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
  proposals?: readonly Proposal[];
  applied?: AppliedAnswers;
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
  /** The HTML-inspired single-page review shares the existing card and answer logic. */
  presentation?: "cards" | "sweep" | "interview" | "review";
  financeProvider?: string | null;
  vanSetup?: {
    van: Vehicle | null;
    decided: boolean;
    privateUsePercent: number | null;
    details: VanDetailsAnswer | null;
    taxYear: string | null;
  };
  /** Outstanding van follow-ups, placed inside Van costs instead of the lower runner. */
  vanQuestions?: readonly Question[];
  vanPurchasePence?: number;
  manualVanEligible?: boolean;
  requiredQuestions?: readonly Question[];
  remainingQuestions?: readonly Question[];
  externallyHandledQuestions?: readonly Question[];
  continuationBlockedReason?: string;
  /** Server-approved destination once every required question is answered. */
  nextStepHref?: string;
  /** Development preview only: stores sample answers in the preview tab. */
  onSaveRequest?: (answers: readonly AnswerDraft[]) => Promise<boolean>;
  /** Development preview only: saves sample payment corrections in browser state. */
  onSaveDispositions?: (edits: readonly DispositionEdit[]) => Promise<boolean>;
}

// Kept as a re-export for existing component callers and tests. The Questions
// server page imports the helper from its server-safe module directly.
export { statementSweepCards } from "@/lib/expense-form/sweep";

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
 * Every card the SUBBIE still owes an answer on, in `build.ts`'s own order.
 *
 * ⛔ `needs_answer` ONLY, never "anything held". `needs_answer` means the
 * CUSTOMER must act; `needs_review` means WE must, and in production only the
 * first occurs (no caller supplies `reviewReasons` — lib/expense-form/status.ts).
 * A count covering both would tell a subbie to answer something only we can
 * move. That conflation is the defect observed live on 10 Sep 2026: 19
 * proposals, eleven answerable cards filed under "Still being checked" with a
 * £0.00 total, read as a failed parse by the person who built the pipeline
 * when it had completed perfectly.
 *
 * "Anything else?" is optional and never outstanding — see `isAlwaysOpen`.
 *
 * Drives the confirm button's count, its message and its focus target. It is
 * NOT a rendering bucket: cards render by category (see the module doc), so
 * nothing here can move a card between sections.
 */
function outstandingCardsOf(form: ExpenseForm): readonly ExpenseCard[] {
  return form.cards.filter(
    (card) => !isAlwaysOpen(card) && card.status === "needs_answer",
  );
}

/** Optional extra costs always remain open and editable. */
function isAlwaysOpen(card: ExpenseCard): boolean {
  return card.id === ALWAYS_OPEN_CARD_ID;
}

function ExpenseFormPageBody(props: ExpenseFormPageProps) {
  const navigation = useFormNavigation();
  return navigation ? (
    <ExpenseFormBody {...props} />
  ) : (
    <QuestionsFormNavigation>
      <ExpenseFormBody {...props} />
    </QuestionsFormNavigation>
  );
}

function ExpenseFormBody({
  ownership,
  form,
  proposals,
  applied,
  ledgerRows = [],
  presentation = "cards",
  financeProvider = null,
  vanSetup,
  vanQuestions = [],
  vanPurchasePence = 0,
  manualVanEligible = false,
  requiredQuestions = [],
  remainingQuestions = [],
  externallyHandledQuestions = [],
  continuationBlockedReason,
  nextStepHref,
  onSaveRequest,
  onSaveDispositions,
}: ExpenseFormPageProps) {
  const revisionFetch = useRevisionFetch();
  const router = useRouter();
  const [pendingSaves, setPendingSaves] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [usesVanDraft, setUsesVanDraft] = useState<boolean | null>(
    vanSetup?.decided ? vanSetup.van !== null : null,
  );
  const [staysAwayDraft, setStaysAwayDraft] = useState<boolean | null>(
    form.staysAway ?? null,
  );
  useEffect(() => {
    setUsesVanDraft(vanSetup?.decided ? vanSetup.van !== null : null);
  }, [vanSetup?.decided, vanSetup?.van]);
  useEffect(() => setStaysAwayDraft(form.staysAway ?? null), [form.staysAway]);
  /**
   * Whether "Confirm answers" has been pressed since outstanding work last
   * went to zero. The VISIBLE message is a derived value below
   * (`showOutstanding`), not this flag directly — see Task 16.
   */
  const [pressedWithOutstanding, setPressedWithOutstanding] = useState(false);
  const [lastSweepCardId, setLastSweepCardId] = useState<string | null>(null);
  const [revisitingLast, setRevisitingLast] = useState(false);
  /** The category groups, so the confirm button can move focus into one. */
  const cardsRef = useRef<HTMLDivElement | null>(null);
  /**
   * Which step the subbie is on.
   *
   * ⚠️ NULL MEANS "NOT CHOSEN YET", never step zero. The default below is the
   * first step with work outstanding, which cannot be computed here (the
   * form is not grouped yet) and must not be recomputed on every render
   * either: landing an answer clears that step's count, and a derived default
   * would then jump the subbie forward off the card they had just answered.
   */
  const [activeStepId, setActiveStepId] = useState<string | null>(null);
  const [reviewSearch, setReviewSearch] = useState("");
  const [reviewFilter, setReviewFilter] = useState<"all" | "todo" | "done">(
    "all",
  );
  const [excludedOpen, setExcludedOpen] = useState(false);
  const [revealTarget, setRevealTarget] = useState<{
    groupId: ReviewCostGroupId | "excluded";
    cardId?: string;
    manualId?: string;
  } | null>(null);

  function revealGroup(
    groupId: ReviewCostGroupId,
    cardId?: string,
    manualId?: string,
  ) {
    setReviewFilter("all");
    setReviewSearch("");
    setRevealTarget({ groupId, cardId, manualId });
  }

  function revealExcluded(cardId: string) {
    setReviewFilter("all");
    setReviewSearch("");
    setExcludedOpen(true);
    setRevealTarget({ groupId: "excluded", cardId });
  }

  useLayoutEffect(() => {
    if (!revealTarget) return;
    const group = document.getElementById(`review-${revealTarget.groupId}`);
    const focusTarget = revealTarget.cardId
      ? group?.querySelector<HTMLElement>(
          `[data-merchant-focus="${CSS.escape(revealTarget.cardId)}"]`,
        )
      : revealTarget.manualId
        ? document.getElementById(`manual-cost-${revealTarget.manualId}`)
        : group?.querySelector<HTMLElement>("[data-category-trigger]");
    if (!focusTarget) return;
    const reduce =
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const scrollTarget =
      revealTarget.cardId || revealTarget.manualId ? focusTarget : group;
    scrollTarget?.scrollIntoView?.({
      behavior: reduce ? "auto" : "smooth",
      block: scrollTarget === group ? "start" : "center",
    });
    focusTarget.focus({ preventScroll: true });
    const timer = window.setTimeout(() => setRevealTarget(null), 0);
    return () => window.clearTimeout(timer);
  }, [revealTarget]);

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
    setPendingSaves((count) => count + 1);
    try {
      const ok = onSaveRequest
        ? await onSaveRequest(answersOf(body))
        : (
            await revisionFetch("/api/dashboard/answers", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(body),
            })
          ).ok;
      if (!ok) {
        setError(
          "We couldn't save that answer. Please try again, or come back later and we'll ask again.",
        );
        return false;
      }
    } catch {
      setError(
        "Network error. Please try again, or come back later and we'll ask again.",
      );
      return false;
    } finally {
      setPendingSaves((count) => count - 1);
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
    if (!onSaveRequest) router.refresh();
    return true;
  }

  /** One field's answer — every control on the page except the paired money box. */
  async function handleSave(answer: AnswerDraft) {
    return await post({ ownership, answer });
  }

  /**
   * A group's confirmation AND its work amount, atomically. The route folds
   * both into one rebuild before judging either, and inserts them through a
   * single multi-row statement, so a partial write is impossible.
   */
  async function handleSavePair(confirm: AnswerDraft, amount: AnswerDraft) {
    await post({ ownership, answers: [confirm, amount] });
  }

  const savePhoneDefault = useEffectEvent(
    (card: ExpenseCard, confirm: CardField, share: CardField) => {
      const percent = asWorkUsePercent(50);
      if (percent === null || !confirm.questionId || !share.questionId) return;
      handleChange(card, confirm.id, { kind: "choice", value: "some" });
      handleChange(card, share.id, { kind: "work_use_percent", percent });
      void handleSavePair(
        confirmAnswerDraft(card, confirm.questionId, "some"),
        {
          questionId: share.questionId,
          kind: "apportionment_work_use",
          merchantKey: card.groups[0].merchantKey,
          workUsePercent: percent,
        },
      );
    },
  );
  const appliedPhoneDefaults = useRef(new Set<string>());
  useEffect(() => {
    if (presentation !== "review") return;
    for (const card of form.cards) {
      if (
        card.presentationCategory !== "phone" ||
        card.claimCategory !== "phone_and_internet" ||
        card.status !== "needs_answer" ||
        appliedPhoneDefaults.current.has(card.id)
      )
        continue;
      const confirm = card.fields.find(
        (field) => field.id === "phone_business_use",
      );
      const share = card.fields.find(
        (field) => field.id === "work_use_percent",
      );
      if (
        !confirm?.questionId ||
        !share?.questionId ||
        confirm.answer !== null ||
        share.answer !== null ||
        confirm.suggestion !== null ||
        share.suggestion !== null ||
        dirtyKeys.has(`${card.id}:${confirm.id}`) ||
        dirtyKeys.has(`${card.id}:${share.id}`)
      )
        continue;
      // The displayed default must become a real, atomic merchant confirmation
      // and share, so every phone bill counts at 50% without individual ticks.
      // Attempt once per mount: failures use the normal save error and can be
      // retried by editing/blurring the percentage, without a refresh loop.
      appliedPhoneDefaults.current.add(card.id);
      savePhoneDefault(card, confirm, share);
    }
  }, [form, presentation, dirtyKeys]);

  const saveExcludedDefault = useEffectEvent(
    (card: ExpenseCard, field: CardField) => {
      if (!field.questionId) return;
      if (field.control === "cash_withdrawal") {
        const answer = {
          kind: "cash_withdrawal" as const,
          category: null,
          spentPence: 0,
        };
        handleChange(card, field.id, answer);
        void handleSave({ questionId: field.questionId, ...answer });
      } else {
        handleChange(card, field.id, { kind: "category", category: null });
        void handleSave(categoryAnswerDraft(field.questionId, null));
      }
    },
  );
  const appliedExclusionDefaults = useRef(new Set<string>());
  useEffect(() => {
    if (presentation !== "review") return;
    for (const card of form.cards) {
      if (
        !isAiExcludedCard(card) ||
        card.status !== "needs_answer" ||
        appliedExclusionDefaults.current.has(card.id)
      )
        continue;
      const field = card.fields.find(
        (candidate) =>
          candidate.control === "category" ||
          candidate.control === "cash_withdrawal",
      );
      if (
        !field?.questionId ||
        field.answer !== null ||
        dirtyKeys.has(`${card.id}:${field.id}`)
      )
        continue;
      // Exclusions require no customer action. Persist the reversible default
      // through the normal answer path so server questions and the Form gate
      // agree with the dropdown and count, without claiming any of this spend.
      // Attempt once, using the standard save error rather than a retry loop.
      appliedExclusionDefaults.current.add(card.id);
      saveExcludedDefault(card, field);
    }
  }, [form, presentation, dirtyKeys]);

  // ⚠️ BUCKETED BY CATEGORY, NOT BY STATUS, AND THAT IS THE FIX — see the
  // module doc for the jump this removes. `presentationCategory` is decided by
  // the classifier and no answer can change it, so a card saved here stays in
  // the group it was saved from, under the same DOM parent.
  //
  // ⛔ TWO PASSES, AND THE SPLIT IS THE WHOLE POINT. The ORDER pass runs over
  // every card, INCLUDING excluded ones; only the FILL pass skips them. Doing
  // both at once ordered the categories by their first SURVIVING card, and
  // because `build.ts` interleaves categories, declining one card could
  // re-sort the page: `[Screwfix(tools), Arco(clothing), Travis(tools)]`
  // yields `[tools, clothing]`, but decline Screwfix and it yields
  // `[clothing, tools]` — a category the subbie never touched jumps above one
  // they did, taking every card in it. That is this task's own defect one
  // level up, and the remount tests cannot see it: React reorders keyed
  // children by MOVING nodes, so identity survives while the page visibly
  // re-sorts. `presentationCategory` is build-time and stable, so ordering on
  // it is immune to answers.
  //
  // ⚠️ NOT a hardcoded `PresentationCategory` list. `build.ts`'s emission
  // order encodes a deliberate value ordering, and a constant here would
  // throw it away and need keeping in step by hand.
  const order: PresentationCategory[] = [];
  const grouped = new Map<PresentationCategory, ExpenseCard[]>();
  for (const card of form.cards) {
    // ⛔ "Anything else?" KEEPS ITS OWN SLOT BELOW, and is left out of the
    // ordering too: it is cross-category by definition (any cost the
    // statements missed), so filing it under one category's heading would
    // state something untrue about it. `isAlwaysOpen` still decides whether it
    // renders open for adding or editing extra costs.
    if (isAlwaysOpen(card)) continue;
    if (!grouped.has(card.presentationCategory)) {
      order.push(card.presentationCategory);
      grouped.set(card.presentationCategory, []);
    }
    // AI-left-out costs have their own reason groups. A customer's own decline
    // keeps this category and its reversible All personal control.
    if (isAiExcludedCard(card) && card.status !== "needs_answer") continue;
    grouped.get(card.presentationCategory)?.push(card);
  }
  // Empties dropped: a category whose every card is excluded has nothing to
  // show, and an empty group would render a trigger onto nothing.
  const categories = order
    .map((category) => [category, grouped.get(category) ?? []] as const)
    .filter(([, cards]) => cards.length > 0);

  const excludedCards = form.cards.filter(
    (card) => isAiExcludedCard(card) && card.status !== "needs_answer",
  );
  // Task 14's reorder, unchanged: the one always-open card sits last of the
  // answerable slots. `find`, not `filter`: `isAlwaysOpen` matches exactly one
  // card id.
  const anythingElseCard = form.cards.find(isAlwaysOpen) ?? null;
  const otherCostsCard = anythingElseCard
    ? {
        ...anythingElseCard,
        fields: anythingElseCard.fields.filter((field) => field.id === "items"),
      }
    : null;
  const outstandingCards = outstandingCardsOf(form);
  /**
   * How many cards in a set still need an answer.
   *
   * ⚠️ THE SAME PREDICATE THE CONFIRM BUTTON COUNTS ON (`outstandingCardsOf`),
   * applied per step rather than per page, so the panel's counts and the
   * button's total cannot disagree about what "left to answer" means.
   */
  const outstandingIn = (cards: readonly ExpenseCard[]) =>
    cards.filter((c) => !isAlwaysOpen(c) && c.status === "needs_answer").length;
  // DERIVED, not stored. The flag records only that the button was pressed
  // while something was outstanding; the message shows while that is true AND
  // work is genuinely still outstanding, so an answer landing (which shrinks
  // this list on the next `form` prop) clears it with no second piece of state
  // to keep in step.
  const showOutstanding = pressedWithOutstanding && outstandingCards.length > 0;
  /** The card the confirm button moves focus to — the first one still owed. */
  const firstOutstandingCard = outstandingCards[0] ?? null;

  const sweepCards = statementSweepCards(form);
  const [initialSweepTotal] = useState(sweepCards.length);
  const sweepTotal = Math.max(initialSweepTotal, sweepCards.length);
  const normalSweepCard = sweepCards[0] ?? null;
  const previousSweepCard = lastSweepCardId
    ? (form.cards.find((card) => card.id === lastSweepCardId) ?? null)
    : null;
  const sweepCard = revisitingLast ? previousSweepCard : normalSweepCard;

  const formNavigation = useFormValidation(() => {
    if (presentation !== "review") return [];
    const issues: FormIssue[] = [];
    const revealCard = (card: ExpenseCard) => () =>
      isAiExcludedCard(card)
        ? revealExcluded(card.id)
        : revealGroup(reviewGroupForCard(card), card.id);
    for (const card of form.cards) {
      const fields = visibleCardFields(card.fields, valuesFor(card));
      const missing = fields.filter(
        (field) =>
          field.questionId !== null &&
          (dirtyKeys.has(`${card.id}:${field.id}`) ||
            (!isAlwaysOpen(card) &&
              card.status === "needs_answer" &&
              field.answer === null)),
      );
      for (const field of missing) {
        issues.push({
          target: `validation-${card.id}-${field.id}`,
          message: `Answer “${field.label}” for ${card.merchants.join(", ") || card.title}.`,
          reveal: revealCard(card),
        });
      }
      if (
        !isAlwaysOpen(card) &&
        card.status === "needs_answer" &&
        missing.length === 0 &&
        !card.askedBelow
      ) {
        issues.push({
          target: `validation-card-${card.id}`,
          message: `Check the work payments for ${card.merchants.join(", ") || card.title}.`,
          reveal: revealCard(card),
        });
      }
    }
    const elsewhere = new Set(
      externallyHandledQuestions.map((question) => question.id),
    );
    const reachable = new Set(
      form.cards.flatMap((card) =>
        card.fields.map((field) => field.questionId),
      ),
    );
    const questions = new Map(
      [...requiredQuestions, ...remainingQuestions].map((question) => [
        question.id,
        question,
      ]),
    );
    for (const question of questions.values()) {
      if (elsewhere.has(question.id) || reachable.has(question.id)) continue;
      const inVan = vanQuestions.some((item) => item.id === question.id);
      const labels: Partial<Record<Question["kind"], string>> = {
        turnover_declared: "your turnover and CIS deducted",
        cis_materials_declared: "the materials shown on your CIS statements",
        vehicle_roster: "whether you use a van for work",
        motor_method: "your vehicle expense method",
        vehicle_private_use: "your vehicle's work-use percentage",
        stays_away: "whether you stayed away for work",
      };
      issues.push({
        target: inVan
          ? "validation-van-followups"
          : question.kind === "stays_away"
            ? "validation-stays-away"
            : "return-questions",
        message: `Answer the question about ${labels[question.kind] ?? question.kind.replaceAll("_", " ")}.`,
        reveal: inVan
          ? () => revealGroup("van")
          : question.kind === "stays_away"
            ? () => revealGroup("travel_and_accommodation")
            : undefined,
      });
    }
    if (continuationBlockedReason)
      issues.push({
        target: "cis-review-validation",
        message: continuationBlockedReason,
      });
    if (pendingSaves > 0)
      issues.push({
        target: "expense-review",
        message:
          "Your answers are still saving. Wait for them to finish before continuing to Form.",
      });
    if (error) issues.push({ target: "expense-review", message: error });
    return issues;
  });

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

  /**
   * The steps, in the builder's own order: one per category, then the
   * always-open "Anything else?" card, then the excluded section.
   *
   * ⚠️ THE ORDER IS SPEC §6.1's AND IS NOT THE PANEL'S TO CHANGE. "Anything
   * else?" is cross-category by definition, so it sits last of the answerable
   * steps rather than under a category heading; the excluded section spans
   * every category at once and sits after it. Both were already in this order
   * down the page, and turning the page into steps must not reorder what a
   * subbie is asked.
   *
   * ⛔ THE EXCLUDED STEP NEVER COUNTS AS OUTSTANDING. Nothing in it needs an
   * answer: it exists so a wrong exclusion can be put right. Giving it a count
   * would send a subbie hunting for work that is not there.
   */
  const steps: QuestionStep[] = categories.map(([category, cards]) => ({
    id: `category:${category}`,
    title: CARD_TITLES[category],
    outstanding: outstandingIn(cards),
    body: (
      <CategoryCardGroup
        key={category}
        title={CARD_TITLES[category]}
        cards={cards}
        valuesFor={valuesFor}
        onChange={handleChange}
        onSave={(draft) => {
          void handleSave(draft);
        }}
        onSavePair={(confirm, amount) => {
          void handleSavePair(confirm, amount);
        }}
        ledgerRows={ledgerRows}
        ownership={ownership}
        financeProvider={financeProvider}
      />
    ),
  }));

  /**
   * The step a subbie lands on: the first with work outstanding, or the first
   * of all when everything is answered.
   *
   * ⚠️ A FALLBACK, NOT A CONTROLLER. It is read only while `activeStepId` is
   * null, so it cannot move somebody off the step they are working on when
   * their answer lands and clears that step's count. That jump is the exact
   * failure a derived-every-render "current step" would produce.
   */
  const defaultStepId =
    steps.find((step) => step.outstanding > 0)?.id ?? steps[0]?.id ?? "";

  if (presentation === "review") {
    const excludedSummary =
      proposals && applied ? excludedReviewSummary(proposals, applied) : null;
    const groupSummaries = mergeTravelFoodSummaries(
      reviewGroupSummaries(
        form,
        vanPurchasePence,
        excludedSummary ?? undefined,
      ),
    );
    // Reveal the already-loaded merchants from the current Yes selection,
    // including a correction to a saved No. Claim figures still use saved form.
    const displayForm =
      usesVanDraft === true
        ? {
            ...form,
            cards: form.cards.map((card) =>
              card.noVanAnswer ? { ...card, noVanAnswer: false } : card,
            ),
          }
        : form;
    const existingGroups = mergeTravelFoodGroups(reviewGroups(displayForm));
    const allReviewGroups = REVIEW_COST_GROUPS.filter(
      (group) => group.id !== "food",
    ).flatMap((group) => {
      const existing = existingGroups.find((item) => item.id === group.id);
      const summary = groupSummaries.find((item) => item.id === group.id);
      const hasGate =
        (group.id === "van" && vanSetup !== undefined) ||
        (group.id === "travel_and_accommodation" && form.stayAwayRelevant);
      if (!existing && !summary && !hasGate) return [];
      return [
        existing ?? {
          id: group.id,
          title:
            group.id === "travel_and_accommodation"
              ? TRAVEL_FOOD_LABEL
              : group.label,
          cards: [],
          manualCosts: [],
        },
      ];
    });
    const allExcludedCategories = excludedReviewGroups(displayForm);
    const excludedCount = allExcludedCategories.reduce(
      (sum, group) => sum + group.cards.length,
      0,
    );
    // Unsaved corrections are customer work even if the last saved answer was sorted.
    // Keep money based on saved answers while progress reflects the visible drafts.
    const progressCards = form.cards.map((card) =>
      !isAlwaysOpen(card) &&
      [...dirtyKeys].some((key) => key.startsWith(`${card.id}:`))
        ? { ...card, status: "needs_answer" as const }
        : card,
    );
    const isUnsorted = (card: ExpenseCard) =>
      progressCards.some(
        (candidate) =>
          candidate.id === card.id && candidate.status === "needs_answer",
      );
    const firstReviewOutstandingCard = progressCards.find(
      (card) => !isAlwaysOpen(card) && card.status === "needs_answer",
    );
    const progress = reviewProgress(
      { ...form, cards: progressCards },
      requiredQuestions,
      remainingQuestions,
      externallyHandledQuestions,
    );
    const totals = {
      ...reviewTotals(form, ledgerRows, vanPurchasePence),
      totalCount: progress.totalCount,
      sortedCount: progress.sortedCount,
    };
    const belowCount = progress.runnerQuestionCount;
    const blockedReason =
      continuationBlockedReason ??
      (pendingSaves > 0
        ? "Saving your answers…"
        : form.cards.some((card) =>
              card.fields.some(
                (field) =>
                  field.questionId !== null &&
                  dirtyKeys.has(`${card.id}:${field.id}`),
              ),
            )
          ? "Finish and save your changes before continuing."
          : undefined);
    const hasRequiredActions = progress.hasRequiredActions || belowCount > 0;
    const confirmAnswers = () => {
      if (!formNavigation?.validate()) return;
      if (hasRequiredActions || blockedReason) return;
      if (nextStepHref) {
        router.push(nextStepHref);
        return;
      }
      router.refresh();
      setPressedWithOutstanding(true);
    };
    const filterCounts = {
      all: progress.totalCount,
      todo: progress.pendingCount,
      done: progress.sortedCount,
    };
    const query = reviewSearch.trim().toLowerCase();
    const excludedCategories = allExcludedCategories
      .map((group) => ({
        ...group,
        cards: group.cards.filter(
          (card) =>
            (reviewFilter !== "todo" || isUnsorted(card)) &&
            (reviewFilter !== "done" || !isUnsorted(card)) &&
            (!query ||
              group.title.toLowerCase().includes(query) ||
              card.merchants.some((merchant) =>
                merchant.toLowerCase().includes(query),
              )),
        ),
      }))
      .filter((group) => group.cards.length > 0);
    const visibleCategories = allReviewGroups
      .map((group) => ({
        ...group,
        cards: group.cards.filter(
          (card) =>
            (reviewFilter !== "todo" || isUnsorted(card)) &&
            (reviewFilter !== "done" || !isUnsorted(card)) &&
            (!query ||
              group.title.toLowerCase().includes(query) ||
              card.merchants.some((merchant) =>
                merchant.toLowerCase().includes(query),
              )),
        ),
        manualCosts: group.manualCosts.filter(
          (item) =>
            reviewFilter !== "todo" &&
            (!query ||
              group.title.toLowerCase().includes(query) ||
              item.label.toLowerCase().includes(query)),
        ),
      }))
      .filter(
        (group) =>
          group.cards.length > 0 ||
          group.manualCosts.length > 0 ||
          (group.id === "van" &&
            vanSetup !== undefined &&
            (reviewFilter !== "todo" ||
              !vanSetup.decided ||
              (vanSetup.van !== null &&
                (vanSetup.privateUsePercent === null ||
                  vanSetup.details === null)) ||
              requiredQuestions.some(
                (question) =>
                  question.kind === "vehicle_roster" ||
                  vanQuestions.some(
                    (vanQuestion) => vanQuestion.id === question.id,
                  ),
              ))) ||
          (group.id === "travel_and_accommodation" &&
            form.stayAwayRelevant &&
            (reviewFilter !== "todo" || form.staysAway === null)) ||
          (group.id === "van" &&
            vanPurchasePence > 0 &&
            reviewFilter !== "todo" &&
            (!query || group.title.toLowerCase().includes(query))),
      );
    return (
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <ConfirmAnswersAction onConfirm={confirmAnswers} />
        <div className="min-w-0 space-y-5">
          <div>
            <h2 className="text-2xl font-semibold">Check your work costs</h2>
            <p className="text-muted-foreground mt-1 text-sm">
              Open a merchant to check the payments we found. Your answers save
              as you go. Spending found is not an approved tax deduction.
            </p>
          </div>
          {error ? (
            <p role="alert" className="text-destructive text-sm font-medium">
              {error}
            </p>
          ) : null}
          <div className="border-border bg-card flex flex-wrap items-center gap-3 rounded-2xl border p-4">
            <label className="sr-only" htmlFor="review-search">
              Search merchants
            </label>
            <Input
              id="review-search"
              type="search"
              value={reviewSearch}
              onChange={(event) => setReviewSearch(event.target.value)}
              placeholder="Search a merchant"
              className="min-w-44 flex-1"
            />
            <fieldset className="flex gap-1" aria-label="Filter merchants">
              {(["all", "todo", "done"] as const).map((filter) => (
                <Button
                  key={filter}
                  type="button"
                  size="sm"
                  variant={reviewFilter === filter ? "default" : "outline"}
                  aria-pressed={reviewFilter === filter}
                  onClick={() => setReviewFilter(filter)}
                >
                  {filter === "all"
                    ? "All"
                    : filter === "todo"
                      ? "Not sorted"
                      : "Sorted"}{" "}
                  ({filterCounts[filter]})
                </Button>
              ))}
            </fieldset>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                firstReviewOutstandingCard &&
                (isAiExcludedCard(firstReviewOutstandingCard)
                  ? revealExcluded(firstReviewOutstandingCard.id)
                  : revealGroup(
                      reviewGroupForCard(firstReviewOutstandingCard),
                      firstReviewOutstandingCard.id,
                    ))
              }
              disabled={!firstReviewOutstandingCard}
            >
              Go to next unsorted
            </Button>
          </div>
          <p className="text-muted-foreground text-sm">
            Not sorted means a required answer or payment check is still
            missing. Merchants left out as personal spending are sorted.
          </p>
          <div ref={cardsRef} className="space-y-4">
            {allReviewGroups.map((group) => {
              const visible = visibleCategories.find(
                (candidate) => candidate.id === group.id,
              );
              return (
                <div
                  key={group.id}
                  hidden={!visible}
                  id={`review-${group.id}`}
                  data-testid="review-group"
                  className="scroll-mt-6"
                >
                  <FormValidationScope reveal={() => revealGroup(group.id)}>
                    <CategoryCardGroup
                      title={group.title}
                      cards={group.cards}
                      visibleCardIds={
                        new Set(visible?.cards.map((card) => card.id))
                      }
                      reviewGroupId={group.id}
                      summary={groupSummaries.find(
                        (item) => item.id === group.id,
                      )}
                      vanPurchasePence={
                        group.id === "van" ? vanPurchasePence : 0
                      }
                      manualCosts={visible?.manualCosts ?? []}
                      forceOpen={revealTarget?.groupId === group.id}
                      revealCardId={revealTarget?.cardId}
                      valuesFor={valuesFor}
                      onChange={handleChange}
                      onSave={handleSave}
                      onSavePair={(confirm, amount) =>
                        void handleSavePair(confirm, amount)
                      }
                      ledgerRows={ledgerRows}
                      onSaveDispositions={onSaveDispositions}
                      ownership={ownership}
                      paymentSelection
                      financeProvider={financeProvider}
                      vehicleQuestionsHere={
                        group.id === "van" && vanQuestions.length > 0
                      }
                      gate={
                        group.id === "van" && vanSetup ? (
                          <div className="space-y-5">
                            <VanSetup
                              ownership={ownership}
                              {...vanSetup}
                              embedded
                              onUsesVanChange={setUsesVanDraft}
                              onValidationReveal={() => revealGroup("van")}
                            />
                            {usesVanDraft === true &&
                            vanQuestions.length > 0 ? (
                              <FormValidationField id="validation-van-followups">
                                <LiveQuestionsFlow
                                  ownership={ownership}
                                  initialQuestions={vanQuestions}
                                  embedded
                                  autoSaveVanMethod
                                />
                              </FormValidationField>
                            ) : null}
                          </div>
                        ) : group.id === "travel_and_accommodation" &&
                          form.stayAwayRelevant ? (
                          <FormValidationField id="validation-stays-away">
                            <RevisionFields>
                              <StayAwayQuestion
                                value={form.staysAway ?? null}
                                embedded
                                onChosenChange={setStaysAwayDraft}
                                onSave={(staysAway) =>
                                  handleSave({
                                    questionId: "stays_away",
                                    kind: "stays_away",
                                    staysAway,
                                  })
                                }
                              />
                            </RevisionFields>
                          </FormValidationField>
                        ) : undefined
                      }
                      preloadDetails={group.id === "van"}
                      showDetails={
                        group.id === "van"
                          ? vanSetup === undefined || usesVanDraft === true
                          : group.id === "travel_and_accommodation"
                            ? staysAwayDraft === true
                            : true
                      }
                    />
                  </FormValidationScope>
                </div>
              );
            })}
            {visibleCategories.length === 0 ? (
              <div className="border-border bg-card rounded-2xl border p-6 text-sm">
                <p>Nothing matches. Clear the search or choose All.</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-3"
                  onClick={() => {
                    setReviewSearch("");
                    setReviewFilter("all");
                  }}
                >
                  Clear filters
                </Button>
              </div>
            ) : null}
          </div>
          {otherCostsCard && anythingElseCard ? (
            <div id="manual-costs" className="scroll-mt-6">
              <QuestionSection
                title="Anything else?"
                titleClassName="text-lg font-semibold leading-snug break-words"
              >
                {/* This shadcn Card defaults to a ring; review surfaces use
                  the same flat border as the sidebar. */}
                <ExpenseCardView
                  card={otherCostsCard}
                  className="border border-border ring-0"
                  values={valuesFor(anythingElseCard)}
                  onChange={(fieldId, value) =>
                    handleChange(anythingElseCard, fieldId, value)
                  }
                  onSave={handleSave}
                  onSavePair={(confirm, amount) =>
                    void handleSavePair(confirm, amount)
                  }
                  ledgerRows={ledgerRows}
                  onSaveDispositions={onSaveDispositions}
                  ownership={ownership}
                  manualCostsControl={
                    <ManualCostsControl
                      key={`${ownership.kind}:${ownership.kind === "session" ? ownership.leadId : ownership.token}`}
                      items={form.manualCosts}
                      taxYear={form.taxYear}
                      manualVanEligible={manualVanEligible}
                      onSave={handleSave}
                      onJumpToManualCost={(id) => {
                        const item = form.manualCosts.find(
                          (candidate) => candidate.id === id,
                        );
                        if (item) revealGroup(item.group, undefined, id);
                      }}
                    />
                  }
                />
              </QuestionSection>
            </div>
          ) : null}
          {allExcludedCategories.length > 0 ? (
            <Collapsible
              hidden={excludedCategories.length === 0}
              id="review-excluded"
              open={excludedOpen}
              onOpenChange={setExcludedOpen}
              className="border-border bg-card rounded-2xl border p-5"
            >
              <div className="flex items-center gap-2">
                <CollapsibleTrigger
                  render={<Button variant="ghost" size="icon" />}
                  className="group shrink-0"
                  aria-label="Toggle not counted as expenses"
                >
                  <ChevronDown
                    aria-hidden
                    className="size-4 transition-transform group-data-[panel-open]:rotate-180"
                  />
                </CollapsibleTrigger>
                <h3 className="text-base font-semibold">
                  Not counted as expenses ({excludedCount})
                </h3>
                {excludedSummary ? (
                  <span className="ml-auto text-sm font-medium tabular-nums">
                    {formatPence(excludedSummary.leftOutPence)} left out
                    {excludedSummary.rescuedPaymentCount
                      ? ` · ${excludedSummary.rescuedPaymentCount} put back (${formatPence(excludedSummary.rescuedFoundPence)})`
                      : ""}
                  </span>
                ) : null}
              </div>
              <CollapsibleContent keepMounted className="space-y-4 pt-4">
                <p className="text-muted-foreground text-sm">
                  If we left out a work payment, open it here and put it right.
                </p>
                {allExcludedCategories.map((group) => (
                  <div
                    key={group.id}
                    hidden={
                      !excludedCategories.some(
                        (candidate) => candidate.id === group.id,
                      )
                    }
                  >
                    <FormValidationScope
                      reveal={() => revealExcluded(group.cards[0].id)}
                    >
                      <CategoryCardGroup
                        title={group.title}
                        description={group.description}
                        cards={group.cards}
                        visibleCardIds={
                          new Set(
                            excludedCategories
                              .find((candidate) => candidate.id === group.id)
                              ?.cards.map((card) => card.id),
                          )
                        }
                        reviewGroupId={group.id}
                        excluded
                        excludedRows={excludedSummary?.rows.filter((row) =>
                          group.cards.some((card) =>
                            card.groups.some(
                              (merchant) =>
                                merchant.merchantKey === row.merchantKey,
                            ),
                          ),
                        )}
                        valuesFor={valuesFor}
                        onChange={handleChange}
                        onSave={(draft) => void handleSave(draft)}
                        onSavePair={(confirm, amount) =>
                          void handleSavePair(confirm, amount)
                        }
                        ledgerRows={ledgerRows}
                        onSaveDispositions={onSaveDispositions}
                        ownership={ownership}
                        paymentSelection
                        financeProvider={financeProvider}
                      />
                    </FormValidationScope>
                  </div>
                ))}
              </CollapsibleContent>
            </Collapsible>
          ) : null}
          <p className="text-muted-foreground text-sm">
            Your answers are saved as you go. Nothing is filed until you check
            and submit your return through HMRC.
          </p>
        </div>

        <ReviewSummaryRail
          totals={totals}
          groups={allReviewGroups}
          groupSummaries={groupSummaries}
          onConfirm={confirmAnswers}
          onJumpToGroup={(id) => revealGroup(id)}
          showConfirmed={
            pressedWithOutstanding && !hasRequiredActions && !blockedReason
          }
          outstandingCount={progress.pendingCount}
          costQuestionCount={progress.costQuestionCount}
          runnerQuestionCount={belowCount}
          blockedReason={blockedReason}
          hasRequiredActions={hasRequiredActions}
          vanPurchasePence={vanPurchasePence}
        />
      </div>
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

      {/* ⚠️ THE HELD TOTAL HAS NO CATEGORY, so it cannot live inside a
          category group; it spans every held card on the page. It used to sit
          inside the status-based "things to check" section, which no longer
          exists, and `/dashboard/questions` renders no `ClaimSummaryBanner` —
          so leaving it there would have deleted the figure from that screen
          entirely. Here it reads as what it is: a second, separate figure.
          ⛔ STILL NEVER ADDED TO `draftTotalPence`. A combined number is the
          one someone would put on a return, and it would be wrong while
          anything is held.
          ⚠️ THREE STATES, NOT TWO, BECAUSE A ZERO IS AMBIGUOUS. A held card
          whose amount we cannot state yet contributes `null` to the sum, so
          `heldTotalPence === 0` can mean either "nothing held" or "held, and
          not quantifiable yet" — `hasUnquantifiedHold` is the only thing that
          tells them apart (see its doc in lib/expense-form/types.ts). A bare
          "£0.00" reads as a decided nil, so the second case gets WORDS, and
          deliberately the SAME words `ClaimSummaryBanner` uses: on
          /upload/[token]/questions that banner sits directly above this form
          and can render "Depends on your answers" while this line said
          nothing at all, so one screen described one state two ways. A true
          nil still earns no line at all. */}
      {form.heldTotalPence > 0 ? (
        <p className="text-sm">
          Held so far:{" "}
          <span className="font-semibold tabular-nums">
            {formatPence(form.heldTotalPence)}
          </span>
        </p>
      ) : form.hasUnquantifiedHold ? (
        <p className="text-sm">
          Held so far:{" "}
          {/* Not `tabular-nums`: this branch renders words, not a figure. */}
          <span className="font-semibold">
            {FORM_COPY.heldNotYetQuantified}
          </span>
        </p>
      ) : null}

      {/* ⚠️ ALWAYS VISIBLE, NOT ONLY AFTER A PRESS. Bucketing by category
          removed the one section that held exactly the outstanding cards, and
          with it the only aggregate count this screen had. What was left
          (`stillOutstanding*`, below the confirm button) appears only once the
          button has been pressed, so `/dashboard/questions` — which renders no
          `ClaimSummaryBanner` — told a subbie how much work was left only if
          they guessed to press something first. The banner's "Left N" on the
          token page is NOT the same number: that is the runner remainder,
          questions with no field on any card.
          Counts CARDS, from the same `outstandingCardsOf` set the confirm
          button's own message and focus target use, so the two counts on this
          page cannot disagree. Silent at zero: "0 things to check" beside a
          page of answered categories says nothing the categories do not. */}
      {outstandingCards.length > 0 ? (
        <p className="font-medium text-sm">
          {outstandingCards.length === 1
            ? FORM_COPY.yoursHeadingOne
            : FORM_COPY.yoursHeadingOther.replace(
                "{count}",
                String(outstandingCards.length),
              )}
        </p>
      ) : null}

      {/* ONE STEP PER CATEGORY, in the builder's own order. Each group still
          owns its open state and seeds it ONCE per mount (CategoryCardGroup),
          which is exactly why `QuestionSteps` hides an inactive step rather
          than unmounting it: a remount would re-seed and collapse a card the
          subbie had opened. */}
      <div ref={cardsRef} className="flex flex-col gap-4">
        {/* ⛔ THE REGULATED QUALIFIER, AT PAGE LEVEL, AND IT HAS TO BE HERE.
            `lib/expense-form/copy.ts` is regulated on exactly this point: an
            amount shown is spending found, not an approved deduction. Its
            only other renderer is `ExpenseCardView`'s `<CardDescription>`,
            which Base UI does not mount while a panel is closed. A category
            seeds open only when something in it is `needs_answer`, so on the
            ALL-ANSWERED screen — the default state of the token review step
            and of `/dashboard/questions`' correction form — every category is
            collapsed and every figure on the page sits beside the word
            "Answered" with nothing qualifying it. That reads as an approved
            deduction, and as an already signed-off report.
            ⚠️ INSIDE THIS WRAPPER, not up with the two totals: its subject is
            the CATEGORY totals below it, and a line sitting under "Held so
            far" reads as belonging to that figure instead.
            ⚠️ The card keeps its own copy: this is a second renderer, not a
            move. A subbie who opens one card must still see it against that
            card's own figure. Regulated copy, so this was REPOSITIONED and
            not reworded. */}
        <p className="text-muted-foreground text-sm">
          {FORM_COPY.amountMeaning}
        </p>
        <QuestionSteps
          steps={steps}
          activeId={activeStepId ?? defaultStepId}
          onSelect={setActiveStepId}
        />
      </div>

      {/* Task 14 — spec §6.1's own order: "Anything else?" sits LAST of the
          answerable cards, immediately before the excluded section, and never
          inside a category group (it is cross-category by definition). Still
          always open (`isAlwaysOpen`, unchanged) — see that function's own doc
          for why optional costs remain editable. */}
      {anythingElseCard !== null && otherCostsCard ? (
        <>
          <Separator />
          <QuestionSection
            title="Anything else?"
            titleClassName="text-lg font-semibold leading-snug break-words"
          >
            <ExpenseCardView
              key={anythingElseCard.id}
              card={otherCostsCard}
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
          </QuestionSection>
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
            setPressedWithOutstanding(outstandingCards.length > 0);
            // THE FIRST CARD STILL OWED, BY ITS ID — not "the first card on
            // the page". There is no longer a section holding only the
            // outstanding cards (they sit in their categories, beside answered
            // siblings), so the target has to be named rather than positional.
            // Matched by reading `data-card-id` instead of building a selector
            // from it: a card id is a merchant key and can carry spaces and
            // quotes, which would need escaping in a selector string.
            //
            // Then its ACTUAL question control — never its first focusable
            // element. `ExpenseCardView` renders a "See the N payments"
            // disclosure `<button>` BEFORE the field controls, and a
            // production group always has at least one line, so an unscoped
            // selector lands there on every real card, not on anything the
            // customer can answer. `data-slot="field"` is carried only by
            // `FieldRow`'s own `<Field>`, so it reaches past that disclosure.
            // `[role="radio"]` is required because Base UI's radio puts that
            // role on a `<span>`, never on the hidden native `<input>`.
            // `focus()` rather than `scrollIntoView()`: it scrolls too, and
            // unlike a scroll it also works for someone using a keyboard or a
            // screen reader, who get nothing from a scroll alone.
            //
            if (firstOutstandingCard !== null) {
              const root = cardsRef.current;
              const cards =
                root?.querySelectorAll<HTMLElement>("[data-card-id]") ?? [];
              let focused = false;
              for (const el of cards) {
                if (el.getAttribute("data-card-id") !== firstOutstandingCard.id)
                  continue;
                const control = el.querySelector<HTMLElement>(
                  '[data-slot="field"] :is(input, select, button, [role="radio"], [role="combobox"])',
                );
                if (control) {
                  control.focus();
                  focused = true;
                }
                break;
              }
              // ⚠️ TWO WAYS THE CARD YIELDS NO CONTROL, and this covers both.
              // A subbie can collapse the category by hand, and Base UI then
              // unmounts the card entirely; OR the card is mounted and simply
              // has no answerable field, which is what `askedBelow` marks — a
              // rescued group whose apportionment the RUNNER asks, below this
              // component. Either way the press would do visibly nothing,
              // which is the dead-button report this focus move exists to
              // answer, so the test is "did we actually focus a control",
              // never "is the card in the DOM". Fall back to that category's
              // own trigger: one keystroke from the work, and it scrolls
              // there.
              // Positional, but over the list this component just rendered in
              // this order into this container, so the index is exact.
              if (!focused) {
                const index = categories.findIndex(
                  ([category]) =>
                    category === firstOutstandingCard.presentationCategory,
                );
                root
                  ?.querySelectorAll<HTMLElement>(
                    '[data-slot="category-group"]',
                  )
                  [index]?.querySelector<HTMLElement>("[data-category-trigger]")
                  ?.focus();
              }
            }
          }}
        >
          {FORM_COPY.confirm}
        </Button>
        {showOutstanding ? (
          <p role="status" className="text-sm font-medium">
            {outstandingCards.length === 1
              ? FORM_COPY.stillOutstandingOne
              : FORM_COPY.stillOutstandingOther.replace(
                  "{count}",
                  String(outstandingCards.length),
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

export function ExpenseFormPage(
  props: Parameters<typeof ExpenseFormPageBody>[0],
) {
  return <ExpenseFormPageBody {...props} />;
}
