/** Server and admin-view contracts. Monetary values cross JSON boundaries as decimal strings. */
export type AiStage =
  | "bank_parse"
  | "card_parse"
  | "cis_parse"
  | "merchant_category";
export type AiCostContext = {
  leadId: string;
  documentId?: string;
  batchId?: string;
  testRunId?: string;
  bankParseExecutionId?: string;
  /** The automatic claim already reserved an AI slot and maximum cost. */
  admissionId?: string;
  /** One audited staff approval for a second category transmission. */
  categoryReviewAuditId?: string;
};
export type AiUsage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWrite5mTokens: number;
  cacheWrite1hTokens: number;
};
export type AiPricingProfile = {
  serviceTier: string | null;
  inferenceGeo: string | null;
  speed: string | null;
  hasServerToolCharges: boolean;
};
export type AiRateSnapshot = {
  version: string;
  model: string;
  currency: "USD";
  sourceUrl: string;
  verifiedAt: string;
  inputNanoUsd: string;
  outputNanoUsd: string;
  cacheReadNanoUsd: string;
  cacheWrite5mNanoUsd: string;
  cacheWrite1hNanoUsd: string;
};
export type AiPriceQuote =
  | { status: "priced"; costNanoUsd: string; rates: AiRateSnapshot }
  | {
      status: "unavailable";
      reason: "usage_unknown" | "model_unsupported" | "profile_unsupported";
    };
export type AiCostCursor = { startedAt: string; id: string };
export type AiCostSummary = {
  totalNanoUsd: string;
  parsingNanoUsd: string;
  categorizationNanoUsd: string;
  requestCount: number;
  pricedRequestCount: number;
  excludedRequestCount: number;
  lastRequestedAt: string | null;
};
export type AiCostRequestView = {
  id: string;
  startedAt: string;
  stage: AiStage;
  model: string;
  state: "pending" | "completed" | "failed";
  stopReason: string | null;
  usage: AiUsage | null;
  costNanoUsd: string | null;
  providerRequestId: string | null;
  testRunId: string | null;
};
export type LeadAiCosts =
  | {
      status: "available";
      summary: AiCostSummary;
      requests: AiCostRequestView[];
      nextCursor: AiCostCursor | null;
    }
  | { status: "unavailable" };
export type BeginAiRequest = {
  id: string;
  operationId: string;
  attemptNumber: number;
  context: AiCostContext;
  stage: AiStage;
  requestedModel: string;
  startedAt: string;
};
export type ObserveAiRequest = {
  id: string;
  httpStatus: number;
  providerRequestId: string | null;
};
export type FinishAiRequest = {
  id: string;
  state: "completed" | "failed";
  completedAt: string;
  returnedModel: string | null;
  messageId: string | null;
  stopReason: string | null;
  errorCode: "http_error" | "connection_error" | "stream_interrupted" | null;
  usage: AiUsage | null;
  profile: AiPricingProfile;
  quote: AiPriceQuote;
};
