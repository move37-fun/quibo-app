// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { useTableSort } from "./use-table-sort";

it("cycles ascending, descending, and original order without mutating input", () => {
  const original = [
    { name: "Item 10", amount: 10 },
    { name: "Item 2", amount: 2 },
    { name: "Missing", amount: null },
  ];
  const { result } = renderHook(() =>
    useTableSort(original, { name: (r) => r.name, amount: (r) => r.amount }),
  );
  act(() => result.current.toggleSort("amount"));
  expect(result.current.rows.map((r) => r.amount)).toEqual([2, 10, null]);
  act(() => result.current.toggleSort("amount"));
  expect(result.current.rows.map((r) => r.amount)).toEqual([10, 2, null]);
  act(() => result.current.toggleSort("amount"));
  expect(result.current.rows).toEqual(original);
  act(() => result.current.toggleSort("name"));
  expect(result.current.rows.map((r) => r.name)).toEqual([
    "Item 2",
    "Item 10",
    "Missing",
  ]);
  expect(original[0].name).toBe("Item 10");
});

it("keeps ties stable and preserves the selected sort when records change", () => {
  const { result, rerender } = renderHook(
    ({ rows }) => useTableSort(rows, { name: (r) => r.name }),
    {
      initialProps: {
        rows: [
          { id: 1, name: "same" },
          { id: 2, name: "SAME" },
        ],
      },
    },
  );
  act(() => result.current.toggleSort("name"));
  expect(result.current.rows.map((r) => r.id)).toEqual([1, 2]);
  rerender({
    rows: [
      { id: 3, name: "Zed" },
      { id: 4, name: "Alice" },
    ],
  });
  expect(result.current.rows.map((r) => r.id)).toEqual([4, 3]);
});
