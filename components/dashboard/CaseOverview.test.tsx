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
    render(
      <CaseOverview
        reviewComplete
        leadId="lead-1"
        proposalCount={0}
        outstanding={[]}
      />,
    );
    expect(screen.getByText(/still reading your statements/i)).toBeTruthy();
    expect(screen.queryByText(/all done/i)).toBeNull();
  });

  // WAS "all done" WITH NO LINK, and that was the sharpest break in the whole
  // journey: the estimate, the card form and the authorise button all live
  // behind /dashboard/questions in its no-questions-left branch, so a customer
  // who answered their last question and then reloaded /dashboard could never
  // reach their own figure again. "All done" was true and useless.
  it("sends an all-answered case on to check its figure", () => {
    render(
      <CaseOverview
        reviewComplete
        leadId="lead-1"
        proposalCount={12}
        outstanding={[]}
      />,
    );
    expect(screen.getByText(/ready to check/i)).toBeTruthy();
    const link = screen.getByRole("link", { name: /check my figure/i });
    expect(link.getAttribute("href")).toBe("/dashboard/questions?case=lead-1");
  });

  it("points an AUTHORISED case at its prepared return", () => {
    // The second break: /dashboard/return's only link used to be gated on
    // AuthorizationFlow's in-memory `state === "done"`, so authorising and
    // closing the tab lost the return for good. Now it comes from the
    // authorisation artefact, which survives a reload.
    render(
      <CaseOverview
        reviewComplete
        leadId="lead-9"
        proposalCount={12}
        outstanding={[]}
        authorized
        preparedReturnHref="/dashboard/return?case=lead-9"
      />,
    );
    expect(screen.getByText(/approved your figure/i)).toBeTruthy();
    const link = screen.getByRole("link", { name: /see my return/i });
    expect(link.getAttribute("href")).toBe("/dashboard/return?case=lead-9");
  });

  it("offers an authorised case NO link while the paper-post flow is dark", () => {
    // Never a button into a route that 404s — but it still says the figure is
    // in, because pretending nothing happened would be worse.
    render(
      <CaseOverview
        reviewComplete
        leadId="lead-9"
        proposalCount={12}
        outstanding={[]}
        authorized
        preparedReturnHref={null}
      />,
    );
    expect(screen.getByText(/approved your figure/i)).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("says how many questions are waiting when proposals exist and some are unanswered", () => {
    // The third state the brief's two given cases don't exercise directly:
    // proposals exist AND outstanding is non-empty. Without this the branch
    // between "still reading" and "all done" would be untested.
    render(
      <CaseOverview
        reviewComplete
        leadId="lead-1"
        proposalCount={5}
        outstanding={[
          { id: "cis_materials_declared", kind: "cis_materials_declared" },
        ]}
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
        reviewComplete
        leadId="lead-42"
        proposalCount={5}
        outstanding={[
          { id: "cis_materials_declared", kind: "cis_materials_declared" },
        ]}
      />,
    );
    // Base UI's Button keeps role="button" on the rendered <a>, so this is
    // queried the same way AdoptionInterstitial.test.tsx queries its links.
    const link = screen.getByRole("link", { name: /answer them now/i });
    // The case id must ride the link: /dashboard/questions redirects back to
    // /dashboard without one, so a bare href would be a loop.
    expect(link.getAttribute("href")).toBe("/dashboard/questions?case=lead-42");
  });

  it("shows the CTA when proposalCount is 0 but the unconditional question is still outstanding", () => {
    // The fix for the under-claim: this component reads `outstanding` exactly
    // as it is given, independent of proposalCount and independent of how
    // that set was derived — some questions in buildQuestions' outstanding set
    // are unconditional and can be non-empty with ZERO merchant proposals
    // (lib/live-questions/questions.ts). Gating this card on proposalCount > 0
    // instead used to hide such a question's only route in behind "nothing to
    // answer right now" for every case nobody has run categorise on — which is
    // every case while EXPENSE_CATEGORIZE_ENABLED defaults off.
    render(
      <CaseOverview
        reviewComplete
        leadId="lead-7"
        proposalCount={0}
        outstanding={[
          { id: "cis_materials_declared", kind: "cis_materials_declared" },
        ]}
      />,
    );
    expect(screen.getByText(/1 question/i)).toBeTruthy();
    expect(screen.queryByText(/still reading your statements/i)).toBeNull();
    const link = screen.getByRole("link", { name: /answer them now/i });
    expect(link.getAttribute("href")).toBe("/dashboard/questions?case=lead-7");
  });

  it("offers NO link in the one state that genuinely has nowhere to go", () => {
    // Nothing categorised and nothing outstanding. This is now the ONLY
    // linkless state — the all-answered case deliberately gained one, since
    // that was where customers were getting stranded.
    render(
      <CaseOverview
        reviewComplete
        leadId="lead-1"
        proposalCount={0}
        outstanding={[]}
      />,
    );
    expect(screen.queryByRole("link")).toBeNull();
  });
});

it("withholds Questions even when old proposals and answers exist during a new AI job", () => {
  render(
    <CaseOverview
      reviewComplete={false}
      leadId="lead-1"
      proposalCount={12}
      outstanding={[]}
    />,
  );
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.getByText(/still reading your statements/i)).toBeTruthy();
});
