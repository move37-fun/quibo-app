// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Table, TableRow } from "@/components/ui/table";
import { AdminTableHead, AdminTableHeader } from "./AdminTableHeader";

afterEach(cleanup);

it("announces direction on the column and makes sortable labels actionable", () => {
  const onSort = vi.fn();
  render(
    <Table>
      <AdminTableHeader>
        <TableRow>
          <AdminTableHead direction="asc" onSort={onSort}>
            Name
          </AdminTableHead>
          <AdminTableHead>Actions</AdminTableHead>
        </TableRow>
      </AdminTableHeader>
    </Table>,
  );
  expect(
    screen
      .getByRole("columnheader", { name: "Name" })
      .getAttribute("aria-sort"),
  ).toBe("ascending");
  fireEvent.click(screen.getByRole("button", { name: "Name" }));
  expect(onSort).toHaveBeenCalledOnce();
  expect(screen.queryByRole("button", { name: "Actions" })).toBeNull();
  expect(
    screen
      .getByRole("columnheader", { name: "Actions" })
      .getAttribute("aria-sort"),
  ).toBeNull();
});
