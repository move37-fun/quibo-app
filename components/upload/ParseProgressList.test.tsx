// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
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
    categorised: "pending",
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
    // The unreadable row's own line is the action, not a diagnosis (see the
    // "the failure reason" tests below for that).
    expect(screen.getByText(/we’ll try the new copy/i)).toBeTruthy();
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

  describe("the failure reason", () => {
    it("renders the mapped sentence for an unreadable row", async () => {
      answer(
        progress({
          files: [
            {
              name: "may.pdf",
              state: "unreadable",
              reason: "figures_missing",
            },
          ],
        }),
      );

      render(<ParseProgressList token="tok" />);

      await waitFor(() =>
        expect(screen.getByText(/we could not check it adds up/i)).toBeTruthy(),
      );
      // The state line's own "send it again" call to action still renders
      // alongside it, never replaced by the reason.
      expect(screen.getByText(/send it again below/i)).toBeTruthy();
    });

    it("renders no reason for a read row", async () => {
      answer(
        progress({
          files: [{ name: "march.pdf", state: "read", reason: null }],
          read: 1,
        }),
      );

      render(<ParseProgressList token="tok" />);

      await waitFor(() =>
        expect(screen.getByText(/read and checked/i)).toBeTruthy(),
      );
      expect(screen.queryByText(/we could not/i)).toBeNull();
      expect(screen.queryByText(/too blurry/i)).toBeNull();
    });

    it("never claims a figures_missing row could not be read — it WAS read fine", async () => {
      // ⛔ THE CRITICAL REGRESSION. `missing_balances` — every one of a
      // customer's card statements can hit this — means the document was
      // transcribed perfectly and simply lacks the balance the check needs.
      // The row must never contradict that by also saying it couldn't be
      // read, or a subbie re-scans an already-fine document instead of
      // sending the summary page that would actually fix it.
      answer(
        progress({
          files: [
            {
              name: "visa.pdf",
              state: "unreadable",
              reason: "figures_missing",
            },
          ],
        }),
      );

      const { container } = render(<ParseProgressList token="tok" />);

      await waitFor(() =>
        expect(screen.getByText(/could not check it adds up/i)).toBeTruthy(),
      );
      const text = container.textContent ?? "";
      expect(text).not.toMatch(/could not read/i);
      expect(text).not.toMatch(/couldn.t read/i);
    });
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

  describe("a partial batch", () => {
    // FIX 1: a batch where one document family is usable and another is
    // blocked — the counts below are real, but built from fewer files than the
    // batch holds, and that must never be readable as covering all of them.
    it("discloses which family was blocked ALONGSIDE the partial counts", async () => {
      answer(
        progress({
          files: [{ name: "march.pdf", state: "read" }],
          read: 17,
          total: 18,
          spendLines: 214,
          merchants: 19,
          blockedFamilies: [{ source: "credit_card", reason: "unreadable" }],
        }),
      );

      render(<ParseProgressList token="tok" />);

      await waitFor(() =>
        expect(screen.getByText(/17 of 18 statements read/i)).toBeTruthy(),
      );
      // The claim the counts alone would otherwise make.
      expect(screen.getByText(/214 payments found/i)).toBeTruthy();
      // The disclosure that stops it being read as covering all 18.
      expect(
        screen.getByText(/some of your documents could not be used/i),
      ).toBeTruthy();
      expect(screen.getByText(/credit card statements/i)).toBeTruthy();
    });

    it("renders nothing extra when nothing was blocked", async () => {
      answer(
        progress({
          read: 1,
          total: 1,
          spendLines: 3,
          merchants: 2,
          blockedFamilies: [],
        }),
      );

      const { container } = render(<ParseProgressList token="tok" />);

      await waitFor(() =>
        expect(screen.getByText(/3 payments found/i)).toBeTruthy(),
      );
      expect(container.textContent ?? "").not.toMatch(/could not be used/i);
    });

    it("names the family but states no figure, amount or shortfall", async () => {
      answer(
        progress({
          read: 17,
          total: 18,
          spendLines: 214,
          merchants: 19,
          blockedFamilies: [{ source: "bank", reason: "broken" }],
        }),
      );

      render(<ParseProgressList token="tok" />);

      await waitFor(() =>
        expect(
          screen.getByText(/some of your documents could not be used/i),
        ).toBeTruthy(),
      );
      // The disclosure card's own text must carry no digit and no currency sign —
      // the counts sit elsewhere on the same screen, not inside this notice.
      const notice = screen
        .getByText(/some of your documents could not be used/i)
        .closest('[data-slot="card"]');
      expect(notice?.textContent ?? "").not.toMatch(/£|\$|\d/);
    });

    it("tolerates an older response with no blockedFamilies field at all", async () => {
      // A tab left open across a deploy keeps polling the OLD route shape until
      // it next reloads — this must degrade to "nothing blocked", not throw.
      answer(progress({ read: 1, total: 1, spendLines: 3, merchants: 2 }));

      const { container } = render(<ParseProgressList token="tok" />);

      await waitFor(() =>
        expect(screen.getByText(/3 payments found/i)).toBeTruthy(),
      );
      expect(container.textContent ?? "").not.toMatch(/could not be used/i);
    });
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

  describe("the categorise line", () => {
    // ⚠️ Scoped to THIS LINE's own copy, never to the panel's whole text. The AI
    // disclosure above the list already says "suggests a category for each one" and
    // "nothing goes on your return until you say so", so a panel-wide /categor/i
    // assertion passes or fails on the disclosure rather than on the stage line.
    const noStageLine = () => {
      expect(screen.queryByText(/sorting the payments/i)).toBeNull();
      expect(screen.queryByText(/sorted into categories/i)).toBeNull();
    };

    it("says nothing at all while the stage is pending", async () => {
      answer(progress({ categorised: "pending" }));

      render(<ParseProgressList token="tok" />);

      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      noStageLine();
    });

    it("says nothing at all when the stage is unknown", async () => {
      // An unreadable proposal table is not evidence that nothing has happened, so
      // the screen makes no claim in either direction.
      answer(progress({ categorised: "unknown" }));

      render(<ParseProgressList token="tok" />);

      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      noStageLine();
    });

    it("says the payments are being sorted while it runs", async () => {
      answer(
        progress({
          files: [{ name: "march.pdf", state: "read" }],
          read: 1,
          categorised: "running",
        }),
      );

      render(<ParseProgressList token="tok" />);

      await waitFor(() =>
        expect(screen.getByText(/sorting the payments/i)).toBeTruthy(),
      );
    });

    it("names the places ready to check once it is done", async () => {
      answer(
        progress({
          files: [{ name: "march.pdf", state: "read" }],
          read: 1,
          merchants: 19,
          categorised: "done",
        }),
      );

      render(<ParseProgressList token="tok" />);

      await waitFor(() =>
        expect(
          screen.getByText(/19 places ready for you to check/i),
        ).toBeTruthy(),
      );
    });

    it("never claims anything is agreed, applied or on the return", async () => {
      // Categorisation emits proposals and never claims; only the questions step
      // confirms one. "Ready for you to check" is the strongest true wording here.
      answer(
        progress({
          files: [{ name: "march.pdf", state: "read" }],
          read: 1,
          merchants: 19,
          categorised: "done",
        }),
      );

      render(<ParseProgressList token="tok" />);

      // THE STAGE LINE ITSELF, not the panel: the AI disclosure above it legitimately
      // says "nothing goes on your return until you say so", which a panel-wide
      // assertion would trip over while proving nothing about this line.
      const line = await screen.findByText(/sorted into categories/i);
      expect(line.textContent ?? "").not.toMatch(
        /on your return|added to your|approved|confirmed|agreed|applied/i,
      );
    });

    it("keeps polling while categorising, not just while files are unread", async () => {
      // ⚠️ THE BUG THIS PINS: polling used to stop as soon as every file was read,
      // which froze the line on "sorting" and never let it reach "sorted".
      vi.useFakeTimers();
      answer(
        progress({
          files: [{ name: "march.pdf", state: "read" }],
          read: 1,
          total: 1,
          categorised: "running",
        }),
      );

      render(<ParseProgressList token="tok" />);
      await vi.advanceTimersByTimeAsync(9_000);

      expect(fetchMock.mock.calls.length).toBeGreaterThan(1);
      vi.useRealTimers();
    });
  });

  describe("the check-again button", () => {
    it("asks again when pressed", async () => {
      answer(progress());

      render(<ParseProgressList token="tok" />);
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

      fireEvent.click(screen.getByRole("button", { name: /check again/i }));

      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    });

    it("is absent once every file is read and sorted", async () => {
      // Nothing is outstanding, so there is nothing for a press to find. A control
      // that cannot change anything is a lie about control.
      answer(
        progress({
          files: [{ name: "march.pdf", state: "read" }],
          read: 1,
          total: 1,
          categorised: "done",
        }),
      );

      render(<ParseProgressList token="tok" />);

      await waitFor(() => expect(screen.getByText("march.pdf")).toBeTruthy());
      expect(screen.queryByRole("button", { name: /check again/i })).toBeNull();
    });

    it("is offered while a file is still waiting", async () => {
      answer(progress());

      render(<ParseProgressList token="tok" />);

      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: /check again/i }),
        ).toBeTruthy(),
      );
    });

    it("releases itself even when the request fails", async () => {
      // The one control that recovers this screen must not stay disabled exactly
      // when the screen is failing.
      answer(progress());
      render(<ParseProgressList token="tok" />);
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

      fetchMock.mockRejectedValue(new Error("offline"));
      fireEvent.click(screen.getByRole("button", { name: /check again/i }));

      await waitFor(() =>
        expect(
          screen
            .getByRole("button", { name: /check again/i })
            .hasAttribute("disabled"),
        ).toBe(false),
      );
    });

    it("is never a per-file parse retry", async () => {
      // Re-running a failed parse fails identically AND re-discloses the document
      // to a third-party processor. The failure rows offer a re-upload instead.
      answer(
        progress({
          files: [
            { name: "march.pdf", state: "waiting" },
            { name: "may.pdf", state: "unreadable" },
          ],
        }),
      );

      render(<ParseProgressList token="tok" />);

      await waitFor(() => expect(screen.getByText("may.pdf")).toBeTruthy());
      // Exactly one button on the whole panel, and it is the batch-level one.
      expect(screen.getAllByRole("button")).toHaveLength(1);
      expect(screen.getByText(/send it again below/i)).toBeTruthy();
    });
  });
});

/**
 * THE ENDING — the answer to "nothing happened".
 *
 * Until `/upload/<token>/questions` existed, "N places ready for you to check"
 * was the last thing that ever happened to a subbie on this screen: they were
 * told their statements were sorted and given nothing to check them with.
 * Gabriel, 10 Sep 2026, on reaching exactly that state: "That was it."
 */
describe("ParseProgressList — the link onward", () => {
  const done = () =>
    progress({
      files: [{ name: "march.pdf", state: "read" }],
      read: 1,
      total: 1,
      merchants: 19,
      categorised: "done",
    });

  it("offers the review link once everything is sorted", async () => {
    answer(done());

    render(<ParseProgressList token="tok" />);

    const link = await screen.findByRole("link", {
      name: /check what we found/i,
    });
    expect(link.getAttribute("href")).toBe("/upload/tok/questions");
  });

  it("offers nothing while categorisation is still running", async () => {
    // A link offered early lands on a page with no findings to show, which is
    // a worse version of the silence it is meant to fix.
    answer(
      progress({
        files: [{ name: "march.pdf", state: "read" }],
        read: 1,
        total: 1,
        categorised: "running",
      }),
    );

    render(<ParseProgressList token="tok" />);

    await waitFor(() =>
      expect(screen.getByText(/sorting the payments/i)).toBeTruthy(),
    );
    expect(
      screen.queryByRole("link", { name: /check what we found/i }),
    ).toBeNull();
  });

  it("uses a plain anchor, never a client-side navigation", async () => {
    // ⛔ fbevents.js has no uninstall API, so a SOFT navigation would carry a
    // resident pixel onto a destination whose URL IS the credential — undoing
    // the leak PR #526 closed. A document navigation is what keeps the
    // suppression on /upload effective at both ends.
    answer(done());

    const { container } = render(<ParseProgressList token="tok" />);

    await screen.findByRole("link", { name: /check what we found/i });
    // Next's <Link> renders an anchor too, so the guard that actually holds is
    // the source-level one in test/no-soft-nav-into-internal-routes.test.ts;
    // this pins the rendered contract from the other side.
    expect(
      container.querySelector('a[href="/upload/tok/questions"]'),
    ).toBeTruthy();
  });

  describe("the CIS statements we already hold", () => {
    const cis = (over: Record<string, unknown> = {}) => ({
      files: [{ name: "cis-april.pdf" }, { name: "cis-may.pdf" }],
      receivedAt: "2026-09-10T09:00:00.000Z",
      ...over,
    });

    it("names them, so a subbie who just uploaded can see they landed", async () => {
      answer(progress({ cis: cis() }));

      render(<ParseProgressList token="tok" />);

      await waitFor(() =>
        expect(screen.getByText("cis-april.pdf")).toBeTruthy(),
      );
      expect(screen.getByText("cis-may.pdf")).toBeTruthy();
      expect(screen.getByText(/sent 10 september 2026/i)).toBeTruthy();
    });

    it("still says we have them when the names could not be listed", async () => {
      // The row proves the arrival; the listing merely failed. Silence here would
      // read as "we never got them".
      answer(progress({ cis: cis({ files: [] }) }));

      render(<ParseProgressList token="tok" />);

      await waitFor(() =>
        expect(screen.getByText(/we’ve got your cis statements/i)).toBeTruthy(),
      );
    });

    it("does not claim to be reading them when nothing else arrived", async () => {
      // CIS statements go through no parse pipeline, so the AI disclosure and the
      // per-file states below it would both be claims about work that is not
      // happening.
      answer(progress({ files: [], total: 0, cis: cis() }));

      render(<ParseProgressList token="tok" />);

      await waitFor(() =>
        expect(screen.getByText("cis-april.pdf")).toBeTruthy(),
      );
      expect(screen.queryByText(/our ai reads every statement/i)).toBeNull();
      expect(screen.queryByText(/reading your statements/i)).toBeNull();
    });

    it("renders nothing at all when neither half has anything", async () => {
      answer(progress({ files: [], total: 0, cis: null }));

      const { container } = render(<ParseProgressList token="tok" />);

      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      expect(container.firstChild).toBeNull();
    });

    it("never polls on a CIS arrival alone", async () => {
      // There is no CIS pipeline, so a second request could never learn anything
      // new. A case with CIS and no bank statements would otherwise poll forever.
      vi.useFakeTimers();
      answer(progress({ files: [], total: 0, cis: cis() }));

      render(<ParseProgressList token="tok" />);
      await vi.advanceTimersByTimeAsync(30_000);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      vi.useRealTimers();
    });
  });
});

describe("auto-advance", () => {
  it("announces the handover once categorisation is done", async () => {
    answer(progress({ categorised: "done", read: 1, total: 1 }));
    render(<ParseProgressList token="tok" />);

    await waitFor(() =>
      expect(screen.getByText(/taking you to your questions/i)).toBeDefined(),
    );
  });

  it("stops polling once it has advanced, so it cannot fire twice", async () => {
    vi.useFakeTimers();
    // The default file list still reads "waiting" (progress()'s default), so
    // `outstanding()` alone would keep wanting to poll even though categorising
    // is done. That is deliberate: it isolates the advanced-guard this test
    // pins, rather than the natural stop a fully-read batch already gets.
    answer(progress({ categorised: "done", read: 1, total: 1 }));

    render(<ParseProgressList token="tok" />);

    // Well past POLL_MS (4s) twice over, in 1s chunks each flushed through its
    // own `act`. The chunking matters, not just the total: the guard is set by
    // a React effect reacting to the first tick's state update, and that effect
    // only commits when its `act` call resolves — advancing the whole 10s in
    // one `act` would let the SECOND poll's `setTimeout` fire (at t=4000) before
    // that flush ever happens, since fake timers do not drive React's own
    // scheduler. A chunk shorter than POLL_MS guarantees at least one flush
    // lands before the next scheduled tick, exactly as a real 4s wait would.
    for (let elapsed = 0; elapsed < 10_000; elapsed += 1_000) {
      // Sequential and awaited on purpose: each chunk's flush must land before
      // the next chunk advances the clock further.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });
    }

    expect(screen.getByText(/taking you to your questions/i)).toBeDefined();
    // A live poll would have fired again at t=4000 and t=8000, adding calls and
    // re-triggering the navigation effect on each one.
    expect(fetchMock).toHaveBeenCalledTimes(1);

    vi.useRealTimers();
  });

  it("does not announce a handover while work is still running", async () => {
    answer(progress({ categorised: "pending" }));
    render(<ParseProgressList token="tok" />);

    // progress()'s default `read` is 0, so "N of M statements read" never
    // renders here; wait on the fetch instead, the way the sibling
    // "categorise line" tests above wait for a pending/unknown stage.
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(screen.queryByText(/taking you to your questions/i)).toBeNull();
  });

  /**
   * The opt-out the two document pages pass. Its sibling above ("announces the
   * handover once categorisation is done") is the control: same body, same
   * token, and the only difference is the prop — so a default that stopped
   * advancing would fail there rather than pass here vacuously.
   *
   * The link onward must SURVIVE the opt-out: the point is to offer the
   * questions page rather than throw the subbie at it.
   */
  it("performs no navigation when auto-advance is switched off", async () => {
    answer(progress({ categorised: "done", read: 1, total: 1 }));
    render(<ParseProgressList token="tok" autoAdvance={false} />);

    await waitFor(() =>
      expect(screen.getByText(/sorted into categories/i)).toBeDefined(),
    );
    // Settled first: the hand-off is a SECOND effect reacting to the state the
    // first render committed, so asserting its absence the instant the
    // categorise line appears would pass whether or not the prop was honoured.
    await new Promise((r) => setTimeout(r, 10));
    expect(screen.queryByText(/taking you to your questions/i)).toBeNull();
    expect(
      screen.getByRole("link", { name: /check what we found/i }),
    ).toBeDefined();
  });
});
