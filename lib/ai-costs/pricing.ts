import { AI_PRICE_VERSIONS } from "@/config/ai-pricing";
import type { AiPriceQuote, AiPricingProfile, AiUsage } from "./types";

function counter(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** API counters are authoritative; an absent TTL split is only harmless when total writes is zero. */
export function normalizeAiUsage(raw: unknown): AiUsage | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const ttl = r.cache_creation as Record<string, unknown> | null | undefined;
  const five =
    ttl?.ephemeral_5m_input_tokens ??
    (r.cache_creation_input_tokens === 0 ? 0 : null);
  const hour =
    ttl?.ephemeral_1h_input_tokens ??
    (r.cache_creation_input_tokens === 0 ? 0 : null);
  if (
    !counter(r.input_tokens) ||
    !counter(r.output_tokens) ||
    !counter(r.cache_read_input_tokens) ||
    !counter(r.cache_creation_input_tokens) ||
    !counter(five) ||
    !counter(hour) ||
    five + hour !== r.cache_creation_input_tokens
  )
    return null;
  return {
    inputTokens: r.input_tokens,
    outputTokens: r.output_tokens,
    cacheReadTokens: r.cache_read_input_tokens,
    cacheWrite5mTokens: five,
    cacheWrite1hTokens: hour,
  };
}

/** Quote only the verified billing profile, retaining a detached snapshot for immutable evidence. */
export function quoteAiUsage(
  model: string,
  usage: AiUsage | null,
  profile: AiPricingProfile,
): AiPriceQuote {
  if (!usage || !Object.values(usage).every(counter))
    return { status: "unavailable", reason: "usage_unknown" };
  const rates = [...AI_PRICE_VERSIONS].reverse().find((r) => r.model === model);
  if (!rates) return { status: "unavailable", reason: "model_unsupported" };
  if (
    profile.serviceTier !== "standard" ||
    profile.inferenceGeo !== "global" ||
    profile.speed !== "standard" ||
    profile.hasServerToolCharges
  )
    return { status: "unavailable", reason: "profile_unsupported" };
  const cost =
    BigInt(usage.inputTokens) * BigInt(rates.inputNanoUsd) +
    BigInt(usage.outputTokens) * BigInt(rates.outputNanoUsd) +
    BigInt(usage.cacheReadTokens) * BigInt(rates.cacheReadNanoUsd) +
    BigInt(usage.cacheWrite5mTokens) * BigInt(rates.cacheWrite5mNanoUsd) +
    BigInt(usage.cacheWrite1hTokens) * BigInt(rates.cacheWrite1hNanoUsd);
  return {
    status: "priced",
    costNanoUsd: cost.toString(),
    rates: { ...rates },
  };
}
