// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const flags = vi.hoisted(() => ({ customerDashboard: true }));

vi.mock("@/config/customer-dashboard", () => ({
  get CUSTOMER_DASHBOARD_ENABLED() {
    return flags.customerDashboard;
  },
}));

import { Navbar } from "./Navbar";

// No `globals` in this repo's vitest config, so testing-library's auto-cleanup
// never registers — without this a previous render leaks into `screen`.
afterEach(cleanup);

/**
 * The front door.
 *
 * /signup and /login previously linked only to EACH OTHER: nothing in the
 * navbar, the footer or the calculator mentioned an account, so both were
 * reachable only by typing the URL. Nobody could have signed up even with the
 * flag on.
 */
describe("Navbar", () => {
  it("offers a way into an account when the customer dashboard is lit", () => {
    flags.customerDashboard = true;
    render(<Navbar />);
    const link = screen.getByRole("button", { name: /sign in/i });
    expect(link.getAttribute("href")).toBe("/login");
  });

  it("offers NO account link while the customer dashboard is dark", () => {
    // /login degrades to /admin for a signed-in customer when the dashboard is
    // off, which is no use to a subbie — and the route is gated anyway.
    flags.customerDashboard = false;
    render(<Navbar />);
    expect(screen.queryByRole("button", { name: /sign in/i })).toBeNull();
  });

  it("keeps the refund CTA in both states", () => {
    // The account link is an addition, not a replacement: the marketing CTA is
    // still the primary action for someone who has never heard of us.
    for (const lit of [true, false]) {
      flags.customerDashboard = lit;
      render(<Navbar />);
      expect(
        screen.getByRole("button", { name: /check your refund/i }),
      ).toBeTruthy();
      cleanup();
    }
  });
});
