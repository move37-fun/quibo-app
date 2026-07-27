/**
 * Lead pipeline vocabulary — the app-side single source of truth for
 * `leads.status`, mirrored by the CHECK constraint in
 * supabase/migrations/20260727120000_lead_workflow_state.sql. Adding a stage means
 * changing BOTH (a migration to widen the constraint, and this array).
 *
 * Pure + framework-agnostic so the API route, the picker, and the tests all agree
 * on what a valid status is. Deliberately no labels map: lib/admin/status.ts
 * already derives display labels (and badge styling) from the raw value, and one
 * source avoids a badge reading "Ready To File" beside a picker reading
 * "Ready to file".
 *
 * The order is the pipeline order — the picker renders it top-to-bottom, and a
 * future funnel view (backlog #7) can read stage progression from the index.
 */

export const LEAD_STATUSES = [
  "new",
  "contacted",
  "docs_requested",
  "docs_received",
  "ready_to_file",
  "filed",
  "refund_received",
  "dead",
] as const;

export type LeadStatus = (typeof LEAD_STATUSES)[number];

/** What a freshly captured lead gets — matches the column default. */
export const DEFAULT_LEAD_STATUS: LeadStatus = "new";

/**
 * Narrow an untrusted value (a request body, a DB row) to a known stage. Exact
 * match only — no trimming or case-folding, because the DB stores the canonical
 * lower_snake form and a near-miss should be a 400, not a silent coercion.
 */
export function isLeadStatus(value: unknown): value is LeadStatus {
  return (
    typeof value === "string" &&
    (LEAD_STATUSES as readonly string[]).includes(value)
  );
}
