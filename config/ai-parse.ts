/**
 * ============================================================================
 *  AI STATEMENT PARSE — GO-LIVE GATE
 * ============================================================================
 *
 *  Single source of truth for whether the admin-triggered statement parse is
 *  available. Mirrors config/paper-post.ts (PAPER_POST_FLOW_ENABLED) and
 *  config/billing.ts (BILLING_ENABLED): env-driven, unset ⇒ false, so every
 *  environment is dark by default and "on for staging" stays a separate
 *  decision from "on for production".
 *
 *  While false, BOTH admin parse routes respond 404 (the endpoints effectively do not
 *  exist) — POST /api/admin/bank-statements/[batchId]/parse and
 *  POST /api/admin/cis-documents/[documentId]/parse — so no customer document of either
 *  kind can be transmitted to a third-party model however the route is reached.
 *
 *  ⚠️ ONE FLAG, TWO ROUTES, AND IT IS ALREADY SET IN PRODUCTION. Turning this on enables
 *  both. That is deliberate: the disclosure decision behind it — that a customer's
 *  financial documents may go to Anthropic for transcription — is one decision, taken
 *  once and published on /privacy, where Anthropic is listed as an active sub-processor.
 *  A second gate would imply a second decision that was never made. Both routes remain
 *  admin-triggered, so nothing transmits without a staff click.
 *
 *  This gates the TRANSPORT only. lib/statement-parse/ stays independently
 *  importable and its unit tests run regardless of this flag — the library is
 *  pure and sends nothing.
 * ----------------------------------------------------------------------------
 */

import { readEnv } from "@/lib/env";

/**
 * Global gate for the admin statement-parse route. Set the non-secret var
 * AI_PARSE_ENABLED="true" per environment in wrangler.jsonc. Staging first;
 * production is a later, separate decision.
 */
export const AI_PARSE_ENABLED = readEnv("AI_PARSE_ENABLED") === "true";

export function isAiParseEnabled(): boolean {
  return readEnv("AI_PARSE_ENABLED") === "true";
}
