"use client";

import { ChevronRight, Pencil, TriangleAlert, Undo2 } from "lucide-react";
import { useMemo, useState } from "react";
import {
  AdminTable as Table,
  AdminTableRow as TableRow,
} from "@/components/admin/AdminTable";
import {
  AdminTableHead,
  AdminTableHeader,
} from "@/components/admin/AdminTableHeader";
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
import { TableBody, TableCell } from "@/components/ui/table";
import { expenseCategoryById } from "@/config/expense-categories";
import { useTableSort } from "@/hooks/use-table-sort";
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
 * written for the subbie. The table is view-only: it exposes decisions and source
 * transactions without offering category corrections or review-label writes.
 *
 * GROUPED, NOT FLAT, and that is a compliance property rather than a layout taste.
 * Aaron approved per-merchant-group confirmation on 7 Aug 2026 on the condition that
 * the individual payments behind a group can be expanded before anyone answers for it.
 * Every row here expands. Do not collapse this into a flat transaction list without
 * that condition being re-examined.
 */
export function CategorizeReviewTable({
  review,
  onOpenSource,
}: {
  review: CategorizeReview;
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
  const [open, setOpen] = useState<Set<string>>(new Set());

  const filteredGroups = useMemo(() => {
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

    return filtered;
  }, [review.groups, query, statusFilter]);
  // Keep merchant groups intact: their disclosures and file indices travel with them.
  const sorting = useTableSort(
    filteredGroups,
    {
      merchant: (group) => group.exampleDescription,
      total: (group) => group.totalPence,
      payments: (group) => group.lines.length,
      status: (group) => labelFor(group.status).short,
      category: (group) =>
        group.status.kind === "proposed"
          ? (expenseCategoryById(group.status.category)?.label ??
            group.status.category)
          : null,
    },
    { column: "total", direction: "desc" },
  );
  const groups = sorting.rows;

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
      </div>

      <div className="overflow-x-auto">
        <Table
          columns={[
            "expand",
            "merchant",
            "total",
            "payments",
            "status",
            "category",
          ]}
        >
          <AdminTableHeader>
            <TableRow>
              <AdminTableHead className="w-8">
                <span className="sr-only">Expand</span>
              </AdminTableHead>
              <AdminTableHead {...sorting.headerProps("merchant")}>
                Merchant
              </AdminTableHead>
              <AdminTableHead
                {...sorting.headerProps("total")}
                className="w-28 text-right"
              >
                Total
              </AdminTableHead>
              <AdminTableHead
                {...sorting.headerProps("payments")}
                className="w-24 text-right"
              >
                Payments
              </AdminTableHead>
              <AdminTableHead
                {...sorting.headerProps("status")}
                className="w-56"
              >
                What we concluded
              </AdminTableHead>
              <AdminTableHead
                {...sorting.headerProps("category")}
                className="w-44"
              >
                Category
              </AdminTableHead>
            </TableRow>
          </AdminTableHeader>
          <TableBody>
            {groups.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={6}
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
                  onOpenSource={onOpenSource}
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
  onOpenSource,
}: {
  group: ReviewGroup;
  expanded: boolean;
  onToggle: () => void;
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
  const label = labelFor(group.status);

  return (
    <>
      {/* The row is a pointer target; its chevron provides the keyboard toggle. */}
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
      </TableRow>

      {expanded ? (
        <TableRow>
          <TableCell colSpan={6} className="bg-muted/30">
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
