// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import CustomerDashboardLayout from "./layout";

/**
 * The bug these pin: a signed-in customer had no way to sign out. The only
 * sign-out in the app was the admin sidebar's, and a customer whose email
 * matched no case landed on a card offering `/#trades` — from where the
 * navbar's "Sign in" redirects an authenticated visitor back to /dashboard.
 *
 * So the assertion that matters is that the control lives on the SHELL, which
 * every dashboard state renders, rather than on the empty-state card.
 */

// The real control is a client component reading the consent context, which
// this layout deliberately does not provide. What is under test is the shell's
// own markup, not the banner wiring.
vi.mock("@/components/consent/CookieSettingsLink", () => ({
  CookieSettingsLink: () => <button type="button">Cookie settings</button>,
}));

afterEach(cleanup);

describe("CustomerDashboardLayout", () => {
  it("offers sign out alongside whatever page it wraps", () => {
    render(
      <CustomerDashboardLayout>
        <p>any dashboard state</p>
      </CustomerDashboardLayout>,
    );

    expect(screen.getByText("any dashboard state")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
    // The consent control keeps its mount — this shell holds both.
    expect(
      screen.getByRole("button", { name: "Cookie settings" }),
    ).toBeTruthy();
  });

  it("signs out by POSTing to the shared /auth/signout route", () => {
    render(
      <CustomerDashboardLayout>
        <p>any dashboard state</p>
      </CustomerDashboardLayout>,
    );

    const form = screen
      .getByRole("button", { name: "Sign out" })
      .closest("form");

    // Not a link, and not a route of its own: a GET affordance could be ended
    // by a prefetch or a crawler, and /auth/signout is what the admin shell
    // already posts to.
    expect(form?.getAttribute("action")).toBe("/auth/signout");
    expect(form?.getAttribute("method")).toBe("post");
  });
});
