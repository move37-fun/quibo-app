// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import { TableBody, TableCell } from "@/components/ui/table";
import { AdminTable, AdminTableRow } from "./AdminTable";
import { AdminTableHead, AdminTableHeader } from "./AdminTableHeader";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Example({ onSort = vi.fn() }) {
  return (
    <AdminTable columns={["name", "email", "actions"]}>
      <AdminTableHeader>
        <AdminTableRow>
          <AdminTableHead onSort={onSort}>Name</AdminTableHead>
          <AdminTableHead>Email</AdminTableHead>
          <AdminTableHead>Actions</AdminTableHead>
        </AdminTableRow>
      </AdminTableHeader>
      <TableBody>
        <AdminTableRow>
          <TableCell colSpan={3}>Group</TableCell>
        </AdminTableRow>
        <AdminTableRow data-testid="data-row">
          <TableCell>Ada</TableCell>
          <TableCell>ada@example.com</TableCell>
          <TableCell>Edit</TableCell>
        </AdminTableRow>
        <AdminTableRow>
          <TableCell colSpan={3}>Expanded details</TableCell>
        </AdminTableRow>
      </TableBody>
    </AdminTable>
  );
}

it("gives every header separate drag, sort and keyboard resize controls", () => {
  const onSort = vi.fn();
  render(<Example onSort={onSort} />);
  expect(
    screen.getAllByRole("button", { name: /Move .* column/ }),
  ).toHaveLength(3);
  expect(screen.getAllByRole("separator")).toHaveLength(3);
  fireEvent.click(screen.getByRole("button", { name: "Name" }));
  expect(onSort).toHaveBeenCalledOnce();
  fireEvent.keyDown(
    screen.getByRole("separator", { name: "Resize Name column" }),
    { key: "ArrowRight" },
  );
  expect(
    screen
      .getByRole("separator", { name: "Resize Name column" })
      .getAttribute("aria-valuenow"),
  ).toBe("180");
  expect(onSort).toHaveBeenCalledOnce();
});

it("keeps pagination inside the outlined table container", () => {
  render(<Example />);
  const footer = screen.getByRole("navigation", { name: "Table pagination" });
  const frame = footer.closest('[data-slot="admin-table"]');
  expect(frame?.classList.contains("border")).toBe(true);
  expect(footer.parentElement?.dataset.slot).toBe("admin-table-footer");
  expect(frame?.querySelector("table")).toBeTruthy();
});

it("reorders headers and their cells together while preserving spanning rows", async () => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      const header = this.closest("th");
      const index = header
        ? Array.from(header.parentElement?.children ?? []).indexOf(header)
        : 0;
      return {
        x: index * 170,
        y: 0,
        left: index * 170,
        top: 0,
        right: (index + 1) * 170,
        bottom: 40,
        width: 170,
        height: 40,
        toJSON() {},
      };
    },
  );
  render(<Example />);
  const user = userEvent.setup();
  screen.getByRole("button", { name: "Move Name column" }).focus();
  await user.keyboard("[Space][ArrowRight][Space]");
  expect(
    screen
      .getAllByRole("columnheader")
      .map((header) => header.dataset.columnId),
  ).toEqual(["email", "name", "actions"]);
  expect(
    within(screen.getByTestId("data-row"))
      .getAllByRole("cell")
      .map((cell) => cell.textContent),
  ).toEqual(["ada@example.com", "Ada", "Edit"]);
  expect(screen.getByText("Group").getAttribute("colspan")).toBe("3");
  expect(screen.getByText("Expanded details").getAttribute("colspan")).toBe(
    "3",
  );
});

it("resizes only the selected column by pointer drag and stops at release", () => {
  vi.stubGlobal("PointerEvent", MouseEvent);
  render(<Example />);
  const handle = screen.getByRole("separator", { name: "Resize Name column" });
  fireEvent.pointerDown(handle, { clientX: 170, button: 0 });
  fireEvent.pointerMove(document, { clientX: 230 });
  expect(handle.getAttribute("aria-valuenow")).toBe("230");
  expect(
    screen
      .getByRole("separator", { name: "Resize Email column" })
      .getAttribute("aria-valuenow"),
  ).toBe("170");
  fireEvent.pointerUp(document);
  fireEvent.pointerMove(document, { clientX: 300 });
  expect(handle.getAttribute("aria-valuenow")).toBe("230");
  expect(screen.getByRole("table").style.tableLayout).toBe("fixed");
});

it("paginates complete loaded rows and resets to page one when the row limit changes", async () => {
  render(
    <AdminTable columns={["name"]}>
      <AdminTableHeader>
        <AdminTableRow>
          <AdminTableHead>Name</AdminTableHead>
        </AdminTableRow>
      </AdminTableHeader>
      <TableBody>
        {Array.from({ length: 23 }, (_, index) => `Record ${index + 1}`).map(
          (record) => (
            <AdminTableRow key={record}>
              <TableCell>{record}</TableCell>
            </AdminTableRow>
          ),
        )}
      </TableBody>
    </AdminTable>,
  );
  expect(screen.getAllByRole("cell")).toHaveLength(10);
  expect(screen.queryByText("Record 11")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Next page" }));
  expect(screen.getByText("Record 11")).toBeTruthy();
  expect(screen.queryByText("Record 1")).toBeNull();
  const user = userEvent.setup();
  await user.click(screen.getByRole("combobox", { name: "Rows per page" }));
  // Base UI mounts the popup asynchronously; wait for its option before clicking.
  await user.click(await screen.findByRole("option", { name: "25" }));
  expect(screen.getAllByRole("cell")).toHaveLength(23);
  expect(screen.getByText("Record 1")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Next page" })).toHaveProperty(
    "disabled",
    true,
  );
});
