/**
 * Runtime environment access.
 *
 * On Cloudflare Workers the bindings (vars + secrets) live on the request
 * context, not `process.env`. `getCloudflareContext()` exposes them; under
 * `next dev`, `initOpenNextCloudflareForDev()` (see next.config.ts) makes the
 * same call work against `.dev.vars`. We fall back to `process.env` so the code
 * also runs under plain Node (tests, non-Cloudflare hosts).
 */

import { getCloudflareContext } from "@opennextjs/cloudflare";
import { currentQueueEnv } from "@/lib/pipeline/queue-context";

export interface AppEnv {
  /** Direct WhatsApp integration, bound to each environment's real sender. Unset keeps Twilio. */
  WHATSAPP_PROVIDER?: string;
  META_WHATSAPP_ACCESS_TOKEN?: string;
  META_WHATSAPP_APP_SECRET?: string;
  META_WHATSAPP_VERIFY_TOKEN?: string;
  META_WHATSAPP_PHONE_NUMBER_ID?: string;
  META_WHATSAPP_BUSINESS_ACCOUNT_ID?: string;
  META_WHATSAPP_FROM?: string;
  META_WHATSAPP_GRAPH_VERSION?: string;
  META_WHATSAPP_TEST_RECIPIENTS?: string;
  META_WHATSAPP_INTAKE_TEMPLATE?: string;
  META_WHATSAPP_AD_PAYMENT_TEMPLATE?: string;
  AD_PAYMENT_TEMPLATE_SID?: string;
  META_WHATSAPP_ESTIMATE_TEMPLATE?: string;
  /** Approved utility receipt template; unset keeps automatic payment confirmations off. */
  META_WHATSAPP_PAYMENT_TEMPLATE?: string;
  /** Guide-specific receipt wording; never fall back to the old table or PDF template. */
  META_WHATSAPP_PAYMENT_GUIDE_TEMPLATE?: string;
  WHATSAPP_PAYMENT_GUIDE_TEMPLATE_SID?: string;
  WHATSAPP_PAYMENT_TEMPLATE_SID?: string;
  /** Calculator-only templates, separate from the Facebook capture wording. */
  META_WHATSAPP_CALCULATOR_TEMPLATE?: string;
  META_WHATSAPP_CALCULATOR_ESTIMATE_TEMPLATE?: string;
  /** Approved returning-case utility template, separate from signup wording. */
  META_WHATSAPP_RETURN_TEMPLATE?: string;
  RETURN_LINK_TEMPLATE_SID?: string;
  CALCULATOR_TEMPLATE_SID?: string;
  CALCULATOR_ESTIMATE_TEMPLATE_SID?: string;
  /** Explicit staging/local test mode only; production always uses approved templates. */
  META_WHATSAPP_SESSION_INTAKE?: string;
  /** Scoped AI corpus runner. Only "staging" or explicit loopback "local" is accepted. */
  AI_CORPUS_TARGET?: string;
  /** Dedicated runner bearer secret, at least 32 characters. Never put in wrangler vars. */
  AI_CORPUS_RUN_TOKEN?: string;
  /** UUID of a dedicated DB-verified admin profile for corpus runs. */
  AI_CORPUS_ACTOR_ID?: string;
  /** New PDF preparations only; purchased profiles remain recoverable when disabled. */
  GOTENBERG_PDF_PAGES_ENABLED?: string;
  /** Explicit loopback renderer for development; ignored in deployed environments. */
  GOTENBERG_LOCAL_URL?: string;
  /** Trusted, versioned Meta form consent evidence keyed by form ID. */
  LEAD_FORM_CONSENT_CONFIG?: string;
  /** Exact Meta form ID whose leads require ad-specific WhatsApp routing. */
  LEAD_FORM_AD_FORM_ID?: string;
  /** Exact Meta form/ad IDs to approved, ad-specific WhatsApp templates. */
  LEAD_FORM_AD_TEMPLATES?: string;
  /** Supabase project URL, e.g. https://abcd.supabase.co (per environment). */
  SUPABASE_URL?: string;
  /** Supabase service-role key — SERVER-ONLY secret. Never exposed to the client. */
  SUPABASE_SERVICE_ROLE_KEY?: string;
  /**
   * Supabase ANON / publishable key. NON-secret, user-scoped (RLS applies) — safe to hand
   * to the browser. Used ONLY by the @supabase/ssr auth clients (login + session cookies)
   * for the admin dashboard; it never reads the RLS-locked data tables. Threaded to the
   * browser via a server component prop (this app reads env at runtime on the Worker, so a
   * NEXT_PUBLIC_ build-time var wouldn't fit — same reasoning as STRIPE_PUBLISHABLE_KEY).
   */
  SUPABASE_ANON_KEY?: string;
  /**
   * Absolute site origin (no trailing slash), e.g. https://quibo.co.uk. Used to build
   * the tokenised upload link sent over WhatsApp. Non-secret; set per environment.
   */
  BASE_URL?: string;
  /** Opens paid ad entry on production after approved terms and webhook setup. */
  AD_CHECKOUT_LIVE_ENABLED?: string;
  /**
   * pgcrypto symmetric key for encrypting UTR / NI at rest — SERVER-ONLY secret. Never
   * sent to the client, never logged. Rotating it makes existing ciphertext
   * undecryptable (keep the old key or re-encrypt).
   */
  SUPABASE_PII_ENCRYPTION_KEY?: string;
  /**
   * Shared secret gating the ops-only "mint an upload link" endpoint
   * (app/api/cis-documents/link) — SERVER-ONLY secret. Without it the endpoint would be
   * an open token-minting oracle.
   */
  CIS_OPS_TOKEN?: string;
  /**
   * Stripe SECRET key (sk_test_… / sk_live_…) — SERVER-ONLY secret. Never sent to the
   * client, never logged. Absent ⇒ billing is unconfigured and getStripe() returns null
   * (mirrors SUPABASE_SERVICE_ROLE_KEY). Set per environment via `wrangler secret put`.
   */
  STRIPE_SECRET_KEY?: string;
  /**
   * Stripe webhook signing secret (whsec_…) — SERVER-ONLY secret. Used to verify the
   * signature on POST /api/stripe/webhook so only genuine Stripe events are processed.
   */
  STRIPE_WEBHOOK_SECRET?: string;
  /**
   * Stripe PUBLISHABLE key (pk_test_… / pk_live_…). NON-secret — safe to expose to the
   * browser to initialise Stripe.js. Surfaced to the client via the setup-intent route
   * response (this app reads env at runtime on the Worker, not at build time, so a
   * NEXT_PUBLIC_ build-time var wouldn't fit). Set per environment.
   */
  STRIPE_PUBLISHABLE_KEY?: string;
  /**
   * Per-environment gate for the internal admin dashboard (/admin, /api/admin/*).
   * Unset/absent ⇒ off (those routes 404). NON-secret. Set to "true" per
   * environment to enable it there — see config/admin.ts. It does NOT gate
   * /dashboard, nor (on its own) /login and /auth/callback: those read the
   * derived AUTH_SURFACE_ENABLED, which is the union of the two flags below.
   */
  ADMIN_DASHBOARD_ENABLED?: string;
  /**
   * Per-environment gate for the customer-facing dashboard (/dashboard and its
   * subpaths). Unset/absent ⇒ off. NON-secret. SEPARATE from
   * ADMIN_DASHBOARD_ENABLED on purpose — see config/customer-dashboard.ts —
   * so enabling one surface can never expose the other. Either one being set
   * lights the SHARED sign-in surface (/login, /auth/callback) and middleware's
   * session refresh; both unset leaves them dark.
   */
  CUSTOMER_DASHBOARD_ENABLED?: string;
  /**
   * Per-environment gate for the customer MFA enrolment surface
   * (/dashboard/security). Unset/absent ⇒ off (that page 404s and nobody can
   * enrol). NON-secret. See config/mfa.ts.
   *
   * It does NOT gate per-user enforcement: a customer who already holds a
   * verified factor is still challenged when this is unset, because switching
   * the feature off must withdraw the enrolment UI without silently
   * downgrading someone who relies on the factor they enrolled.
   */
  CUSTOMER_MFA_ENABLED?: string;
  /**
   * Whether EVERY customer must hold an MFA factor. Unset/absent ⇒ off, and
   * DERIVED in config/mfa.ts as `REQUIRED && ENABLED` so setting this alone
   * cannot demand a factor while the page to enrol one is dark. NON-secret.
   *
   * This is the flag that changes the funnel, so it is not ours to flip
   * unilaterally — it waits on what Plaid requires for attestation 4, and it is
   * the only thing that makes that attestation tickable.
   */
  CUSTOMER_MFA_REQUIRED?: string;
  /**
   * Per-environment gate for the "Continue with Google" button on /login and
   * /signup. Unset/absent ⇒ off (the button does not render; the magic link is
   * the only route). NON-secret.
   *
   * It exists because the Google half needs CONSOLE work that no deploy can do:
   * an OAuth client and consent screen in Google Cloud, and the provider enabled
   * in the Supabase dashboard — per project, so quibo-test and quibo-live are
   * configured separately. Rendering the button before that is done gives a
   * customer a button that dead-ends on Supabase's "provider is not enabled"
   * error, so the code ships dark and the flag is flipped once the consoles
   * agree with it. See config/google-auth.ts.
   */
  GOOGLE_AUTH_ENABLED?: string;
  /**
   * Staging-only gate for the no-PII sample prepared-return preview
   * (app/api/file-help/preview). Unset ⇒ that endpoint 404s. NON-secret — it exposes
   * only fabricated sample data, never real taxpayer PII. Set to "true" on staging only;
   * it was the review surface for signing off SA103S_PDF_LAYOUT_SIGNED_OFF, which has been
   * `true` since 3 Aug 2026 — so it no longer gates a pending sign-off, but it stays the
   * only way to review the live overlay without real PII (coordinate changes, new form years).
   */
  FILE_HELP_PREVIEW_ENABLED?: string;
  /**
   * Per-environment gate for the customer-facing paper-post PII flow (the "prepare my return"
   * calculator step + POST /api/prepared-return). Unset/absent ⇒ off. NON-secret.
   * Currently "true" on BOTH staging and production (Aaron sign-off 24 Jul 2026).
   */
  PAPER_POST_FLOW_ENABLED?: string;
  /**
   * Twilio account SID (AC…) — SERVER-ONLY. Used by the one-off WhatsApp/SMS backfill
   * script (scripts/backfill-whatsapp.mjs) to read message history via the Twilio API,
   * and (Phase 2) by the send path. Absent ⇒ the backfill refuses to run.
   */
  TWILIO_ACCOUNT_SID?: string;
  /** Twilio auth token — SERVER-ONLY secret. Never logged. Pairs with TWILIO_ACCOUNT_SID. */
  TWILIO_AUTH_TOKEN?: string;
  /**
   * The Quibo WhatsApp sender, in Twilio's `whatsapp:+E164` form
   * (e.g. `whatsapp:+447728327316`). Used as the `From` when replying from the
   * admin WhatsApp inbox. Absent ⇒ sending is disabled (the composer says so).
   */
  TWILIO_WHATSAPP_FROM?: string;
  /**
   * The Quibo SMS sender, a bare `+E164` number (e.g. `+447728327316`). Used as
   * the `From` when the admin composer sends an SMS instead of a WhatsApp message.
   * Absent ⇒ the SMS option is disabled (default-closed, like TWILIO_WHATSAPP_FROM).
   * NB: SMS to UK numbers also requires UK geo-permission on the Twilio account
   * (see PHASE2.md) before messages will actually deliver.
   */
  TWILIO_SMS_FROM?: string;
  /**
   * Twilio Content SID (HX…) of the APPROVED WhatsApp template the Facebook
   * lead-form automation sends when it has NO refund figure to quote:
   * "{{1}}, here's your Quibo upload link: {{2}}".
   * NON-secret, but per environment — a Content SID is approved against one
   * WhatsApp Business account, so staging and production do not share one.
   * Absent ⇒ the intake still captures the lead and mints the link, and only
   * the send fails (see config/lead-form.ts).
   */
  LEAD_FORM_TEMPLATE_SID?: string;
  /**
   * Twilio Content SID (HX…) of the approved lead-form template that QUOTES THE
   * REFUND RANGE — three variables: {{1}} first name, {{2}} the range, {{3}} the
   * tokenised estimate link. NON-secret, per environment, same WABA caveat as
   * LEAD_FORM_TEMPLATE_SID above.
   *
   * ⚠️ ABSENT IS THE DEFAULT AND THE SAFE STATE: every lead then falls through to
   * LEAD_FORM_TEMPLATE_SID and no message quotes a figure. Only set this to a
   * THREE-variable template — pointing it at the two-variable SID would render
   * the link into the amount placeholder ("owed a CIS refund of £https://…").
   */
  LEAD_FORM_ESTIMATE_TEMPLATE_SID?: string;
  /**
   * Plaid application client id — the PRIMARY bank-feed provider. NON-secret, but
   * still set per environment (sandbox and production credentials differ). Absent ⇒
   * the bank feed is unconfigured and the provider factory returns null (mirrors
   * STRIPE_SECRET_KEY).
   */
  PLAID_CLIENT_ID?: string;
  /**
   * Plaid secret — SERVER-ONLY. Sent in the body of every server-to-server Plaid
   * call; never reaches the browser, never logged. Set per environment via
   * `wrangler secret put` (in a REAL terminal — see the CLAUDE.md gotcha about it
   * silently uploading an empty string with no TTY).
   */
  PLAID_SECRET?: string;
  /**
   * Which Plaid environment to target: "production" (or "live") for real bank data,
   * anything else — or absent — for the sandbox. NON-secret. Defaults to SANDBOX on
   * purpose: mis-set in that direction costs a failed request, whereas the other way
   * points test code at real customer bank data. See config/bank-feed.ts (isSandbox).
   */
  PLAID_ENVIRONMENT?: string;
  /**
   * TrueLayer application client id. NON-secret in the sense that it appears in the
   * consent URL the customer's browser follows, but still set per environment — the
   * sandbox and live credentials are different. Absent ⇒ the bank feed is
   * unconfigured and the provider factory returns null (mirrors STRIPE_SECRET_KEY).
   */
  TRUELAYER_CLIENT_ID?: string;
  /**
   * TrueLayer client secret — SERVER-ONLY secret. Used only in the server-to-server
   * token exchange; never sent to the browser, never logged. Set per environment via
   * `wrangler secret put` (in a REAL terminal — see the CLAUDE.md gotcha about it
   * silently uploading an empty string with no TTY).
   */
  TRUELAYER_CLIENT_SECRET?: string;
  /**
   * Which TrueLayer environment to target: "live" for production, anything else
   * (or absent) for the sandbox. NON-secret. Defaults to SANDBOX on purpose —
   * mis-set in that direction costs a failed request, whereas the other way points
   * test code at real customer bank data. See config/bank-feed.ts (isSandbox).
   */
  TRUELAYER_ENVIRONMENT?: string;
  /**
   * Opens the bank-feed connect routes (/api/bank-feed/link, /start, /callback) for
   * SANDBOX proving while the product gate BANK_FEED_ENABLED is still false. Unset or
   * anything else ⇒ those routes 404 (same shape as FILE_HELP_PREVIEW_ENABLED). NON-secret.
   *
   * IGNORED when TRUELAYER_ENVIRONMENT="live" — see areBankFeedRoutesEnabled in
   * config/bank-feed.ts. So this can never reach real customer bank data: going live
   * still requires the deliberate code flip, and an override left set in production
   * is inert.
   */
  BANK_FEED_SANDBOX_ROUTES_ENABLED?: string;
  /**
   * Anthropic API key — SERVER-ONLY secret. Used by the statement-parse transport
   * (lib/anthropic/parse-statement.ts) to send a customer's bank or CIS statement for
   * transcription. Absent ⇒ the transport is unconfigured and both parse routes fail
   * closed, mirroring STRIPE_SECRET_KEY / PLAID_SECRET. Set per environment with
   * `npx wrangler secret put ANTHROPIC_API_KEY --env preview`.
   */
  ANTHROPIC_API_KEY?: string;
  /**
   * Gate for the admin statement-parse routes — see config/ai-parse.ts, the source of
   * truth for what this gates and its current go-live state. Unset/absent ⇒ off.
   * NON-secret.
   */
  AI_PARSE_ENABLED?: string;
  /** Audited failed-bank repinning; enable only after execution tracking is deployed. */
  BANK_PROMPT_RECOVERY_ENABLED?: string;
  /** Local source verification; default closed until corpus and rollout gates pass. */
  BANK_RUNNING_BALANCE_VALIDATION_ENABLED?: string;
  /**
   * Gate for the admin categorise route (config/expense-categorize.ts). Unset/absent ⇒
   * off. NON-secret. DELIBERATELY SEPARATE from AI_PARSE_ENABLED — parsing and
   * categorising are two distinct disclosures with two distinct go-live decisions.
   */
  EXPENSE_CATEGORIZE_ENABLED?: string;
  /**
   * Shared secret gating POST /api/leads/from-lead-form — the unattended n8n webhook
   * that turns a Facebook lead-ads sheet row into a captured lead. SERVER-ONLY,
   * DELIBERATELY SEPARATE from CIS_OPS_TOKEN: revoking one door must never close the
   * other. Without this gate the route would be an open lead-insertion (and
   * WhatsApp-send) oracle. Unset ⇒ locked, not open — see isAuthorized in the route.
   */
  LEAD_FORM_TOKEN?: string;
  /**
   * On-duty staff mobile for budget and provider hold SMS only. The database
   * throttles each reason to one attempt per rolling day and records uncertain
   * send outcomes without automatically repeating them. Other retired pipeline
   * notifications remain disabled.
   */
  OPS_ALERT_NUMBER?: string;

  /**
   * Whether a customer's upload automatically drives parse and categorise
   * (config/auto-pipeline.ts). Unset ⇒ OFF, and the admin click remains the only
   * trigger. Deliberately SEPARATE from AI_PARSE_ENABLED and
   * EXPENSE_CATEGORIZE_ENABLED, both of which are already set in production: killing
   * automation must not kill the human fallback that rescues a stalled batch.
   */
  AUTO_PIPELINE_ENABLED?: string;
  /** Default-off switch for the durable Cloudflare Queue transport. */
  DURABLE_STATEMENT_QUEUE_ENABLED?: string;
  BANK_CARD_AI_ADMISSION_ENABLED?: string;
  CIS_AI_ADMISSION_ENABLED?: string;

  /**
   * Bearer secret for POST /api/internal/statement-pipeline/step, the trampoline the
   * pipeline hops through. Its OWN secret, never LEAD_FORM_TOKEN or CIS_OPS_TOKEN —
   * revoking one door must never close another. Unset ⇒ locked, not open, and the
   * kickoff becomes a silent no-op.
   *
   * ⚠️ Set it in a REAL terminal. With no TTY, `wrangler secret put` reads the value
   * from stdin, uploads an EMPTY STRING and still prints success.
   */
  PIPELINE_TOKEN?: string;
  /**
   * `"true"` serves the stepped tokenised journey: `/upload/[token]` redirects
   * to the subbie's current step, and `/upload/[token]/documents` and
   * `/upload/[token]/review` exist. Anything else keeps the single CIS page.
   */
  TOKEN_JOURNEY_STEPPED?: string;
  /** Paid return amendment entry points, enabled after the additive migration. */
  RETURN_REVISIONS_ENABLED?: string;
  /**
   * Whether a missing authorise code refuses the authorise on the tokenised
   * journey's paid step. Unset/absent ⇒ off, deliberately: UK SMS
   * geo-permission is an outstanding Twilio account step, so the rail is
   * built but does not yet deliver in the UK. NON-secret. See
   * config/authorize-code.ts.
   */
  AUTHORIZE_CODE_REQUIRED?: string;
}

/** Read a single env value, preferring the Cloudflare context, then process.env. */
export function readEnv(key: keyof AppEnv): string | undefined {
  const fromQueue = currentQueueEnv()?.[key];
  if (typeof fromQueue === "string" && fromQueue.length > 0) return fromQueue;
  try {
    const cf = getCloudflareContext();
    const fromCf = (
      cf?.env as unknown as Record<string, unknown> | undefined
    )?.[key];
    if (typeof fromCf === "string" && fromCf.length > 0) return fromCf;
  } catch {
    // getCloudflareContext throws outside a Cloudflare/dev context — fall through.
  }
  const fromProcess =
    typeof process !== "undefined" ? process.env?.[key] : undefined;
  return fromProcess && fromProcess.length > 0 ? fromProcess : undefined;
}
