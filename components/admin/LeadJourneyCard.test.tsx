// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "../../test/dom-stubs";
import { LeadJourneyCard } from "@/components/admin/LeadJourneyCard";
import type { LeadJourneyStation } from "@/lib/journey/lead-journey";

const stations: LeadJourneyStation[] = [
  { station: "estimate", label: "Estimate", progress: "completed" },
  { station: "cis_documents", label: "CIS documents", progress: "reached" },
  {
    station: "bank_documents",
    label: "Bank documents",
    progress: "not_reached",
  },
];

afterEach(cleanup);

describe("LeadJourneyCard", () => {
  it("names every station", () => {
    render(<LeadJourneyCard stations={stations} />);

    expect(screen.getByText("Estimate")).toBeTruthy();
    expect(screen.getByText("CIS documents")).toBeTruthy();
    expect(screen.getByText("Bank documents")).toBeTruthy();
  });

  // The distinction the whole feature exists for, so it is asserted by its words
  // rather than by a class name.
  it("distinguishes opened-but-not-done from done and from untouched", () => {
    render(<LeadJourneyCard stations={stations} />);

    expect(screen.getByText("Done")).toBeTruthy();
    expect(screen.getByText("Opened, nothing sent")).toBeTruthy();
    expect(screen.getByText("Not reached")).toBeTruthy();
  });

  // FIX 1: an unreadable read must never surface as a definite claim, in
  // either direction — neither "Not reached" (a false negative for a lead who
  // sent twelve statements) nor "Opened, nothing sent" (the same false claim
  // in a smaller font, for a station that also happens to have a visit row).
  it("renders no definite claim for an unreadable lead, only 'Unknown'", () => {
    const unknownStations: LeadJourneyStation[] = [
      { station: "estimate", label: "Estimate", progress: "unknown" },
      { station: "cis_documents", label: "CIS documents", progress: "unknown" },
    ];

    render(<LeadJourneyCard stations={unknownStations} />);

    expect(screen.queryByText("Not reached")).toBeNull();
    expect(screen.queryByText("Opened, nothing sent")).toBeNull();
    expect(screen.queryByText("Done")).toBeNull();
    expect(screen.getAllByText("Unknown")).toHaveLength(2);
  });
});
