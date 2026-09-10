// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DoneCaseProgress } from "./DoneCaseProgress";

// No `globals` in this repo's vitest config, so testing-library's auto-cleanup
// never registers — without this the previous render leaks into `screen`.
afterEach(cleanup);

const LEAD = "11111111-1111-1111-1111-111111111111";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

const answer = (body: unknown) =>
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => body,
  } as Response);

describe("DoneCaseProgress", () => {
  it("renders the stage the route reports", async () => {
    answer({ ok: true, stage: "documents_received" });

    render(<DoneCaseProgress leadId={LEAD} />);

    await waitFor(() =>
      expect(screen.getByText(/we've got your documents/i)).toBeTruthy(),
    );
  });

  it("posts the lead id in the body, never in the URL", async () => {
    answer({ ok: true, stage: "checking" });

    render(<DoneCaseProgress leadId={LEAD} />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/case/progress");
    expect(url).not.toContain(LEAD);
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ leadId: LEAD });
  });

  it("renders nothing at all before the answer arrives", () => {
    // No skeleton and no spinner. A placeholder that resolves to nothing on
    // failure is a flash of a promise we may not be able to keep.
    fetchMock.mockReturnValue(new Promise(() => {}));

    const { container } = render(<DoneCaseProgress leadId={LEAD} />);

    expect(container.firstChild).toBeNull();
  });

  it("renders nothing when the route reports no stage", async () => {
    answer({ ok: true, stage: null });

    const { container } = render(<DoneCaseProgress leadId={LEAD} />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container.firstChild).toBeNull();
  });

  it("renders nothing when the fetch throws", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));

    const { container } = render(<DoneCaseProgress leadId={LEAD} />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container.firstChild).toBeNull();
  });

  it("renders nothing when the response is not ok", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ ok: false, error: "leadId must be a uuid" }),
    } as Response);

    const { container } = render(<DoneCaseProgress leadId={LEAD} />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container.firstChild).toBeNull();
  });

  it("renders nothing when the route answers a stage it does not know", async () => {
    // A stage string this build has no copy for would index CASE_STAGE_COPY to
    // undefined and throw inside CaseProgress. Fail closed instead.
    answer({ ok: true, stage: "somewhere_new" });

    const { container } = render(<DoneCaseProgress leadId={LEAD} />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container.firstChild).toBeNull();
  });

  it("asks once, and does not poll", async () => {
    // The coarse stage cannot change while this screen is open: every input to it
    // only accumulates, and nothing on this screen uploads anything.
    answer({ ok: true, stage: "checking" });

    render(<DoneCaseProgress leadId={LEAD} />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
