import { describe, expect, it, vi } from "vitest";
import { PIPELINE_SWEEP_PATH } from "@/config/auto-pipeline";
import { SWEEP_PATH, sweepStalledBatches } from "./sweep-tick";

const ok = () =>
  vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    text: async () => '{"ok":true,"candidates":0,"resumed":0}',
  });

describe("sweepStalledBatches", () => {
  it("posts the sweep route with the bearer", async () => {
    const fetchImpl = ok();

    await sweepStalledBatches(
      { BASE_URL: "https://staging.quibo.co.uk", PIPELINE_TOKEN: "secret" },
      fetchImpl as unknown as typeof fetch,
    );

    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(`https://staging.quibo.co.uk${PIPELINE_SWEEP_PATH}`);
    expect(init.method).toBe("POST");
    expect(init.headers.authorization).toBe("Bearer secret");
  });

  it("strips a trailing slash from BASE_URL", async () => {
    const fetchImpl = ok();

    await sweepStalledBatches(
      { BASE_URL: "https://quibo.co.uk/", PIPELINE_TOKEN: "secret" },
      fetchImpl as unknown as typeof fetch,
    );

    expect(fetchImpl.mock.calls[0][0]).toBe(
      `https://quibo.co.uk${PIPELINE_SWEEP_PATH}`,
    );
  });

  it.each([
    ["no token", { BASE_URL: "https://quibo.co.uk" }],
    ["no base url", { PIPELINE_TOKEN: "secret" }],
    ["an empty token", { BASE_URL: "https://quibo.co.uk", PIPELINE_TOKEN: "" }],
    ["neither", {}],
  ])("does not fetch at all with %s", async (_label, env) => {
    // Unset means OFF, never an unauthenticated POST and never a guessed relative URL.
    const fetchImpl = ok();

    await sweepStalledBatches(env, fetchImpl as unknown as typeof fetch);

    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("never throws when the sweep refuses", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      text: async () => '{"ok":false}',
    });

    await expect(
      sweepStalledBatches(
        { BASE_URL: "https://quibo.co.uk", PIPELINE_TOKEN: "wrong" },
        fetchImpl as unknown as typeof fetch,
      ),
    ).resolves.toBeUndefined();
  });

  it("never throws when the fetch itself rejects", async () => {
    // A scheduled invocation has no caller to report to; a rejection here is an
    // unattributable background crash.
    const fetchImpl = vi
      .fn()
      .mockRejectedValue(new Error("network unreachable"));

    await expect(
      sweepStalledBatches(
        { BASE_URL: "https://quibo.co.uk", PIPELINE_TOKEN: "secret" },
        fetchImpl as unknown as typeof fetch,
      ),
    ).resolves.toBeUndefined();
  });

  it("keeps its path literal in step with the app's constant", () => {
    // The Worker entry deliberately imports nothing from `@/`, so the path is written
    // twice. This is the guard that stops the two drifting — a drift would be a sweep
    // that quietly 404s forever.
    expect(SWEEP_PATH).toBe(PIPELINE_SWEEP_PATH);
  });
});
