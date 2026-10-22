// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import { RecentLeadsCard } from "@/components/admin/RecentLeadsCard";
import type { RecentLead } from "@/lib/admin/overview";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

const leads: RecentLead[] = Array.from({ length: 6 }, (_, index) => ({
  id: `lead-${index}`,
  name: `Lead ${index}`,
  email: `lead${index}@example.com`,
  mobile: `07700 90000${index}`,
  created_at: "2026-10-02T09:00:00.000Z",
}));

afterEach(cleanup);

describe("RecentLeadsCard", () => {
  it("shows available recent leads with a row-limit footer and a route to the full table", () => {
    render(<RecentLeadsCard leads={leads} />);

    expect(screen.getByRole("table")).toBeTruthy();
    expect(screen.getByRole("table")?.querySelectorAll("tr")).toHaveLength(7);
    const leadRow = screen.getByRole("link", { name: /Lead 0/ });
    fireEvent.click(screen.getByText("lead0@example.com"));
    expect(push).toHaveBeenLastCalledWith("/admin/leads/lead-0");
    fireEvent.keyDown(leadRow, { key: "Enter" });
    expect(push).toHaveBeenCalledTimes(2);
    expect(screen.getByText("lead0@example.com")).toBeTruthy();
    expect(screen.getByText("07700 900000")).toBeTruthy();
    expect(screen.getByText("Lead 5")).toBeTruthy();
    expect(
      screen.getByRole("combobox", { name: "Rows per page" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "View all leads" }).getAttribute("href"),
    ).toBe("/admin/leads");
  });

  it("keeps the full-table link available when there are no leads", () => {
    render(<RecentLeadsCard leads={[]} />);

    expect(screen.getByText("No leads yet.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "View all leads" })).toBeTruthy();
  });
});
