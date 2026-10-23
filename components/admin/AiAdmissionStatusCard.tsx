import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { AiAdmissionBatchStatus } from "@/lib/admin/ai-admission-status";

const nextCheckDate = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Europe/London",
});

function label(row: AiAdmissionBatchStatus) {
  if (row.reason === "waiting_capacity") return "Waiting for AI capacity";
  if (row.reason === "budget_hold") return "Budget hold. Review AI costs.";
  if (row.reason === "provider_hold") return "Provider hold";
  if (row.reason === "category_needs_review")
    return "Categorization needs staff review";
  if (row.state === "blocked") return "Processing blocked";
  if (row.state === "paused") return "Processing paused";
  if (row.state === "active") return "AI processing active";
  return "Queued for AI processing";
}

export function AiAdmissionStatusCard({
  rows,
}: {
  rows: AiAdmissionBatchStatus[] | null;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>AI processing status</CardTitle>
      </CardHeader>
      <CardContent>
        {rows === null ? (
          <p>Status unavailable. Check the processing queue.</p>
        ) : rows.length === 0 ? (
          <p>No active statement processing queue rows.</p>
        ) : (
          <ul className="space-y-2">
            {rows.map((row) => (
              <li key={row.batchId} className="text-sm">
                {row.family === "cis" ? (
                  <span className="mr-2 font-medium">CIS</span>
                ) : null}
                <span className="font-medium">{label(row)}</span>
                <span className="ml-2 font-mono text-xs text-muted-foreground">
                  {row.batchId}
                </span>
                {row.nextAttemptAt && row.state === "paused" ? (
                  <span className="ml-2 text-muted-foreground">
                    Next check:{" "}
                    {nextCheckDate.format(new Date(row.nextAttemptAt))}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
