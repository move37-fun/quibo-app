import type { LeadActivityActorType, LeadActivityItem } from "./lead-activity";
import { describeSubmissionEntry } from "./submission-entry";

export type LeadActivityFilters = {
  query: string;
  kind: "all" | LeadActivityItem["kind"];
  actorType: "all" | LeadActivityActorType;
  outcome: "all" | "failed" | "denied";
  from: string;
  to: string;
};

export const DEFAULT_ACTIVITY_FILTERS: LeadActivityFilters = {
  query: "",
  kind: "all",
  actorType: "all",
  outcome: "all",
  from: "",
  to: "",
};

const ukDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/London",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function calendarDate(timestamp: number): string {
  const parts = ukDate.formatToParts(timestamp);
  const value = (type: string) =>
    parts.find((part) => part.type === type)?.value;
  return `${value("year")}-${value("month")}-${value("day")}`;
}

/** Match all keywords against display text, combining every filter without reordering the timeline. */
export function filterLeadActivity(
  items: readonly LeadActivityItem[],
  filters: LeadActivityFilters,
): { item: LeadActivityItem; matchingAnswers: boolean }[] {
  if (filters.from && filters.to && filters.from > filters.to) return [];
  const terms = filters.query
    .trim()
    .toLocaleLowerCase("en-GB")
    .split(/\s+/)
    .filter(Boolean);
  return items.flatMap((item) => {
    if (filters.kind !== "all" && item.kind !== filters.kind) return [];
    if (filters.actorType !== "all" && item.actorType !== filters.actorType)
      return [];
    if (filters.outcome !== "all" && item.outcome !== filters.outcome)
      return [];
    if (filters.from || filters.to) {
      const timestamp = Date.parse(item.createdAt ?? "");
      if (!Number.isFinite(timestamp)) return [];
      const date = calendarDate(timestamp);
      if (
        (filters.from && date < filters.from) ||
        (filters.to && date > filters.to)
      )
        return [];
    }
    const answers = (item.submission?.entries ?? [])
      .map((entry) => {
        const { label, value } = describeSubmissionEntry(entry);
        return `${label} ${value}`;
      })
      .join(" ")
      .toLocaleLowerCase("en-GB");
    const text = [
      item.actor,
      item.actorContext,
      item.title,
      item.detail,
      item.submission?.source,
      item.outcome,
      answers,
    ]
      .filter(Boolean)
      .join(" ")
      .toLocaleLowerCase("en-GB");
    if (!terms.every((term) => text.includes(term))) return [];
    return [
      { item, matchingAnswers: terms.some((term) => answers.includes(term)) },
    ];
  });
}
