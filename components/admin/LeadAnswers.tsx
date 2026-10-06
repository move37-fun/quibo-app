import { ClipboardList } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { describeAnswer } from "@/lib/live-questions/describe-answer";
import type {
  QuestionSubmission,
  SubmissionEntry,
} from "@/lib/question-submissions/store";
import { SectionTitle } from "./SectionTitle";

const money = new Intl.NumberFormat("en-GB", {
  style: "currency",
  currency: "GBP",
});
const dateTime = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
});

function humanize(value: string): string {
  const text = value.replace(/^capture\./, "").replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function describeEntry(entry: SubmissionEntry): {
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
      return {
        label: entry.prompt ?? humanize(entry.questionId),
        value:
          typeof entry.value === "number" && entry.unit?.startsWith("GBP")
            ? `${money.format(entry.value)}${entry.unit === "GBP_per_month_net_of_CIS" ? " per month, net of CIS" : entry.unit === "GBP_per_year" ? " per year" : ""}`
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

function keyFor(entry: SubmissionEntry): string {
  switch (entry.type) {
    case "clear":
      return entry.questionId;
    case "capture":
      return entry.questionId;
    case "answer":
      return entry.questionId;
    case "disposition":
      return `line:${entry.lineKey}`;
    case "vehicle":
      return `vehicle:${entry.vehicleId}`;
    case "method_lock":
      return `method:${entry.vehicleId}`;
  }
}

export function LeadAnswers({
  submissions,
}: {
  submissions: readonly QuestionSubmission[];
}) {
  const latest = new Map<
    string,
    {
      entry: SubmissionEntry;
      submittedAt: string;
    }
  >();
  for (const submission of submissions) {
    for (const entry of submission.entries) {
      if (entry.type === "clear") {
        latest.delete(keyFor(entry));
        continue;
      }
      latest.set(keyFor(entry), {
        entry,
        submittedAt: submission.submittedAt,
      });
    }
  }
  const current = [...latest.values()];
  const capture = current.filter(({ entry }) => entry.type === "capture");
  const later = current.filter(({ entry }) => entry.type !== "capture");

  function currentCard(title: string, items: typeof current) {
    return (
      <Card>
        <CardHeader>
          <SectionTitle icon={ClipboardList}>{title}</SectionTitle>
        </CardHeader>
        <CardContent>
          {items.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No answers recorded.
            </p>
          ) : (
            <dl className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {items.map(({ entry, submittedAt }) => {
                const { label, value } = describeEntry(entry);
                return (
                  <div key={keyFor(entry)} className="min-w-0 space-y-1">
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="break-words text-sm font-medium">{value}</dd>
                    <dd className="text-xs text-muted-foreground">
                      {dateTime.format(new Date(submittedAt))}
                    </dd>
                  </div>
                );
              })}
            </dl>
          )}
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {currentCard("Capture answers", capture)}
      {currentCard("Tax, expense, vehicle and payment answers", later)}
      <Card>
        <CardHeader>
          <SectionTitle icon={ClipboardList}>Submission history</SectionTitle>
        </CardHeader>
        <CardContent>
          {submissions.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No submissions recorded.
            </p>
          ) : (
            <ol className="divide-y">
              {[...submissions].reverse().map((submission) => (
                <li key={submission.id} className="py-4 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    <time dateTime={submission.submittedAt}>
                      {dateTime.format(new Date(submission.submittedAt))}
                    </time>
                    <span>
                      {submission.source} ·{" "}
                      {submission.profileId
                        ? "verified customer"
                        : "upload link or capture"}
                    </span>
                  </div>
                  <dl className="mt-2 space-y-2">
                    {submission.entries.map((entry) => {
                      const { label, value } = describeEntry(entry);
                      return (
                        <div key={keyFor(entry)} className="text-sm">
                          <dt className="font-medium">{label}</dt>
                          <dd className="break-words text-muted-foreground">
                            {value}
                          </dd>
                        </div>
                      );
                    })}
                  </dl>
                </li>
              ))}
            </ol>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
