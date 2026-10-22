import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { ScopeAnswerRecord } from "@/lib/return-scope/store";

const dateTime = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "medium",
  timeZone: "Europe/London",
});

/** Display immutable history, including reversals, rather than only a latest-value projection. */
export function ReturnScopeHistory({
  records,
}: {
  records: ScopeAnswerRecord[] | "unavailable";
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          Additional income and circumstances
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          Every saved answer change is retained. Showing the newest 100 records,
          latest first.
        </p>
      </CardHeader>
      <CardContent>
        {records === "unavailable" ? (
          <p role="status" className="text-sm">
            Answer history could not be loaded.
          </p>
        ) : records.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No answer has been recorded yet.
          </p>
        ) : (
          <ol className="divide-y divide-border">
            {records.map((record) => (
              <li
                key={record.id}
                className="space-y-2 py-4 first:pt-0 last:pb-0"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="font-medium">
                    {record.answer === "yes" ? "Yes" : "No"} · {record.taxYear}
                  </span>
                  <time
                    dateTime={record.submittedAt}
                    title={record.submittedAt}
                    className="text-muted-foreground"
                  >
                    {dateTime.format(new Date(record.submittedAt))} · #
                    {record.seq}
                  </time>
                </div>
                <p className="text-sm font-medium">{record.prompt}</p>
                <p className="text-sm text-muted-foreground">
                  {record.description}
                </p>
                <p className="text-xs text-muted-foreground">
                  Question version {record.questionVersion}
                </p>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}
