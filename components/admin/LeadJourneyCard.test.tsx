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
});
