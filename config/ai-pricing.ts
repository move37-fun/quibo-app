import type { AiRateSnapshot } from "@/lib/ai-costs/types";

/** Published standard/global rates, in nanodollars per token. Never edit an existing version. */
export const AI_PRICE_VERSIONS: readonly AiRateSnapshot[] = [
  {
    version: "claude-opus-5-standard-global-2026-10-20",
    model: "claude-opus-5",
    currency: "USD",
    sourceUrl: "https://platform.claude.com/docs/en/about-claude/pricing",
    verifiedAt: "2026-10-20",
    inputNanoUsd: "5000",
    outputNanoUsd: "25000",
    cacheReadNanoUsd: "500",
    cacheWrite5mNanoUsd: "6250",
    cacheWrite1hNanoUsd: "10000",
  },
];
