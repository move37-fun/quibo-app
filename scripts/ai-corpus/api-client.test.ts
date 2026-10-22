import { expect, it, vi } from "vitest";
import { CorpusApiClient } from "./api-client.mjs";

const token = "t".repeat(48);

it("refuses production and absent credentials before a request", () => {
  expect(
    () =>
      new CorpusApiClient({
        baseUrl: "https://quibo.co.uk",
        target: "staging",
        token,
      }),
  ).toThrow();
  expect(
    () =>
      new CorpusApiClient({
        baseUrl: "https://staging.quibo.co.uk",
        target: "staging",
        token: "",
      }),
  ).toThrow();
});

it("posts only a scoped command to the pinned staging endpoint", async () => {
  const fetcher = vi.fn(
    async (_url: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ id: "case-a" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
  );
  const client = new CorpusApiClient({
    baseUrl: "https://staging.quibo.co.uk",
    target: "staging",
    token,
    fetcher,
  });
  expect(await client.createCase("Fixture", "2025/26")).toEqual({
    id: "case-a",
  });
  expect(fetcher.mock.calls[0]?.[0]).toBe(
    "https://staging.quibo.co.uk/api/internal/ai-corpus",
  );
  expect(fetcher.mock.calls[0]?.[1]?.headers).toMatchObject({
    authorization: `Bearer ${token}`,
  });
});
