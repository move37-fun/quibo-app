import { ChevronDown } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { LeadActivityItem } from "@/lib/admin/lead-activity";
import { statusStyle } from "@/lib/admin/status";
import { describeSubmissionEntry } from "@/lib/admin/submission-entry";

const dateTime = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
});

/** One chronological activity table, with full historical submissions available inline. */
export function LeadActivity({
  items,
}: {
  items: readonly LeadActivityItem[];
}) {
  if (items.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No activity has been recorded yet.
      </p>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table
        aria-label="Activity"
        className="w-full min-w-[560px] text-left text-sm"
      >
        <thead>
          <tr className="border-b text-xs text-muted-foreground">
            <th scope="col" className="pb-3 pr-4 font-medium">
              Activity
            </th>
            <th scope="col" className="pb-3 pr-4 font-medium">
              Actor
            </th>
            <th scope="col" className="pb-3 text-right font-medium">
              When
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, index) => {
            const submission = item.submission;
            const timestamp = Date.parse(item.createdAt ?? "");
            const status = item.outcome ? statusStyle(item.outcome) : null;
            const StatusIcon = status?.icon;
            return (
              <tr
                key={item.id}
                id={submission ? `submission-${submission.id}` : undefined}
                className="group align-top hover:bg-muted/30"
              >
                <td className="relative py-4 pr-4 pl-7">
                  {/* Connected markers borrow the template's timeline rhythm without replacing table semantics. */}
                  <span
                    aria-hidden="true"
                    className="absolute top-5 left-0 flex size-4 items-center justify-center rounded-full bg-primary/20"
                  >
                    <span className="size-2 rounded-full bg-primary" />
                  </span>
                  {index < items.length - 1 ? (
                    <span
                      aria-hidden="true"
                      className="absolute top-9 bottom-0 left-[7px] w-px bg-border"
                    />
                  ) : null}
                  {index > 0 ? (
                    <span
                      aria-hidden="true"
                      className="absolute top-0 left-[7px] h-5 w-px bg-border"
                    />
                  ) : null}
                  <div className="flex flex-wrap items-center gap-2 font-medium">
                    {item.title}
                    {status ? (
                      <Badge variant={status.variant}>
                        {StatusIcon ? <StatusIcon aria-hidden="true" /> : null}
                        {status.label}
                      </Badge>
                    ) : null}
                  </div>
                  {item.detail ? (
                    <p className="mt-1 whitespace-pre-wrap break-words text-muted-foreground">
                      {item.detail}
                    </p>
                  ) : null}
                  {submission ? (
                    <details className="mt-3 rounded-md border bg-card">
                      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-md px-3 py-2 text-xs font-medium focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
                        <ChevronDown
                          aria-hidden="true"
                          className="size-3.5 shrink-0 in-details-open:rotate-180"
                        />
                        View {submission.entries.length} recorded{" "}
                        {submission.entries.length === 1 ? "item" : "items"}
                      </summary>
                      <div className="space-y-3 border-t p-3">
                        <p className="text-xs text-muted-foreground">
                          Source: {submission.source}
                        </p>
                        {submission.entries.length === 0 ? (
                          <p className="text-sm text-muted-foreground">
                            No answer entries recorded.
                          </p>
                        ) : (
                          <dl className="space-y-3">
                            {submission.entries.map((entry, entryIndex) => {
                              const { label, value } =
                                describeSubmissionEntry(entry);
                              return (
                                // biome-ignore lint/suspicious/noArrayIndexKey: append-only entries can repeat; their order is immutable.
                                <div key={`${submission.id}:${entryIndex}`}>
                                  <dt className="font-medium">{label}</dt>
                                  <dd className="whitespace-pre-wrap break-words text-muted-foreground">
                                    {value}
                                  </dd>
                                </div>
                              );
                            })}
                          </dl>
                        )}
                      </div>
                    </details>
                  ) : null}
                </td>
                <td className="py-4 pr-4 text-muted-foreground">
                  {submission
                    ? submission.profileId
                      ? "Verified customer"
                      : "Upload link or capture"
                    : item.actor}
                </td>
                <td className="py-4 text-right text-xs whitespace-nowrap text-muted-foreground">
                  {Number.isFinite(timestamp) ? (
                    <time dateTime={item.createdAt ?? undefined}>
                      {dateTime.format(timestamp)}
                    </time>
                  ) : (
                    "Not recorded"
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
