// @vitest-environment jsdom

/**
 * What matters here is the DRIVING LOOP, not the markup: which files it sends, in what
 * order, strictly one at a time (never fanned out), that Stop halts it after the file in
 * flight, and that a re-send of an already-reconciled file only ever happens behind the
 * confirm dialog. A loop that fans out would 524 against Cloudflare's origin timeout, and
 * a loop that re-sends a reconciled file would disclose a customer's statement to a third
 * party for no gain. All of these are silent failures in a screenshot, so they are each
 * asserted here — including sequencing itself, via a deferred-promise fetch mock that lets
 * a test observe "only one request in flight" as a first-class assertion, not just infer
 * it from final call order (which a `Promise.all` would also satisfy).
 */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StatementParseRunner } from "@/components/admin/StatementParseRunner";
import type { BankParseFile } from "@/lib/admin/bank-parse-view";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

function file(over: Partial<BankParseFile>): BankParseFile {
  return {
    path: "l1/a.pdf",
    name: "A.pdf",
    status: "unparsed",
    reconCode: null,
    detail: null,
    ...over,
  };
}

/** Indices posted to the parse route, in call order. */
function parsedIndices(fetchMock: ReturnType<typeof vi.fn>): number[] {
  return fetchMock.mock.calls
    .filter(([url]) => String(url).endsWith("/parse"))
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)).index);
}

/**
 * Anchored to the batch action specifically. An unanchored /parse/i also matches
 * "Send again" (the per-file re-parse action for an already-reconciled file), so a batch
 * that includes even one reconciled file makes an unanchored query ambiguous.
 */
function parseButton() {
  return screen.getByRole("button", { name: /^Parse \d+ file/ });
}
function queryParseButton() {
  return screen.queryByRole("button", { name: /^Parse \d+ file/ });
}

/** A promise this test can resolve on its own schedule, to pin down await ordering. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const reconciledResponse = () =>
  new Response(
    JSON.stringify({
      path: "l1/a.pdf",
      outcome: "reconciled",
      reconCode: null,
      detail: null,
      stored: true,
    }),
  );

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn(async (url: string) =>
    String(url).endsWith("/chain")
      ? new Response(JSON.stringify({ batch: "reconciled", unparsedFiles: [] }))
      : reconciledResponse(),
  );
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("StatementParseRunner", () => {
  it("awaits each file before requesting the next, never fanning out", async () => {
    // Each /parse call gets its OWN gate, so the test can tell "one request in flight"
    // apart from "two requests issued, one still pending" — a Promise.all issues both
    // fetch calls synchronously (each parseOne runs up to its own first await before the
    // next one starts), so `gates.length` would jump straight to 2 with neither resolved.
    const gates: ReturnType<typeof deferred<Response>>[] = [];
    fetchMock.mockImplementation((url: string) => {
      if (String(url).endsWith("/chain")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ batch: "reconciled", unparsedFiles: [] }),
          ),
        );
      }
      const gate = deferred<Response>();
      gates.push(gate);
      return gate.promise;
    });

    render(
      <StatementParseRunner
        batchId="b1"
        readFailed={false}
        files={[file({ name: "Jan" }), file({ name: "Feb" })]}
      />,
    );

    fireEvent.click(parseButton());

    // Only file 0's request has been issued — file 1 must not exist yet.
    await waitFor(() => expect(gates).toHaveLength(1));
    expect(parsedIndices(fetchMock)).toEqual([0]);

    // Resolving file 0 is what's allowed to start file 1 — not before.
    gates[0].resolve(reconciledResponse());
    await waitFor(() => expect(gates).toHaveLength(2));
    expect(parsedIndices(fetchMock)).toEqual([0, 1]);

    gates[1].resolve(reconciledResponse());
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([u]) => String(u).endsWith("/chain")),
      ).toBe(true),
    );
  });

  it("drives only the outstanding files, in index order", async () => {
    render(
      <StatementParseRunner
        batchId="b1"
        readFailed={false}
        files={[
          file({ name: "Jan", status: "reconciled" }),
          file({
            name: "Feb",
            status: "failed",
            reconCode: "transport_failed",
          }),
          file({ name: "Mar", status: "unparsed" }),
        ]}
      />,
    );

    fireEvent.click(parseButton());

    // Anchor on the run's completion (chain is always the last call) BEFORE reading the
    // indices: `waitFor` resolves the instant its callback stops throwing, so asserting
    // the accumulating array directly cannot prove exclusion — a component that sends the
    // excluded file LAST would still satisfy an early snapshot of the same expectation.
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map(([u]) => String(u));
      expect(urls.some((u) => u.endsWith("/chain"))).toBe(true);
    });

    // Index 0 already reconciled — never re-sent. 1 (failed) and 2 (unparsed) are.
    expect(parsedIndices(fetchMock)).toEqual([1, 2]);
  });

  it("never sends a path-less file", async () => {
    render(
      <StatementParseRunner
        batchId="b1"
        readFailed={false}
        files={[file({ path: null, status: "no_file" }), file({ name: "Feb" })]}
      />,
    );

    fireEvent.click(parseButton());

    await waitFor(() => {
      const urls = fetchMock.mock.calls.map(([u]) => String(u));
      expect(urls.some((u) => u.endsWith("/chain"))).toBe(true);
    });

    expect(parsedIndices(fetchMock)).toEqual([1]);
  });

  it("calls chain once, after the last file", async () => {
    render(
      <StatementParseRunner
        batchId="b1"
        readFailed={false}
        files={[file({ name: "Jan" }), file({ name: "Feb" })]}
      />,
    );

    fireEvent.click(parseButton());

    await waitFor(() => {
      const urls = fetchMock.mock.calls.map(([u]) => String(u));
      expect(urls.filter((u) => u.endsWith("/chain"))).toHaveLength(1);
      expect(urls[urls.length - 1]).toContain("/chain");
    });
  });

  it("keeps going after one file fails", async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/chain")) {
        return new Response(
          JSON.stringify({ batch: "partial", unparsedFiles: [] }),
        );
      }
      const { index } = JSON.parse(String(init?.body));
      return index === 0
        ? new Response(JSON.stringify({ error: "read_failed" }), {
            status: 503,
          })
        : reconciledResponse();
    });

    render(
      <StatementParseRunner
        batchId="b1"
        readFailed={false}
        files={[file({ name: "Jan" }), file({ name: "Feb" })]}
      />,
    );

    fireEvent.click(parseButton());

    // One unreadable statement must not abandon the rest of the tax year.
    await waitFor(() => expect(parsedIndices(fetchMock)).toEqual([0, 1]));
  });

  it("stops after the file in flight, never starting the next", async () => {
    const gates: ReturnType<typeof deferred<Response>>[] = [];
    fetchMock.mockImplementation((url: string) => {
      if (String(url).endsWith("/chain")) {
        return Promise.resolve(
          new Response(JSON.stringify({ batch: "partial", unparsedFiles: [] })),
        );
      }
      const gate = deferred<Response>();
      gates.push(gate);
      return gate.promise;
    });

    render(
      <StatementParseRunner
        batchId="b1"
        readFailed={false}
        files={[file({ name: "Jan" }), file({ name: "Feb" })]}
      />,
    );

    fireEvent.click(parseButton());
    await waitFor(() => expect(gates).toHaveLength(1));

    // Stop while file 0 is still in flight — the request already sent cannot be
    // unsent, but nothing after it should start.
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));

    gates[0].resolve(reconciledResponse());

    // The run only finishes (button label reverts from "Parsing…") once the loop has
    // observed the stop flag and returned — wait for that before asserting the
    // negative, so the assertion isn't just "too early to tell".
    await waitFor(() => expect(queryParseButton()).not.toBeNull());

    expect(parsedIndices(fetchMock)).toEqual([0]);
    expect(
      fetchMock.mock.calls.some(([u]) => String(u).endsWith("/chain")),
    ).toBe(false);
  });

  it("offers Send again for an already-reconciled file", () => {
    render(
      <StatementParseRunner
        batchId="b1"
        readFailed={false}
        files={[file({ status: "reconciled" })]}
      />,
    );

    expect(screen.getByRole("button", { name: "Send again" })).toBeDefined();
  });

  it("sends nothing when the re-parse confirm is declined", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);

    render(
      <StatementParseRunner
        batchId="b1"
        readFailed={false}
        files={[file({ status: "reconciled" })]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Send again" }));

    // Let any stray microtask run, then assert the declined confirm sent nothing.
    await Promise.resolve();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends force:true only once the re-parse confirm is accepted", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);

    render(
      <StatementParseRunner
        batchId="b1"
        readFailed={false}
        files={[file({ status: "reconciled" })]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Send again" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [, init] = fetchMock.mock.calls[0];
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({
      index: 0,
      force: true,
    });
  });

  it("reports a parse that could not be recorded", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      String(url).endsWith("/chain")
        ? new Response(JSON.stringify({ batch: "partial", unparsedFiles: [] }))
        : new Response(
            JSON.stringify({
              path: "l1/a.pdf",
              outcome: "reconciled",
              reconCode: null,
              detail: null,
              stored: false,
            }),
          ),
    );

    render(
      <StatementParseRunner
        batchId="b1"
        readFailed={false}
        files={[file({})]}
      />,
    );

    fireEvent.click(parseButton());

    await waitFor(() =>
      expect(screen.getByText(/not recorded/i)).toBeDefined(),
    );
  });

  it("shows the code-mapped message for a read failure, never the server's prose", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      String(url).endsWith("/chain")
        ? new Response(JSON.stringify({ batch: "failed", unparsedFiles: [] }))
        : new Response(JSON.stringify({ error: "read_failed" }), {
            status: 503,
          }),
    );

    render(
      <StatementParseRunner
        batchId="b1"
        readFailed={false}
        files={[file({})]}
      />,
    );

    fireEvent.click(parseButton());

    await waitFor(() =>
      // Wording broadened (fix wave, 2026-09-03) so it is true of either of the CIS
      // route's two read_failed sources too, not just this route's one — see
      // ParseRunner's messageFor.
      expect(
        screen.getByText("Can't check this file's parse state — retry"),
      ).toBeDefined(),
    );
  });

  it("shows the disabled-environment message for a bare 404", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      String(url).endsWith("/chain")
        ? new Response(JSON.stringify({ batch: "failed", unparsedFiles: [] }))
        : // The real route returns a plain-text 404 body (not JSON) when
          // AI_PARSE_ENABLED is off — res.json() rejects on it, so the component must
          // fall back to the status code alone.
          new Response("Not found", { status: 404 }),
    );

    render(
      <StatementParseRunner
        batchId="b1"
        readFailed={false}
        files={[file({})]}
      />,
    );

    fireEvent.click(parseButton());

    await waitFor(() =>
      expect(
        screen.getByText("Parsing is off in this environment"),
      ).toBeDefined(),
    );
  });

  it("offers no Parse button when the stored state could not be read", () => {
    render(<StatementParseRunner batchId="b1" readFailed={true} files={[]} />);

    expect(queryParseButton()).toBeNull();
    expect(screen.getByText(/couldn't load parse state/i)).toBeDefined();
  });

  it("offers no Parse button when nothing is outstanding", () => {
    render(
      <StatementParseRunner
        batchId="b1"
        readFailed={false}
        files={[file({ status: "reconciled" })]}
      />,
    );

    expect(queryParseButton()).toBeNull();
  });
});
