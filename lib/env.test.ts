/**
 * readEnv — the length > 0 contract.
 *
 * These tests exist because of a specific, already-experienced failure: `wrangler
 * secret put` with no TTY reads stdin and uploads an EMPTY STRING while still printing
 * "✨ Success! Uploaded secret". The name then lists, the binding shows in `wrangler
 * versions view`, and the ONLY thing that notices is this function's length check —
 * which converts "" to undefined so callers take their unconfigured branch.
 *
 * That conversion is load-bearing in both directions and neither direction was pinned:
 *
 *   · If it stopped treating "" as absent, an empty secret would flow onward as a real
 *     value — the parse route would send a request with an empty Authorization header
 *     instead of answering 503 not_configured, and the failure would surface as a
 *     confusing auth error against a customer's file rather than a clean refusal.
 *   · Because it DOES treat "" as absent, an empty secret is indistinguishable from an
 *     unset one at every call site. That is the fail-safe direction, and it is exactly
 *     why proving a deployed key non-empty needs a behavioural probe
 *     (scripts/probe-anthropic-key.mjs) rather than a look at `wrangler secret list`.
 *
 * ANTHROPIC_API_KEY is used as the subject throughout because it is the key that
 * prompted this: it gates the one route that transmits customer documents.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Drives getCloudflareContext per test: `env` is what the Worker bindings hold, and
 * `throws` reproduces calling readEnv outside a Cloudflare/dev context (plain Node —
 * tests, scripts), where the real function throws.
 */
const state = vi.hoisted(() => ({
  env: {} as Record<string, unknown>,
  throws: false,
}));

vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: () => {
    if (state.throws) throw new Error("not in a Cloudflare context");
    return { env: state.env };
  },
}));

import { readEnv } from "@/lib/env";

const KEY = "ANTHROPIC_API_KEY";

/** Restored after each test so one case can't leak a value into the next. */
const originalProcessValue = process.env[KEY];

beforeEach(() => {
  state.env = {};
  state.throws = false;
  delete process.env[KEY];
});

afterEach(() => {
  if (originalProcessValue === undefined) delete process.env[KEY];
  else process.env[KEY] = originalProcessValue;
});

describe("readEnv", () => {
  it("returns a non-empty Cloudflare binding", () => {
    state.env = { [KEY]: "sk-ant-real" };

    expect(readEnv(KEY)).toBe("sk-ant-real");
  });

  it("treats an EMPTY Cloudflare binding as absent and falls through to process.env", () => {
    // The non-interactive `wrangler secret put` signature: the binding exists and is "".
    state.env = { [KEY]: "" };
    process.env[KEY] = "sk-ant-from-process";

    expect(readEnv(KEY)).toBe("sk-ant-from-process");
  });

  it("returns undefined when the binding is empty and process.env has nothing", () => {
    // THE LOAD-BEARING CASE. This is a production Worker carrying an empty secret, and
    // undefined is what makes the parse route answer 503 not_configured instead of
    // transmitting a document with no credential.
    state.env = { [KEY]: "" };

    expect(readEnv(KEY)).toBeUndefined();
  });

  it("treats an empty process.env value as absent too", () => {
    process.env[KEY] = "";

    expect(readEnv(KEY)).toBeUndefined();
  });

  it("falls back to process.env outside a Cloudflare context", () => {
    // Plain Node: getCloudflareContext throws and must not propagate.
    state.throws = true;
    process.env[KEY] = "sk-ant-node";

    expect(readEnv(KEY)).toBe("sk-ant-node");
  });

  it("returns undefined when neither source has the key", () => {
    expect(readEnv(KEY)).toBeUndefined();
  });

  it("ignores a non-string binding rather than returning it", () => {
    // Bindings are typed as strings, but a misconfigured var (or a KV/queue binding
    // sharing a name) would otherwise be handed to callers expecting a string.
    state.env = { [KEY]: { not: "a string" } };

    expect(readEnv(KEY)).toBeUndefined();
  });
});
