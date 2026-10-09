"use client";

import {
  Bot,
  ChevronDown,
  ClipboardList,
  FileCheck2,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { LeadActivityItem } from "@/lib/admin/lead-activity";
import {
  DEFAULT_ACTIVITY_FILTERS,
  filterLeadActivity,
  type LeadActivityFilters,
} from "@/lib/admin/lead-activity-filter";
import { statusStyle } from "@/lib/admin/status";
import { describeSubmissionEntry } from "@/lib/admin/submission-entry";
import { cn } from "@/lib/utils";

const dateTime = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Europe/London",
});

/** Staff initials identify authored updates; icons distinguish customer and system events. */
function ActivityMarker({ item }: { item: LeadActivityItem }) {
  if (
    (item.kind === "note" || item.kind === "admin") &&
    item.actorType !== "automation"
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

function ActivityFilter<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div className="space-y-1.5 min-w-0">
      <Label htmlFor={id}>{label}</Label>
      <Select
        items={options}
        value={value}
        onValueChange={(next) => {
          if (next !== null) onChange(next);
        }}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** One newest-first timeline, preserving every historical submission inside its event card. */
export function LeadActivity({
  items,
}: {
  items: readonly LeadActivityItem[];
}) {
  const [filters, setFilters] = useState<LeadActivityFilters>(
    DEFAULT_ACTIVITY_FILTERS,
  );
  const [filtersOpen, setFiltersOpen] = useState(false);
  const id = useId();
  const filtered = useMemo(
    () => filterLeadActivity(items, filters),
    [items, filters],
  );
  const active = Object.keys(DEFAULT_ACTIVITY_FILTERS).some(
    (key) =>
      filters[key as keyof LeadActivityFilters] !==
      DEFAULT_ACTIVITY_FILTERS[key as keyof LeadActivityFilters],
  );
  const invalidDates = Boolean(
    filters.from && filters.to && filters.from > filters.to,
  );
  function update<K extends keyof LeadActivityFilters>(
    key: K,
    value: LeadActivityFilters[K],
  ) {
    setFilters((current) => ({ ...current, [key]: value }));
  }
  if (items.length === 0)
    return (
      <p className="text-sm text-muted-foreground">
        No activity has been recorded yet.
      </p>
    );
  return (
    <div className="space-y-5">
      <div className="space-y-4 rounded-lg border bg-muted/20 p-4">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Label htmlFor={`${id}-search`} className="sr-only">
              Search activity
            </Label>
            <Search
              aria-hidden="true"
              className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              id={`${id}-search`}
              type="search"
              placeholder="Search activity…"
              value={filters.query}
              onChange={(event) => update("query", event.target.value)}
              className="pl-9"
            />
          </div>
          <Button
            variant="outline"
            className="sm:hidden"
            aria-expanded={filtersOpen}
            aria-controls={`${id}-filters`}
            onClick={() => setFiltersOpen((open) => !open)}
          >
            <SlidersHorizontal aria-hidden="true" />
            Filters
          </Button>
        </div>
        <div
          id={`${id}-filters`}
          className={cn(
            "gap-3 sm:grid sm:grid-cols-2 xl:grid-cols-5",
            filtersOpen ? "grid" : "hidden",
          )}
        >
          <ActivityFilter<LeadActivityFilters["kind"]>
            label="Activity type"
            value={filters.kind}
            onChange={(value) => update("kind", value)}
            options={[
              { value: "all", label: "All activity" },
              { value: "note", label: "Notes" },
              { value: "submission", label: "Answer submissions" },
              { value: "event", label: "Filing choices" },
              { value: "admin", label: "Admin & processing actions" },
            ]}
          />
          <ActivityFilter<LeadActivityFilters["actorType"]>
            label="Performed by"
            value={filters.actorType}
            onChange={(value) => update("actorType", value)}
            options={[
              { value: "all", label: "Everyone" },
              { value: "customer", label: "Customer" },
              { value: "staff", label: "Staff" },
              { value: "automation", label: "Automation" },
              { value: "import", label: "Import" },
              { value: "unknown", label: "Unknown actor" },
            ]}
          />
          <ActivityFilter<LeadActivityFilters["outcome"]>
            label="Outcome"
            value={filters.outcome}
            onChange={(value) => update("outcome", value)}
            options={[
              { value: "all", label: "All outcomes" },
              { value: "failed", label: "Failed" },
              { value: "denied", label: "Blocked" },
            ]}
          />
          {(["from", "to"] as const).map((key) => (
            <div key={key} className="space-y-1.5 min-w-0">
              <Label htmlFor={`${id}-${key}`}>
                {key === "from" ? "From date" : "To date"}
              </Label>
              <DatePicker
                id={`${id}-${key}`}
                aria-label={key === "from" ? "From date" : "To date"}
                value={filters[key]}
                onChange={(value) => update(key, value)}
                aria-invalid={invalidDates || undefined}
                aria-describedby={invalidDates ? `${id}-date-error` : undefined}
              />
            </div>
          ))}
        </div>
        {invalidDates ? (
          <p
            id={`${id}-date-error`}
            role="alert"
            className="text-sm text-destructive"
          >
            Start date must be on or before end date.
          </p>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="status" className="text-xs text-muted-foreground">
            Showing {filtered.length} of {items.length}{" "}
            {items.length === 1 ? "activity" : "activities"}
          </p>
          {active ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setFilters(DEFAULT_ACTIVITY_FILTERS)}
            >
              Clear filters
            </Button>
          ) : null}
        </div>
      </div>
      {filtered.length ? (
        <ol
          aria-label="Activity"
          className="relative ml-4 space-y-6 border-l border-border"
        >
          {filtered.map(({ item, matchingAnswers }) => (
            <ActivityCard
              key={item.id}
              item={item}
              matchingAnswers={matchingAnswers}
              query={filters.query}
            />
          ))}
        </ol>
      ) : !invalidDates ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          No activity matches your search and filters.
        </p>
      ) : null}
    </div>
  );
}

function ActivityCard({
  item,
  matchingAnswers,
  query,
}: {
  item: LeadActivityItem;
  matchingAnswers: boolean;
  query: string;
}) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (matchingAnswers && query.trim() && detailsRef.current)
      detailsRef.current.open = true;
  }, [matchingAnswers, query]);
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
              <p className="break-words text-sm font-medium">{item.actor}</p>
              {item.actorContext ? (
                <p className="text-xs text-muted-foreground">
                  {item.actorContext}
                </p>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm text-muted-foreground">{item.title}</h3>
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
          <details ref={detailsRef} className="mt-3 rounded-md border bg-card">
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
                    const { label, value } = describeSubmissionEntry(entry);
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
}
