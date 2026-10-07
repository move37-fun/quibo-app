import type { Question } from "@/lib/live-questions/types";
import {
  ALWAYS_OPEN_CARD_ID,
  type ExpenseCard,
  type ExpenseForm,
} from "./types";

/** A merchant is unfinished while any card containing its payments needs a customer answer.
 * Shared vehicle answers hold all merchants in that vehicle card. Personal/zero-work
 * answers are complete; optional added costs and vehicle-only cards are not merchants.
 */
export function merchantProgress(cards: readonly ExpenseCard[]) {
  const all = new Set<string>();
  const pending = new Set<string>();
  for (const card of cards) {
    if (card.id === ALWAYS_OPEN_CARD_ID) continue;
    for (const group of card.groups) {
      all.add(group.merchantKey);
      if (card.status === "needs_answer") pending.add(group.merchantKey);
    }
  }
  return {
    totalCount: all.size,
    sortedCount: all.size - pending.size,
    pendingCount: pending.size,
  };
}

/** Count locations without counting merchant questions again as questions below. */
export function reviewProgress(
  form: ExpenseForm,
  requiredQuestions: readonly Question[],
  remainingQuestions: readonly Question[],
  externallyHandledQuestions: readonly Question[] = [],
) {
  const merchants = merchantProgress(form.cards);
  const below = new Set(remainingQuestions.map((q) => q.id));
  const elsewhere = new Set(externallyHandledQuestions.map((q) => q.id));
  const groupQuestions = new Set(
    requiredQuestions
      .filter(
        (q) => !("group" in q) && !below.has(q.id) && !elsewhere.has(q.id),
      )
      .map((q) => q.id),
  );
  const unfinishedCards = form.cards.filter(
    (card) => card.id !== ALWAYS_OPEN_CARD_ID && card.status === "needs_answer",
  );
  return {
    ...merchants,
    costQuestionCount: Math.max(
      groupQuestions.size,
      unfinishedCards.filter(
        (card) => card.groups.length === 0 && !card.askedBelow,
      ).length,
    ),
    runnerQuestionCount: below.size,
    hasRequiredActions:
      unfinishedCards.length > 0 ||
      // The CIS confirmation owns these questions and has its own blocking
      // reason. Counting them here left a completed cost review blocked.
      requiredQuestions.some((question) => !elsewhere.has(question.id)) ||
      below.size > 0,
  };
}
