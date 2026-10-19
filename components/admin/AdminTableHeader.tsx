"use client";

import { ChevronDown, ChevronsUpDown, ChevronUp } from "lucide-react";
import Link from "next/link";
import {
  Children,
  type ComponentProps,
  isValidElement,
  type MouseEventHandler,
  type ReactNode,
} from "react";
import {
  AdminColumnHeader,
  useAdminColumnId,
} from "@/components/admin/AdminTable";
import { TableHead, TableHeader } from "@/components/ui/table";
import type { SortDirection } from "@/hooks/use-table-sort";
import { cn } from "@/lib/utils";

export const ADMIN_TABLE_HEAD_CLASS =
  "relative text-xs font-medium tracking-wide text-muted-foreground uppercase";
export type HeaderDirection = SortDirection | false;

/** Keep handle names meaningful for labels that include spans or other markup. */
function labelText(node: ReactNode): string {
  return Children.toArray(node)
    .map((child) => {
      if (typeof child === "string" || typeof child === "number")
        return String(child);
      return isValidElement<{ children?: ReactNode }>(child)
        ? labelText(child.props.children)
        : "";
    })
    .join("");
}

export function sortAriaValue(direction?: HeaderDirection) {
  return direction === "asc"
    ? "ascending"
    : direction === "desc"
      ? "descending"
      : undefined;
}

/** Shared Leads header surface, including static review/action columns. */
export function AdminTableHeader({
  className,
  ...props
}: ComponentProps<typeof TableHeader>) {
  return (
    <TableHeader
      className={cn("bg-muted/50 [&>tr]:hover:bg-transparent", className)}
      {...props}
    />
  );
}

/** A genuine sort control, or plain text when that column has no meaningful sort. */
export function AdminTableSortLabel({
  children,
  direction,
  onSort,
  href,
  disabled = false,
}: {
  children: ReactNode;
  direction?: HeaderDirection;
  onSort?: MouseEventHandler<HTMLButtonElement>;
  href?: string;
  disabled?: boolean;
}) {
  if (!onSort && !href)
    return (
      <span className="min-w-0 overflow-hidden text-ellipsis">{children}</span>
    );
  const Icon =
    direction === "asc"
      ? ChevronUp
      : direction === "desc"
        ? ChevronDown
        : ChevronsUpDown;
  const content = (
    <>
      <span className="min-w-0 overflow-hidden text-ellipsis">{children}</span>
      <Icon
        aria-hidden="true"
        className={cn("size-3.5 shrink-0", !direction && "opacity-40")}
      />
    </>
  );
  const className =
    "inline-flex min-w-0 max-w-full items-center gap-1 rounded-sm text-left uppercase outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring";
  return href ? (
    <Link href={href} className={className}>
      {content}
    </Link>
  ) : (
    <button
      type="button"
      className={cn(
        className,
        "cursor-pointer disabled:cursor-wait disabled:text-muted-foreground",
      )}
      onClick={onSort}
      disabled={disabled}
    >
      {content}
    </button>
  );
}

/** Header cell with one consistent label treatment and accessible sort direction. */
export function AdminTableHead({
  children,
  className,
  direction,
  onSort,
  href,
  disabled,
  columnId: explicitColumnId,
  ...props
}: ComponentProps<typeof TableHead> & {
  direction?: HeaderDirection;
  onSort?: MouseEventHandler<HTMLButtonElement>;
  href?: string;
  disabled?: boolean;
  columnId?: string;
}) {
  const rowColumnId = useAdminColumnId();
  const columnId = explicitColumnId ?? rowColumnId;
  const content = (
    <AdminTableSortLabel
      direction={direction}
      onSort={onSort}
      href={href}
      disabled={disabled}
    >
      {children}
    </AdminTableSortLabel>
  );
  if (columnId)
    return (
      <AdminColumnHeader
        scope="col"
        aria-sort={sortAriaValue(direction)}
        className={cn(ADMIN_TABLE_HEAD_CLASS, className)}
        {...props}
        columnId={columnId}
        label={labelText(children).trim() || columnId}
      >
        {content}
      </AdminColumnHeader>
    );
  return (
    <TableHead
      scope="col"
      aria-sort={sortAriaValue(direction)}
      className={cn(ADMIN_TABLE_HEAD_CLASS, className)}
      {...props}
    >
      {content}
    </TableHead>
  );
}
