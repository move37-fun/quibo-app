// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JourneyRailClient } from "./JourneyRailClient";

afterEach(cleanup);

const LEAD = "11111111-1111-1111-1111-111111111111";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

const answer = (body: unknown) =>
  fetchMock.mockResolvedValue({ ok: true, json: async () => body } as Response);

const PRESENCE = {
  cisDocumentsReceived: true,
  hasStatementBatch: true,
  hasParsedStatement: true,
  hasAnswer: false,
  hasDeclaration: false,
};

describe("JourneyRailClient", () => {
  // Pre-capture there is no lead and nothing to fetch, but the rail must still
  // draw: this is the calculator's first screen.
  it("draws from the step alone with no lead", () => {
    render(<JourneyRailClient leadId={null} step="input" formReachable />);
    expect(screen.getByText("Estimate")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("draws nothing on an out of scope gate", () => {
    const { container } = render(
      <JourneyRailClient leadId={null} step="vat" formReachable />,
    );
    expect(container.firstChild).toBe(null);
  });

  it("posts the lead id in the body, never in the URL", async () => {
    answer({ ok: true, presence: PRESENCE });

    render(<JourneyRailClient leadId={LEAD} step="capture" formReachable />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/case/progress");
    expect(url).not.toContain(LEAD);
    expect(init.method).toBe("POST");
  });

  // A failed read must not draw zeros: that renders as "we're waiting for your
  // documents" at someone who uploaded last week.
  it("draws nothing when the counts cannot be read", async () => {
    answer({ ok: true, presence: null });

    const { container } = render(
      <JourneyRailClient leadId={LEAD} step="capture" formReachable />,
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await waitFor(() => expect(container.firstChild).toBe(null));
  });

  it("draws nothing when the request rejects", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));

    const { container } = render(
      <JourneyRailClient leadId={LEAD} step="capture" formReachable />,
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    // A second `waitFor`, matching the sibling test above: the rejection has to
    // propagate through the `catch` block and `setKnowledge` before this can be
    // asserted, and that happens on a separate microtask chain from the first
    // `waitFor` resolving on `fetchMock` having been called.
    await waitFor(() => expect(container.firstChild).toBe(null));
  });
});
