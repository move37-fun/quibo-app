// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { JourneyRail } from "./JourneyRail";
import type { JourneyRailModel } from "@/lib/journey/stations";

// No `globals` in this repo's vitest config, so testing-library's auto-cleanup
// never registers: without this the previous render leaks into `screen`.
afterEach(cleanup);

const RAIL: JourneyRailModel[] = [
  { station: "estimate", label: "Estimate", state: "done" },
  { station: "cis_documents", label: "CIS documents", state: "passed_without_sending" },
  { station: "bank_documents", label: "Bank documents", state: "done" },
  { station: "ai_review", label: "AI review", state: "current" },
  { station: "questions", label: "Questions", state: "upcoming" },
  { station: "form", label: "Form", state: "upcoming" },
];

describe("JourneyRail", () => {
  // A progress bar nobody can read the stages of is decoration.
  it("always renders every label", () => {
    render(<JourneyRail stations={RAIL} />);
    for (const entry of RAIL) {
      expect(screen.getByText(entry.label)).toBeTruthy();
    }
  });

  it("carries the position with aria-current, not colour", () => {
    const { container } = render(<JourneyRail stations={RAIL} />);
    const current = container.querySelectorAll('[aria-current="step"]');
    expect(current.length).toBe(1);
    expect(current[0]?.textContent).toContain("AI review");
  });

  it("shows the caption for the current station", () => {
    render(<JourneyRail stations={RAIL} />);
    expect(screen.getByText(/in the queue to be checked/i)).toBeTruthy();
  });

  // The four states must be distinguishable without colour, so each carries a
  // data attribute the styles hang off and a test can assert.
  it("marks a skipped station distinctly from a completed one", () => {
    const { container } = render(<JourneyRail stations={RAIL} />);
    const skipped = container.querySelector(
      '[data-state="passed_without_sending"]',
    );
    const done = container.querySelector('[data-state="done"]');
    expect(skipped).toBeTruthy();
    expect(done).toBeTruthy();
  });

  it("renders nothing when there are no stations", () => {
    const { container } = render(<JourneyRail stations={[]} />);
    expect(container.firstChild).toBe(null);
  });
});
