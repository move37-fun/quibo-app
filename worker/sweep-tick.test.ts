import { describe, expect, it, vi } from "vitest";
import { PIPELINE_SWEEP_PATH } from "@/config/auto-pipeline";
import {
  PREPARED_RETURN_CLEANUP_PATH,
  SWEEP_PATH,
  sweepExpiredPreparedReturns,
  sweepStalledBatches,
} from "./sweep-tick";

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

  it("logs a 401 through console.error and still does not throw", async () => {
    // This cron replaces a scheduled GitHub Action whose only observability was going
    // red in the Actions tab on a token drift. A 401 has to be at least as loud.
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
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

    expect(consoleErrorSpy).toHaveBeenCalled();
    consoleErrorSpy.mockRestore();
  });

  it("does not log a 404 through console.error", async () => {
    // A 404 means AUTO_PIPELINE_ENABLED is unset in the target environment — a
    // legitimate, deliberate "off", not a fault.
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      text: async () => "Not Found",
    });

    await sweepStalledBatches(
      { BASE_URL: "https://quibo.co.uk", PIPELINE_TOKEN: "secret" },
      fetchImpl as unknown as typeof fetch,
    );

    expect(consoleErrorSpy).not.toHaveBeenCalled();
    consoleErrorSpy.mockRestore();
  });

  it("does not log a 200 through console.error", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const fetchImpl = ok();

    await sweepStalledBatches(
      { BASE_URL: "https://quibo.co.uk", PIPELINE_TOKEN: "secret" },
      fetchImpl as unknown as typeof fetch,
    );

    expect(consoleErrorSpy).not.toHaveBeenCalled();
    consoleErrorSpy.mockRestore();
  });
});

describe("sweepExpiredPreparedReturns", () => {
  const env = {
    BASE_URL: "https://staging.quibo.co.uk",
    PIPELINE_TOKEN: "secret",
  };

  it("runs the private-PDF cleanup once an hour with the internal bearer", async () => {
    const fetchImpl = ok();
    await sweepExpiredPreparedReturns(
      env,
      Date.UTC(2026, 9, 2, 12, 5),
      fetchImpl as unknown as typeof fetch,
    );
    expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(
      `${env.BASE_URL}${PREPARED_RETURN_CLEANUP_PATH}`,
      {
        method: "POST",
        headers: { authorization: "Bearer secret" },
      },
    );
  });

  it("does not run on the other minute or without credentials", async () => {
    const fetchImpl = ok();
    await sweepExpiredPreparedReturns(
      env,
      Date.UTC(2026, 9, 2, 12, 6),
      fetchImpl as unknown as typeof fetch,
    );
    await sweepExpiredPreparedReturns(
      { BASE_URL: env.BASE_URL },
      Date.UTC(2026, 9, 2, 12, 5),
      fetchImpl as unknown as typeof fetch,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
