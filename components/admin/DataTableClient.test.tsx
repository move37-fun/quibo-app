// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import { DataTableClient } from "./DataTableClient";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

it("uses the shared controls while preserving saved hidden columns and layout order", async () => {
  localStorage.setItem(
    "qa:table:layout-test",
    JSON.stringify({
      columnOrder: ["email", "hidden", "name"],
      columnVisibility: { hidden: false },
      columnSizing: { email: 200, name: 180 },
      pageSize: 25,
    }),
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      const header = this.closest("th");
      const index = header
        ? Array.from(header.parentElement?.children ?? []).indexOf(header)
        : 0;
      return {
        x: index * 200,
        y: 0,
        left: index * 200,
        top: 0,
        right: (index + 1) * 200,
        bottom: 40,
        width: 200,
        height: 40,
        toJSON() {},
      };
    },
  );
  render(
    <StrictMode>
      <DataTableClient
        view={{
          table: "layout-test",
          columns: [
            { key: "name", label: "Name" },
            { key: "hidden", label: "Hidden" },
            { key: "email", label: "Email" },
          ],
        }}
        rows={[
          {
            id: "synthetic",
            name: "Ada",
            hidden: "secret",
            email: "ada@example.com",
          },
        ]}
        capped={false}
        cap={100}
      />
    </StrictMode>,
  );
  expect(screen.queryByRole("columnheader", { name: "Hidden" })).toBeNull();
  expect(
    screen
      .getAllByRole("columnheader")
      .map((header) => header.dataset.columnId),
  ).toEqual(["email", "name"]);
  expect(
    screen.getByRole("combobox", { name: "Rows per page" }).textContent,
  ).toContain("10");
  const user = userEvent.setup();
  screen.getByRole("button", { name: "Move Email column" }).focus();
  await user.keyboard("[Space][ArrowRight][Space]");
  expect(
    screen
      .getAllByRole("columnheader")
      .map((header) => header.dataset.columnId),
  ).toEqual(["name", "email"]);
  const row = screen.getByText("Ada").closest("tr");
  if (!row) throw new Error("Missing data row");
  expect(
    within(row)
      .getAllByRole("cell")
      .map((cell) => cell.textContent),
  ).toEqual(["Ada", "ada@example.com"]);
  fireEvent.keyDown(
    screen.getByRole("separator", { name: "Resize Email column" }),
    { key: "ArrowRight" },
  );
  const saved = JSON.parse(
    localStorage.getItem("qa:table:layout-test") ?? "{}",
  );
  expect(saved.columnOrder).toEqual(["hidden", "name", "email"]);
  expect(saved.columnVisibility.hidden).toBe(false);
  expect(saved.columnSizing.email).toBe(210);
  expect(saved.columnSizing.name).toBe(200);
});

it("pages through the rows with the shared numbered footer", () => {
  render(
    <DataTableClient
      view={{
        table: "pagination-test",
        columns: [{ key: "name", label: "Name" }],
      }}
      rows={Array.from({ length: 12 }, (_, index) => ({
        id: `row-${index + 1}`,
        name: `Person ${index + 1}`,
      }))}
      capped={true}
      cap={1000}
    />,
  );

  expect(screen.getByText("Showing 1 to 10 of 12 entries")).toBeTruthy();
  expect(screen.getByText("Showing newest 1,000 rows")).toBeTruthy();
  expect(screen.queryByText("Person 11")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Page 2" }));
  expect(screen.getByText("Showing 11 to 12 of 12 entries")).toBeTruthy();
  expect(screen.getByText("Person 11")).toBeTruthy();
});
