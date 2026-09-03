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
 * Nothing on this screen used to mention an account, so /signup was reachable
 * only by typing the URL — the journey simply stopped after the estimate.
 */
describe("DoneStep", () => {
  it("offers an account once self-serve accounts are lit", () => {
    render(
      <DoneStep trade={trade} onFileHelp={vi.fn()} accountsEnabled={true} />,
    );
    const link = screen.getByRole("button", { name: /create an account/i });
    expect(link.getAttribute("href")).toBe("/signup");
  });

  it("offers NO account link by default", () => {
    // Defaulting to false matters: /signup 404s while CUSTOMER_DASHBOARD_ENABLED
    // is unset, and a link into a 404 on the screen that just promised to be in
    // touch reads as the product being broken.
    render(<DoneStep trade={trade} onFileHelp={vi.fn()} />);
    expect(
      screen.queryByRole("button", { name: /create an account/i }),
    ).toBeNull();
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

  it("never claims an account already exists on the web capture path", () => {
    // ⚠️ THE POINT OF THIS TEST. `createCustomerAccount` runs ONLY in the Facebook
    // lead-form intake, so a subbie who captured through the calculator has no
    // account yet. "Your account's ready" here would send them to /signup to create
    // the account we just told them they had — and the CTA that IS correct on this
    // screen asks them to create one. Nor is there a 90-day upload link on this path:
    // the token is minted at lead-form intake, not at web capture.
    render(
      <DoneStep trade={trade} onFileHelp={vi.fn()} accountsEnabled={true} />,
    );
    expect(
      screen.queryByText(/account.s (already )?(set up|ready)/i),
    ).toBeNull();
    expect(screen.queryByText(/90 days/i)).toBeNull();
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
