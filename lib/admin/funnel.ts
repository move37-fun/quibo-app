/**
 * Pipeline funnel for the admin overview: leads → docs → declaration → filed → paid.
 * Pure (no DB, no "server-only") so it is unit-testable and safe anywhere; the
 * counts are gathered by getOverview() in lib/admin/overview.ts.
 *
 * WHERE THE NUMBERS COME FROM — and why it is not one query on `leads.status`.
 * The obvious implementation reads the CHECK-constrained `leads.status` column and
 * counts leads at-or-beyond each stage. We deliberately do not, because status is
 * maintained by hand and lags reality: at the time of writing every lead on
 * quibo-test sits at `new` while five have uploaded bank statements and four have
 * filed a declaration. A status-derived funnel would have reported 0% conversion
 * with the evidence sitting in the database. So each stage counts the ARTEFACT that
 * proves it (an upload row, a declaration row, a succeeded payment), and `status` is
 * consulted only for `filed`, which no artefact records. The status↔artefact gap is
 * surfaced as its own work item — see `statusDrift` in lib/admin/action-queue.ts.
 *
 * TWO PROPERTIES THAT LOOK LIKE BUGS AND ARE NOT:
 *
 * 1. `conversion` is a ratio of two independent stage counts, NOT cohort retention.
 *    A lead can hold a declaration without ever having uploaded a document (two do
 *    on quibo-test), so "Docs → Declaration 80%" means "the declaration count is 80%
 *    of the docs count", not "80% of doc-uploaders went on to declare". Tracking
 *    actual per-lead cohorts is out of scope; the UI carries a caption saying so.
 *
 * 2. Monotonicity is NOT enforced. Because of (1) a later stage can exceed an
 *    earlier one. We neither clamp nor reorder: bar widths are scaled against the
 *    LARGEST stage, so an anomaly renders as a wider bar and a >100% conversion,
 *    which is the truth and is worth seeing. Hiding it would make a data problem
 *    look like a healthy funnel.
 */

import { LEAD_STATUSES, type LeadStatus } from "@/lib/admin/lead-status";

export type FunnelStageKey =
  | "leads"
  | "docs"
  | "declaration"
  | "filed"
  | "paid";

/**
 * Whether a stage is proven by a row somewhere (`artefact`) or asserted by an admin
 * moving the pipeline dropdown (`status`). The UI marks the latter, because it is
 * only as accurate as someone's bookkeeping.
 */
export type FunnelSource = "artefact" | "status";

/** Raw stage counts. `null` = the underlying table was unavailable (never 0-as-unknown). */
export interface FunnelCounts {
  leads: number | null;
  docs: number | null;
  declaration: number | null;
  filed: number | null;
  paid: number | null;
}

export interface FunnelStage {
  key: FunnelStageKey;
  label: string;
  count: number | null;
  /**
   * Percentage of the previous stage's count, rounded to 1dp. `null` for the first
   * stage, and whenever either side is unknown or the previous stage is 0 — a
   * division by zero is "no basis to compare", not "0%".
   */
  conversion: number | null;
  /** Bar width 0–100, relative to the largest stage. 0 when unknown. */
  widthPct: number;
  source: FunnelSource;
}

/** Stage order, labels, and provenance — the funnel's shape in one place. */
const STAGES: { key: FunnelStageKey; label: string; source: FunnelSource }[] = [
  { key: "leads", label: "Leads", source: "artefact" },
  { key: "docs", label: "Docs uploaded", source: "artefact" },
  { key: "declaration", label: "Declaration", source: "artefact" },
  { key: "filed", label: "Filed", source: "status" },
  { key: "paid", label: "Paid", source: "artefact" },
];

/** Round to 1 decimal place (80 stays 80; 4.347… becomes 4.3). */
function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/**
 * Turn raw counts into renderable stages: conversion against the previous stage and
 * a bar width against the largest stage. Presentation-free — formatting ("—", "%")
 * is the component's job.
 */
export function buildFunnel(counts: FunnelCounts): FunnelStage[] {
  // Scale against the biggest stage rather than the first, so an out-of-order stage
  // (see header note 2) still fits inside the track instead of overflowing it.
  const known = STAGES.map((s) => counts[s.key]).filter(
    (n): n is number => n !== null,
  );
  const max = known.length ? Math.max(...known) : 0;

  return STAGES.map((stage, i) => {
    const count = counts[stage.key];
    const prev = i === 0 ? null : counts[STAGES[i - 1].key];
    return {
      key: stage.key,
      label: stage.label,
      count,
      // Needs both sides known and a non-zero denominator to mean anything.
      conversion:
        count === null || prev === null || prev === 0
          ? null
          : round1((count / prev) * 100),
      widthPct: count === null || max <= 0 ? 0 : round1((count / max) * 100),
      source: stage.source,
    };
  });
}

/**
 * Lead statuses that count as "filed" for the funnel's one status-derived stage.
 * `refund_received` is included because it is strictly past filing — a refund cannot
 * arrive for a return that was never filed.
 */
export const FILED_LEAD_STATUSES: readonly LeadStatus[] = [
  "filed",
  "refund_received",
];

/**
 * Stages at which a lead's paperwork is acknowledged as received. Used to detect
 * status drift (an artefact exists but nobody advanced the pipeline).
 *
 * Derived from LEAD_STATUSES by index so adding a stage cannot silently desync this,
 * with `dead` excluded explicitly: it is authored last in that array despite being a
 * side-exit, so an index comparison alone would treat every dead lead as fully
 * progressed (see the note in lib/admin/lead-status.ts).
 */
const DOCS_RECEIVED_INDEX = LEAD_STATUSES.indexOf("docs_received");

/** True when the pipeline has not yet been advanced to "docs received" or beyond. */
export function isBeforeDocsReceived(status: unknown): boolean {
  const i = LEAD_STATUSES.indexOf(status as LeadStatus);
  if (i < 0) return false; // Unknown value: not our call to interpret.
  if (status === "dead") return false; // Side-exit, not early progress.
  return i < DOCS_RECEIVED_INDEX;
}
