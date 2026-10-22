// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "../../test/dom-stubs";
import { JourneyFunnelCard } from "@/components/admin/JourneyFunnelCard";
import { JOURNEY_STATIONS, type JourneyStation } from "@/lib/journey/stations";

const zeros = () =>
  Object.fromEntries(JOURNEY_STATIONS.map((s) => [s, 0])) as Record<
    JourneyStation,
    number | null
  >;

const props = {
  pre: {
    pageViews: 1449,
    calculations: 19,
    captures: 4,
    vatGate: 0,
    regionGate: 0,
  },
  stations: { reached: zeros(), completed: zeros() },
  windowDays: 30,
};

afterEach(cleanup);

describe("JourneyFunnelCard", () => {
  it("shows the pre-capture stages with their conversion", () => {
    render(<JourneyFunnelCard {...props} />);

    expect(screen.getByText("Landing page views")).toBeTruthy();
    expect(screen.getByText("1.3%")).toBeTruthy();
  });

  // Non-negotiable: the denominator is contaminated and the card must say so.
  it("carries the crawler caveat on the pre-capture band", () => {
    render(<JourneyFunnelCard {...props} />);

    expect(screen.getByText(/directional only/i)).toBeTruthy();
  });

  it("shows every station with reached and completed", () => {
    render(<JourneyFunnelCard {...props} />);

    expect(screen.getByText("Documents")).toBeTruthy();
    expect(screen.queryByText(/AI review/i)).toBeNull();
    expect(screen.getByText(/reached/i)).toBeTruthy();
    expect(screen.getByText(/completed/i)).toBeTruthy();
  });

  it("states the window it read", () => {
    render(<JourneyFunnelCard {...props} />);

    expect(screen.getByText(/last 30 days/i)).toBeTruthy();
  });

  // An unreadable table must not read as a real zero. Same convention as
  // FunnelCard's fmtCount.
  it("renders an unreadable count as an en dash, not as zero", () => {
    render(
      <JourneyFunnelCard
        {...props}
        stations={{
          reached: { ...zeros(), documents: null },
          completed: zeros(),
        }}
      />,
    );

    expect(screen.getAllByText("–").length).toBeGreaterThan(0);
  });
});
