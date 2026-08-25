// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The navbar told a signed-in customer to "Sign in". Harmless-looking, but it
 * was the visible half of a dead end: the customer with no matching case had
 * only `/#trades` to click, and this link sent them back to /dashboard.
 *
 * Two properties are worth pinning. The wording must follow the session — and
 * the FIRST paint must not, because this component is chrome on ISR pages whose
 * HTML is cached and served to everyone.
 */

const state = vi.hoisted(() => ({
  session: null as { user: { id: string } } | null,
  fail: false,
}));

vi.mock("@/lib/supabase/auth-browser", () => ({
  createAuthBrowserClient: () => ({
    auth: {
      getSession: () =>
        state.fail
          ? Promise.reject(new Error("malformed cookie"))
          : Promise.resolve({ data: { session: state.session } }),
    },
  }),
}));

import { AccountNavLink } from "./AccountNavLink";

// No `globals` in this repo's vitest config, so testing-library's auto-cleanup
// never registers — without this a previous render leaks into `screen`.
afterEach(() => {
  cleanup();
  state.session = null;
  state.fail = false;
});

describe("AccountNavLink", () => {
  it("sends a visitor with no session to /signup, not /login", async () => {
    // THE FUNNEL FIX. This is the only account link on every marketing and
    // trade page, and it used to point a first-time subbie at /login — the one
    // door that pins shouldCreateUser: false, so GoTrue answered with 422
    // otp_disabled and the form blamed their address. /signup creates the
    // account, and for an address that already exists it just emails the link.
    render(<AccountNavLink url="https://x.supabase.co" anonKey="anon" />);

    const link = await screen.findByRole("button", { name: "Sign in" });
    expect(link.getAttribute("href")).toBe("/signup");
  });

  it("says My account once a session is found, and keeps /login", async () => {
    state.session = { user: { id: "u1" } };
    render(<AccountNavLink url="https://x.supabase.co" anonKey="anon" />);

    const link = await screen.findByRole("button", { name: "My account" });
    // The signed-in destination deliberately does NOT change: /login redirects
    // an authenticated visitor to their own home per role, which the browser
    // cannot decide (role is never a client claim).
    expect(link.getAttribute("href")).toBe("/login");
    // The ELEMENT also matters — a plain <a> rather than <Link>, so /login is a
    // document navigation and no resident fbevents.js crosses into it (or on to
    // /admin, where signedInHomePath sends an admin). That property is NOT
    // assertable here: `<Link>` renders an anchor with this same href in jsdom,
    // so nothing on the rendered node distinguishes the two. It is pinned at the
    // source level instead, by test/no-soft-nav-into-internal-routes.test.ts.
  });

  it("renders Sign in on the first paint even for a signed-in visitor", async () => {
    // This is the ISR-safety property. The cached HTML is identical for
    // everyone, so the signed-out wording has to be what renders before the
    // cookie is read — otherwise this could not be shared chrome on a cached
    // page without a hydration mismatch.
    state.session = { user: { id: "u1" } };
    render(<AccountNavLink url="https://x.supabase.co" anonKey="anon" />);

    const first = screen.getByRole("button", { name: "Sign in" });
    expect(first).toBeTruthy();
    // The cached HTML therefore carries /signup, which is safe for a signed-in
    // visitor who clicks before hydration: /signup redirects them through
    // signedInHomePath exactly as /login does.
    expect(first.getAttribute("href")).toBe("/signup");
    expect(
      await screen.findByRole("button", { name: "My account" }),
    ).toBeTruthy();
  });

  it("stays on Sign in when the session lookup fails", async () => {
    // A rejected lookup must not blank the navbar or throw: "Sign in" is the
    // safe wording and /login serves an expired session correctly.
    state.fail = true;
    render(<AccountNavLink url="https://x.supabase.co" anonKey="anon" />);

    expect(await screen.findByRole("button", { name: "Sign in" })).toBeTruthy();
  });
});
