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
 *  While false, POST /api/admin/bank-statements/[batchId]/parse responds 404
 *  (the endpoint effectively does not exist), so no customer document can be
 *  transmitted to a third-party model however the route is reached.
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
