// @vitest-environment jsdom
import "@/test/dom-stubs";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { LeadAiCosts } from "@/lib/ai-costs/types";
import { AiProcessingCostCard } from "./AiProcessingCostCard";

const lead = "10000000-0000-4000-8000-000000000001";
const row = {
  id: lead,
  startedAt: "2026-10-20T12:00:00Z",
  stage: "bank_parse" as const,
  model: "claude-opus-5",
  state: "completed" as const,
  stopReason: "end_turn",
  usage: {
    inputTokens: 1000,
    outputTokens: 100,
    cacheReadTokens: 0,
    cacheWrite5mTokens: 0,
    cacheWrite1hTokens: 0,
  },
  costNanoUsd: "7500000",
  providerRequestId: "req_1",
  testRunId: null,
};
const data: Extract<LeadAiCosts, { status: "available" }> = {
  status: "available",
  summary: {
    totalNanoUsd: "50000000",
    parsingNanoUsd: "50000000",
    categorizationNanoUsd: "0",
    requestCount: 26,
    pricedRequestCount: 26,
    excludedRequestCount: 0,
    lastRequestedAt: row.startedAt,
  },
  requests: [row],
  nextCursor: { startedAt: row.startedAt, id: row.id },
};
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it("shows the recorded aggregate and a safe workspace dashboard link", () => {
  render(<AiProcessingCostCard leadId={lead} initialData={data} />);
  expect(screen.getAllByText("US$0.05").length).toBeGreaterThan(0);
  const link = screen.getByRole("link", {
    name: /Open Anthropic cost dashboard/,
  });
  expect(link.getAttribute("href")).toBe("https://platform.claude.com/cost");
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.getAttribute("rel")).toBe("noopener noreferrer");
});
it("formats recorded request times in London on both server and browser", () => {
  render(<AiProcessingCostCard leadId={lead} initialData={data} />);
  expect(screen.getByText("20 Oct 2026, 13:00")).toBeTruthy();
});
it.each([
  [{ status: "unavailable" }, "AI cost information unavailable"],
  [
    {
      ...data,
      summary: { ...data.summary, requestCount: 0, pricedRequestCount: 0 },
      requests: [],
      nextCursor: null,
    },
    "No AI costs recorded",
  ],
  [
    {
      ...data,
      summary: {
        ...data.summary,
        totalNanoUsd: "0",
        pricedRequestCount: 0,
        excludedRequestCount: 26,
      },
      requests: [],
    },
    "Unknown",
  ],
] as const)("distinguishes missing evidence states", (initialData, text) => {
  render(
    <AiProcessingCostCard
      leadId={lead}
      initialData={initialData as LeadAiCosts}
    />,
  );
  expect(screen.getByText(text)).toBeTruthy();
  expect(
    screen.getByText(/Processing before cost tracking began is excluded/),
  ).toBeTruthy();
});
it("loads another page without replacing the aggregate with the visible row sum", async () => {
  const nextRow = {
    ...row,
    id: "20000000-0000-4000-8000-000000000002",
    providerRequestId: "req_2",
    testRunId: "30000000-0000-4000-8000-000000000001",
  };
  const fetch = vi.fn(
    async (_url: RequestInfo | URL) =>
      new Response(
        JSON.stringify({ ...data, requests: [nextRow], nextCursor: null }),
      ),
  );
  vi.stubGlobal("fetch", fetch);
  render(<AiProcessingCostCard leadId={lead} initialData={data} />);
  fireEvent.click(screen.getByRole("button", { name: /Request details/ }));
  expect(await screen.findByText("req_1")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Load more" }));
  expect(await screen.findByText("req_2")).toBeTruthy();
  expect(screen.getAllByText("US$0.05").length).toBeGreaterThan(0);
  expect(screen.getByText("Test run")).toBeTruthy();
  expect(String(fetch.mock.calls[0][0])).toContain("beforeId=");
});
it("retains loaded requests and offers retry on a paging failure", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("unavailable", { status: 503 })),
  );
  render(<AiProcessingCostCard leadId={lead} initialData={data} />);
  fireEvent.click(screen.getByRole("button", { name: /Request details/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Load more" }));
  expect(await screen.findByRole("button", { name: "Retry" })).toBeTruthy();
  expect(screen.getByText("req_1")).toBeTruthy();
});
it("ignores a delayed response after switching to a different lead", async () => {
  let release: (response: Response) => void = () => {};
  vi.stubGlobal(
    "fetch",
    vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        }),
    ),
  );
  const view = render(
    <AiProcessingCostCard leadId={lead} initialData={data} />,
  );
  fireEvent.click(screen.getByRole("button", { name: /Request details/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Load more" }));
  view.rerender(
    <AiProcessingCostCard
      leadId="20000000-0000-4000-8000-000000000002"
      initialData={{
        ...data,
        requests: [{ ...row, providerRequestId: "req_other" }],
        nextCursor: null,
      }}
    />,
  );
  release(
    new Response(
      JSON.stringify({
        ...data,
        requests: [{ ...row, providerRequestId: "req_stale" }],
        nextCursor: null,
      }),
    ),
  );
  await waitFor(() => expect(screen.queryByText("req_stale")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: /Request details/ }));
  expect(await screen.findByText("req_other")).toBeTruthy();
});

it("shows a genuine zero only for priced usage and flags mixed coverage", async () => {
  const view = render(
    <AiProcessingCostCard
      leadId={lead}
      initialData={{
        ...data,
        summary: {
          ...data.summary,
          totalNanoUsd: "0",
          parsingNanoUsd: "0",
          requestCount: 1,
          pricedRequestCount: 1,
        },
        nextCursor: null,
      }}
    />,
  );
  expect(screen.getAllByText("US$0.00").length).toBeGreaterThan(0);
  view.rerender(
    <AiProcessingCostCard
      leadId={lead}
      initialData={{
        ...data,
        summary: { ...data.summary, excludedRequestCount: 1 },
        requests: [{ ...row, costNanoUsd: null, usage: null }],
        nextCursor: null,
      }}
    />,
  );
  expect(await screen.findByText("Partial")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Request details/ }));
  expect((await screen.findAllByText("Unknown")).length).toBeGreaterThan(0);
});
