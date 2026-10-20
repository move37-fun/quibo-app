/** Shared, JSON-safe boundary validation for SQL projections and subsequent admin pagination responses. */
import { z } from "zod";
import type { LeadAiCosts } from "./types";

const money = z.string().regex(/^(0|[1-9]\d*)$/);
const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const aiCostCursorSchema = z.object({
  startedAt: z.string().datetime({ offset: true }),
  id: z.string().uuid(),
});
const usage = z.object({
  inputTokens: count,
  outputTokens: count,
  cacheReadTokens: count,
  cacheWrite5mTokens: count,
  cacheWrite1hTokens: count,
});
const available = z.object({
  status: z.literal("available"),
  summary: z.object({
    totalNanoUsd: money,
    parsingNanoUsd: money,
    categorizationNanoUsd: money,
    requestCount: count,
    pricedRequestCount: count,
    excludedRequestCount: count,
    lastRequestedAt: z.string().datetime({ offset: true }).nullable(),
  }),
  requests: z.array(
    z.object({
      id: z.string().uuid(),
      startedAt: z.string().datetime({ offset: true }),
      stage: z.enum([
        "bank_parse",
        "card_parse",
        "cis_parse",
        "merchant_category",
      ]),
      model: z.string(),
      state: z.enum(["pending", "completed", "failed"]),
      stopReason: z.string().nullable(),
      usage: usage.nullable(),
      costNanoUsd: money.nullable(),
      providerRequestId: z.string().nullable(),
      testRunId: z.string().uuid().nullable(),
    }),
  ),
  nextCursor: aiCostCursorSchema.nullable(),
});
const response = z.discriminatedUnion("status", [
  available,
  z.object({ status: z.literal("unavailable") }),
]);

/** Reject a malformed projection rather than showing an apparently empty or zero-cost case. */
export function parseLeadAiCosts(value: unknown): LeadAiCosts | null {
  const parsed = response.safeParse(value);
  return parsed.success ? parsed.data : null;
}
