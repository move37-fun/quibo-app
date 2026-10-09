import { describeAnswer } from "@/lib/live-questions/describe-answer";
import type { SubmissionEntry } from "@/lib/question-submissions/store";
import { formatPence } from "@/lib/statement-parse/money";

function humanize(value: string): string {
  const text = value.replace(/^capture\./, "").replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Format historical entries consistently with current answers, preserving stored units. */
export function describeSubmissionEntry(entry: SubmissionEntry): {
  label: string;
  value: string;
} {
  switch (entry.type) {
    case "clear":
      return {
        label: humanize(entry.questionId),
        value: entry.reason
          ? `Answer cleared: ${entry.reason}`
          : "Answer cleared",
      };
    case "capture":
      // Capture GBP values are pounds; statement and question amounts are pence.
      return {
        label: entry.prompt ?? humanize(entry.questionId),
        value:
          typeof entry.value === "number" && entry.unit?.startsWith("GBP")
            ? `${formatPence(Math.round(entry.value * 100))}${entry.unit === "GBP_per_month_net_of_CIS" ? " per month, net of CIS" : entry.unit === "GBP_per_year" ? " per year" : ""}`
            : String(entry.value),
      };
    case "answer":
      return {
        label: entry.prompt ?? humanize(entry.questionId),
        value: describeAnswer(
          entry.answer as Parameters<typeof describeAnswer>[0],
        ),
      };
    case "disposition":
      return {
        label: `Payment decision · ${entry.merchantKey}`,
        value: `${entry.category ?? "Not for the business"} · ${entry.workUsePercent}% work use · ${entry.decidedBy === "line" ? "individual payment" : "group answer"}`,
      };
    case "vehicle":
      return {
        label: "Vehicle declared",
        value: `${entry.label} · ${entry.kind}`,
      };
    case "method_lock":
      return {
        label: "Vehicle method chosen",
        value: `${entry.method} · first used in ${entry.firstTaxYear}`,
      };
    default:
      return {
        label: "Additional answer",
        value: JSON.stringify(entry),
      };
  }
}
