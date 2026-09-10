// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ParseProgressList } from "./ParseProgressList";

// No `globals` in this repo's vitest config, so testing-library's auto-cleanup
// never registers — without this the previous render leaks into `screen`.
afterEach(cleanup);

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

const progress = (over: Record<string, unknown> = {}) => ({
  ok: true,
  progress: {
    files: [{ name: "march.pdf", state: "waiting" }],
    read: 0,
    total: 1,
    spendLines: 0,
    merchants: 0,
    restarted: false,
    ...over,
  },
});

const answer = (body: unknown) =>
  fetchMock.mockResolvedValue({ ok: true, json: async () => body } as Response);

describe("ParseProgressList", () => {
  it("says what the AI does and whose check it is", async () => {
    answer(progress());

    render(<ParseProgressList token="tok" />);

    await waitFor(() =>
      expect(screen.getByText(/our ai reads every statement/i)).toBeTruthy(),
    );
    expect(
      screen.getByText(/nothing goes on your return until you say so/i),
    ).toBeTruthy();
  });

  it("renders one row per file, with its own state", async () => {
    answer(
      progress({
        files: [
          { name: "march.pdf", state: "read" },
          { name: "april.pdf", state: "waiting" },
          { name: "may.pdf", state: "unreadable" },
          { name: "june.pdf", state: "missing" },
        ],
        read: 1,
        total: 4,
      }),
    );

    render(<ParseProgressList token="tok" />);

    await waitFor(() => expect(screen.getByText("march.pdf")).toBeTruthy());
    expect(screen.getByText("april.pdf")).toBeTruthy();
    expect(screen.getByText(/read and checked/i)).toBeTruthy();
    expect(screen.getByText(/waiting to be read/i)).toBeTruthy();
    expect(screen.getByText(/couldn’t read this one/i)).toBeTruthy();
    expect(screen.getByText(/didn’t reach us/i)).toBeTruthy();
  });

  it("offers a re-upload for a terminal file, never a retry", async () => {
    answer(progress({ files: [{ name: "may.pdf", state: "unreadable" }] }));

    render(<ParseProgressList token="tok" />);

    await waitFor(() =>
      expect(screen.getByText(/send it again below/i)).toBeTruthy(),
    );
    expect(screen.queryByRole("button", { name: /try again/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /retry/i })).toBeNull();
  });

  it("reports the counts once there are some", async () => {
    answer(
      progress({
        files: [{ name: "march.pdf", state: "read" }],
        read: 1,
        total: 1,
        spendLines: 214,
        merchants: 19,
      }),
    );

    render(<ParseProgressList token="tok" />);

    await waitFor(() =>
      expect(screen.getByText(/1 of 1 statements read/i)).toBeTruthy(),
    );
    expect(screen.getByText(/214 payments found/i)).toBeTruthy();
    expect(screen.getByText(/19 places you buy from/i)).toBeTruthy();
  });

  it("hides the merchant line while there is nothing to group", async () => {
    answer(progress());

    render(<ParseProgressList token="tok" />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(screen.queryByText(/payments found/i)).toBeNull();
  });

  it("says it picked the batch back up only when it did", async () => {
    answer(progress({ restarted: true }));

    render(<ParseProgressList token="tok" />);

    await waitFor(() =>
      expect(screen.getByText(/picked it back up/i)).toBeTruthy(),
    );
  });

  it("makes no claim about a restart when none happened", async () => {
    answer(progress({ restarted: false }));

    render(<ParseProgressList token="tok" />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(screen.queryByText(/picked it back up/i)).toBeNull();
  });

  it("renders NO percentage anywhere", async () => {
    answer(
      progress({
        files: [
          { name: "march.pdf", state: "read" },
          { name: "april.pdf", state: "waiting" },
        ],
        read: 1,
        total: 2,
      }),
    );

    const { container } = render(<ParseProgressList token="tok" />);

    await waitFor(() => expect(screen.getByText("march.pdf")).toBeTruthy());
    expect(container.textContent ?? "").not.toContain("%");
    expect(container.querySelector("progress")).toBeNull();
    expect(container.querySelector('[role="progressbar"]')).toBeNull();
  });

  it("never tells the subbie to keep the tab open", async () => {
    // The pipeline is entirely server-side: kickOffStatementPipeline is awaited
    // inside the upload route and every hop is a server-to-server POST. Such a
    // warning would state a dependency that does not exist.
    answer(progress());

    const { container } = render(<ParseProgressList token="tok" />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container.textContent ?? "").not.toMatch(
      /tab open|stay on this page|don’t close|do not close/i,
    );
  });

  it("promises no timeframe", async () => {
    // CASE_RESPONSE_TIME is null until Aaron sets one, and nothing here may invent
    // a duration on top of that.
    answer(
      progress({
        restarted: true,
        read: 1,
        total: 1,
        spendLines: 3,
        merchants: 2,
      }),
    );

    const { container } = render(<ParseProgressList token="tok" />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container.textContent ?? "").not.toMatch(
      /minute|hour|working day|shortly|by tomorrow/i,
    );
  });

  it("posts the token in the body, never in the URL", async () => {
    answer(progress());

    render(<ParseProgressList token="tok_secret" />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/upload/parse-status");
    expect(url).not.toContain("tok_secret");
    expect(JSON.parse(String(init.body))).toEqual({ token: "tok_secret" });
  });

  it("renders nothing when there is no progress to report", async () => {
    answer({ ok: true, progress: null });

    const { container } = render(<ParseProgressList token="tok" />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container.firstChild).toBeNull();
  });

  it("renders nothing when the fetch fails", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));

    const { container } = render(<ParseProgressList token="tok" />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container.firstChild).toBeNull();
  });

  it("renders nothing when the response is not ok", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ ok: false, error: "token is required" }),
    } as Response);

    const { container } = render(<ParseProgressList token="tok" />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container.firstChild).toBeNull();
  });

  it("stops polling once no file is waiting", async () => {
    vi.useFakeTimers();
    answer(
      progress({
        files: [{ name: "march.pdf", state: "read" }],
        read: 1,
        total: 1,
      }),
    );

    render(<ParseProgressList token="tok" />);
    await vi.advanceTimersByTimeAsync(30_000);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("keeps polling while a file is still waiting", async () => {
    vi.useFakeTimers();
    answer(progress());

    render(<ParseProgressList token="tok" />);
    await vi.advanceTimersByTimeAsync(9_000);

    expect(fetchMock.mock.calls.length).toBeGreaterThan(1);
    vi.useRealTimers();
  });
});
