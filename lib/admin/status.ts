/**
 * Status → badge styling, for the admin views. Pure + framework-agnostic (returns
 * a Badge variant name + a lucide icon + a display label) so it can be unit-tested
 * and reused by the tables, lead detail, and overview.
 *
 * DESIGN-SYSTEM CONSTRAINT: the app is a single amber hue + neutrals + destructive.
 * We deliberately do NOT introduce a green "success" colour — a positive status is
 * the amber `default` badge, disambiguated by a check icon; failures are
 * `destructive`; in-flight states are neutral `secondary`; unknowns are `outline`.
 */

import {
  Ban,
  CheckCircle2,
  Circle,
  Clock,
  type LucideIcon,
  XCircle,
} from "lucide-react";

export type StatusVariant = "default" | "secondary" | "destructive" | "outline";

export interface StatusStyle {
  variant: StatusVariant;
  icon: LucideIcon;
  /** Human label — Title-Cased from the raw value. */
  label: string;
}

// Buckets of raw status strings that share styling. Compared case-insensitively.
// Lead pipeline stages (lib/admin/lead-status.ts) are folded into these buckets so
// the leads table and lead detail get meaningful badges for free. `new` is absent
// deliberately — it falls through to the neutral outline default, which is exactly
// right for "nothing has happened yet".
const POSITIVE = new Set([
  "succeeded",
  "success",
  "paid",
  "complete",
  "completed",
  "active",
  "confirmed",
  "sent",
  "delivered",
  "read",
  // Lead pipeline: the two outcomes worth celebrating.
  "filed",
  "refund_received",
]);
const NEGATIVE = new Set([
  "failed",
  "error",
  "declined",
  "rejected",
  "undelivered",
  "expired",
  // admin_audit_log.outcome: an action a guard refused. Destructive rather than neutral
  // on purpose — a denial is the one value in that column worth catching the eye.
  "denied",
]);
const NEUTRAL_INFLIGHT = new Set([
  "pending",
  "processing",
  "requires_action",
  "requires_payment_method",
  "created",
  "queued",
  "sending",
  "in_progress",
  // Lead pipeline: every mid-flight stage. They share styling and are told apart
  // by their label — the single-hue constraint above rules out a colour per stage.
  "contacted",
  "docs_requested",
  "docs_received",
  "ready_to_file",
]);
// `dead` (a lost lead) belongs here rather than in NEGATIVE: it is an outcome we
// chose, not a failure — so Ban/secondary, not destructive.
const CANCELLED = new Set(["canceled", "cancelled", "void", "revoked", "dead"]);

/** Title-case a snake/kebab/lower status for display ("requires_action" → "Requires Action"). */
function titleCase(raw: string): string {
  return raw
    .replace(/[_-]+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/**
 * Resolve badge styling for an arbitrary status value. Empty/nullish returns a
 * neutral "—" outline badge so callers can render uniformly.
 */
export function statusStyle(value: unknown): StatusStyle {
  if (value === null || value === undefined || value === "") {
    return { variant: "outline", icon: Circle, label: "—" };
  }
  const raw = String(value).trim();
  const key = raw.toLowerCase();
  const label = titleCase(raw);

  if (POSITIVE.has(key)) {
    return { variant: "default", icon: CheckCircle2, label };
  }
  if (NEGATIVE.has(key)) {
    return { variant: "destructive", icon: XCircle, label };
  }
  if (CANCELLED.has(key)) {
    return { variant: "secondary", icon: Ban, label };
  }
  if (NEUTRAL_INFLIGHT.has(key)) {
    return { variant: "secondary", icon: Clock, label };
  }
  // Unknown status: neutral outline, keep the raw (title-cased) label visible.
  return { variant: "outline", icon: Circle, label };
}
