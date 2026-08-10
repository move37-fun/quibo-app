// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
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
    render(<CaseOverview proposalCount={0} outstanding={[]} />);
    expect(
      screen.getByText(/still reading your statements/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/all done/i)).not.toBeInTheDocument();
  });

  it("says done only when there were proposals and none are outstanding", () => {
    render(<CaseOverview proposalCount={12} outstanding={[]} />);
    expect(screen.getByText(/all done/i)).toBeInTheDocument();
  });

  it("says how many questions are waiting when proposals exist and some are unanswered", () => {
    // The third state the brief's two given cases don't exercise directly:
    // proposals exist AND outstanding is non-empty. Without this the branch
    // between "still reading" and "all done" would be untested.
    render(
      <CaseOverview
        proposalCount={5}
        outstanding={[{ id: "use_of_home_hours", kind: "use_of_home_hours" }]}
      />,
    );
    expect(screen.getByText(/1 question/i)).toBeInTheDocument();
    expect(screen.queryByText(/all done/i)).not.toBeInTheDocument();
    expect(
      screen.queryByText(/still reading your statements/i),
    ).not.toBeInTheDocument();
  });
});
