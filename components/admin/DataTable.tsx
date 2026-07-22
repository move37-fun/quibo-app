/**
 * Generic read-only table renderer (server component). Given a TableView config
 * and a fetched PageResult, renders a dense shadcn table + prev/next pagination.
 * Value formatting is driven by each column's `kind`. Rows link to the detail
 * page when the view declares `rowHrefBase`.
 *
 * Deliberately read-only: no row actions, no inline editing.
 */

import { Inbox } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { PageResult } from "@/lib/admin/data";
import { statusStyle } from "@/lib/admin/status";
import type { ColumnKind, TableView } from "@/lib/admin/tables";
import { cn } from "@/lib/utils";

const dateFmt = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
});
const dateTimeFmt = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function shortId(value: string): string {
  return value.length > 10 ? `${value.slice(0, 8)}…` : value;
}

/** Format one cell value for display; returns a React node. */
function formatCell(
  kind: ColumnKind | undefined,
  value: unknown,
): React.ReactNode {
  if (value === null || value === undefined || value === "") {
    return <span className="text-muted-foreground">—</span>;
  }
  switch (kind) {
    case "date":
      return dateFmt.format(new Date(String(value)));
    case "datetime":
      return dateTimeFmt.format(new Date(String(value)));
    case "bool":
      return (
        <Badge variant={value ? "default" : "secondary"}>
          {value ? "Yes" : "No"}
        </Badge>
      );
    case "status": {
      // Tokenised variant + lucide icon (see lib/admin/status.ts).
      const s = statusStyle(value);
      const Icon = s.icon;
      return (
        <Badge variant={s.variant}>
          <Icon />
          {s.label}
        </Badge>
      );
    }
    case "money-pence": {
      const pence = Number(value);
      return Number.isFinite(pence)
        ? `£${(pence / 100).toFixed(2)}`
        : String(value);
    }
    case "number":
      return String(value);
    case "id":
      return (
        <span className="font-mono text-xs">{shortId(String(value))}</span>
      );
    case "token":
      return (
        <span className="font-mono text-xs">{shortId(String(value))}</span>
      );
    case "lead-ref":
      return (
        <Link
          href={`/admin/leads/${String(value)}`}
          className="font-mono text-xs underline underline-offset-2"
        >
          {shortId(String(value))}
        </Link>
      );
    default:
      return String(value);
  }
}

export function DataTable({
  view,
  result,
  basePath,
}: {
  view: TableView;
  result: PageResult;
  basePath: string;
}) {
  const { rows, page, pageCount, total, pageSize } = result;
  // Human row range for the current page, e.g. "1–25 of 132".
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-lg border border-border">
        <Table>
          <TableHeader className="bg-muted/50">
            <TableRow className="hover:bg-transparent">
              {view.columns.map((col) => (
                <TableHead
                  key={col.key}
                  className="whitespace-nowrap text-xs font-medium uppercase tracking-wide text-muted-foreground"
                >
                  {col.label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={view.columns.length} className="h-40">
                  <div className="flex flex-col items-center justify-center gap-2 text-center text-muted-foreground">
                    <span className="flex size-10 items-center justify-center rounded-full bg-muted">
                      <Inbox className="size-5" />
                    </span>
                    <p className="text-sm font-medium text-foreground">
                      Nothing here yet
                    </p>
                    <p className="text-xs">Rows will appear as they come in.</p>
                  </div>
                </TableCell>
              </TableRow>
            ) : (
              rows.map((row) => {
                const id = row.id ? String(row.id) : undefined;
                const href =
                  view.rowHrefBase && id
                    ? `${view.rowHrefBase}/${id}`
                    : undefined;
                return (
                  <TableRow
                    key={id ?? JSON.stringify(row)}
                    className="transition-colors hover:bg-muted/50"
                  >
                    {view.columns.map((col, i) => {
                      const content = formatCell(col.kind, row[col.key]);
                      // First cell links to the detail page when available.
                      const cell =
                        href && i === 0 ? (
                          <Link
                            href={href}
                            className="font-medium underline underline-offset-2"
                          >
                            {content}
                          </Link>
                        ) : (
                          content
                        );
                      return (
                        <TableCell
                          key={col.key}
                          className="max-w-[22rem] truncate align-top"
                        >
                          {cell}
                        </TableCell>
                      );
                    })}
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      <div className="flex items-center justify-between text-sm text-muted-foreground">
        <span className="tabular-nums">
          {total === 0 ? "No rows" : `${from}–${to} of ${total}`}
          <span className="mx-2 opacity-40">·</span>
          Page {page} of {pageCount}
        </span>
        <div className="flex gap-2">
          <PageLink basePath={basePath} page={page - 1} disabled={page <= 1}>
            Previous
          </PageLink>
          <PageLink
            basePath={basePath}
            page={page + 1}
            disabled={page >= pageCount}
          >
            Next
          </PageLink>
        </div>
      </div>
    </div>
  );
}

function PageLink({
  basePath,
  page,
  disabled,
  children,
}: {
  basePath: string;
  page: number;
  disabled: boolean;
  children: React.ReactNode;
}) {
  const className = cn(
    buttonVariants({ variant: "outline", size: "sm" }),
    disabled && "pointer-events-none opacity-50",
  );
  if (disabled) {
    return (
      <span className={className} aria-disabled="true">
        {children}
      </span>
    );
  }
  return (
    <Link href={`${basePath}?page=${page}`} className={className}>
      {children}
    </Link>
  );
}
