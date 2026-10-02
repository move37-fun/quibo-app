"use client";

import { ChevronRight, Pencil, TriangleAlert, Undo2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  EXPENSE_CATEGORIES,
  expenseCategoryById,
} from "@/config/expense-categories";
import { labelFor, type StatusTone } from "@/lib/categorize-review/labels";
import type {
  CategorizeReview,
  ReviewGroup,
  ReviewLine,
} from "@/lib/categorize-review/types";
import { cn } from "@/lib/utils";

/**
 * A batch's transactions, grouped by merchant, with what categorisation concluded.
 *
 * ⚠️ AUDIENCE-AGNOSTIC ON PURPOSE. Admin renders it now; the customer dashboard is
 * planned. Nothing here is staff-only — the wording comes from `labelFor`, which is
 * written for the subbie — and the one thing that differs is `onOverride`: pass it and
 * an edit control appears, omit it and the view is read-only. So exposing this to
 * customers later is a mount, not a rewrite.
 *
 * GROUPED, NOT FLAT, and that is a compliance property rather than a layout taste.
 * Aaron approved per-merchant-group confirmation on 7 Aug 2026 on the condition that
 * the individual payments behind a group can be expanded before anyone answers for it.
 * Every row here expands. Do not collapse this into a flat transaction list without
 * that condition being re-examined.
 */
export function CategorizeReviewTable({
  review,
  onOverride,
  onConfirmModel,
  confirmedModelIds = [],
  onOpenSource,
}: {
  review: CategorizeReview;
  /**
   * Correct a merchant's category. Omit for a read-only view.
   *
   * Amends the PROPOSAL, never the claim — the customer still confirms whatever is
   * proposed, which is what keeps a staff member's judgement off a return.
   */
  onOverride?: (merchantKey: string, next: OverrideRequest) => Promise<void>;
  onConfirmModel?: (
    merchantKey: string,
    modelProposalId: string,
    value: string,
  ) => Promise<void>;
  confirmedModelIds?: readonly string[];
  /**
   * Open the statement a line came from, addressed by its index in the batch's file
   * list. Omit and no source links render.
   *
   * AN INDEX, NOT A PATH, and the caller resolves it — because the right route
   * depends on the audience and the two take different arguments. Admin passes a
   * minter calling /api/admin/file-url (a path, from the file list the admin page
   * already holds); a customer surface passes one calling
   * /api/dashboard/documents/file-url, which takes this index with the batch id and
   * resolves the path server-side, refusing a client-supplied one outright.
   */
  onOpenSource?: (fileIndex: number) => Promise<void>;
}) {
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [sort, setSort] = useState<"amount" | "name">("amount");
  const [open, setOpen] = useState<Set<string>>(new Set());

  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = review.groups.filter((group) => {
      if (statusFilter !== "all" && group.status.kind !== statusFilter)
        return false;
      if (needle.length === 0) return true;
      // Matches the printed narrative AND the normalised key: a reviewer searching
      // "screwfix" should find "SCREWFIX DIRECT LTD" whichever they have in mind.
      return (
        group.exampleDescription.toLowerCase().includes(needle) ||
        group.merchantKey.toLowerCase().includes(needle) ||
        group.lines.some((l) => l.description.toLowerCase().includes(needle))
      );
    });

    return [...filtered].sort((a, b) =>
      sort === "amount"
        ? b.totalPence - a.totalPence
        : a.exampleDescription.localeCompare(b.exampleDescription),
    );
  }, [review.groups, query, statusFilter, sort]);

  const counts = useMemo(() => {
    const byKind = new Map<string, number>();
    for (const group of review.groups) {
      byKind.set(group.status.kind, (byKind.get(group.status.kind) ?? 0) + 1);
    }
    return byKind;
  }, [review.groups]);

  function toggle(key: string) {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-48 flex-1">
          <label
            className="mb-1 block text-xs text-muted-foreground"
            htmlFor="cr-q"
          >
            Search merchants
          </label>
          <Input
            id="cr-q"
            value={query}
            placeholder="e.g. Screwfix"
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div>
          <label
            className="mb-1 block text-xs text-muted-foreground"
            htmlFor="cr-s"
          >
            Status
          </label>
          <Select
            value={statusFilter}
            onValueChange={(v) => setStatusFilter(String(v))}
            items={STATUS_FILTERS}
          >
            <SelectTrigger id="cr-s" className="w-52">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STATUS_FILTERS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                  {option.value !== "all" && counts.get(option.value)
                    ? ` (${counts.get(option.value)})`
                    : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div>
          <label
            className="mb-1 block text-xs text-muted-foreground"
            htmlFor="cr-o"
          >
            Sort
          </label>
          <Select
            value={sort}
            onValueChange={(v) => setSort(v === "name" ? "name" : "amount")}
            items={SORTS}
          >
            <SelectTrigger id="cr-o" className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SORTS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-8" />
              <TableHead>Merchant</TableHead>
              <TableHead className="w-28 text-right">Total</TableHead>
              <TableHead className="w-24 text-right">Payments</TableHead>
              <TableHead className="w-56">What we concluded</TableHead>
              <TableHead className="w-44">Category</TableHead>
              {onOverride ? (
                <TableHead className="w-40">Correct it</TableHead>
              ) : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {groups.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={onOverride ? 7 : 6}
                  className="text-center text-muted-foreground text-sm"
                >
                  Nothing matches that filter.
                </TableCell>
              </TableRow>
            ) : (
              groups.map((group) => (
                <GroupRows
                  key={group.merchantKey}
                  group={group}
                  expanded={open.has(group.merchantKey)}
                  onToggle={() => toggle(group.merchantKey)}
                  onOverride={onOverride}
                  onConfirmModel={onConfirmModel}
                  modelConfirmed={Boolean(
                    group.modelProposalId &&
                      confirmedModelIds.includes(group.modelProposalId),
                  )}
                  onOpenSource={onOpenSource}
                  columns={onOverride ? 7 : 6}
                />
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {review.incomeLines.length > 0 ? (
        <details className="rounded-lg border bg-muted/30 p-3">
          <summary className="cursor-pointer font-semibold text-sm">
            Money in ({review.incomeLines.length})
          </summary>
          <p className="mt-1 mb-2 text-muted-foreground text-xs">
            Shown so you can see every line on the statement. These are not
            spending and are never categorised: turnover is declared by the
            subbie, never derived from these.
          </p>
          <ul className="flex flex-col gap-1 text-sm">
            {review.incomeLines.map((line) => (
              <li
                key={`${line.date}:${line.description}:${line.amountPence}`}
                className="flex justify-between gap-3"
              >
                <span className="text-muted-foreground">{line.date}</span>
                <span className="min-w-0 flex-1 truncate">
                  {line.description}
                </span>
                <span className="tabular-nums">{money(line.amountPence)}</span>
                <SourceLink line={line} onOpenSource={onOpenSource} />
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

const STATUS_FILTERS = [
  { value: "all", label: "All" },
  { value: "proposed", label: "Looks claimable" },
  { value: "personal", label: "Looks personal" },
  { value: "unplaceable", label: "Couldn't tell" },
  { value: "never_allowable", label: "Never claimable" },
  { value: "not_categorised", label: "Not categorised" },
] as const;

const SORTS = [
  { value: "amount", label: "Largest first" },
  { value: "name", label: "Merchant A–Z" },
] as const;

const TONE_CLASS: Record<StatusTone, string> = {
  claimable:
    "border-transparent bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
  excluded: "border-transparent bg-muted text-muted-foreground",
  attention:
    "border-transparent bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  neutral: "border-transparent bg-muted text-muted-foreground",
};

function GroupRows({
  group,
  expanded,
  onToggle,
  onOverride,
  onConfirmModel,
  modelConfirmed,
  onOpenSource,
  columns,
}: {
  group: ReviewGroup;
  expanded: boolean;
  onToggle: () => void;
  onOverride?: (merchantKey: string, next: OverrideRequest) => Promise<void>;
  onConfirmModel?: (
    merchantKey: string,
    modelProposalId: string,
    value: string,
  ) => Promise<void>;
  modelConfirmed: boolean;
  /**
   * Open the statement a line came from, addressed by its index in the batch's file
   * list. Omit and no source links render.
   *
   * AN INDEX, NOT A PATH, and the caller resolves it — because the right route
   * depends on the audience and the two take different arguments. Admin passes a
   * minter calling /api/admin/file-url (a path, from the file list the admin page
   * already holds); a customer surface passes one calling
   * /api/dashboard/documents/file-url, which takes this index with the batch id and
   * resolves the path server-side, refusing a client-supplied one outright.
   */
  onOpenSource?: (fileIndex: number) => Promise<void>;
  columns: number;
}) {
  const [saving, setSaving] = useState(false);
  const label = labelFor(group.status);

  /**
   * The row's choices, with "revert" offered FIRST and only when it would change
   * something.
   *
   * Offered only for `provenance.kind === "corrected"`: on a `model` row there is
   * nothing to undo, and on a `restored` row the category already matches the model's,
   * so the option would be a no-op that still appended a row and still re-stamped the
   * actor. Hiding it is what keeps the audit trail free of writes that changed nothing.
   *
   * The label NAMES the destination rather than saying "revert", because on a
   * deny-listed row that destination is "never allowable", which is worth reading
   * before clicking.
   */
  const options = [
    ...(group.provenance.kind === "corrected" && group.modelStatus
      ? [
          {
            value: REVERT_VALUE,
            label: `Put back to the AI’s answer (${labelFor(group.modelStatus).short})`,
          },
        ]
      : []),
    ...OVERRIDE_OPTIONS,
  ];

  async function choose(value: string) {
    if (!onOverride) return;
    setSaving(true);
    try {
      await onOverride(
        group.merchantKey,
        value === REVERT_VALUE
          ? { outcome: "revert" }
          : value === "personal"
            ? { outcome: "personal" }
            : { outcome: "proposed", category: value },
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      {/*
        The whole row toggles, for the mouse. The chevron BUTTON stays as the
        keyboard/screen-reader control rather than being replaced by a clickable `<tr>`:
        this row contains a Select, and `role="button"` on an element wrapping a combobox
        is invalid ARIA — the row would announce as a button and swallow the dropdown.
        So the affordance is layered: the button is the semantic toggle, and the row adds
        a pointer target around it. `onClick` on the row is enough for that; adding
        tabIndex/onKeyDown would create a SECOND tab stop doing what the button already
        does. The override cell stops propagation so choosing a category never also
        collapses the row out from under the click.
      */}
      <TableRow className="cursor-pointer" onClick={onToggle}>
        <TableCell className="align-middle">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            // Deliberately NO onClick: Enter and Space on a <button> fire a click that
            // BUBBLES, so the row's single handler serves mouse and keyboard alike.
            // Handling it here as well would toggle twice and net to nothing.
            aria-expanded={expanded}
            aria-label={`${expanded ? "Hide" : "Show"} payments to ${group.exampleDescription}`}
          >
            <ChevronRight
              className={cn(
                "size-4 transition-transform",
                expanded && "rotate-90",
              )}
              aria-hidden
            />
          </Button>
        </TableCell>
        <TableCell className="align-top font-medium">
          {group.exampleDescription}
          {group.provenance.kind === "model" ? null : (
            <span className="mt-0.5 flex items-center gap-1 font-normal text-muted-foreground text-xs">
              {group.provenance.kind === "restored" ? (
                <>
                  <Undo2 className="size-3" aria-hidden />
                  Restored to the AI&rsquo;s category by {group.provenance.by}
                </>
              ) : (
                <>
                  <Pencil className="size-3" aria-hidden />
                  Corrected by {group.provenance.by}
                </>
              )}
            </span>
          )}
        </TableCell>
        <TableCell className="text-right align-top tabular-nums">
          {money(group.totalPence)}
        </TableCell>
        <TableCell className="text-right align-top tabular-nums">
          {group.lines.length}
        </TableCell>
        <TableCell className="align-top">
          <Badge className={TONE_CLASS[label.tone]}>
            {group.status.kind === "not_categorised" ? (
              <TriangleAlert className="size-3" aria-hidden />
            ) : null}
            {label.short}
          </Badge>
          <p className="mt-1 text-muted-foreground text-xs">
            {label.explanation}
          </p>
          {"reason" in group.status && group.status.reason ? (
            <p className="mt-1 text-muted-foreground text-xs italic">
              “{group.status.reason}”
            </p>
          ) : null}
          {group.status.kind === "never_allowable" ? (
            <p className="mt-1 text-muted-foreground text-xs">
              Matched rule:{" "}
              <code className="text-xs">{group.status.matched}</code>
            </p>
          ) : null}
        </TableCell>
        <TableCell className="align-top text-sm">
          {group.status.kind === "proposed"
            ? (expenseCategoryById(group.status.category)?.label ??
              group.status.category)
            : "–"}
        </TableCell>
        {onOverride ? (
          // Stops the row's toggle: opening the dropdown, or picking from it, must not
          // also expand or collapse the group. Keyboard use never reaches here (the
          // Select handles its own keys and its click does not originate on the row).
          <TableCell
            className="align-top"
            onClick={(event) => event.stopPropagation()}
          >
            <Select
              value=""
              onValueChange={(v) => void choose(String(v))}
              items={options}
              disabled={saving}
            >
              <SelectTrigger
                aria-label={`Correct the category for ${group.exampleDescription}`}
              >
                <SelectValue placeholder={saving ? "Saving…" : "Change…"} />
              </SelectTrigger>
              <SelectContent>
                {options.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {modelConfirmed ? (
              <p className="mt-2 text-xs text-muted-foreground">
                AI answer verified
              </p>
            ) : null}
            {onConfirmModel &&
            !modelConfirmed &&
            group.provenance.kind === "model" &&
            group.modelProposalId &&
            group.modelStatus &&
            group.modelStatus.kind !== "never_allowable" ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-2"
                onClick={() =>
                  void onConfirmModel(
                    group.merchantKey,
                    group.modelProposalId as string,
                    group.modelStatus?.kind === "proposed"
                      ? group.modelStatus.category
                      : (group.modelStatus?.kind ?? ""),
                  )
                }
              >
                Confirm AI answer
              </Button>
            ) : null}
            {group.status.kind === "never_allowable" ? (
              // ⚠️ THE CONTROL IS OFFERED HERE, and the caption says what for. The
              // deny list is Aaron's and is not in question; what an override corrects
              // is a WRONG MATCH, because the list matches narrative substrings —
              // "national insurance" also matches NATIONAL INSURANCE BROKERS LTD, a
              // genuine allowable cost. Rewording this to imply the rule itself is
              // negotiable would invite claiming an actual fine.
              <p className="mt-1 text-muted-foreground text-xs">
                Only if the rule matched this merchant in error: the rule itself
                is a code change.
              </p>
            ) : null}
          </TableCell>
        ) : null}
      </TableRow>

      {expanded ? (
        <TableRow>
          <TableCell colSpan={columns} className="bg-muted/30">
            <ul className="flex flex-col gap-1 text-sm">
              {group.lines.map((line) => (
                <li
                  key={`${line.date}:${line.description}:${line.amountPence}`}
                  className="flex gap-3"
                >
                  <span className="w-24 shrink-0 text-muted-foreground tabular-nums">
                    {line.date}
                  </span>
                  {/* Printed exactly as it appears on the statement — never the
                      normalised key, which is a grouping artefact. */}
                  <span className="min-w-0 flex-1 truncate">
                    {line.description}
                  </span>
                  <span className="tabular-nums">
                    {money(line.amountPence)}
                  </span>
                  <SourceLink line={line} onOpenSource={onOpenSource} />
                </li>
              ))}
            </ul>
          </TableCell>
        </TableRow>
      ) : null}
    </>
  );
}

/**
 * The dropdown value meaning "put it back to the AI's answer".
 *
 * Prefixed so it can never collide with an `ExpenseCategoryId`: the same `onValueChange`
 * handles both, and a category called `revert` would otherwise be silently unreachable.
 */
const REVERT_VALUE = "__revert__";

/** What the table asks its caller to do. Mirrors the route's own verb set. */
export type OverrideRequest =
  | { outcome: "proposed"; category: string }
  | { outcome: "personal" }
  | { outcome: "revert" };

const OVERRIDE_OPTIONS = [
  ...EXPENSE_CATEGORIES.map((category) => ({
    value: category.id,
    label: category.label,
  })),
  { value: "personal", label: "Personal spending" },
];

/**
 * "Statement" link on one line, opening the document it was transcribed from.
 *
 * A BUTTON, not an `<a href>`, because there is no URL until one is minted: both
 * buckets are private, the signed URL lives 60 seconds, and minting it is an audited
 * disclosure. Rendering a link would mean either minting a URL for every line on every
 * page load — hundreds of audit rows for documents nobody opened — or an anchor that
 * goes nowhere.
 *
 * The MINTING IS THE CALLER'S. This component knows a POSITION in the batch's file
 * list and nothing else — no path, no bucket — which is what keeps the table usable by
 * both audiences: admin passes a minter that calls `/api/admin/file-url`, and the
 * customer dashboard passes one calling `/api/dashboard/documents/file-url`, which
 * takes the index itself and resolves the path from rows it has proven belong to that
 * session. Handing the admin route to a customer screen is the mistake this shape
 * prevents.
 *
 * Renders nothing without an index or a minter — a batch parsed before this shipped
 * has no `sourceFileIndex`, and a read-only view has no opener.
 */
function SourceLink({
  line,
  onOpenSource,
}: {
  line: ReviewLine;
  onOpenSource?: (fileIndex: number) => Promise<void>;
}) {
  const [opening, setOpening] = useState(false);
  // `=== null`, never a falsy test: 0 is the FIRST file in the batch and therefore the
  // commonest value here, so `!index` would hide the link on most single-file uploads.
  const fileIndex = line.sourceFileIndex;
  if (fileIndex === null || !onOpenSource) return null;

  return (
    <Button
      type="button"
      variant="subtle-link"
      size="xs"
      disabled={opening}
      // Stops the row toggle when this sits inside an expanded group's line list.
      onClick={(event) => {
        event.stopPropagation();
        setOpening(true);
        void onOpenSource(fileIndex).finally(() => setOpening(false));
      }}
    >
      {opening ? "Opening…" : "Statement"}
    </Button>
  );
}

/** Integer pence → "£1,234.56". Never a float: these are exact figures. */
function money(pence: number): string {
  return `£${(pence / 100).toLocaleString("en-GB", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}
