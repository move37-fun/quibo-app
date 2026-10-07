import { ClipboardList } from "lucide-react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { expenseCategoryById } from "@/config/expense-categories";
import type {
  AdminExpenseGroup,
  AdminExpenseMerchant,
  AdminExpenseTransaction,
  AdminLeadAnswersData,
} from "@/lib/admin/lead-answers-data";
import { describeAnswer } from "@/lib/live-questions/describe-answer";
import type { Answer } from "@/lib/live-questions/types";
import type {
  QuestionSubmission,
  SubmissionEntry,
} from "@/lib/question-submissions/store";
import { formatPence } from "@/lib/statement-parse/money";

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

function keyFor(entry: SubmissionEntry): string {
  switch (entry.type) {
    case "clear":
    case "capture":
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

function decisionLabel(
  decision:
    | AdminExpenseMerchant["decision"]
    | AdminExpenseTransaction["decision"],
): string {
  switch (decision) {
    case "included":
      return "Included";
    case "excluded":
      return "Not for the business";
    case "awaiting":
      return "Awaiting answer";
    case "needs_review":
      return "Needs review";
    case "mixed":
      return "Mixed decisions";
  }
}

function AnswerCard({
  title,
  answers,
}: {
  title: string;
  answers: readonly Answer[];
}) {
  return (
    <Card>
      <CardHeader>
        <h2 className="flex items-center gap-2 text-base font-medium">
          <ClipboardList
            className="size-4 text-muted-foreground"
            aria-hidden="true"
          />
          {title}
        </h2>
      </CardHeader>
      <CardContent>
        {answers.length === 0 ? (
          <p className="text-sm text-muted-foreground">No answers recorded.</p>
        ) : (
          <dl className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {answers.map((answer) => (
              <div key={answer.questionId} className="min-w-0 space-y-1">
                <dt className="text-xs text-muted-foreground">
                  {humanize(answer.questionId)}
                </dt>
                <dd className="break-words text-sm font-medium">
                  {describeAnswer(answer)}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </CardContent>
    </Card>
  );
}

function DecisionBadge({
  decision,
}: {
  decision: AdminExpenseTransaction["decision"];
}) {
  const styles = {
    included: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    excluded: "bg-muted text-muted-foreground",
    awaiting: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
    needs_review: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  }[decision];

  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-xs ${styles}`}>
      {decisionLabel(decision)}
    </span>
  );
}

function TransactionTable({
  transactions,
}: {
  transactions: readonly AdminExpenseTransaction[];
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] text-left text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b">
            <th scope="col" className="py-2 pr-4 font-medium">
              Date
            </th>
            <th scope="col" className="py-2 pr-4 font-medium">
              Payment
            </th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">
              Amount
            </th>
            <th scope="col" className="py-2 pr-4 font-medium">
              Effective category
            </th>
            <th scope="col" className="py-2 pr-4 font-medium">
              Work use
            </th>
            <th scope="col" className="py-2 font-medium">
              Decision
            </th>
          </tr>
        </thead>
        <tbody>
          {transactions.map((transaction) => (
            <tr key={transaction.id} className="border-b last:border-0">
              <td className="whitespace-nowrap py-2 pr-4 text-muted-foreground">
                {transaction.date || "–"}
              </td>
              <td className="max-w-72 break-words py-2 pr-4">
                {transaction.description}
              </td>
              <td className="whitespace-nowrap py-2 pr-4 text-right tabular-nums">
                {formatPence(transaction.amountPence)}
              </td>
              <td className="py-2 pr-4">
                {transaction.category
                  ? (expenseCategoryById(transaction.category)?.label ??
                    transaction.category)
                  : "Not for the business"}
              </td>
              <td className="whitespace-nowrap py-2 pr-4">
                {transaction.workUsePercent === null
                  ? "Not recorded"
                  : `${transaction.workUsePercent}% work use`}
              </td>
              <td className="py-2">
                <DecisionBadge decision={transaction.decision} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MerchantDisclosure({ merchant }: { merchant: AdminExpenseMerchant }) {
  return (
    <details className="rounded-lg border px-4">
      <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 py-3 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1 font-medium">{merchant.name}</span>
        <span className="text-sm text-muted-foreground">
          {merchant.transactions.length}{" "}
          {merchant.transactions.length === 1 ? "payment" : "payments"}
        </span>
        <span className="whitespace-nowrap text-sm font-medium tabular-nums">
          {formatPence(merchant.totalPence)}
        </span>
        <DecisionBadge
          decision={
            merchant.decision === "mixed" ? "needs_review" : merchant.decision
          }
        />
      </summary>
      <div className="border-t pb-3">
        {merchant.transactions.length === 0 ? (
          <p className="py-3 text-sm text-muted-foreground">
            No individual payments are available.
          </p>
        ) : (
          <TransactionTable transactions={merchant.transactions} />
        )}
      </div>
    </details>
  );
}

function ExpenseGroups({
  groups,
  excluded = false,
}: {
  groups: readonly AdminExpenseGroup[];
  excluded?: boolean;
}) {
  return (
    <div className="space-y-4">
      {groups.map((group) => (
        <section key={group.id} className="space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-sm font-semibold">{group.title}</h3>
            {group.merchants.length > 0 ? (
              <span className="text-xs text-muted-foreground">
                {group.merchants.length}{" "}
                {group.merchants.length === 1 ? "merchant" : "merchants"}
              </span>
            ) : null}
          </div>
          {group.description ? (
            <p className="text-sm text-muted-foreground">{group.description}</p>
          ) : null}
          {group.merchants.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No payments in this category.
            </p>
          ) : (
            <div className="space-y-2">
              {group.merchants.map((merchant) => (
                <MerchantDisclosure key={merchant.id} merchant={merchant} />
              ))}
            </div>
          )}
        </section>
      ))}
      {excluded && groups.length === 0 ? (
        <p className="text-sm text-muted-foreground">No excluded payments.</p>
      ) : null}
    </div>
  );
}

function latestCaptureAnswers(submissions: readonly QuestionSubmission[]): {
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

export function LeadAnswers({
  data,
  submissions,
}: {
  data: AdminLeadAnswersData;
  submissions: readonly QuestionSubmission[];
}) {
  const capture = latestCaptureAnswers(submissions);

  return (
    <div className="space-y-4">
      {data.answerStatus === "unavailable" ? (
        <p
          role="status"
          className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm"
        >
          Current answers could not be loaded. The timestamped submission
          history remains available below.
        </p>
      ) : null}

      <Card>
        <CardHeader>
          <h2 className="flex items-center gap-2 text-base font-medium">
            <ClipboardList
              className="size-4 text-muted-foreground"
              aria-hidden="true"
            />
            Capture answers
          </h2>
        </CardHeader>
        <CardContent>
          {capture.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No capture answers recorded.
            </p>
          ) : (
            <dl className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {capture.map(({ entry, submittedAt }) => (
                <div key={entry.questionId} className="min-w-0 space-y-1">
                  <dt className="text-xs text-muted-foreground">
                    {entry.prompt ?? humanize(entry.questionId)}
                  </dt>
                  <dd className="break-words text-sm font-medium">
                    {describeEntry(entry).value}
                  </dd>
                  <dd className="text-xs text-muted-foreground">
                    {dateTime.format(new Date(submittedAt))}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <h2 className="flex items-center gap-2 text-base font-medium">
            <ClipboardList
              className="size-4 text-muted-foreground"
              aria-hidden="true"
            />
            Latest expense review
          </h2>
        </CardHeader>
        <CardContent className="space-y-5">
          {data.proposalStatus === "none" ? (
            <p className="text-sm text-muted-foreground">
              No statement has been submitted. Transaction review will appear
              here once a statement is uploaded.
            </p>
          ) : data.proposalStatus === "awaiting_processing" ? (
            <p className="text-sm text-muted-foreground">
              Statements are still being processed. Transaction answers will
              appear when processing completes.
            </p>
          ) : data.proposalStatus === "unavailable" ? (
            <p className="text-sm text-muted-foreground">
              Transaction review is unavailable because statement data could not
              be loaded.
            </p>
          ) : data.expense.status === "unavailable" ? (
            <p className="text-sm text-muted-foreground">
              Statement data is ready, but current transaction answers could not
              be loaded.
            </p>
          ) : data.expense.status === "ready" ? (
            <>
              {data.expense.groups.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No transactions were found in the processed statements.
                </p>
              ) : (
                <ExpenseGroups groups={data.expense.groups} />
              )}
              <section className="space-y-3 border-t pt-4">
                <h3 className="text-sm font-semibold">
                  Excluded from business costs
                </h3>
                <ExpenseGroups groups={data.expense.excludedGroups} excluded />
              </section>
              {data.otherExpenseAnswers.length > 0 ? (
                <section className="space-y-3 border-t pt-4">
                  <h3 className="text-sm font-semibold">
                    Additional expense answers
                  </h3>
                  <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                    {data.otherExpenseAnswers.map((answer) => (
                      <div key={answer.questionId} className="space-y-1">
                        <dt className="text-xs text-muted-foreground">
                          {humanize(answer.questionId)}
                        </dt>
                        <dd className="text-sm">{describeAnswer(answer)}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              ) : null}
            </>
          ) : null}
        </CardContent>
      </Card>

      <AnswerCard title="Tax answers" answers={data.taxAnswers} />
      <AnswerCard title="Vehicle answers" answers={data.vehicleAnswers} />

      <Card>
        <CardHeader>
          <h2 className="flex items-center gap-2 text-base font-medium">
            <ClipboardList
              className="size-4 text-muted-foreground"
              aria-hidden="true"
            />
            Submission history
          </h2>
        </CardHeader>
        <CardContent>
          {submissions.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No submissions recorded.
            </p>
          ) : (
            <Accordion
              render={<ol />}
              className='w-full border-0 [&>*>[data-slot="accordion-content"]]:px-0'
              defaultValue={[submissions[submissions.length - 1].id]}
            >
              {[...submissions].reverse().map((submission) => (
                <AccordionItem
                  render={<li />}
                  key={submission.id}
                  value={submission.id}
                  id={`submission-${submission.id}`}
                  className="rounded-lg border-none px-5 transition-colors duration-200 hover:bg-muted data-open:bg-accent"
                >
                  <AccordionTrigger className="cursor-pointer gap-3 px-0 hover:no-underline">
                    <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2">
                      <time
                        dateTime={submission.submittedAt}
                        className="font-medium"
                      >
                        {dateTime.format(new Date(submission.submittedAt))}
                      </time>
                      <span className="text-xs text-muted-foreground">
                        {submission.source} ·{" "}
                        {submission.profileId
                          ? "verified customer"
                          : "upload link or capture"}
                      </span>
                    </span>
                  </AccordionTrigger>
                  <AccordionContent className="text-muted-foreground">
                    <dl className="space-y-3">
                      {submission.entries.map((entry, entryIndex) => {
                        const { label, value } = describeEntry(entry);
                        return (
                          <div
                            // biome-ignore lint/suspicious/noArrayIndexKey: append-only entries may repeat exact line keys; order within a submission is immutable.
                            key={`${submission.id}:${entryIndex}:${keyFor(entry)}`}
                            className="text-sm"
                          >
                            <dt className="font-medium">{label}</dt>
                            <dd className="break-words text-muted-foreground">
                              {value}
                            </dd>
                          </div>
                        );
                      })}
                    </dl>
                  </AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
