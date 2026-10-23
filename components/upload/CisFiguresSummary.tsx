import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { CisReviewDraft } from "@/lib/cis-documents/review";
import { formatPence } from "@/lib/expense-form/copy";

export function CisFiguresSummary({ draft }: { draft: CisReviewDraft }) {
  if (draft.status === "not_required") return null;
  if (
    draft.status === "waiting" ||
    draft.status === "unavailable" ||
    (draft.reconciledFiles === 0 && !draft.confirmed)
  ) {
    return (
      <Card className="border border-border shadow-none ring-0">
        <CardContent role="status" className="text-sm">
          {draft.status === "waiting"
            ? "We’re checking your CIS statements. Your figures will appear when the checks finish."
            : draft.status === "unavailable"
              ? draft.reviewReason === "period_unreadable"
                ? "We can’t read the tax month on a checked CIS statement. It needs a manual check before these figures can be used."
                : "We can’t load the CIS figures right now. Please refresh in a moment."
              : draft.outOfYearFiles > 0
                ? "Your checked CIS statements belong to another tax year and are not included in these figures."
                : "We could not check any CIS statements. Check the files and correct your figures below."}
        </CardContent>
      </Card>
    );
  }

  const figures = [
    { label: "Gross from checked CIS statements", amount: draft.grossPence },
    { label: "CIS tax deducted", amount: draft.deductedPence },
    { label: "Net received", amount: draft.grossPence - draft.deductedPence },
  ];
  return (
    <Card
      className="border border-border shadow-none ring-0"
      aria-label="CIS statement figures"
    >
      <CardHeader>
        <CardTitle className="text-lg">
          <h2>Income on CIS statements</h2>
        </CardTitle>
        <p className="text-muted-foreground text-sm">
          From {draft.reconciledFiles} checked{" "}
          {draft.reconciledFiles === 1 ? "statement" : "statements"}
          {draft.confirmed ? " · confirmed" : " · check these figures"}
        </p>
      </CardHeader>
      <CardContent>
        <dl className="grid gap-3 sm:grid-cols-3">
          {figures.map((figure) => (
            <div
              key={figure.label}
              className="min-w-0 rounded-lg bg-muted/50 p-3"
            >
              <dt className="text-muted-foreground text-xs font-medium">
                {figure.label}
              </dt>
              <dd className="mt-1 text-base font-semibold tabular-nums">
                {formatPence(figure.amount)}
              </dd>
            </div>
          ))}
        </dl>
        {draft.failedFiles > 0 ? (
          <p className="text-muted-foreground mt-3 text-xs">
            {draft.failedFiles}{" "}
            {draft.failedFiles === 1 ? "statement could" : "statements could"}{" "}
            not be checked and {draft.failedFiles === 1 ? "is" : "are"} not
            included.
          </p>
        ) : null}
        {draft.outOfYearFiles > 0 ? (
          <p className="text-muted-foreground mt-3 text-xs">
            {draft.outOfYearFiles} checked CIS{" "}
            {draft.outOfYearFiles === 1
              ? "statement belongs"
              : "statements belong"}{" "}
            to another tax year and {draft.outOfYearFiles === 1 ? "is" : "are"}{" "}
            not included in these figures.
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
