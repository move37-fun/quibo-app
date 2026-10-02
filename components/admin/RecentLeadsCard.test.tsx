// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "../../test/dom-stubs";
import { RecentLeadsCard } from "@/components/admin/RecentLeadsCard";
import type { RecentLead } from "@/lib/admin/overview";

const leads: RecentLead[] = Array.from({ length: 6 }, (_, index) => ({
  id: `lead-${index}`,
  name: `Lead ${index}`,
  email: `lead${index}@example.com`,
  mobile: `07700 90000${index}`,
  created_at: "2026-10-02T09:00:00.000Z",
}));

afterEach(cleanup);

describe("RecentLeadsCard", () => {
  it("shows five useful lead rows and a route to the full table", () => {
    render(<RecentLeadsCard leads={leads} />);

    expect(screen.getByRole("table")).toBeTruthy();
    expect(screen.getAllByRole("row")).toHaveLength(6); // header + five leads
    expect(
      screen.getByRole("link", { name: "Lead 0" }).getAttribute("href"),
    ).toBe("/admin/leads/lead-0");
    expect(screen.getByText("lead0@example.com")).toBeTruthy();
    expect(screen.getByText("07700 900000")).toBeTruthy();
    expect(screen.queryByText("Lead 5")).toBeNull();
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
