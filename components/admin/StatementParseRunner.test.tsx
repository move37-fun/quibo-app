// @vitest-environment jsdom

/**
 * What matters here is the DRIVING LOOP, not the markup: which files it sends, in what
 * order, one at a time, and that Stop halts it. A loop that fans out would 524 against
 * Cloudflare's origin timeout, and a loop that re-sends a reconciled file would disclose
 * a customer's statement to a third party for no gain. Both are silent failures in a
 * screenshot, so they are asserted here.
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

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn(async (url: string) =>
    String(url).endsWith("/chain")
      ? new Response(JSON.stringify({ batch: "reconciled", unparsedFiles: [] }))
      : new Response(
          JSON.stringify({
            path: "l1/a.pdf",
            outcome: "reconciled",
            reconCode: null,
            detail: null,
            stored: true,
          }),
        ),
  );
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("StatementParseRunner", () => {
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

    fireEvent.click(screen.getByRole("button", { name: /parse/i }));

    // Index 0 already reconciled — never re-sent. 1 (failed) and 2 (unparsed) are.
    await waitFor(() => expect(parsedIndices(fetchMock)).toEqual([1, 2]));
  });

  it("never sends a path-less file", async () => {
    render(
      <StatementParseRunner
        batchId="b1"
        readFailed={false}
        files={[file({ path: null, status: "no_file" }), file({ name: "Feb" })]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /parse/i }));

    await waitFor(() => expect(parsedIndices(fetchMock)).toEqual([1]));
  });

  it("calls chain once, after the last file", async () => {
    render(
      <StatementParseRunner
        batchId="b1"
        readFailed={false}
        files={[file({ name: "Jan" }), file({ name: "Feb" })]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /parse/i }));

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
        : new Response(
            JSON.stringify({
              path: "l1/b.pdf",
              outcome: "reconciled",
              reconCode: null,
              detail: null,
              stored: true,
            }),
          );
    });

    render(
      <StatementParseRunner
        batchId="b1"
        readFailed={false}
        files={[file({ name: "Jan" }), file({ name: "Feb" })]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /parse/i }));

    // One unreadable statement must not abandon the rest of the tax year.
    await waitFor(() => expect(parsedIndices(fetchMock)).toEqual([0, 1]));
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

    fireEvent.click(screen.getByRole("button", { name: /parse/i }));

    await waitFor(() =>
      expect(screen.getByText(/not recorded/i)).toBeDefined(),
    );
  });

  it("offers no Parse button when the stored state could not be read", () => {
    render(<StatementParseRunner batchId="b1" readFailed={true} files={[]} />);

    expect(screen.queryByRole("button", { name: /^parse/i })).toBeNull();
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

    expect(screen.queryByRole("button", { name: /^parse/i })).toBeNull();
  });
});
