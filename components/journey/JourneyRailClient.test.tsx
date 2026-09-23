// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { JourneyRailClient } from "./JourneyRailClient";

afterEach(cleanup);

describe("JourneyRailClient", () => {
  // Pre-capture there is no lead and nothing to fetch, but the rail must still
  // draw: this is the calculator's first screen.
  it("draws from the step alone", () => {
    render(<JourneyRailClient step="input" formReachable />);
    expect(screen.getByText("Estimate")).toBeTruthy();
  });

  it("draws nothing on an out of scope gate", () => {
    const { container } = render(
      <JourneyRailClient step="vat" formReachable />,
    );
    expect(container.firstChild).toBe(null);
  });

  // Pre-capture there is no lead, and after capture the subbie is on the token
  // page. There is nothing for this rail to fetch, and the route it used to
  // call answered on a lead id alone.
  it("never calls the network", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    render(<JourneyRailClient step="capture" formReachable={false} />);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
