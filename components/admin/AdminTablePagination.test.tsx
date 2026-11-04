// @vitest-environment jsdom

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import { AdminTablePagination } from "./AdminTablePagination";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("uses numbered navigation and supports a table-specific notice", () => {
  const onPageChange = vi.fn();
  render(
    <AdminTablePagination
      page={0}
      pageSize={10}
      total={120}
      onPageChange={onPageChange}
      onPageSizeChange={vi.fn()}
      notice="Showing newest 1,000 rows"
    />,
  );
  expect(screen.getByText("Showing 1 to 10 of 120 entries")).toBeTruthy();
  expect(screen.getByText("Showing newest 1,000 rows")).toBeTruthy();
  expect(screen.queryByText("Page 1 of 12")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Page 2" }));
  expect(onPageChange).toHaveBeenCalledWith(1);
});

it("shows five page numbers at a 360px viewport and three only when narrower", () => {
  let onResize: ResizeObserverCallback | undefined;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: ResizeObserverCallback) {
        onResize = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  render(
    <AdminTablePagination
      page={0}
      pageSize={10}
      total={120}
      onPageChange={vi.fn()}
      onPageSizeChange={vi.fn()}
    />,
  );
  expect(screen.getByRole("button", { name: "Page 5" })).toBeTruthy();
  act(() => {
    onResize?.(
      [{ contentRect: { width: 302 } } as ResizeObserverEntry],
      {} as ResizeObserver,
    );
  });
  expect(screen.getByRole("button", { name: "Page 5" })).toBeTruthy();
  act(() => {
    onResize?.(
      [{ contentRect: { width: 270 } } as ResizeObserverEntry],
      {} as ResizeObserver,
    );
  });
  expect(screen.getByRole("button", { name: "Page 5" })).toBeTruthy();
  act(() => {
    onResize?.(
      [{ contentRect: { width: 250 } } as ResizeObserverEntry],
      {} as ResizeObserver,
    );
  });
  expect(screen.getByRole("button", { name: "Page 3" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Page 4" })).toBeNull();
  act(() => {
    onResize?.(
      [{ contentRect: { width: 517 } } as ResizeObserverEntry],
      {} as ResizeObserver,
    );
  });
  expect(screen.getByRole("button", { name: "Page 5" })).toBeTruthy();
});
