// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CaseOverview } from "./CaseOverview";

// This repo's vitest config does not enable `globals`, so testing-library's
// auto-cleanup (which detects a global `afterEach`) never registers — without
// this, a previous test's rendered card stays mounted and leaks into the
// next test's `screen` queries (matches components/Calculator.test.tsx).
afterEach(cleanup);

describe("CaseOverview", () => {
  it("says we are still reading the statements when nothing is categorised yet", () => {
    // THE distinction that must not collapse: zero questions because we have
    // not started is NOT zero questions because they are done. Getting this
    // wrong tells a subbie their return is complete before we have begun.
    render(<CaseOverview leadId="lead-1" proposalCount={0} outstanding={[]} />);
    expect(screen.getByText(/still reading your statements/i)).toBeTruthy();
    expect(screen.queryByText(/all done/i)).toBeNull();
  });

  it("says done only when there were proposals and none are outstanding", () => {
    render(
      <CaseOverview leadId="lead-1" proposalCount={12} outstanding={[]} />,
    );
    expect(screen.getByText(/all done/i)).toBeTruthy();
  });

  it("says how many questions are waiting when proposals exist and some are unanswered", () => {
    // The third state the brief's two given cases don't exercise directly:
    // proposals exist AND outstanding is non-empty. Without this the branch
    // between "still reading" and "all done" would be untested.
    render(
      <CaseOverview
        leadId="lead-1"
        proposalCount={5}
        outstanding={[{ id: "use_of_home_hours", kind: "use_of_home_hours" }]}
      />,
    );
    expect(screen.getByText(/1 question/i)).toBeTruthy();
    expect(screen.queryByText(/all done/i)).toBeNull();
    expect(screen.queryByText(/still reading your statements/i)).toBeNull();
  });

  it("links to the question runner FOR THIS CASE when questions are waiting", () => {
    // Nothing else in the app links to /dashboard/questions, so without this
    // the "N questions waiting for you" state is a dead end and the runner is
    // reachable only by typing the URL, `?case=` param included.
    render(
      <CaseOverview
        leadId="lead-42"
        proposalCount={5}
        outstanding={[{ id: "use_of_home_hours", kind: "use_of_home_hours" }]}
      />,
    );
    // Base UI's Button keeps role="button" on the rendered <a>, so this is
    // queried the same way AdoptionInterstitial.test.tsx queries its links.
    const link = screen.getByRole("button", { name: /answer them now/i });
    // The case id must ride the link: /dashboard/questions redirects back to
    // /dashboard without one, so a bare href would be a loop.
    expect(link.getAttribute("href")).toBe("/dashboard/questions?case=lead-42");
  });

  it("shows the CTA when proposalCount is 0 but the unconditional question is still outstanding", () => {
    // The fix for the under-claim: buildQuestions asks use_of_home_hours
    // with ZERO merchant proposals (lib/live-questions/questions.ts), so
    // gating this card on proposalCount > 0 used to hide that question's
    // only route in behind "nothing to answer right now" for every case
    // nobody has run categorise on — which is every case while
    // EXPENSE_CATEGORISE_ENABLED defaults off.
    render(
      <CaseOverview
        leadId="lead-7"
        proposalCount={0}
        outstanding={[{ id: "use_of_home_hours", kind: "use_of_home_hours" }]}
      />,
    );
    expect(screen.getByText(/1 question/i)).toBeTruthy();
    expect(screen.queryByText(/still reading your statements/i)).toBeNull();
    const link = screen.getByRole("button", { name: /answer them now/i });
    expect(link.getAttribute("href")).toBe("/dashboard/questions?case=lead-7");
  });

  it("offers no question link in the two states that have nothing to answer", () => {
    render(<CaseOverview leadId="lead-1" proposalCount={0} outstanding={[]} />);
    expect(screen.queryByText(/answer them now/i)).toBeNull();
    cleanup();
    render(
      <CaseOverview leadId="lead-1" proposalCount={12} outstanding={[]} />,
    );
    expect(screen.queryByText(/answer them now/i)).toBeNull();
  });
});
