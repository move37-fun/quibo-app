// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "@/test/dom-stubs";

const mocks = vi.hoisted(() => ({ query: vi.fn() }));
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/admin/admins", () => ({ listProfiles: async () => [] }));
vi.mock("@/lib/admin/leads-query", async (original) => ({
  ...(await original<typeof import("@/lib/admin/leads-query")>()),
  queryLeads: mocks.query,
}));

import Page from "./page";

afterEach(cleanup);

it("defaults to customer pages and carries the filter to pagination and export", async () => {
  mocks.query.mockResolvedValue({ rows: [], total: 2005 });
  render(
    await Page({ searchParams: Promise.resolve({ q: "Builder", page: "80" }) }),
  );
  expect(mocks.query).toHaveBeenLastCalledWith(
    expect.objectContaining({
      includeTest: false,
      search: "Builder",
      page: 80,
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
  expect(push).toHaveBeenCalledWith(expect.stringContaining("page=79"));
  expect(screen.getByRole("button", { name: "Export this page" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Filters" }));
  const inclusion = await screen.findByRole("menuitemcheckbox", {
    name: "Include test cases",
  });
  expect(inclusion.getAttribute("aria-checked")).toBe("false");
  fireEvent.click(inclusion);
  expect(push).toHaveBeenLastCalledWith(
    expect.stringContaining("includeTest=1"),
  );
});

it("marks included test cases visibly", async () => {
  mocks.query.mockResolvedValue({
    rows: [
      {
        id: "test-case",
        name: "Parser fixture",
        created_at: "2026-10-13T10:00:00Z",
        is_test: true,
        consent: false,
      },
    ],
    total: 1,
  });
  render(await Page({ searchParams: Promise.resolve({ includeTest: "1" }) }));
  expect(mocks.query).toHaveBeenLastCalledWith(
    expect.objectContaining({ includeTest: true }),
  );
  expect(screen.getByText("Test")).toBeTruthy();
});
