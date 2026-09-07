// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getTradeById } from "@/config/trades";
import { DoneStep } from "./DoneStep";

// No `globals` in this repo's vitest config, so testing-library's auto-cleanup
// never registers — without this the previous render leaks into `screen`.
afterEach(cleanup);

const trade = getTradeById("plumber");
if (!trade) throw new Error("expected the plumber trade to exist");

/**
 * The hand-off from an anonymous estimate to an account.
 *
 * Nothing on this screen used to mention an account, so the journey simply
 * stopped after the estimate. Web capture now creates the account and mints
 * the 90-day upload token (Task 2, lib/leads/provision.ts) — the tests below
 * exercise that path; the "DoneStep — the account now exists" block below
 * covers what the screen may and may not say about it.
 */
describe("DoneStep", () => {
  it("offers NO sign-in prompt by default", () => {
    // Defaulting to false matters: the dashboard behind the sign-in link is
    // dark while CUSTOMER_DASHBOARD_ENABLED is unset, so offering it here
    // would be a dead end.
    render(<DoneStep trade={trade} onFileHelp={vi.fn()} />);
    expect(
      screen.queryByRole("link", { name: /create an account/i }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: /sign-in link/i })).toBeNull();
  });

  // Campaign-3 decision 4: Rich's abandonment worry ("if I come back will this still
  // be there?"). The answer has to appear on screen, but this surface can promise less
  // than the WhatsApp ones — see the component's own comment.
  it("reassures the subbie their details are kept, in both states", () => {
    for (const accountsEnabled of [true, false]) {
      render(
        <DoneStep
          trade={trade}
          onFileHelp={vi.fn()}
          accountsEnabled={accountsEnabled}
        />,
      );
      expect(
        screen.getByText(/won.t need to fill any of that in again/i),
      ).toBeTruthy();
      cleanup();
    }
  });

  it("keeps the file-help action in both states", () => {
    // The account link is an addition, not a replacement — the paper-post route
    // is live in production and must not lose its entry point.
    for (const accountsEnabled of [true, false]) {
      render(
        <DoneStep
          trade={trade}
          onFileHelp={vi.fn()}
          accountsEnabled={accountsEnabled}
        />,
      );
      expect(screen.getByText(/help me file my return/i)).toBeTruthy();
      cleanup();
    }
  });
});

describe("DoneStep — the account now exists", () => {
  it("says the account is ready without claiming a session", () => {
    // Capture creates the account (Rich, 4 Sep 2026), but no session is minted:
    // every sign-in still costs a click in the inbox, so this screen must not
    // imply the subbie is already logged in.
    render(
      <DoneStep trade={trade} onFileHelp={() => {}} accountsEnabled={true} />,
    );

    expect(screen.getByText(/your account is ready/i)).toBeTruthy();
    // The brief's original absence check here used a numeric HTML entity for an
    // apostrophe inside a JS regex, which matches those literal escape characters
    // rather than an apostrophe — as an absence assertion it could never fail.
    // These two catch every phrasing of the forbidden claim instead, and neither
    // collides with this screen's "Email me a sign-in link" label (hyphenated
    // "sign-in" is not "signed in").
    expect(screen.queryByText(/signed in/i)).toBeNull();
    expect(screen.queryByText(/logged in/i)).toBeNull();
  });

  it("offers the sign-in link rather than sending them to sign up", () => {
    // /signup would ask them to retype the address we just stored, and would read
    // as creating an account they already have.
    render(
      <DoneStep trade={trade} onFileHelp={() => {}} accountsEnabled={true} />,
    );

    expect(
      screen.queryByRole("link", { name: /create an account/i }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: /sign-in link/i })).toBeTruthy();
  });

  it("still does not claim the calculator progress is saved", () => {
    // resume.ts keeps step/figure state in sessionStorage — "gone when the tab
    // closes" — so this remains false about the thing this screen ends.
    render(
      <DoneStep trade={trade} onFileHelp={() => {}} accountsEnabled={true} />,
    );

    expect(screen.queryByText(/progress is saved/i)).toBeNull();
  });
});
