// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { JourneyRailModel } from "@/lib/journey/stations";
import { JourneyRail } from "./JourneyRail";

// No `globals` in this repo's vitest config, so testing-library's auto-cleanup
// never registers: without this the previous render leaks into `screen`.
afterEach(cleanup);

const RAIL: JourneyRailModel[] = [
  { station: "estimate", label: "Estimate", state: "done" },
  {
    station: "cis_documents",
    label: "CIS documents",
    state: "passed_without_sending",
  },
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

  // The four states must be distinguishable without colour: shape and
  // typography differ, not opacity alone. Assert the className distinctions.
  it("marks a skipped station distinctly from a completed one", () => {
    const { container } = render(<JourneyRail stations={RAIL} />);
    const skipped = container.querySelector(
      '[data-state="passed_without_sending"] span:first-child',
    );
    const done = container.querySelector(
      '[data-state="done"] span:first-child',
    );
    // The skipped bar is dashed, the done bar is solid.
    expect(skipped?.className).toContain("border-dashed");
    expect(done?.className).not.toContain("border-dashed");
  });

  it("distinguishes the current station by shape and typography", () => {
    const { container } = render(<JourneyRail stations={RAIL} />);
    const currentBar = container.querySelector(
      '[data-state="current"] span:first-child',
    );
    const currentLabel = container.querySelector(
      '[data-state="current"] span:last-child',
    );
    const doneBar = container.querySelector(
      '[data-state="done"] span:first-child',
    );
    const doneLabel = container.querySelector(
      '[data-state="done"] span:last-child',
    );
    // Current has a ring, done does not.
    expect(currentBar?.className).toContain("ring-2");
    expect(doneBar?.className).not.toContain("ring-2");
    // Current label is semibold, done label is medium.
    expect(currentLabel?.className).toContain("font-semibold");
    expect(doneLabel?.className).toContain("font-medium");
    expect(doneLabel?.className).not.toContain("font-semibold");
  });

  it("renders nothing when there are no stations", () => {
    const { container } = render(<JourneyRail stations={[]} />);
    expect(container.firstChild).toBe(null);
  });
});
