// @vitest-environment jsdom

/**
 * Coverage the bank tests (StatementParseRunner.test.tsx) can't provide: the CIS side of
 * the shared runner, which never chains. The driving-loop behaviour itself (sequencing,
 * Stop, skip-what-reconciled, re-parse confirm) is already asserted there against the same
 * code path via StatementParseRunner, so it is not repeated here.
 *
 * NB: this repo has no `@testing-library/jest-dom` or `@testing-library/user-event` — see
 * StatementParseRunner.test.tsx for the same convention (fireEvent, plain assertions).
 */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ParseRunner } from "@/components/admin/ParseRunner";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("ParseRunner", () => {
  it("asks for no batch verdict when no chainEndpoint is given", async () => {
    // A CIS statement has no running balance, so there is nothing to chain — and a POST to
    // a route that does not exist would surface as a phantom failure.
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        calls.push(url);
        return {
          ok: true,
          json: async () => ({
            path: "p.pdf",
            outcome: "reconciled",
            reconCode: null,
            detail: null,
            stored: true,
          }),
        } as unknown as Response;
      }),
    );

    render(
      <ParseRunner
        endpoint="/api/admin/cis-documents/doc-1/parse"
        files={[
          {
            path: "p.pdf",
            name: "march.pdf",
            status: "unparsed",
            reconCode: null,
            detail: null,
          },
        ]}
        readFailed={false}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /parse 1 file/i }));

    await waitFor(() =>
      expect(calls).toEqual(["/api/admin/cis-documents/doc-1/parse"]),
    );
    expect(calls.some((u) => u.endsWith("/chain"))).toBe(false);
  });

  it("offers no parse control at all when the parse state could not be read", () => {
    render(
      <ParseRunner
        endpoint="/api/admin/cis-documents/doc-1/parse"
        files={[]}
        readFailed
      />,
    );
    expect(screen.getByRole("alert")).toBeDefined();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

it.each([
  ["source_verification_pending", "Checking statement against source"],
  ["running_balances_verified", "Running balances verified"],
  [
    "source_verification_failed",
    "Source check could not validate this statement",
  ],
] as const)(
  "shows %s without offering routine reparse or approval",
  (status, label) => {
    render(
      <ParseRunner
        endpoint="/api/admin/bank-statements/batch/parse"
        readFailed={false}
        files={[
          {
            path: "synthetic.pdf",
            name: "Synthetic.pdf",
            status,
            reconCode: null,
            detail: null,
          },
        ]}
      />,
    );
    expect(screen.getByText(label)).toBeDefined();
    expect(
      screen.queryByRole("button", { name: /parse 1|approve|send again/i }),
    ).toBeNull();
  },
);

it("resumes automatic source checks without invoking the parse endpoint", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue({ ok: true, json: async () => ({ kind: "queued" }) });
  vi.stubGlobal("fetch", fetch);
  render(
    <ParseRunner
      endpoint="/parse"
      sourceResumeEndpoint="/resume-source"
      readFailed={false}
      files={[
        {
          path: "synthetic.pdf",
          name: "Synthetic.pdf",
          status: "source_verification_pending",
          reconCode: null,
          detail: null,
        },
      ]}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Resume automatic checks" }),
  );
  await waitFor(() =>
    expect(fetch).toHaveBeenCalledWith("/resume-source", { method: "POST" }),
  );
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(refresh).toHaveBeenCalled();
});
