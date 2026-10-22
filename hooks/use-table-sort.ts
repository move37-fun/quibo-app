"use client";

import { useState } from "react";

export type SortDirection = "asc" | "desc";
export interface TableSort<K extends string = string> {
  column: K;
  direction: SortDirection;
}
export type SortValue = string | number | null | undefined;
const collator = new Intl.Collator("en-GB", {
  numeric: true,
  sensitivity: "base",
});

/** Mirror the Leads cycle; clearing a sort restores the incoming/default order. */
export function nextTableSort<K extends string>(
  current: TableSort<K> | null,
  column: K,
): TableSort<K> | null {
  if (current?.column !== column) return { column, direction: "asc" };
  return current.direction === "asc" ? { column, direction: "desc" } : null;
}

/** Sort a complete loaded collection without mutating it; missing values stay last. */
export function useTableSort<T, K extends string>(
  rows: readonly T[],
  values: Record<K, (row: T) => SortValue>,
  initialSort: TableSort<NoInfer<K>> | null = null,
) {
  const [sort, setSort] = useState<TableSort<K> | null>(initialSort);
  const sortedRows = sort
    ? [...rows].sort((a, b) => {
        const left = values[sort.column](a);
        const right = values[sort.column](b);
        const missingLeft = left == null || left === "";
        const missingRight = right == null || right === "";
        if (missingLeft || missingRight)
          return Number(missingLeft) - Number(missingRight);
        const comparison =
          typeof left === "number" && typeof right === "number"
            ? left - right
            : collator.compare(String(left), String(right));
        return comparison * (sort.direction === "asc" ? 1 : -1);
      })
    : rows;
  const toggleSort = (column: K) =>
    setSort((current) => nextTableSort(current, column));
  const headerProps = (column: K) => ({
    direction: sort?.column === column ? sort.direction : (false as const),
    onSort: () => toggleSort(column),
  });
  return { rows: sortedRows, sort, toggleSort, headerProps };
}
