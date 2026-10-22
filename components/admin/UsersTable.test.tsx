// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import "@/test/dom-stubs";
import { type UserRow, UsersTable } from "./UsersTable";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(cleanup);

const users: UserRow[] = [
  {
    id: "alice",
    display_name: "Alice Smith",
    email: "alice@example.com",
    role: "admin",
    created_at: "2026-10-01T12:00:00Z",
    disabledReason: "You: ask another admin",
  },
  {
    id: "bob",
    display_name: "Bob Green",
    email: "bob@example.com",
    role: "user",
    created_at: null,
    disabledReason: null,
  },
  {
    id: "cara",
    display_name: "Cara Jones",
    email: "cara@example.com",
    role: "admin",
    created_at: null,
    disabledReason: null,
  },
];

it("shows all users and the selected role label initially", () => {
  render(<UsersTable users={users} />);
  expect(screen.getByText("3 of 3 users")).toBeTruthy();
  expect(screen.getByRole("combobox", { name: "Role" }).textContent).toContain(
    "All roles",
  );
  expect(screen.getByText("You: ask another admin")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
});

it("searches names and emails without case or surrounding-whitespace sensitivity", () => {
  render(<UsersTable users={users} />);
  const search = screen.getByRole("searchbox", { name: "Search users" });
  fireEvent.change(search, { target: { value: "  ALICE@EXAMPLE.COM  " } });
  expect(screen.getByText("Alice Smith")).toBeTruthy();
  expect(screen.queryByText("Bob Green")).toBeNull();
  expect(screen.getByText("1 of 3 users")).toBeTruthy();
  fireEvent.change(search, { target: { value: "cArA jOnEs" } });
  expect(screen.getByText("Cara Jones")).toBeTruthy();
  expect(screen.queryByText("Alice Smith")).toBeNull();
});

it("combines role and search filters and clears both from an empty result", async () => {
  const user = userEvent.setup();
  render(<UsersTable users={users} />);
  const role = screen.getByRole("combobox", { name: "Role" });
  await user.click(role);
  await user.click(await screen.findByRole("option", { name: "Admin" }));
  expect(role.textContent).toContain("Admin");
  expect(screen.getByText("2 of 3 users")).toBeTruthy();
  expect(screen.queryByText("Bob Green")).toBeNull();
  expect(screen.getByText("You: ask another admin")).toBeTruthy();
  fireEvent.change(screen.getByRole("searchbox", { name: "Search users" }), {
    target: { value: "bob" },
  });
  expect(screen.getByText("No users match your filters.")).toBeTruthy();
  expect(screen.getByText("0 of 3 users")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(role.textContent).toContain("All roles");
  expect(screen.getByText("3 of 3 users")).toBeTruthy();
  expect(screen.getByText("Bob Green")).toBeTruthy();
});

it("filters regular users separately from administrators", async () => {
  const user = userEvent.setup();
  render(<UsersTable users={users} />);
  await user.click(screen.getByRole("combobox", { name: "Role" }));
  await user.click(await screen.findByRole("option", { name: "User" }));
  expect(screen.getByText("Bob Green")).toBeTruthy();
  expect(screen.queryByText("Alice Smith")).toBeNull();
  expect(screen.getByText("1 of 3 users")).toBeTruthy();
});

it("distinguishes an empty user list from an unsuccessful filter", () => {
  render(<UsersTable users={[]} />);
  expect(screen.getByText("No users yet.")).toBeTruthy();
});

it("sorts names in both directions while preserving filters and access guards", () => {
  render(<UsersTable users={[users[2], users[1], users[0]]} />);
  const names = () =>
    screen
      .getAllByRole("row")
      .slice(1)
      .map((row) => row.querySelector("td")?.textContent);
  fireEvent.click(screen.getByRole("button", { name: "Name" }));
  expect(names()).toEqual(["Alice Smith", "Bob Green", "Cara Jones"]);
  expect(
    screen
      .getByRole("columnheader", { name: "Name" })
      .getAttribute("aria-sort"),
  ).toBe("ascending");
  fireEvent.click(screen.getByRole("button", { name: "Name" }));
  expect(names()).toEqual(["Cara Jones", "Bob Green", "Alice Smith"]);
  expect(screen.getByText("You: ask another admin")).toBeTruthy();
  fireEvent.change(screen.getByRole("searchbox", { name: "Search users" }), {
    target: { value: "alice" },
  });
  expect(names()).toEqual(["Alice Smith"]);
  expect(screen.queryByRole("button", { name: "Access" })).toBeNull();
});
