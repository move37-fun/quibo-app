/**
 * ============================================================================
 *  CUSTOMER DASHBOARD — GO-LIVE GATE
 * ============================================================================
 *
 *  Single source of truth for the customer-facing dashboard's go-live gate.
 *  Env-driven, unset ⇒ false, mirroring ADMIN_DASHBOARD_ENABLED
 *  (config/admin.ts) and AI_PARSE_ENABLED (config/ai-parse.ts): a non-secret
 *  Worker var so "on for staging" and "on for production" stay separate
 *  decisions, and any environment without the var stays dark by default.
 *
 *  DELIBERATELY SEPARATE FROM ADMIN_DASHBOARD_ENABLED: that flag's promise is
 *  "internal staff surface, dark by default" — the customer surface under
 *  /dashboard must not ride it. Flipping ADMIN_DASHBOARD_ENABLED must never
 *  expose this customer surface, and flipping this flag must never expose the
 *  admin one.
 *
 *  SEPARATE IS NOT THE SAME AS DISJOINT. Sign-in itself is shared — there is one
 *  /login and one /auth/callback for both audiences — so those two surfaces (and
 *  middleware's session-cookie refresh) gate on the union of the two flags,
 *  AUTH_SURFACE_ENABLED (config/auth-surface.ts). This flag being on is enough to
 *  light the door, which is what makes the customer dashboard reachable without
 *  the admin flag: before that, /dashboard rendered but redirected an
 *  unauthenticated visitor to a /login that 404'd, and no magic link could be
 *  redeemed. Lighting the door grants nothing on the other side — /admin still
 *  checks its own flag and requireAdmin().
 *
 *  STATUS (as of Task 11): this promise is now real, not merely intent.
 *  app/dashboard/page.tsx calls notFound() when this is false, and renders
 *  the real customer case overview — findAdoptableCases(), the first-adoption
 *  interstitial/case picker, the case overview itself — when it's true. It no
 *  longer reads ADMIN_DASHBOARD_ENABLED at all. What this flag does NOT gate:
 *  it says nothing about whether a given signed-in user actually has a case
 *  (that's findAdoptableCases's job) or whether categorisation has produced
 *  any proposals yet for THIS case — that pipeline is now wired
 *  (app/dashboard/page.tsx and app/dashboard/questions/page.tsx both read it
 *  via loadCaseProposals), but it is separately gated by
 *  EXPENSE_CATEGORIZE_ENABLED (config/expense-categorize.ts) and by whether
 *  anyone has actually run the admin categorise route against this case's
 *  batch — see .claude/rules/document-intake.md.
 * ============================================================================
 */

import { readEnv } from "@/lib/env";

/**
 * Go-live gate for the customer dashboard (/dashboard and its subpaths). Set
 * the non-secret Worker var CUSTOMER_DASHBOARD_ENABLED="true" per environment
 * to enable it there.
 */
export const CUSTOMER_DASHBOARD_ENABLED =
  readEnv("CUSTOMER_DASHBOARD_ENABLED") === "true";
