import {
  ALWAYS_OPEN_CARD_ID,
  type ExpenseCard,
  type ExpenseForm,
} from "./types";

/**
 * Actionable statement cards in the order that protects the most value first.
 *
 * This is deliberately server-safe: the Questions page uses it while building
 * its server-rendered surface, while ExpenseFormPage also uses it in the client.
 */
export function statementSweepCards(form: ExpenseForm): readonly ExpenseCard[] {
  return form.cards
    .filter(
      (card) =>
        card.id !== ALWAYS_OPEN_CARD_ID &&
        card.status === "needs_answer" &&
        !card.askedBelow &&
        // High-confidence proposal groups keep their existing batched
        // confirmation screen rather than becoming individual cards here.
        !card.fields.some((field) =>
          field.questionId?.startsWith("confirm_batch:"),
        ),
    )
    .sort((a, b) => b.statementTotalPence - a.statementTotalPence);
}
