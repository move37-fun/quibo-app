// @vitest-environment jsdom

/**
 * What matters here is the three requirements from the brief: the button is
 * disabled with a reason shown when the route would refuse it; `force` requires a
 * confirm naming the cost before ANY fetch fires; and an error response renders
 * only the route's `error` discriminant — never a merchant key, narrative, or
 * amount. None of these are visible in a screenshot alone, so each gets its own
 * assertion here. `disabledReason` itself (which condition wins, in what order) is
 * covered separately in lib/admin/lead-detail.test.ts, alongside
 * categoriseDisabledReason — this file only checks that CategoriseButton renders
 * whatever string it's given and disables the button whenever it's non-null.
 */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CategoriseButton } from "@/components/admin/CategoriseButton";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

function categoriseButton() {
  return screen.getByRole("button", { name: /categorise/i });
}

const REPORT = {
  batchId: "b1",
  merchants: 3,
  proposed: 2,
  unplaceable: 1,
  neverAllowable: 0,
  stored: true,
};

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn(async () => new Response(JSON.stringify(REPORT)));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("CategoriseButton", () => {
  it("is enabled when disabledReason is null", () => {
    render(
      <CategoriseButton
        batchId="b1"
        disabledReason={null}
        alreadyCategorised={false}
      />,
    );

    expect((categoriseButton() as HTMLButtonElement).disabled).toBe(false);
  });

  it("is disabled and shows whatever reason it's given", () => {
    render(
      <CategoriseButton
        batchId="b1"
        disabledReason="This lead has no tax year on file, so it cannot be categorised yet."
        alreadyCategorised={false}
      />,
    );

    expect((categoriseButton() as HTMLButtonElement).disabled).toBe(true);
    expect(
      screen.getByText(/this lead has no tax year on file/i),
    ).toBeDefined();
  });

  it("sends the request directly (no confirm) when the batch has never been categorised", async () => {
    vi.spyOn(window, "confirm");

    render(
      <CategoriseButton
        batchId="b1"
        disabledReason={null}
        alreadyCategorised={false}
      />,
    );

    fireEvent.click(categoriseButton());

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(window.confirm).not.toHaveBeenCalled();
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("/api/admin/bank-statements/b1/categorise");
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({});
  });

  it("sends nothing when the force confirm is declined", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);

    render(
      <CategoriseButton
        batchId="b1"
        disabledReason={null}
        alreadyCategorised={true}
      />,
    );

    fireEvent.click(categoriseButton());

    // Let any stray microtask run, then assert the declined confirm sent nothing —
    // this is the "confirm gates the fetch" half of requirement 2.
    await Promise.resolve();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("names the cost in the confirm, and sends force:true only once accepted", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);

    render(
      <CategoriseButton
        batchId="b1"
        disabledReason={null}
        alreadyCategorised={true}
      />,
    );

    fireEvent.click(categoriseButton());

    expect(confirmSpy).toHaveBeenCalledWith(
      expect.stringContaining(
        "This re-sends every merchant on this batch to Anthropic",
      ),
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [, init] = fetchMock.mock.calls[0];
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({
      force: true,
    });
  });

  it("renders only the route's error discriminant, never a merchant key, narrative, or amount", async () => {
    fetchMock.mockImplementation(
      async () =>
        new Response(JSON.stringify({ error: "batch_incomplete" }), {
          status: 409,
        }),
    );

    render(
      <CategoriseButton
        batchId="b1"
        disabledReason={null}
        alreadyCategorised={false}
      />,
    );

    fireEvent.click(categoriseButton());

    await waitFor(() =>
      expect(
        screen.getByText(/not every file in this batch is reconciled yet/i),
      ).toBeDefined(),
    );
    // Nothing narrative-shaped ever reaches the DOM: the whole card's text is just
    // the mapped code sentence above, never a merchant name or a £ amount.
    expect(screen.queryByText(/£/)).toBeNull();
    expect(screen.queryByText(/screwfix|merchant/i)).toBeNull();
  });

  it("reports counts only on success, and flags an unstored result", async () => {
    fetchMock.mockImplementation(
      async () => new Response(JSON.stringify({ ...REPORT, stored: false })),
    );

    render(
      <CategoriseButton
        batchId="b1"
        disabledReason={null}
        alreadyCategorised={false}
      />,
    );

    fireEvent.click(categoriseButton());

    await waitFor(() =>
      expect(screen.getByText(/not recorded — retry/i)).toBeDefined(),
    );
    expect(screen.getByText(/3 merchants/i)).toBeDefined();
  });

  it("refreshes the server tree after a run, so disabledReason/alreadyCategorised catch up", async () => {
    render(
      <CategoriseButton
        batchId="b1"
        disabledReason={null}
        alreadyCategorised={false}
      />,
    );

    fireEvent.click(categoriseButton());

    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });
});
