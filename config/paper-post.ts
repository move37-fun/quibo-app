/**
 * ============================================================================
 *  PAPER-POST FLOW ("prepare my return, then choose how to file it") — GO-LIVE GATE
 * ============================================================================
 *
 *  Single source of truth for whether the CUSTOMER-FACING "prepare my return"
 *  step is offered. Mirrors the sign-off-gate pattern used by
 *  config/hmrc-boxes.ts (HMRC_BOXES_SIGNED_OFF) and config/billing.ts
 *  (BILLING_ENABLED): a code-only flag flipped in ONE deliberate line to go
 *  live, never stored or read from Supabase.
 *
 *  The flow collects the SA100 personal details (name / UTR / NI / address /
 *  tax year), feeds them plus the figures already in state to the pure
 *  generator (lib/filing/sa103s-return.ts), then lets the subbie choose how to
 *  file: the official SA100 + SA103S as a print-ready PDF to check, sign and
 *  post themselves (deadline 31 October), or a box-by-box handover
 *  (lib/filing/online-handover.ts) to type into their own HMRC account
 *  (deadline 31 January). Both routes are reshaped from the same generator
 *  call. Software-not-agent: Quibo prepares the figures, the subbie files
 *  either way. The flow is STATELESS — no PII is persisted.
 *
 *  ----------------------------------------------------------------------------
 *  DEFAULT-CLOSED: real tax-identity PII flows through this step, so it is off
 *  wherever the var is unset. While `false`:
 *   - the "prepare my return" CTA never renders,
 *   - the `prepare_return` calculator step is unreachable, and
 *   - POST /api/prepared-return responds 404 (the endpoint effectively doesn't
 *     exist), so nothing customer-facing can reach the generator.
 *  CURRENT STATE: enabled on BOTH staging and production, following Aaron's
 *  sign-off on 24 Jul 2026 (see wrangler.jsonc). It is no longer staging-only.
 *  ----------------------------------------------------------------------------
 */

import { readEnv } from "@/lib/env";

/**
 * Global gate for the customer-facing paper-post flow. ENV-DRIVEN (read from the Worker
 * runtime via readEnv): unset/absent ⇒ `false`, so every environment is dark by default
 * and "on for staging" vs "on for production" stay separate decisions — set the non-secret
 * var `PAPER_POST_FLOW_ENABLED="true"` per environment. Both staging and production
 * currently carry it (Aaron sign-off 24 Jul 2026). This gates the CUSTOMER-FACING step
 * ONLY — the generator (lib/filing/sa103s-return.ts) stays independently importable so its
 * unit tests run regardless of this flag.
 *
 * SERVER-SIDE ONLY: readEnv reads the Cloudflare Worker context (empty in the browser), so
 * this const is consumed only by the server route app/api/prepared-return/route.ts. The
 * client calculator receives the same flag server-evaluated in page.tsx and prop-drilled in
 * as `paperPostEnabled` — it never imports this module or reads env in the browser.
 */
export const PAPER_POST_FLOW_ENABLED =
  readEnv("PAPER_POST_FLOW_ENABLED") === "true";
