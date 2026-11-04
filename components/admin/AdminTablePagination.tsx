"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ADMIN_ROW_LIMITS, adminRowLimit } from "@/config/admin-tables";
import { usePagination } from "@/hooks/use-pagination";

const COMPACT_PAGE_NUMBERS_WIDTH = 265;

/** One footer for loaded collections and server-paged admin tables. */
export function AdminTablePagination({
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  disabled = false,
  notice,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  disabled?: boolean;
  notice?: ReactNode;
}) {
  const id = useId();
  const navRef = useRef<HTMLElement>(null);
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    const node = navRef.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry)
        setCompact(entry.contentRect.width <= COMPACT_PAGE_NUMBERS_WIDTH);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const { pages, showLeftEllipsis, showRightEllipsis } = usePagination({
    currentPage: page + 1,
    totalPages: pageCount,
    paginationItemsToDisplay: compact ? 3 : 5,
  });
  return (
    <nav
      ref={navRef}
      aria-label="Table pagination"
      className="flex w-full flex-wrap items-center justify-between gap-x-6 gap-y-3 text-sm text-muted-foreground @max-[720px]:justify-center"
    >
      <div className="flex shrink-0 items-center gap-1.5">
        <label htmlFor={id} className="text-xs">
          Rows per page
        </label>
        <Select
          value={String(pageSize)}
          disabled={disabled}
          onValueChange={(value) => onPageSizeChange(adminRowLimit(value))}
        >
          <SelectTrigger
            id={id}
            size="sm"
            className="w-16"
            aria-label="Rows per page"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ADMIN_ROW_LIMITS.map((size) => (
              <SelectItem key={size} value={String(size)}>
                {size}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex grow flex-wrap items-center justify-end gap-x-3 gap-y-1 whitespace-nowrap @max-[520px]:w-full @max-[520px]:grow-0 @max-[520px]:justify-center">
        <span className="tabular-nums" aria-live="polite">
          {total === 0
            ? "No rows"
            : `Showing ${page * pageSize + 1} to ${Math.min((page + 1) * pageSize, total)} of ${total} entries`}
        </span>
        {notice ? (
          <span className="text-xs text-amber-600 dark:text-amber-500">
            {notice}
          </span>
        ) : null}
      </div>
      <div className="flex w-fit items-center justify-center gap-0.5 @max-[720px]:mx-auto @max-[720px]:w-full">
        <Button
          variant="outline"
          size="icon-sm"
          disabled={disabled || page === 0}
          onClick={() => onPageChange(page - 1)}
          aria-label="Previous page"
        >
          <ChevronLeft />
        </Button>
        {showLeftEllipsis ? <span className="px-0.5">…</span> : null}
        {pages.map((number) => (
          <Button
            key={number}
            variant={number === page + 1 ? "default" : "outline"}
            size="icon-sm"
            disabled={disabled}
            onClick={() => onPageChange(number - 1)}
            aria-label={`Page ${number}`}
            aria-current={number === page + 1 ? "page" : undefined}
          >
            {number}
          </Button>
        ))}
        {showRightEllipsis ? <span className="px-0.5">…</span> : null}
        <Button
          variant="outline"
          size="icon-sm"
          disabled={disabled || page + 1 >= pageCount}
          onClick={() => onPageChange(page + 1)}
          aria-label="Next page"
        >
          <ChevronRight />
        </Button>
      </div>
    </nav>
  );
}
