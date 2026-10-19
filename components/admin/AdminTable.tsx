"use client";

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
import { GripVertical } from "lucide-react";
import {
  Children,
  type ComponentProps,
  createContext,
  isValidElement,
  type ReactElement,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { Table, TableHead, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

export const ADMIN_TABLE_DEFAULT_WIDTH = 170;
export const ADMIN_TABLE_MIN_WIDTH = 60;
const MAX_WIDTH = 1600;
type Widths = Record<string, number>;
interface ControlledLayout {
  order: string[];
  widths: Widths;
  onOrderChange: (order: string[]) => void;
  onWidthsChange: (widths: Widths) => void;
}
interface LayoutContextValue {
  columns: string[];
  order: string[];
  widths: Widths;
  resize: (id: string, width: number) => void;
  startResize: (id: string, event: ReactPointerEvent) => void;
  fitColumn?: (id: string) => number;
}
const LayoutContext = createContext<LayoutContextValue | null>(null);
const ColumnContext = createContext<string | undefined>(undefined);

/** Header cells receive their stable column identity from the shared row. */
export function useAdminColumnId() {
  return useContext(ColumnContext);
}

/** One layout engine for plain admin tables and the controlled TanStack record views. */
export function AdminTable({
  columns,
  layout,
  fitColumn,
  children,
  className,
  style,
  ...props
}: ComponentProps<typeof Table> & {
  columns: string[];
  layout?: ControlledLayout;
  fitColumn?: (id: string) => number;
}) {
  const id = useId();
  const tableRef = useRef<HTMLTableElement>(null);
  const stopResize = useRef<(() => void) | null>(null);
  const [localOrder, setLocalOrder] = useState<string[]>([]);
  const [localWidths, setLocalWidths] = useState<Widths>({});
  const widths = layout?.widths ?? localWidths;
  const requestedOrder = layout?.order ?? localOrder;
  // Reconcile optional/hidden columns without losing the order of known columns.
  const order = [
    ...requestedOrder.filter((column) => columns.includes(column)),
    ...columns.filter((column) => !requestedOrder.includes(column)),
  ];
  const setWidths = layout?.onWidthsChange ?? setLocalWidths;
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  useEffect(() => () => stopResize.current?.(), []);

  function snapshotWidths() {
    const snapshot = { ...widths };
    // Freeze the rendered widths before resizing; the browser must not redistribute
    // spare space to neighbouring columns during a drag. Ignore nested detail tables.
    for (const head of tableRef.current?.querySelectorAll<HTMLTableCellElement>(
      "thead th[data-column-id]",
    ) ?? []) {
      const column = head.dataset.columnId;
      if (column && head.closest("table") === tableRef.current)
        snapshot[column] =
          Math.round(head.getBoundingClientRect().width) ||
          widths[column] ||
          ADMIN_TABLE_DEFAULT_WIDTH;
    }
    return snapshot;
  }

  function resize(column: string, width: number, snapshot = snapshotWidths()) {
    setWidths({
      ...snapshot,
      [column]: Math.min(MAX_WIDTH, Math.max(ADMIN_TABLE_MIN_WIDTH, width)),
    });
  }

  function startResize(column: string, event: ReactPointerEvent) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    stopResize.current?.();
    const startX = event.clientX;
    const snapshot = snapshotWidths();
    const initialWidth = snapshot[column] ?? ADMIN_TABLE_DEFAULT_WIDTH;
    const move = (next: PointerEvent) =>
      resize(column, initialWidth + next.clientX - startX, snapshot);
    const stop = () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", stop);
      document.removeEventListener("pointercancel", stop);
      stopResize.current = null;
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", stop);
    document.addEventListener("pointercancel", stop);
    stopResize.current = stop;
  }

  function reorder({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    // Keep hidden TanStack columns in the saved layout when a visible column moves.
    const all = layout?.order ?? order;
    const from = all.indexOf(String(active.id));
    const to = all.indexOf(String(over.id));
    if (from < 0 || to < 0) return;
    (layout?.onOrderChange ?? setLocalOrder)(arrayMove(all, from, to));
  }

  const sized = columns.some((column) => widths[column] != null);
  const totalWidth = order.reduce(
    (total, column) => total + (widths[column] ?? ADMIN_TABLE_DEFAULT_WIDTH),
    0,
  );
  return (
    <LayoutContext.Provider
      value={{ columns, order, widths, resize, startResize, fitColumn }}
    >
      <DndContext
        id={id}
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToHorizontalAxis]}
        onDragEnd={reorder}
      >
        <SortableContext items={order} strategy={horizontalListSortingStrategy}>
          <Table
            ref={tableRef}
            {...props}
            className={cn("[&>tbody>tr>td]:overflow-hidden", className)}
            style={{
              ...style,
              ...(sized
                ? {
                    tableLayout: "fixed",
                    width: totalWidth,
                    minWidth: totalWidth,
                  }
                : {}),
            }}
          >
            <colgroup>
              {order.map((column) => (
                <col
                  key={column}
                  style={{
                    width: sized
                      ? (widths[column] ?? ADMIN_TABLE_DEFAULT_WIDTH)
                      : undefined,
                  }}
                />
              ))}
            </colgroup>
            {children}
          </Table>
        </SortableContext>
      </DndContext>
    </LayoutContext.Provider>
  );
}

/** Move whole cells with their headers; group, empty and expanded spanning rows stay intact. */
export function AdminTableRow({
  children,
  ...props
}: ComponentProps<typeof TableRow>) {
  const layout = useContext(LayoutContext);
  const cells = Children.toArray(children).filter(
    isValidElement,
  ) as ReactElement<{ colSpan?: number }>[];
  if (!layout || cells.some((cell) => (cell.props.colSpan ?? 1) > 1))
    return <TableRow {...props}>{children}</TableRow>;
  return (
    <TableRow {...props}>
      {layout.order.map((column) => {
        const cell = cells[layout.columns.indexOf(column)];
        return cell ? (
          <ColumnContext.Provider key={column} value={column}>
            {cell}
          </ColumnContext.Provider>
        ) : null;
      })}
    </TableRow>
  );
}

/** Shared drag grip and resize edge, independent of the table's sorting implementation. */
export function AdminColumnHeader({
  columnId,
  label,
  children,
  className,
  style,
  ...props
}: ComponentProps<typeof TableHead> & {
  columnId: string;
  label: string;
  children: ReactNode;
}) {
  const layout = useContext(LayoutContext);
  const headRef = useRef<HTMLTableCellElement>(null);
  const [measuredWidth, setMeasuredWidth] = useState(ADMIN_TABLE_DEFAULT_WIDTH);
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    isDragging,
  } = useSortable({ id: columnId });
  const setHeaderRef = useCallback(
    (node: HTMLTableCellElement | null) => {
      headRef.current = node;
      setNodeRef(node);
    },
    [setNodeRef],
  );
  useEffect(() => {
    const head = headRef.current;
    if (!head) return;
    const measure = () => {
      const width = Math.round(head.getBoundingClientRect().width);
      if (width) setMeasuredWidth(width);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(head);
    return () => observer.disconnect();
  }, []);
  if (!layout)
    return (
      <TableHead {...props} className={className} style={style}>
        {children}
      </TableHead>
    );
  const width = layout.widths[columnId] ?? measuredWidth;
  return (
    <TableHead
      {...props}
      ref={setHeaderRef}
      aria-label={props["aria-label"] ?? label}
      data-column-id={columnId}
      className={cn("relative", className)}
      style={{
        ...style,
        width: layout.widths[columnId],
        transform: CSS.Translate.toString(transform),
        opacity: isDragging ? 0.7 : 1,
        zIndex: isDragging ? 1 : undefined,
      }}
    >
      <div
        className={cn(
          "flex min-w-0 items-center gap-1 pr-2",
          className?.split(" ").includes("text-right") && "justify-end",
        )}
      >
        <button
          ref={setActivatorNodeRef}
          type="button"
          {...attributes}
          {...listeners}
          aria-label={`Move ${label} column`}
          className="-ml-1 shrink-0 cursor-grab touch-none rounded p-0.5 text-muted-foreground/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
        >
          <GripVertical aria-hidden="true" className="size-3.5" />
        </button>
        {children}
      </div>
      {/* Separate focusable edge prevents resizing from activating sorting or dragging. */}
      {/* biome-ignore lint/a11y/useSemanticElements: an adjustable separator is a focusable range widget, not a static thematic break. */}
      <div
        role="separator"
        aria-label={`Resize ${label} column`}
        aria-orientation="vertical"
        aria-valuemin={ADMIN_TABLE_MIN_WIDTH}
        aria-valuemax={MAX_WIDTH}
        aria-valuenow={width}
        tabIndex={0}
        onPointerDown={(event) => layout.startResize(columnId, event)}
        onDoubleClick={(event) => {
          event.stopPropagation();
          layout.resize(
            columnId,
            layout.fitColumn?.(columnId) ?? ADMIN_TABLE_DEFAULT_WIDTH,
          );
        }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          event.stopPropagation();
          layout.resize(
            columnId,
            width + (event.key === "ArrowRight" ? 10 : -10),
          );
        }}
        className="absolute inset-y-0 right-0 w-2 cursor-col-resize touch-none select-none border-r border-border/60 hover:border-primary hover:bg-primary/15 focus-visible:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        title="Drag to resize. Use arrow keys to adjust width."
      />
    </TableHead>
  );
}
