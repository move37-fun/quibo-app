import { describe, expect, it } from "vitest";
import { normalizeAiUsage, quoteAiUsage } from "./pricing";

const profile = {
  serviceTier: "standard",
  inferenceGeo: "global",
  speed: "standard",
  hasServerToolCharges: false,
};
const raw = {
  input_tokens: 1000,
  output_tokens: 100,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 0,
  cache_creation: {
    ephemeral_5m_input_tokens: 0,
    ephemeral_1h_input_tokens: 0,
  },
};
describe("AI usage pricing", () => {
  it("prices input and inclusive output without charging thinking twice", () => {
    expect(
      quoteAiUsage("claude-opus-5", normalizeAiUsage(raw), profile),
    ).toMatchObject({ status: "priced", costNanoUsd: "7500000" });
  });
  it("prices TTL-specific writes and reads without charging cache creation twice", () => {
    const usage = normalizeAiUsage({
      ...raw,
      cache_read_input_tokens: 2000,
      cache_creation_input_tokens: 700,
      cache_creation: {
        ephemeral_5m_input_tokens: 400,
        ephemeral_1h_input_tokens: 300,
      },
    });
    expect(quoteAiUsage("claude-opus-5", usage, profile)).toMatchObject({
      status: "priced",
      costNanoUsd: "14000000",
    });
  });
  it.each([
    {},
    { ...raw, output_tokens: -1 },
    { ...raw, input_tokens: Number.MAX_SAFE_INTEGER + 1 },
    { ...raw, cache_creation_input_tokens: 1 },
    { ...raw, cache_read_input_tokens: null },
  ])("keeps incomplete or invalid usage unknown: %j", (value) => {
    expect(normalizeAiUsage(value)).toBeNull();
  });
  it("accepts zero cache creation without a TTL split", () => {
    expect(normalizeAiUsage({ ...raw, cache_creation: null })).toMatchObject({
      cacheWrite5mTokens: 0,
      cacheWrite1hTokens: 0,
    });
  });
  it("does not guess a price for a model or billing modifier", () => {
    const usage = normalizeAiUsage(raw);
    expect(quoteAiUsage("unknown", usage, profile).status).toBe("unavailable");
    for (const change of [
      { serviceTier: "priority" },
      { inferenceGeo: "us" },
      { speed: "fast" },
      { hasServerToolCharges: true },
    ])
      expect(
        quoteAiUsage("claude-opus-5", usage, { ...profile, ...change }).status,
      ).toBe("unavailable");
    expect(quoteAiUsage("claude-opus-5", null, profile)).toEqual({
      status: "unavailable",
      reason: "usage_unknown",
    });
  });
  it("returns an independent rate snapshot", () => {
    const first = quoteAiUsage("claude-opus-5", normalizeAiUsage(raw), profile);
    if (first.status !== "priced") throw new Error("Expected priced quote");
    first.rates.inputNanoUsd = "1";
    expect(
      quoteAiUsage("claude-opus-5", normalizeAiUsage(raw), profile),
    ).toMatchObject({
      costNanoUsd: "7500000",
      rates: { inputNanoUsd: "5000" },
    });
  });
});
