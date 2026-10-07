import { Bot, ChevronDown, ClipboardList, FileCheck2 } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import type { LeadActivityItem } from "@/lib/admin/lead-activity";
import { statusStyle } from "@/lib/admin/status";
import { describeSubmissionEntry } from "@/lib/admin/submission-entry";

const dateTime = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
});

/** Staff initials identify authored updates; icons distinguish customer and system events. */
function ActivityMarker({ item }: { item: LeadActivityItem }) {
  if (
    (item.kind === "note" || item.kind === "admin") &&
    item.actor !== "Automatic processing"
  ) {
    const initials = item.actor
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0])
      .join("")
      .toUpperCase();
    return (
      <Avatar size="sm">
        <AvatarFallback className="bg-primary/10 font-medium text-foreground">
          {initials}
        </AvatarFallback>
      </Avatar>
    );
  }
  const Icon =
    item.kind === "submission"
      ? ClipboardList
      : item.kind === "event"
        ? FileCheck2
        : Bot;
  return <Icon className="size-4 text-muted-foreground" />;
}

/** One newest-first timeline, preserving every historical submission inside its event card. */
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
    <ol
      aria-label="Activity"
      className="relative ml-4 space-y-6 border-l border-border"
    >
      {items.map((item) => {
        const submission = item.submission;
        const timestamp = Date.parse(item.createdAt ?? "");
        const status = item.outcome ? statusStyle(item.outcome) : null;
        const StatusIcon = status?.icon;
        return (
          <li
            key={item.id}
            id={submission ? `submission-${submission.id}` : undefined}
            className="relative min-w-0 pl-7 sm:pl-8"
          >
            <span
              aria-hidden="true"
              className="absolute top-4 -left-4 flex size-8 items-center justify-center rounded-full border border-border bg-card ring-4 ring-card"
            >
              <ActivityMarker item={item} />
            </span>
            <article className="min-w-0 rounded-lg border bg-muted/20 p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    <p className="break-words text-sm font-medium">
                      {item.actor}
                    </p>
                    {item.actorContext ? (
                      <p className="text-xs text-muted-foreground">
                        {item.actorContext}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm text-muted-foreground">
                      {item.title}
                    </h3>
                    {status ? (
                      <Badge variant={status.variant}>
                        {StatusIcon ? <StatusIcon aria-hidden="true" /> : null}
                        {status.label}
                      </Badge>
                    ) : null}
                  </div>
                </div>
                <span className="w-fit shrink-0 rounded-md border border-primary/20 bg-primary/10 px-2 py-1 text-xs font-medium tabular-nums">
                  {Number.isFinite(timestamp) ? (
                    <time dateTime={item.createdAt ?? undefined}>
                      {dateTime.format(timestamp)}
                    </time>
                  ) : (
                    "Not recorded"
                  )}
                </span>
              </div>
              {item.detail ? (
                item.kind === "note" ? (
                  <blockquote className="mt-3 rounded-md border bg-card p-3 text-sm whitespace-pre-wrap break-words">
                    {item.detail}
                  </blockquote>
                ) : (
                  <p className="mt-3 text-sm whitespace-pre-wrap break-words text-muted-foreground">
                    {item.detail}
                  </p>
                )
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
            </article>
          </li>
        );
      })}
    </ol>
  );
}
