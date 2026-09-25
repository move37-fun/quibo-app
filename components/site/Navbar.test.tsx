// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const flags = vi.hoisted(() => ({
  customerDashboard: true,
  supabaseConfigured: true,
}));

vi.mock("@/config/customer-dashboard", () => ({
  get CUSTOMER_DASHBOARD_ENABLED() {
    return flags.customerDashboard;
  },
}));

// Read at render time by the navbar to decide whether it can hand the browser an
// anon key for the session-aware label. Both branches must render the same
// initial wording — see the last test.
vi.mock("@/lib/supabase/auth-server", () => ({
  getSupabaseAnonConfig: () =>
    flags.supabaseConfigured
      ? { url: "https://x.supabase.co", anonKey: "anon" }
      : null,
}));

// Deliberately session-blind: the label swap has its own tests in
// AccountNavLink.test.tsx. What matters here is the markup the navbar renders
// before any cookie has been read.
vi.mock("@/lib/supabase/auth-browser", () => ({
  createAuthBrowserClient: () => ({
    auth: { getSession: () => Promise.resolve({ data: { session: null } }) },
  }),
}));

import { Navbar } from "./Navbar";

// No `globals` in this repo's vitest config, so testing-library's auto-cleanup
// never registers — without this a previous render leaks into `screen`.
afterEach(() => {
  cleanup();
  flags.customerDashboard = true;
  flags.supabaseConfigured = true;
});

/**
 * The front door.
 *
 * /signup and /login previously linked only to EACH OTHER: nothing in the
 * navbar, the footer or the calculator mentioned an account, so both were
 * reachable only by typing the URL. Nobody could have signed up even with the
 * flag on.
 */
describe("Navbar", () => {
  it("shows only the waitlist call to action on the restricted homepage", () => {
    render(<Navbar waitlist />);
    expect(screen.queryByRole("link", { name: /sign in/i })).toBeNull();
    expect(
      screen
        .getByRole("link", { name: /get early access/i })
        .getAttribute("href"),
    ).toBe("/#estimate");
    expect(
      screen.queryByRole("link", { name: /check your refund/i }),
    ).toBeNull();
  });

  it("offers a way into an account when the customer dashboard is lit", () => {
    flags.customerDashboard = true;
    render(<Navbar />);
    const link = screen.getByRole("link", { name: /sign in/i });
    // /signup, not /login: a signed-out visitor is the case this navbar serves
    // on every page, and /login cannot create an account for a first-time one.
    expect(link.getAttribute("href")).toBe("/signup");
  });

  it("offers NO account link while the customer dashboard is dark", () => {
    // /login degrades to /admin for a signed-in customer when the dashboard is
    // off, which is no use to a subbie — and the route is gated anyway.
    flags.customerDashboard = false;
    render(<Navbar />);
    expect(screen.queryByRole("link", { name: /sign in/i })).toBeNull();
  });

  it("keeps the refund CTA in both states", () => {
    // The account link is an addition, not a replacement: the marketing CTA is
    // still the primary action for someone who has never heard of us.
    for (const lit of [true, false]) {
      flags.customerDashboard = lit;
      render(<Navbar />);
      expect(
        screen.getByRole("link", { name: /check your refund/i }),
      ).toBeTruthy();
      cleanup();
    }
  });

  it("renders the same account wording AND href whether or not Supabase is configured", () => {
    // This navbar is shared chrome on the ISR trade and town pages, so the
    // cached HTML has to be identical for every visitor. The session-aware
    // branch and the static fallback must therefore agree on the first paint;
    // only hydration may change the word.
    //
    // The href is part of that agreement, which is why the fallback moved to
    // /signup too — a fallback still pointing at /login would reintroduce the
    // dead end for exactly the visitors who cannot be identified.
    for (const configured of [true, false]) {
      flags.supabaseConfigured = configured;
      render(<Navbar />);
      const link = screen.getByRole("link", { name: /sign in/i });
      expect(link.getAttribute("href")).toBe("/signup");
      cleanup();
    }
  });
});
