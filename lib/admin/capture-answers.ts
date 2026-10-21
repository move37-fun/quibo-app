import { tradeLabel } from "@/config/capture-trades";
import type {
  QuestionSubmission,
  SubmissionEntry,
} from "@/lib/question-submissions/store";

/** Project capture history in its stored sequence, including explicit clears. */
export function latestCaptureAnswers(
  submissions: readonly QuestionSubmission[],
): {
  entry: Extract<SubmissionEntry, { type: "capture" }>;
  submittedAt: string;
}[] {
  const latest = new Map<
    string,
    {
      entry: Extract<SubmissionEntry, { type: "capture" }>;
      submittedAt: string;
    }
  >();
  for (const submission of submissions) {
    for (const entry of submission.entries) {
      if (entry.type === "clear" && entry.target === "capture") {
        latest.delete(entry.questionId);
      } else if (entry.type === "capture") {
        latest.set(entry.questionId, {
          entry,
          submittedAt: submission.submittedAt,
        });
      }
    }
  }
  return [...latest.values()];
}

/** Prefer the customer's saved trade; older leads retain their calculator category. */
export function displayTradeFor(
  submissions: readonly QuestionSubmission[],
  fallback: string | null,
): string | null {
  const answer = latestCaptureAnswers(submissions).find(
    ({ entry }) => entry.questionId === "capture.selfDescribedTrade",
  )?.entry.value;
  const trade =
    typeof answer === "string" && answer.trim() ? answer.trim() : fallback;
  return trade ? tradeLabel(trade) : trade;
}
