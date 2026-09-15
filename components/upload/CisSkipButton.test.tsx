// @vitest-environment jsdom

/**
 * Tests for the control that records "I have no CIS statements to send" and
 * moves the subbie on. See CisSkipButton.tsx for why it exists as its own
 * Client Component rather than a callback threaded into
 * `CisStatementUploadForm` (the RSC-boundary trap that 500ed the token page
 * once already).
 *
 * What matters most here: the button posts before it navigates, it navigates
 * via a document navigation (`window.location.assign`, not a router push —
 * /upload paths are credentials), and it still navigates when the POST
 * throws, so a network blip is not a dead end.
 */

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CisSkipButton } from "./CisSkipButton";

// This repo's vitest config does not enable `globals`, so testing-library's
// auto-cleanup never registers on its own (matches every other component test
// in this repo).
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("CisSkipButton", () => {
  it("posts the skip and then navigates to the next step", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    const assign = vi.fn();
    vi.stubGlobal("location", { assign } as unknown as Location);

    render(<CisSkipButton token="tok" nextHref="/upload/tok/bank" />);
    await userEvent.click(
      screen.getByRole("button", { name: /no CIS statements/i }),
    );

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/upload/cis-skip",
      expect.objectContaining({ method: "POST" }),
    );
    expect(assign).toHaveBeenCalledWith("/upload/tok/bank");
  });

  // Proves the request actually carries the token — a button that posted an
  // empty body or the wrong field name would still pass the assertion above,
  // which only checks the method.
  it("sends the token as JSON in the request body", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("location", { assign: vi.fn() } as unknown as Location);

    render(<CisSkipButton token="tok-123" nextHref="/upload/tok-123/bank" />);
    await userEvent.click(
      screen.getByRole("button", { name: /no CIS statements/i }),
    );

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({ token: "tok-123" });
  });

  it("still navigates when the post fails, so a network blip is not a dead end", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    const assign = vi.fn();
    vi.stubGlobal("location", { assign } as unknown as Location);

    render(<CisSkipButton token="tok" nextHref="/upload/tok/bank" />);
    await userEvent.click(
      screen.getByRole("button", { name: /no CIS statements/i }),
    );

    expect(assign).toHaveBeenCalledWith("/upload/tok/bank");
  });
});
