/**
 * ============================================================================
 *  AI EXPENSE CATEGORISE — GO-LIVE GATE
 * ============================================================================
 *
 *  Whether the admin-triggered categorise route is available. Mirrors
 *  config/ai-parse.ts (AI_PARSE_ENABLED): env-driven, unset ⇒ false, so every
 *  environment is dark by default and "on for staging" stays a separate
 *  decision from "on for production".
 *
 *  While false, POST /api/admin/bank-statements/[batchId]/categorize responds
 *  404 — the endpoint effectively does not exist, so no customer transaction
 *  narrative can be transmitted to a third-party model however it is reached.
 *
 *  DELIBERATELY SEPARATE FROM AI_PARSE_ENABLED. Parsing and categorising are
 *  two distinct disclosures with two distinct go-live decisions; one flag
 *  covering both would mean enabling parse silently enabled a second
 *  transmission.
 *
 *  NOT a substitute for EXPENSE_TAXONOMY_SIGNED_OFF either. That flag says the
 *  taxonomy is signed off; this one says we are permitted to transmit. Both
 *  must hold.
 *
 *  This gates the TRANSPORT only. lib/expense-categorize/ stays independently
 *  importable and its unit tests run regardless — the library is pure and
 *  sends nothing.
 * ----------------------------------------------------------------------------
 */

import { readEnv } from "@/lib/env";

/**
 * Global gate for the admin categorise route. Set the non-secret var
 * EXPENSE_CATEGORIZE_ENABLED="true" per environment in wrangler.jsonc.
 * Staging first; production is a later, separate decision.
 */
export const EXPENSE_CATEGORIZE_ENABLED =
  readEnv("EXPENSE_CATEGORIZE_ENABLED") === "true";

/** Queue events do not initialize OpenNext's fetch context at module import. */
export function isExpenseCategorizeEnabled(): boolean {
  return readEnv("EXPENSE_CATEGORIZE_ENABLED") === "true";
}
