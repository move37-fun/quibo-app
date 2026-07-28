/**
 * Admin overview data (server-only). One aggregate query set behind `getOverview`
 * so the landing page stays a thin renderer:
 *
 *  - the pipeline FUNNEL counts (lib/admin/funnel.ts),
 *  - the "needs action" QUEUE inputs (lib/admin/action-queue.ts),
 *  - lead volume (total + last-7d vs previous-7d delta + a 14-day daily series),
 *  - per-table row counts for the records strip, and the latest leads.
 *
 * Every read goes through the service-role client (see lib/admin/data.ts) — the
 * only way to see the RLS-locked tables. Each metric is independently guarded so a
 * not-yet-migrated table degrades to `null`/empty instead of crashing the page.
 * That guard is why the funnel distinguishes `null` ("could not read") from `0`
 * ("read it, there are none") — collapsing the two would invent conversion rates.
 *
 * SCALE NOTE: the lead-id sets and the message list are deduplicated/grouped in JS
 * rather than in SQL, because PostgREST has no distinct-count and the volumes here
 * are in the tens. Reads are capped at DEFAULT_ROW_CAP newest-first, the same
 * convention the record tables use; revisit with SQL views if a table outgrows it.
 */

import "server-only";
import {
  type ActionQueue,
  buildActionQueue,
  type QueueLeadRow,
  type QueuePaymentRow,
} from "@/lib/admin/action-queue";
import { countRows, DEFAULT_ROW_CAP, getAdminSupabase } from "@/lib/admin/data";
import {
  buildFunnel,
  FILED_LEAD_STATUSES,
  type FunnelStage,
} from "@/lib/admin/funnel";
import type { WaMessage } from "@/lib/whatsapp/thread";

/** Tables surfaced as counts on the overview (label + link live in the page). */
export const OVERVIEW_TABLES = [
  "leads",
  "cis_documents",
  "bank_statement_uploads",
  "payments",
  "return_declarations",
  "contact_enquiries",
  "whatsapp_messages",
] as const;

export type OverviewTable = (typeof OVERVIEW_TABLES)[number];

export interface RecentLead {
  id: string;
  name: string | null;
  email: string | null;
  product: string | null;
  created_at: string | null;
}

export interface Overview {
  /** Row count per table, or null when the table is unavailable. */
  counts: Record<OverviewTable, number | null>;
  leads: {
    total: number | null;
    last7: number | null;
    prev7: number | null;
    /** Oldest→newest daily counts for the last 14 days. */
    series: { date: string; count: number }[];
  };
  /** Pipeline funnel, ready to render. */
  funnel: FunnelStage[];
  /** What needs doing now, grouped by reason. */
  queue: ActionQueue;
  recentLeads: RecentLead[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

async function safeCount(table: string): Promise<number | null> {
  try {
    return await countRows(table);
  } catch {
    return null;
  }
}

/** Count rows created within [fromIso, toIso). Null on any failure. */
async function countLeadsBetween(
  fromIso: string,
  toIso: string,
): Promise<number | null> {
  try {
    const { count, error } = await getAdminSupabase()
      .from("leads")
      .select("id", { count: "exact", head: true })
      .gte("created_at", fromIso)
      .lt("created_at", toIso);
    if (error) return null;
    return count ?? 0;
  } catch {
    return null;
  }
}

/** Bucket lead created_at timestamps into the last 14 UTC days (oldest→newest). */
async function leadSeries(
  since: Date,
): Promise<{ date: string; count: number }[]> {
  // Pre-seed 14 zeroed day-buckets so gaps render as 0, not missing points.
  const buckets = new Map<string, number>();
  for (let i = 13; i >= 0; i--) {
    const d = new Date(Date.now() - i * DAY_MS);
    buckets.set(d.toISOString().slice(0, 10), 0);
  }
  try {
    const { data, error } = await getAdminSupabase()
      .from("leads")
      .select("created_at")
      .gte("created_at", since.toISOString());
    if (!error && data) {
      for (const row of data as { created_at: string | null }[]) {
        if (!row.created_at) continue;
        const key = new Date(row.created_at).toISOString().slice(0, 10);
        if (buckets.has(key)) buckets.set(key, (buckets.get(key) ?? 0) + 1);
      }
    }
  } catch {
    // Leave the zeroed buckets — an empty chart beats a crash.
  }
  return [...buckets.entries()].map(([date, count]) => ({ date, count }));
}

async function recentLeads(): Promise<RecentLead[]> {
  try {
    const { data, error } = await getAdminSupabase()
      .from("leads")
      .select("id, name, email, product, created_at")
      .order("created_at", { ascending: false })
      .limit(5);
    if (error || !data) return [];
    return data as unknown as RecentLead[];
  } catch {
    return [];
  }
}

/**
 * Collapse `{ lead_id }` rows into a distinct set, or `null` when the read failed —
 * NOT an empty set, so a missing table shows as "—" in the funnel rather than a
 * confident zero.
 *
 * Pure, and deliberately separate from the queries: each stage below builds its own
 * PostgREST query inline rather than sharing a builder through a callback. Passing
 * the builder around makes TypeScript instantiate its recursive generics one level
 * per filter and it blows the depth limit (TS2589), so the duplication is load-bearing.
 */
function toLeadIdSet(data: unknown, error: unknown): Set<string> | null {
  if (error || !data) return null;
  const ids = new Set<string>();
  for (const row of data as { lead_id: string | null }[]) {
    if (row.lead_id) ids.add(row.lead_id);
  }
  return ids;
}

/**
 * Leads with a SUBMITTED CIS upload. A cis_documents row exists from the moment a
 * link is minted, so `submitted_at` is what proves the customer uploaded anything.
 */
async function cisSubmittedLeadIds(): Promise<Set<string> | null> {
  try {
    const { data, error } = await getAdminSupabase()
      .from("cis_documents")
      .select("lead_id")
      .not("lead_id", "is", null)
      .not("submitted_at", "is", null)
      .range(0, DEFAULT_ROW_CAP - 1);
    return toLeadIdSet(data, error);
  } catch {
    return null;
  }
}

/** Leads with a bank-statement batch. Any row is evidence — there is no draft state. */
async function bankStatementLeadIds(): Promise<Set<string> | null> {
  try {
    const { data, error } = await getAdminSupabase()
      .from("bank_statement_uploads")
      .select("lead_id")
      .not("lead_id", "is", null)
      .range(0, DEFAULT_ROW_CAP - 1);
    return toLeadIdSet(data, error);
  } catch {
    return null;
  }
}

/** Leads with a return declaration. */
async function declarationLeadIds(): Promise<Set<string> | null> {
  try {
    const { data, error } = await getAdminSupabase()
      .from("return_declarations")
      .select("lead_id")
      .not("lead_id", "is", null)
      .range(0, DEFAULT_ROW_CAP - 1);
    return toLeadIdSet(data, error);
  } catch {
    return null;
  }
}

/**
 * Leads who actually paid. A `succeeded` charge, not merely a payments row — a saved
 * mandate is not money (see the status vocabulary in
 * 20260709120000_create_payments.sql).
 */
async function paidLeadIds(): Promise<Set<string> | null> {
  try {
    const { data, error } = await getAdminSupabase()
      .from("payments")
      .select("lead_id")
      .not("lead_id", "is", null)
      .eq("status", "succeeded")
      .range(0, DEFAULT_ROW_CAP - 1);
    return toLeadIdSet(data, error);
  } catch {
    return null;
  }
}

/** Leads that have reached the funnel's one status-derived stage. */
async function filedLeadCount(): Promise<number | null> {
  try {
    const { count, error } = await getAdminSupabase()
      .from("leads")
      .select("id", { count: "exact", head: true })
      .in("status", [...FILED_LEAD_STATUSES]);
    if (error) return null;
    return count ?? 0;
  } catch {
    return null;
  }
}

/**
 * Live leads — everything except the `dead` side-exit. The funnel's first stage: a
 * lost lead is not in the pipeline, so counting it would understate every downstream
 * conversion rate.
 */
async function liveLeadCount(): Promise<number | null> {
  try {
    const { count, error } = await getAdminSupabase()
      .from("leads")
      .select("id", { count: "exact", head: true })
      .neq("status", "dead");
    if (error) return null;
    return count ?? 0;
  } catch {
    return null;
  }
}

/** Lead rows the queue reasons over. */
async function queueLeads(): Promise<QueueLeadRow[]> {
  try {
    const { data, error } = await getAdminSupabase()
      .from("leads")
      .select("id, name, email, mobile, status, created_at")
      .order("created_at", { ascending: false })
      .range(0, DEFAULT_ROW_CAP - 1);
    if (error || !data) return [];
    return data as unknown as QueueLeadRow[];
  } catch {
    return [];
  }
}

async function failedPayments(): Promise<QueuePaymentRow[]> {
  try {
    const { data, error } = await getAdminSupabase()
      .from("payments")
      .select("id, lead_id, status, last_error, created_at")
      .eq("status", "failed")
      .order("created_at", { ascending: false })
      .range(0, DEFAULT_ROW_CAP - 1);
    if (error || !data) return [];
    return data as unknown as QueuePaymentRow[];
  } catch {
    return [];
  }
}

/**
 * Newest messages, for thread grouping. Newest-first + capped: the queue only needs
 * the LAST message per contact, so the newest window is exact for every contact
 * appearing in it.
 */
async function queueMessages(): Promise<WaMessage[]> {
  try {
    const { data, error } = await getAdminSupabase()
      .from("whatsapp_messages")
      .select(
        "id, lead_id, direction, channel, from_number, to_number, body, status, sent_at",
      )
      .order("sent_at", { ascending: false })
      .range(0, DEFAULT_ROW_CAP - 1);
    if (error || !data) return [];
    return data as unknown as WaMessage[];
  } catch {
    return [];
  }
}

/** Fetch everything the overview needs, in parallel. */
export async function getOverview(): Promise<Overview> {
  const now = Date.now();
  const last7From = new Date(now - 7 * DAY_MS).toISOString();
  const prev7From = new Date(now - 14 * DAY_MS).toISOString();
  const nowIso = new Date(now).toISOString();
  const seriesSince = new Date(now - 14 * DAY_MS);

  const [
    countsList,
    last7,
    prev7,
    series,
    leadsRecent,
    liveLeads,
    filed,
    cisIds,
    bankIds,
    declarationIds,
    paidIds,
    leadRows,
    payments,
    messages,
  ] = await Promise.all([
    Promise.all(OVERVIEW_TABLES.map((t) => safeCount(t))),
    countLeadsBetween(last7From, nowIso),
    countLeadsBetween(prev7From, last7From),
    leadSeries(seriesSince),
    recentLeads(),
    liveLeadCount(),
    filedLeadCount(),
    cisSubmittedLeadIds(),
    bankStatementLeadIds(),
    declarationLeadIds(),
    paidLeadIds(),
    queueLeads(),
    failedPayments(),
    queueMessages(),
  ]);

  const counts = Object.fromEntries(
    OVERVIEW_TABLES.map((t, i) => [t, countsList[i]]),
  ) as Record<OverviewTable, number | null>;

  // "Docs" is either kind of upload. Unknown only when BOTH sources failed —
  // otherwise report what we could read rather than discarding it.
  const docsIds =
    cisIds === null && bankIds === null
      ? null
      : new Set<string>([...(cisIds ?? []), ...(bankIds ?? [])]);

  const funnel = buildFunnel({
    leads: liveLeads,
    docs: docsIds === null ? null : docsIds.size,
    declaration: declarationIds === null ? null : declarationIds.size,
    filed,
    paid: paidIds === null ? null : paidIds.size,
  });

  const queue = buildActionQueue({
    leads: leadRows,
    docsLeadIds: docsIds ?? new Set(),
    declarationLeadIds: declarationIds ?? new Set(),
    payments,
    messages,
    now,
  });

  return {
    counts,
    leads: { total: counts.leads, last7, prev7, series },
    funnel,
    queue,
    recentLeads: leadsRecent,
  };
}
