"use client";

/**
 * Client-side data table for the admin read-only views. Each table loads all its
 * rows once (server passes them in) and TanStack handles everything in-browser:
 * sorting, global filter, column show/hide, resize (double-click a column edge to
 * fit its content), drag-to-reorder columns, a "reset width" control, page-size
 * choice (10/25/50/100) with numbered pagination, and clickable rows that open the
 * related lead detail when there is one. Column order / visibility / widths and the
 * page size persist per table in localStorage. A CSV export of the current view
 * (filtered + sorted rows, visible columns) downloads client-side.
 *
 * Value formatting is shared with lib/admin/format-cell.tsx; the export has its
 * own, deliberately different serialisation in lib/admin/csv.ts.
 */

import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToHorizontalAxis } from "@dnd-kit/modifiers";
import {
  arrayMove,
  horizontalListSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  type ColumnFiltersState,
  type ColumnOrderState,
  type ColumnSizingState,
  // v9 renamed VisibilityState; the shape (Record<string, boolean>) is unchanged.
  type ColumnVisibilityState,
  flexRender,
  type PaginationState,
  type SortingState,
} from "@tanstack/react-table";
// react-table v9 replaced the `getXRowModel` factories and `useReactTable` with a
// new `useTable` API. TanStack ships `/legacy` as the supported bridge, exposing
// the v8 surface unchanged, so the bump lands without rewriting this table's
// sorting, filtering, pagination and column-visibility wiring in the same commit.
// Migrating to the native v9 API is tracked separately.
import {
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  type LegacyColumnDef,
  type LegacyHeader,
  type LegacyRow,
  useLegacyTable,
} from "@tanstack/react-table/legacy";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  ChevronUp,
  Columns3,
  Download,
  GripVertical,
  Inbox,
  RotateCcw,
  Search,
} from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
import { usePagination } from "@/hooks/use-pagination";
import { csvFilename, toCsv } from "@/lib/admin/csv";
import { formatCell, plainCellText } from "@/lib/admin/format-cell";
import type { ViewColumn } from "@/lib/admin/tables";
import { cn } from "@/lib/utils";

type AdminRow = Record<string, unknown>;

/**
 * The serializable subset of a TableView that the client table needs. The full
 * TableView carries a lucide `icon` (a function/component) which can't cross the
 * server→client boundary — the server keeps that for the page header.
 */
export interface ClientTableView {
  table: string;
  columns: ViewColumn[];
  rowHrefBase?: string;
}

const PAGE_SIZES = [10, 25, 50, 100];
const DEFAULT_PAGE_SIZE = 25;
const DEFAULT_COL_SIZE = 170;

export interface ServerTablePage {
  total: number;
  page: number;
  pageSize: number;
  search: string;
  sort: string;
  descending: boolean;
  includeTest: boolean;
  sortKeys: readonly string[];
}

// ── Column auto-fit (double-click a resize handle) ─────────────────────────────
// Measure the natural width of a column with a reusable offscreen canvas.
let measureCanvas: HTMLCanvasElement | null = null;
function measureText(text: string, font: string): number {
  if (typeof document === "undefined") return text.length * 8;
  if (!measureCanvas) measureCanvas = document.createElement("canvas");
  const ctx = measureCanvas.getContext("2d");
  if (!ctx) return text.length * 8;
  ctx.font = font;
  return ctx.measureText(text).width;
}

interface PersistedPrefs {
  columnOrder?: ColumnOrderState;
  columnVisibility?: ColumnVisibilityState;
  columnSizing?: ColumnSizingState;
  pageSize?: number;
}

function prefsKey(table: string): string {
  return `qa:table:${table}`;
}

export function DataTableClient({
  view,
  rows,
  capped,
  cap,
  initialSearch,
  serverPage,
}: {
  view: ClientTableView;
  rows: AdminRow[];
  capped: boolean;
  cap: number;
  /**
   * Seeds the search box, so a link can point at a filtered view (`?q=…`). The command
   * palette needs it for contact enquiries, which have no per-row detail page: a result
   * has to land on this table with the row already picked out. It's only an initial
   * value — typing in the box takes over from here.
   */
  initialSearch?: string;
  /** Leads opt into SQL search, sorting and pagination while retaining table layout. */
  serverPage?: ServerTablePage;
}) {
  const router = useRouter();

  function navigate(overrides: Record<string, string>) {
    if (!serverPage) return;
    const params = new URLSearchParams({
      q: serverPage.search,
      sort: serverPage.sort,
      dir: serverPage.descending ? "desc" : "asc",
      page: String(serverPage.page),
      size: String(serverPage.pageSize),
      ...(serverPage.includeTest ? { includeTest: "1" } : {}),
      ...overrides,
    });
    if (params.get("includeTest") === "0") params.delete("includeTest");
    router.push(`/admin/leads?${params}`);
  }

  const columns = React.useMemo<LegacyColumnDef<AdminRow>[]>(
    () =>
      view.columns.map((col) => ({
        id: col.key,
        accessorKey: col.key,
        header: col.label,
        cell: ({ getValue, row }) => (
          <>
            {formatCell(col.kind, getValue())}
            {col.key === "name" && row.original.is_test === true && (
              <Badge variant="warning" className="ml-2">
                Test
              </Badge>
            )}
          </>
        ),
        enableHiding: true,
        enableSorting: !serverPage || serverPage.sortKeys.includes(col.key),
        enableResizing: true,
        size: DEFAULT_COL_SIZE,
        minSize: 60,
      })),
    [view, serverPage],
  );

  const defaultOrder = React.useMemo(
    () => view.columns.map((c) => c.key),
    [view],
  );

  const [sorting, setSorting] = React.useState<SortingState>([]);
  const [columnFilters, setColumnFilters] = React.useState<ColumnFiltersState>(
    [],
  );
  const [globalFilter, setGlobalFilter] = React.useState(initialSearch ?? "");
  const [columnVisibility, setColumnVisibility] =
    React.useState<ColumnVisibilityState>({});
  const [columnOrder, setColumnOrder] =
    React.useState<ColumnOrderState>(defaultOrder);
  const [columnSizing, setColumnSizing] = React.useState<ColumnSizingState>({});
  const [pagination, setPagination] = React.useState<PaginationState>({
    pageIndex: 0,
    pageSize: DEFAULT_PAGE_SIZE,
  });

  const serverSearch = serverPage?.search;
  React.useEffect(() => {
    if (serverSearch !== undefined) setGlobalFilter(serverSearch);
  }, [serverSearch]);

  // Load persisted layout after mount (avoids SSR/client hydration mismatch).
  React.useEffect(() => {
    try {
      const raw = window.localStorage.getItem(prefsKey(view.table));
      if (!raw) return;
      const p = JSON.parse(raw) as PersistedPrefs;
      // Reconcile rather than apply verbatim. A stored order predates any column since
      // added to the view, and TanStack renders unlisted columns AFTER the listed ones —
      // so a new column would land at the far right for every admin who has opened this
      // table before, instead of where the view puts it. Drop keys the view no longer
      // has, keep the admin's arrangement for the rest, and splice new keys in at their
      // configured index. `configured` is the mount-time default order (this effect runs
      // once per table), which is why no extra dependency is needed here.
      if (p.columnOrder?.length) {
        const stored = p.columnOrder;
        setColumnOrder((configured) => {
          const known = new Set(configured);
          const merged = stored.filter((key) => known.has(key));
          const kept = new Set(merged);
          configured.forEach((key, index) => {
            if (!kept.has(key))
              merged.splice(Math.min(index, merged.length), 0, key);
          });
          return merged;
        });
      }
      if (p.columnVisibility) setColumnVisibility(p.columnVisibility);
      if (p.columnSizing) setColumnSizing(p.columnSizing);
      if (p.pageSize)
        setPagination((prev) => ({ ...prev, pageSize: p.pageSize as number }));
    } catch {
      // Corrupt/blocked storage — fall back to defaults.
    }
  }, [view.table]);

  // Persist layout whenever it changes.
  React.useEffect(() => {
    try {
      const payload: PersistedPrefs = {
        columnOrder,
        columnVisibility,
        columnSizing,
        pageSize: pagination.pageSize,
      };
      window.localStorage.setItem(
        prefsKey(view.table),
        JSON.stringify(payload),
      );
    } catch {
      // Ignore storage failures (private mode, quota).
    }
  }, [
    view.table,
    columnOrder,
    columnVisibility,
    columnSizing,
    pagination.pageSize,
  ]);

  const table = useLegacyTable({
    data: rows,
    columns,
    columnResizeMode: "onChange",
    getRowId: (row, index) => String(row.id ?? index),
    state: {
      sorting: serverPage
        ? [{ id: serverPage.sort, desc: serverPage.descending }]
        : sorting,
      columnFilters,
      globalFilter,
      columnVisibility,
      columnOrder,
      columnSizing,
      pagination: serverPage
        ? { pageIndex: serverPage.page, pageSize: serverPage.pageSize }
        : pagination,
    },
    onSortingChange: (updater) => {
      if (!serverPage) {
        setSorting(updater);
        return;
      }
      const current = [{ id: serverPage.sort, desc: serverPage.descending }];
      const next = typeof updater === "function" ? updater(current) : updater;
      const selected = next[0];
      navigate({
        sort: selected?.id ?? "created_at",
        dir: selected?.desc === false ? "asc" : "desc",
        page: "0",
      });
    },
    onColumnFiltersChange: setColumnFilters,
    onGlobalFilterChange: setGlobalFilter,
    onColumnVisibilityChange: setColumnVisibility,
    onColumnOrderChange: setColumnOrder,
    onColumnSizingChange: setColumnSizing,
    onPaginationChange: (updater) => {
      if (!serverPage) {
        setPagination(updater);
        return;
      }
      const current = {
        pageIndex: serverPage.page,
        pageSize: serverPage.pageSize,
      };
      const next = typeof updater === "function" ? updater(current) : updater;
      navigate({ page: String(next.pageIndex), size: String(next.pageSize) });
    },
    manualSorting: Boolean(serverPage),
    manualFiltering: Boolean(serverPage),
    manualPagination: Boolean(serverPage),
    rowCount: serverPage?.total,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setColumnOrder((prev) => {
      const from = prev.indexOf(String(active.id));
      const to = prev.indexOf(String(over.id));
      if (from < 0 || to < 0) return prev;
      return arrayMove(prev, from, to);
    });
  }

  // Fit a column to its content: measure the header label + every filtered cell.
  function autoSizeColumn(columnId: string) {
    const col = view.columns.find((c) => c.key === columnId);
    const font = "14px ui-sans-serif, system-ui, sans-serif";
    let max = measureText(col?.label ?? columnId, font) + 44; // header icons allowance
    for (const row of table.getFilteredRowModel().rows) {
      const text = plainCellText(col?.kind, row.getValue(columnId));
      const w = measureText(text, font);
      if (w > max) max = w;
    }
    const width = Math.min(480, Math.max(90, Math.ceil(max) + 32));
    setColumnSizing((prev) => ({ ...prev, [columnId]: width }));
  }

  /**
   * Export what the admin is currently looking at — the filtered and sorted rows
   * (all pages, not just the visible one) with the columns they've kept visible,
   * in the order they've arranged them. Serialisation lives in lib/admin/csv.ts;
   * only the Blob/anchor download is here, since it needs the DOM.
   *
   * The export is then reported to the audit trail — taking every lead's contact
   * details out as a file is a disclosure event, not browsing.
   */
  function exportCsv() {
    if (serverPage) {
      const params = new URLSearchParams({
        q: serverPage.search,
        sort: serverPage.sort,
        dir: serverPage.descending ? "desc" : "asc",
        page: String(serverPage.page),
        size: String(serverPage.pageSize),
        ...(serverPage.includeTest ? { includeTest: "1" } : {}),
      });
      window.location.assign(`/api/admin/leads/export?${params}`);
      return;
    }
    const cols = table.getVisibleLeafColumns().map((column) => {
      const source = view.columns.find((c) => c.key === column.id);
      return {
        key: column.id,
        label: source?.label ?? column.id,
        kind: source?.kind,
      };
    });
    const exported = table.getSortedRowModel().rows;
    const csv = toCsv(
      cols,
      exported.map((r) => r.original),
    );
    // Leading BOM: without it Excel reads the UTF-8 bytes as Latin-1 and mangles
    // "£" and accented names.
    const blob = new Blob([`\uFEFF${csv}`], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = csvFilename(view.table, new Date());
    // Firefox only honours the download on an anchor that is in the document, and
    // revoking synchronously can cancel the fetch mid-flight — so append, click,
    // then clean up on the next tick.
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);

    // Record the export in the admin audit trail. Fire-and-forget in the same shape as
    // lib/analytics/track.ts: the file is already on disk, so a logging failure has
    // nothing left to prevent and must not surface as an error. `keepalive` lets the
    // request outlive the click-through if the admin navigates straight away.
    //
    // Only WHETHER a search was active is sent, never the term — an admin searching for
    // a customer's email would otherwise copy that email into the audit metadata.
    try {
      void fetch("/api/admin/export-log", {
        method: "POST",
        headers: { "content-type": "application/json" },
        keepalive: true,
        body: JSON.stringify({
          table: view.table,
          rowCount: exported.length,
          columns: cols.map((c) => c.key),
          filtered: globalFilter.trim() !== "",
        }),
      }).catch(() => {});
    } catch {
      // Never let audit logging throw into the export.
    }
  }

  function resetLayout() {
    setColumnSizing({});
    setColumnVisibility({});
    setColumnOrder(defaultOrder);
    setGlobalFilter("");
    if (serverPage) navigate({ q: "", page: "0" });
  }

  // Where a row click should go, if anywhere.
  function rowHref(row: LegacyRow<AdminRow>): string | undefined {
    const r = row.original;
    if (view.rowHrefBase && r.id) return `${view.rowHrefBase}/${String(r.id)}`;
    if (r.lead_id) return `/admin/leads/${String(r.lead_id)}`;
    return undefined;
  }

  const totalRows =
    serverPage?.total ?? table.getFilteredRowModel().rows.length;
  const { pageIndex, pageSize } = table.getState().pagination;
  const firstRow = totalRows === 0 ? 0 : pageIndex * pageSize + 1;
  const lastRow = Math.min((pageIndex + 1) * pageSize, totalRows);
  const pageCount = table.getPageCount();
  const { pages, showLeftEllipsis, showRightEllipsis } = usePagination({
    currentPage: pageIndex + 1,
    totalPages: pageCount,
    paginationItemsToDisplay: 5,
  });

  return (
    <div className="space-y-3">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative max-w-xs flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={globalFilter}
            onChange={(e) => setGlobalFilter(e.target.value)}
            onKeyDown={(event) => {
              if (serverPage && event.key === "Enter")
                navigate({ q: globalFilter, page: "0" });
            }}
            placeholder="Search…"
            className="h-8 pl-8"
            aria-label="Search table"
          />
        </div>
        {serverPage && (
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => navigate({ q: globalFilter, page: "0" })}
            >
              Search
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button variant="outline" size="sm">
                    Filters
                    <ChevronDown />
                  </Button>
                }
              />
              <DropdownMenuContent align="start">
                <DropdownMenuCheckboxItem
                  checked={serverPage.includeTest}
                  onCheckedChange={(checked) =>
                    navigate({ includeTest: checked ? "1" : "0", page: "0" })
                  }
                >
                  Include test cases
                </DropdownMenuCheckboxItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={exportCsv}
            disabled={totalRows === 0}
            title={
              serverPage
                ? "Exports this server-filtered page"
                : capped
                  ? `Exports the ${cap.toLocaleString()} rows loaded here, not the whole table`
                  : "Exports the rows matching the current search, in the current column order"
            }
          >
            <Download />
            {serverPage ? "Export this page" : "Export CSV"}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => table.resetColumnSizing()}
          >
            <RotateCcw />
            Reset width
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button variant="outline" size="sm">
                  <Columns3 />
                  Columns
                </Button>
              }
            />
            <DropdownMenuContent align="end" className="w-48">
              {/* Base UI: GroupLabel must live inside a Group. */}
              <DropdownMenuGroup>
                <DropdownMenuLabel>Toggle columns</DropdownMenuLabel>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              {table
                .getAllColumns()
                .filter((c) => c.getCanHide())
                .map((column) => {
                  const label =
                    view.columns.find((c) => c.key === column.id)?.label ??
                    column.id;
                  return (
                    <DropdownMenuCheckboxItem
                      key={column.id}
                      checked={column.getIsVisible()}
                      onCheckedChange={(v) => column.toggleVisibility(!!v)}
                      closeOnClick={false}
                    >
                      {label}
                    </DropdownMenuCheckboxItem>
                  );
                })}
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={resetLayout}>
                <RotateCcw />
                Reset layout
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Table */}
      <div className="overflow-x-auto rounded-lg border border-border">
        <DndContext
          // Stable id: dnd-kit's accessibility ids come from a process-global
          // counter (not React useId), so without an explicit id the server and
          // client disagree → hydration mismatch on the draggable grip buttons.
          id={`admin-table-${view.table}`}
          sensors={sensors}
          collisionDetection={closestCenter}
          modifiers={[restrictToHorizontalAxis]}
          onDragEnd={handleDragEnd}
        >
          {/* Full-width by default: the Table primitive is already w-full; we only
              pin explicit column widths for columns the user resized/auto-fit
              (see columnSizing below), so untouched columns distribute to fill. */}
          <Table className="min-w-full">
            <TableHeader className="bg-muted/50">
              {table.getHeaderGroups().map((hg) => (
                <TableRow key={hg.id} className="hover:bg-transparent">
                  <SortableContext
                    items={columnOrder}
                    strategy={horizontalListSortingStrategy}
                  >
                    {hg.headers.map((header) => (
                      <DraggableHeader
                        key={header.id}
                        header={header}
                        sized={columnSizing[header.column.id] != null}
                        onAutoSize={autoSizeColumn}
                      />
                    ))}
                  </SortableContext>
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {table.getRowModel().rows.length === 0 ? (
                <TableRow className="hover:bg-transparent">
                  <TableCell
                    colSpan={table.getVisibleLeafColumns().length}
                    className="h-40"
                  >
                    <div className="flex flex-col items-center justify-center gap-2 text-center text-muted-foreground">
                      <span className="flex size-10 items-center justify-center rounded-full bg-muted">
                        <Inbox className="size-5" />
                      </span>
                      <p className="text-sm font-medium text-foreground">
                        {globalFilter ? "No matches" : "Nothing here yet"}
                      </p>
                      <p className="text-xs">
                        {globalFilter
                          ? "Try a different search."
                          : "Rows will appear as they come in."}
                      </p>
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                table.getRowModel().rows.map((row) => {
                  const href = rowHref(row);
                  return (
                    <TableRow
                      key={row.id}
                      className={cn(
                        "transition-colors hover:bg-muted/50",
                        href && "cursor-pointer",
                      )}
                      {...(href
                        ? {
                            role: "link",
                            tabIndex: 0,
                            onClick: () => router.push(href),
                            onKeyDown: (e: React.KeyboardEvent) => {
                              if (e.key === "Enter") router.push(href);
                            },
                          }
                        : {})}
                    >
                      {row.getVisibleCells().map((cell) => (
                        <TableCell
                          key={cell.id}
                          // Only pin width for user-sized columns; others fill.
                          style={{
                            width:
                              columnSizing[cell.column.id] != null
                                ? cell.column.getSize()
                                : undefined,
                          }}
                          className="truncate align-top"
                        >
                          {flexRender(
                            cell.column.columnDef.cell,
                            cell.getContext(),
                          )}
                        </TableCell>
                      ))}
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </DndContext>
      </div>

      {/* Footer: counts + page size + pagination */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
        <div className="flex items-center gap-3">
          <span className="tabular-nums">
            {totalRows === 0
              ? "No rows"
              : `${firstRow}–${lastRow} of ${totalRows}`}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="text-xs">Rows per page</span>
            <Select
              value={String(pageSize)}
              onValueChange={(v) => table.setPageSize(Number(v))}
            >
              <SelectTrigger size="sm" className="w-16">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PAGE_SIZES.map((n) => (
                  <SelectItem key={n} value={String(n)}>
                    {n}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </span>
          {capped ? (
            <span className="text-xs text-amber-600 dark:text-amber-500">
              Showing newest {cap.toLocaleString()} rows
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="icon-sm"
            onClick={() => table.previousPage()}
            disabled={!table.getCanPreviousPage()}
            aria-label="Previous page"
          >
            <ChevronLeft />
          </Button>
          {showLeftEllipsis ? <span className="px-1">…</span> : null}
          {pages.map((p) => (
            <Button
              key={p}
              variant={p === pageIndex + 1 ? "default" : "outline"}
              size="icon-sm"
              onClick={() => table.setPageIndex(p - 1)}
              aria-label={`Page ${p}`}
              aria-current={p === pageIndex + 1 ? "page" : undefined}
            >
              {p}
            </Button>
          ))}
          {showRightEllipsis ? <span className="px-1">…</span> : null}
          <Button
            variant="outline"
            size="icon-sm"
            onClick={() => table.nextPage()}
            disabled={!table.getCanNextPage()}
            aria-label="Next page"
          >
            <ChevronRight />
          </Button>
        </div>
      </div>
    </div>
  );
}

/** A sortable, resizable header cell. Drag by the grip; click the label to sort;
 *  drag the right edge to resize (double-click it to fit the content). */
function DraggableHeader({
  header,
  sized,
  onAutoSize,
}: {
  header: LegacyHeader<AdminRow, unknown>;
  /** Whether the user has explicitly resized/auto-fit this column. */
  sized: boolean;
  onAutoSize: (columnId: string) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } =
    useSortable({ id: header.column.id });
  const sorted = header.column.getIsSorted();
  const canSort = header.column.getCanSort();

  const style: React.CSSProperties = {
    // Only pin width for user-sized columns; others fill the table width.
    width: sized ? header.getSize() : undefined,
    transform: CSS.Translate.toString(transform),
    opacity: isDragging ? 0.7 : 1,
    zIndex: isDragging ? 1 : 0,
  };

  return (
    <TableHead
      ref={setNodeRef}
      style={style}
      aria-sort={
        sorted === "asc"
          ? "ascending"
          : sorted === "desc"
            ? "descending"
            : undefined
      }
      className="relative whitespace-nowrap text-xs font-medium tracking-wide text-muted-foreground uppercase"
    >
      <div className="flex items-center gap-1">
        <button
          type="button"
          className="-ml-1 cursor-grab touch-none rounded p-0.5 text-muted-foreground/60 hover:text-foreground"
          aria-label="Drag to reorder column"
          {...attributes}
          {...listeners}
        >
          <GripVertical className="size-3.5" />
        </button>
        <button
          type="button"
          onClick={
            canSort ? header.column.getToggleSortingHandler() : undefined
          }
          className={cn(
            "flex items-center gap-1 uppercase",
            canSort && "cursor-pointer hover:text-foreground",
          )}
        >
          {flexRender(header.column.columnDef.header, header.getContext())}
          {canSort ? (
            sorted === "asc" ? (
              <ChevronUp className="size-3.5" />
            ) : sorted === "desc" ? (
              <ChevronDown className="size-3.5" />
            ) : (
              <ChevronsUpDown className="size-3.5 opacity-40" />
            )
          ) : null}
        </button>
      </div>
      {header.column.getCanResize() ? (
        // biome-ignore lint/a11y/noStaticElementInteractions: resize affordance, keyboard resize not supported
        <div
          onDoubleClick={() => onAutoSize(header.column.id)}
          onMouseDown={header.getResizeHandler()}
          onTouchStart={header.getResizeHandler()}
          className="absolute top-0 right-0 h-full w-1.5 cursor-col-resize touch-none select-none hover:bg-border"
          title="Drag to resize · double-click to fit"
        />
      ) : null}
    </TableHead>
  );
}
