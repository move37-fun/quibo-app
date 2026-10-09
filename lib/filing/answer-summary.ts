import { describeAnswer } from "@/lib/live-questions/describe-answer";
import type { Answer } from "@/lib/live-questions/types";

/** Record active answers for newly generated previews and authorized PDFs. */
export function filingAnswerSummary(answers: readonly Answer[]): string[] {
  // Historical submissions remain readable, but retired home-working answers
  // must not reappear in new filing records or imply an allowance is claimed.
  return answers
    .filter(
      (answer) =>
        answer.kind !== "use_of_home_hours" &&
        answer.kind !== "use_of_home_months",
    )
    .map(
      (answer) =>
        `${answer.questionId.replace(/[_:]/g, " ")}: ${describeAnswer(answer)}`,
    );
}
