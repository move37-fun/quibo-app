// @vitest-environment jsdom

/**
 * Tests for the step ⇄ URL hook.
 *
 * A tiny probe component stands in for the calculator: all that matters here is
 * the relationship between the step state and the address bar, and driving it
 * through a real component is what exercises the effects and the popstate
 * listener.
 *
 * NOT covered (stated so the gap isn't mistaken for coverage): that a real
 * browser Back button reaches the popstate handler. jsdom's history.back() is
 * asynchronous and unreliable under fake session history, so these tests rewind
 * the URL and dispatch popstate directly — which proves the handler's logic, not
 * the browser wiring. That last hop is verified manually.
 */

import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ResumeContext } from "@/lib/calculator/resume";
import type { Step } from "@/lib/calculator/steps";
import { useStepUrl } from "@/lib/calculator/use-step-url";
import type { RefundEstimate } from "@/lib/engine/types";

/** clampStep reads only expensesWereDefaulted; the figures are arbitrary. */
const ESTIMATE = {
  low: 1000,
  central: 1200,
  high: 1400,
  breakdown: {
    totalPaidBeforeDeductions: 42000,
    materials: 0,
    expenses: 10500,
    profit: 31500,
    region: "rest_of_uk",
    personalAllowance: 12570,
    taxableIncome: 18930,
    incomeTax: 3766,
    class4Nic: 0,
    taxDue: 3766,
    cisDeducted: 8400,
    refund: 4634,
  },
  noRefundDue: false,
  expensesWereDefaulted: false,
  cisWasDefaulted: true,
  disclaimer: "Estimate: confirm before you file.",
} satisfies RefundEstimate;

function context(overrides: Partial<ResumeContext> = {}): ResumeContext {
  return {
    outcome: { kind: "none" },
    captured: false,
    hasLeadId: false,
    paperPostEnabled: false,
    ...overrides,
  };
}

/** A context whose stored figures support a real estimate. */
const ESTIMATED: ResumeContext = context({
  outcome: { kind: "estimate", estimate: ESTIMATE },
});

/** Exposes the hook's step and lets a test drive setStep/setPane/restore. */
function Probe({
  ctx,
  canLeave,
}: {
  ctx: ResumeContext;
  canLeave?: (from: Step) => boolean;
}) {
  const { step, pane, setStep, setPane, restore } = useStepUrl(
    () => ctx,
    canLeave,
  );
  return (
    <div>
      <output data-testid="step">{step}</output>
      <output data-testid="pane">{pane ?? "none"}</output>
      <button type="button" onClick={() => setStep("result")}>
        to result
      </button>
      <button type="button" onClick={() => setStep("input")}>
        to input
      </button>
      <button type="button" onClick={() => setStep("prepare_return")}>
        to prepare
      </button>
      <button type="button" onClick={() => setPane("ready")}>
        to ready
      </button>
      <button type="button" onClick={() => restore(ctx)}>
        restore
      </button>
    </div>
  );
}

function currentUrl(): string {
  return `${window.location.pathname}${window.location.search}`;
}

function step(): string {
  return screen.getByTestId("step").textContent ?? "";
}

/** The active pane, or "none" for the step's ground state. */
function pane(): string {
  return screen.getByTestId("pane").textContent ?? "";
}

/** Click one of the probe's buttons inside act() so React flushes. */
async function click(label: string) {
  await act(async () => {
    screen.getByText(label).click();
  });
}

beforeEach(() => {
  window.history.replaceState(null, "", "/plumber-tax-calculator");
});

afterEach(() => {
  // RTL's auto-cleanup only runs with `globals: true`, which this repo doesn't set.
  cleanup();
  // Exception-safe spy teardown: a per-test trailing `mockRestore()` never runs if
  // an assertion earlier in that test throws, leaving history/event spies wrapping
  // the real globals for every test that follows in this file. restoreAllMocks()
  // runs regardless of how the test body exited, so a thrown assertion can't leak
  // a stale spy into later tests.
  vi.restoreAllMocks();
});

describe("useStepUrl", () => {
  it("starts on input and leaves a clean URL alone", () => {
    render(<Probe ctx={context()} />);
    expect(step()).toBe("input");
    expect(currentUrl()).toBe("/plumber-tax-calculator");
  });

  it("writes the step to the URL on a forward transition", async () => {
    render(<Probe ctx={ESTIMATED} />);
    await click("to result");
    expect(step()).toBe("result");
    expect(currentUrl()).toBe("/plumber-tax-calculator?step=result");
  });

  it("drops the parameter again on the way back to input", async () => {
    render(<Probe ctx={ESTIMATED} />);
    await click("to result");
    await click("to input");
    expect(currentUrl()).toBe("/plumber-tax-calculator");
  });

  it("preserves other query parameters", async () => {
    // ?ref= is read on mount by the calculator and stamped onto the lead — losing
    // it would silently break referral attribution.
    window.history.replaceState(null, "", "/plumber-tax-calculator?ref=mate");
    render(<Probe ctx={ESTIMATED} />);
    await click("to result");
    expect(currentUrl()).toBe("/plumber-tax-calculator?ref=mate&step=result");
  });

  it("restores a step the context supports", async () => {
    window.history.replaceState(
      null,
      "",
      "/plumber-tax-calculator?step=result",
    );
    render(<Probe ctx={ESTIMATED} />);
    await click("restore");
    expect(step()).toBe("result");
    expect(currentUrl()).toBe("/plumber-tax-calculator?step=result");
  });

  it("corrects the URL when the requested step is clamped", async () => {
    // The address bar must never advertise a step we refused to show, or the next
    // refresh asks for it all over again.
    window.history.replaceState(
      null,
      "",
      "/plumber-tax-calculator?step=prepare_return",
    );
    render(
      <Probe
        ctx={context({
          outcome: { kind: "estimate", estimate: ESTIMATE },
          captured: true,
          hasLeadId: true,
          paperPostEnabled: true,
        })}
      />,
    );
    await click("restore");
    // "result", not "declaration" or "file_help": everything past "capture" now
    // lives behind the upload token, so clampStep floors every one of those
    // steps to "result" regardless of `captured`/`hasLeadId`/`paperPostEnabled`.
    expect(step()).toBe("result");
    expect(currentUrl()).toBe("/plumber-tax-calculator?step=result");
  });

  it("strips a step parameter it cannot honour", async () => {
    window.history.replaceState(
      null,
      "",
      "/plumber-tax-calculator?step=result",
    );
    render(<Probe ctx={context()} />);
    await click("restore");
    expect(step()).toBe("input");
    expect(currentUrl()).toBe("/plumber-tax-calculator");
  });

  it("ignores an unrecognised token", async () => {
    window.history.replaceState(
      null,
      "",
      "/plumber-tax-calculator?step=banana",
    );
    render(<Probe ctx={ESTIMATED} />);
    await click("restore");
    expect(step()).toBe("input");
    // A token that never parsed must not linger either — otherwise every refresh
    // re-asks the same unanswerable question.
    expect(currentUrl()).toBe("/plumber-tax-calculator");
  });

  it("moves the step when the browser navigates back", async () => {
    render(<Probe ctx={ESTIMATED} />);
    await click("to result");
    // Stand in for the Back button: rewind the URL, then fire popstate (see the
    // coverage note at the top of this file).
    await act(async () => {
      window.history.replaceState(null, "", "/plumber-tax-calculator");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(step()).toBe("input");
  });

  it("does not write history on a popstate", async () => {
    render(<Probe ctx={ESTIMATED} />);
    await click("to result");
    // Stand in for what the browser already did on Back: move the URL before
    // firing popstate. This write is test setup standing in for the browser, not
    // the hook's — it happens BEFORE the spies below so it isn't mistaken for one.
    window.history.replaceState(
      null,
      "",
      "/plumber-tax-calculator?step=capture",
    );

    // clampStep("capture", ESTIMATED) is a no-op (returns "capture" unchanged), so
    // a buggy handler that called replaceState anyway would write back the exact
    // string already in location.search — indistinguishable from "wrote nothing"
    // by inspecting the URL alone. Spy on both history methods so a stray write is
    // caught regardless of what it would have written.
    const pushSpy = vi.spyOn(window.history, "pushState");
    const replaceSpy = vi.spyOn(window.history, "replaceState");
    await act(async () => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });

    expect(pushSpy).not.toHaveBeenCalled();
    expect(replaceSpy).not.toHaveBeenCalled();
    // The browser already moved the entry; writing back would fight it.
    expect(currentUrl()).toBe("/plumber-tax-calculator?step=capture");
    expect(step()).toBe("capture");
    // Teardown: the file's afterEach calls vi.restoreAllMocks(), which runs even
    // if an assertion above throws — unlike a trailing mockRestore() here, which
    // wouldn't.
  });

  it("re-clamps a popstate into a step the context no longer supports", async () => {
    render(<Probe ctx={context()} />);
    await act(async () => {
      window.history.replaceState(
        null,
        "",
        "/plumber-tax-calculator?step=done",
      );
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(step()).toBe("input");
  });

  it("KEEPS the step when a Back only leaves the pane", async () => {
    // The bug this exists to prevent, and it is invisible from the URL alone:
    // clampStep NEVER returns "prepare_return" (a URL must not mount a form that
    // hard-codes the four declaration confirmations), so re-clamping on a
    // within-step Back ejected the subbie to the declaration gate — taking every
    // typed field with it — on a gesture that never left the step.
    //
    // This walked choice → boxes → form until 9 Sep 2026, when the filing-route fork
    // was collapsed into one "ready" pane. One hop instead of two; the invariant is
    // the same, and it is the hop that used to eject the subbie.
    render(<Probe ctx={ESTIMATED} />);
    await click("to prepare");
    await click("to ready");
    expect(currentUrl()).toBe(
      "/plumber-tax-calculator?step=prepare_return&pane=ready",
    );

    // Back to the form itself — still inside the step.
    await act(async () => {
      window.history.replaceState(
        null,
        "",
        "/plumber-tax-calculator?step=prepare_return",
      );
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(step()).toBe("prepare_return");
    expect(pane()).toBe("none");
  });

  it("still REFUSES a cold load of prepare_return", async () => {
    // The within-step rule above trusts the token only because the step is already
    // live in memory. A restore starts from "input", so the trap in
    // .claude/rules/calculator.md is untouched — including when a pane is present.
    window.history.replaceState(
      null,
      "",
      "/plumber-tax-calculator?step=prepare_return&pane=ready",
    );
    render(
      <Probe
        ctx={context({
          outcome: { kind: "estimate", estimate: ESTIMATE },
          captured: true,
          hasLeadId: true,
          paperPostEnabled: true,
        })}
      />,
    );
    await click("restore");
    // Floors all the way to "result" now every post-capture step does; the point
    // of the test is unchanged — a cold load never mounts the PII form.
    expect(step()).toBe("result");
    expect(pane()).toBe("none");
    // The pane must not survive either — it would be a pane of a step nobody is on.
    expect(currentUrl()).toBe("/plumber-tax-calculator?step=result");
  });

  it("drops the pane when the step changes", async () => {
    render(<Probe ctx={ESTIMATED} />);
    await click("to prepare");
    await click("to ready");
    await click("to result");
    expect(currentUrl()).toBe("/plumber-tax-calculator?step=result");
    expect(pane()).toBe("none");
  });

  it("CANCELS a Back the caller vetoes, and stays put", async () => {
    // `prepare_return` holds PII that resume.ts forbids storing, so a Back out of a
    // half-typed form destroys work with no way to recover it.
    render(<Probe ctx={ESTIMATED} canLeave={() => false} />);
    await click("to prepare");

    await act(async () => {
      window.history.replaceState(
        null,
        "",
        "/plumber-tax-calculator?step=declaration",
      );
      window.dispatchEvent(new PopStateEvent("popstate"));
    });

    expect(step()).toBe("prepare_return");
    // The browser's move is undone, so the address bar agrees with the screen —
    // otherwise a refresh would complete the navigation the subbie just declined.
    expect(currentUrl()).toBe("/plumber-tax-calculator?step=prepare_return");
  });

  it("lets the Back through when the caller allows it", async () => {
    const canLeave = vi.fn(() => true);
    render(<Probe ctx={ESTIMATED} canLeave={canLeave} />);
    await click("to prepare");

    await act(async () => {
      window.history.replaceState(
        null,
        "",
        "/plumber-tax-calculator?step=result",
      );
      window.dispatchEvent(new PopStateEvent("popstate"));
    });

    expect(step()).toBe("result");
    expect(canLeave).toHaveBeenCalledWith("prepare_return");
  });

  it("never asks the veto for a move WITHIN the step", async () => {
    // A pane change loses nothing, so prompting there would train the subbie to
    // dismiss the one prompt that matters.
    const canLeave = vi.fn(() => false);
    render(<Probe ctx={ESTIMATED} canLeave={canLeave} />);
    await click("to prepare");
    await click("to ready");

    await act(async () => {
      window.history.replaceState(
        null,
        "",
        "/plumber-tax-calculator?step=prepare_return",
      );
      window.dispatchEvent(new PopStateEvent("popstate"));
    });

    expect(canLeave).not.toHaveBeenCalled();
    expect(step()).toBe("prepare_return");
  });

  it("removes its popstate listener on unmount", async () => {
    // A dispatch-and-expect-not-to-throw assertion here would be vacuous: React
    // silently no-ops a state update from an unmounted component's closure, so it
    // wouldn't throw whether or not the cleanup ran. Assert the removal directly
    // instead — same event name AND same handler function react registered.
    const addSpy = vi.spyOn(window, "addEventListener");
    const removeSpy = vi.spyOn(window, "removeEventListener");

    const { unmount } = render(<Probe ctx={ESTIMATED} />);
    await click("to result");

    const addCall = addSpy.mock.calls.find(([event]) => event === "popstate");
    expect(addCall).toBeDefined();
    const handler = addCall?.[1];

    unmount();

    expect(removeSpy).toHaveBeenCalledWith("popstate", handler);
    // Teardown: the file's afterEach calls vi.restoreAllMocks(), which runs even
    // if an assertion above throws — unlike a trailing mockRestore() here, which
    // wouldn't.
  });
});
