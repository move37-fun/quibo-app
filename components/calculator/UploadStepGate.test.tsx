// @vitest-environment jsdom

/**
 * The calculator's own upload steps, deferred to the tokenised journey.
 *
 * Since 10 Sep 2026 capture redirects every web subbie to /upload/<token>, which
 * retired the calculator's session door for the web path, but `clampStep` still
 * honours ?step=cis and ?step=upload whenever the tab's sessionStorage holds
 * `captured` and a `leadId`. A hand-typed or bookmarked URL therefore opened a
 * SECOND upload journey against the same lead, writing through the session door
 * while the subbie's token page reported nothing had arrived.
 */

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UploadStepGate } from "./UploadStepGate";

// jsdom does not implement form submission, and the gate calls it directly to
// perform a document navigation. Stub it so the call is observable.
//
// ⚠️ RESTORED AFTER EVERY CASE. A leaked prototype stub silently disables real
// form submission for every later test in the same file, so an unrelated case
// could go on passing for the wrong reason.
const realSubmit = HTMLFormElement.prototype.submit;
const submit = vi.fn();

beforeEach(() => {
  submit.mockClear();
  HTMLFormElement.prototype.submit = submit;
});

afterEach(() => {
  HTMLFormElement.prototype.submit = realSubmit;
  vi.unstubAllGlobals();
  cleanup();
});

function stubProbe(hasToken: boolean) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      json: async () => ({ hasToken }),
    })),
  );
}

describe("UploadStepGate", () => {
  // The defect: a hand-typed ?step=upload opened a second upload journey beside
  // the tokenised one, writing against the same lead while the token page
  // showed nothing had arrived.
  it("posts back into the tokenised journey when a token exists", async () => {
    stubProbe(true);
    const { container } = render(
      <UploadStepGate leadId="lead-1" to="bank">
        <div data-testid="session-door" />
      </UploadStepGate>,
    );
    await waitFor(() => expect(submit).toHaveBeenCalled());
    const form = container.querySelector('form[action="/upload/resume"]');
    expect(form?.querySelector('input[name="to"]')?.getAttribute("value")).toBe(
      "bank",
    );
    expect(
      form?.querySelector('input[name="leadId"]')?.getAttribute("value"),
    ).toBe("lead-1");
    expect(screen.queryByTestId("session-door")).toBeNull();
  });

  // ⚠️ THE FALLBACK MUST SURVIVE. `provisionCapturedLead` is best effort and
  // never throws, so a capture can return a lead id and no token. Those subbies
  // keep the session door, which is the only upload route they have.
  it("renders the session door when no token resolves", async () => {
    stubProbe(false);
    render(
      <UploadStepGate leadId="lead-1" to="page">
        <div data-testid="session-door" />
      </UploadStepGate>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("session-door")).toBeTruthy(),
    );
    expect(submit).not.toHaveBeenCalled();
  });

  // ⛔ THE LEAD ID TRAVELS IN THE BODY, NEVER THE URL, and nothing else in this
  // file would notice if that changed: every other case here stubs the probe by
  // resolving whatever it is called with, so a refactor to
  // `fetch("/api/upload/resume-target?leadId=" + leadId)` would keep them all
  // green. The Meta Pixel reads the full document URL on load, and
  // /cookie-policy publishes the promise that Meta never receives these values,
  // so a query string here would silently falsify shipped copy.
  it("puts the lead id in the POST body, never in the URL", async () => {
    stubProbe(false);
    render(
      <UploadStepGate leadId="lead-1" to="page">
        <div data-testid="session-door" />
      </UploadStepGate>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("session-door")).toBeTruthy(),
    );

    const call = vi.mocked(fetch).mock.calls[0];
    const [url, init] = call as [string, RequestInit];
    expect(url).toBe("/api/upload/resume-target");
    // Asserted separately from the equality above so the failure names the
    // actual fault: a query string of ANY shape is the thing being refused.
    expect(url).not.toContain("?");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ leadId: "lead-1" });
  });

  // Never flash an upload form at someone about to be navigated away from it.
  it("renders neither while the probe is in flight", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => {})),
    );
    const { container } = render(
      <UploadStepGate leadId="lead-1" to="page">
        <div data-testid="session-door" />
      </UploadStepGate>,
    );
    expect(screen.queryByTestId("session-door")).toBeNull();
    expect(container.querySelector("form")).toBeNull();
  });

  // A failed probe must land somewhere useful rather than nowhere, and the
  // session door is the only surface that can still accept a file.
  it("falls back to the session door when the probe fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    render(
      <UploadStepGate leadId="lead-1" to="page">
        <div data-testid="session-door" />
      </UploadStepGate>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("session-door")).toBeTruthy(),
    );
  });
});
