// @vitest-environment jsdom

/**
 * Tests for the inbox's self-refresh poller.
 *
 * All of this component's value is timing and lifecycle — fire on a cadence, stay quiet on a
 * hidden tab, catch up on return, stop cleanly on unmount — and none of it is reachable from
 * a pure test. The regressions that actually matter here are silent: a leaked interval that
 * keeps refreshing after navigation, or a visibility guard that inverts and quietly polls
 * every background tab forever. So the router is mocked and the clock is faked.
 *
 * NOT covered (stated so the gap isn't mistaken for coverage): that router.refresh() really
 * re-renders the server component tree — that's Next's behaviour, verified manually.
 */

import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AutoRefresh,
  DEFAULT_REFRESH_MS,
} from "@/components/admin/AutoRefresh";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
}));

/** jsdom's visibilityState is a read-only getter, so it has to be redefined. */
function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => state,
  });
}

/** Advance the fake clock inside act() so React flushes the transition it triggers. */
async function advance(ms: number) {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
}

/** Fire the real event the browser sends when a tab is shown or hidden. */
async function fireVisibilityChange() {
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

beforeEach(() => {
  refresh.mockClear();
  setVisibility("visible");
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  // RTL's auto-cleanup only runs with `globals: true`, which this repo doesn't set.
  cleanup();
});

describe("cadence", () => {
  it("does not refresh before the first interval elapses", async () => {
    render(<AutoRefresh />);
    await advance(DEFAULT_REFRESH_MS - 1);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("refreshes once per interval", async () => {
    render(<AutoRefresh />);
    await advance(DEFAULT_REFRESH_MS);
    expect(refresh).toHaveBeenCalledTimes(1);
    await advance(DEFAULT_REFRESH_MS);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("honours a custom interval", async () => {
    render(<AutoRefresh intervalMs={1_000} />);
    await advance(3_000);
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it("defaults to 15s — fast enough to feel live, slow enough to stay cheap", () => {
    expect(DEFAULT_REFRESH_MS).toBe(15_000);
  });
});

describe("hidden tabs", () => {
  it("does not refresh while the tab is hidden", async () => {
    setVisibility("hidden");
    render(<AutoRefresh />);
    await advance(DEFAULT_REFRESH_MS * 3);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("resumes on the next tick once the tab is visible again", async () => {
    setVisibility("hidden");
    render(<AutoRefresh />);
    await advance(DEFAULT_REFRESH_MS);
    expect(refresh).not.toHaveBeenCalled();

    setVisibility("visible");
    await advance(DEFAULT_REFRESH_MS);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("catches up immediately when the tab is shown, without waiting out an interval", async () => {
    setVisibility("hidden");
    render(<AutoRefresh />);
    setVisibility("visible");
    await fireVisibilityChange();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("ignores the hide half of visibilitychange", async () => {
    render(<AutoRefresh />);
    setVisibility("hidden");
    await fireVisibilityChange();
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("lifecycle", () => {
  it("stops refreshing after unmount", async () => {
    const { unmount } = render(<AutoRefresh />);
    await advance(DEFAULT_REFRESH_MS);
    expect(refresh).toHaveBeenCalledTimes(1);

    unmount();
    await advance(DEFAULT_REFRESH_MS * 3);
    // A leaked interval here would keep re-rendering a page the user has left.
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("detaches the visibilitychange listener on unmount", async () => {
    const { unmount } = render(<AutoRefresh />);
    unmount();
    await fireVisibilityChange();
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("indicator", () => {
  it("renders the default label so staff can see the page updates itself", () => {
    render(<AutoRefresh />);
    expect(screen.getByText("Live")).toBeTruthy();
  });

  it("accepts a custom label", () => {
    render(<AutoRefresh label="Auto-updating" />);
    expect(screen.getByText("Auto-updating")).toBeTruthy();
  });
});
