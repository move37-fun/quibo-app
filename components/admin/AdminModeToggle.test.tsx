// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import { AdminModeToggle } from "./AdminModeToggle";
import { AdminThemeProvider } from "./AdminThemeProvider";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

it("starts in light mode even when the operating system prefers dark", async () => {
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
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
});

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
