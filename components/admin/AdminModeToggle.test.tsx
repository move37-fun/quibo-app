// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import "../../test/dom-stubs";
import { AdminModeToggle } from "./AdminModeToggle";
import { AdminThemeProvider } from "./AdminThemeProvider";

afterEach(() => localStorage.clear());

it("switches the admin appearance from light to dark and stores the choice", async () => {
  localStorage.setItem("quibo-admin-theme", "light");
  render(
    <AdminThemeProvider>
      <AdminModeToggle />
    </AdminThemeProvider>,
  );
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Switch to dark mode" }),
    ).toBeTruthy(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Switch to dark mode" }));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Switch to light mode" }),
    ).toBeTruthy(),
  );
  expect(localStorage.getItem("quibo-admin-theme")).toBe("dark");
});
