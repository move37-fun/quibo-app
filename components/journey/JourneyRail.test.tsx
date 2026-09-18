// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { JourneyRailModel } from "@/lib/journey/stations";
import { JourneyRail } from "./JourneyRail";

// No `globals` in this repo's vitest config, so testing-library's auto-cleanup
// never registers: without this the previous render leaks into `screen`.
afterEach(cleanup);

// A subbie who sent the required bank statements and whose statements have
// been parsed. `artifactPresent` tracks that story station by station — it is
// what decides which of the current station's two captions is shown, so a
// fixture that set it uniformly would test nothing.
const RAIL: JourneyRailModel[] = [
  {
    station: "estimate",
    label: "Estimate",
    state: "done",
    artifactPresent: true,
  },
  {
    station: "documents",
    label: "Documents",
    state: "done",
    artifactPresent: true,
  },
  {
    station: "ai_review",
    label: "AI review",
    state: "current",
    artifactPresent: true,
  },
  {
    station: "questions",
    label: "Questions",
    state: "upcoming",
    artifactPresent: false,
  },
  { station: "form", label: "Form", state: "upcoming", artifactPresent: false },
];

describe("JourneyRail", () => {
  // A progress bar nobody can read the stages of is decoration.
  it("renders exactly the five journey steps in order", () => {
    render(<JourneyRail stations={RAIL} />);
    for (const label of [
      "Estimate",
      "Documents",
      "AI review",
      "Questions",
      "Form",
    ]) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    expect(screen.queryByText("CIS documents")).toBeNull();
    expect(screen.queryByText("Bank documents")).toBeNull();
  });

  it("carries the position with aria-current, not colour", () => {
    const { container } = render(<JourneyRail stations={RAIL} />);
    const current = container.querySelectorAll('[aria-current="step"]');
    expect(current.length).toBe(1);
    expect(current[0]?.textContent).toContain("AI review");
  });

  it("shows the caption for the current station", () => {
    render(<JourneyRail stations={RAIL} />);
    expect(
      screen.getByText(/which payments count towards your refund/i),
    ).toBeTruthy();
  });

  // THE WIRING THE CRITICAL FIX TURNS ON: the component must hand the whole
  // model to `journeyCaption`, not just `current.station`. Passing the station
  // id alone brings back the caption above, which claims work we have not
  // started on documents we do not hold.
  it("shows the pending caption when the current station's artefact has not arrived", () => {
    const pending = RAIL.map((entry) =>
      entry.station === "ai_review"
        ? { ...entry, artifactPresent: false }
        : entry,
    );
    render(<JourneyRail stations={pending} />);
    expect(
      screen.getByText(/as soon as your statements are with us/i),
    ).toBeTruthy();
    expect(
      screen.queryByText(/which payments count towards your refund/i),
    ).toBe(null);
  });

  it("gives every step one identical marker and label structure", () => {
    const { container } = render(<JourneyRail stations={RAIL} />);
    const items = container.querySelectorAll(
      '[data-slot="journey-rail"] > ol > li',
    );
    expect(items).toHaveLength(5);
    for (const item of items) {
      expect(item.children).toHaveLength(2);
      expect(item.children[0]?.getAttribute("data-slot")).toBe(
        "journey-marker",
      );
      expect(item.children[1]?.getAttribute("data-slot")).toBe("journey-label");
    }
    expect(
      container.querySelector('[data-state="passed_without_sending"]'),
    ).toBeNull();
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

describe("JourneyRail — navigable stations", () => {
  // A plain anchor, never a Link: /upload paths are credentials
  // (CONSENT.CREDENTIAL_ROUTE_PREFIXES) and only a document navigation drops a
  // resident fbevents.js.
  it("renders an href station as a plain anchor", () => {
    const rail = RAIL.map((entry) =>
      entry.station === "documents"
        ? {
            ...entry,
            nav: { kind: "href" as const, href: "/upload/tok-1/bank" },
          }
        : entry,
    );
    const { container } = render(<JourneyRail stations={rail} />);
    const link = container.querySelector('a[href="/upload/tok-1/bank"]');
    expect(link).toBeTruthy();
    expect(link?.textContent).toContain("Documents");
  });

  it("leaves a station with no destination as plain text", () => {
    const { container } = render(<JourneyRail stations={RAIL} />);
    expect(container.querySelector("a")).toBeNull();
    expect(container.querySelector("form")).toBeNull();
  });
});
