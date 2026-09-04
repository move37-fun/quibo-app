import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * scheduleBackground is the app's whole background-execution surface, so its tests
 * are about the two states the platform can be in: a Cloudflare (or `next dev`)
 * context, and no context at all.
 *
 * `getCloudflareContext` is mocked with a mutable hoisted implementation rather than a
 * fixed return, because the no-context case is expressed by THROWING — which is what
 * the real function does outside a Cloudflare or dev context, Vitest included.
 */
const h = vi.hoisted(() => ({
  getCloudflareContext: vi.fn(),
}));

vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: () => h.getCloudflareContext(),
}));

import { scheduleBackground } from "./pipeline-scheduler";

beforeEach(() => {
  h.getCloudflareContext.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("scheduleBackground", () => {
  it("hands the work to ctx.waitUntil and reports true", async () => {
    const waitUntil = vi.fn();
    h.getCloudflareContext.mockReturnValue({ ctx: { waitUntil } });

    const work = vi.fn(async () => {});
    expect(scheduleBackground(work)).toBe(true);

    // The promise is handed over, not awaited: waitUntil received a thenable and the
    // caller was never blocked on it. This is the property the whole trampoline
    // rests on — see the route's ordering test.
    expect(waitUntil).toHaveBeenCalledTimes(1);
    const handed = waitUntil.mock.calls[0][0];
    expect(typeof handed.then).toBe("function");
    await handed;
    expect(work).toHaveBeenCalledTimes(1);
  });

  it("returns false without throwing when there is no Cloudflare context", () => {
    // The real getCloudflareContext throws outside Cloudflare/dev — in Vitest, for
    // instance. A missing context turns background work OFF (the unset
    // OPS_ALERT_NUMBER precedent), it does not turn a 202 into a 500.
    h.getCloudflareContext.mockImplementation(() => {
      throw new Error("no cloudflare context");
    });

    const work = vi.fn(async () => {});
    expect(() => scheduleBackground(work)).not.toThrow();
    expect(scheduleBackground(work)).toBe(false);
    expect(work).not.toHaveBeenCalled();
  });

  it("returns false when the context carries no usable ctx", () => {
    // Belt-and-braces: `ctx` is typed as always present, but a stubbed or partial
    // context (a dev shim, a future adapter change) would otherwise throw a
    // TypeError out of a route that has already decided to answer 202.
    h.getCloudflareContext.mockReturnValue({});

    expect(scheduleBackground(async () => {})).toBe(false);
  });

  it("does not let a rejecting job reject the caller", async () => {
    // The work runs after the response has been sent, so there is no request left to
    // fail. A rejection must reach waitUntil, never the synchronous caller.
    const waitUntil = vi.fn();
    h.getCloudflareContext.mockReturnValue({ ctx: { waitUntil } });

    expect(
      scheduleBackground(async () => {
        throw new Error("boom");
      }),
    ).toBe(true);

    await expect(waitUntil.mock.calls[0][0]).rejects.toThrow("boom");
  });
});
