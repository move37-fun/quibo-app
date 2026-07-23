/**
 * Admin overview data (server-only). One aggregate query set behind `getOverview`
 * so the landing page stays a thin renderer: guarded per-table counts, lead volume
 * (total + last-7d vs previous-7d delta + a 14-day daily series for the chart), and
 * recent activity (latest leads + latest analytics events).
 *
 * Every read goes through the service-role client (see lib/admin/data.ts) — the
 * only way to see the RLS-locked tables. Each metric is independently guarded so a
 * not-yet-migrated table degrades to `null`/empty instead of crashing the page.
 */

import "server-only";
import { countRows, getAdminSupabase } from "@/lib/admin/data";

/** Tables surfaced as count tiles on the overview (label + link live in the page). */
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

export interface RecentEvent {
  id: string;
  type: string | null;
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
  recentLeads: RecentLead[];
  recentEvents: RecentEvent[];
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

async function recentEvents(): Promise<RecentEvent[]> {
  try {
    const { data, error } = await getAdminSupabase()
      .from("events")
      .select("id, type, created_at")
      .order("created_at", { ascending: false })
      .limit(8);
    if (error || !data) return [];
    return data as unknown as RecentEvent[];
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

  const [countsList, last7, prev7, series, leadsRecent, eventsRecent] =
    await Promise.all([
      Promise.all(OVERVIEW_TABLES.map((t) => safeCount(t))),
      countLeadsBetween(last7From, nowIso),
      countLeadsBetween(prev7From, last7From),
      leadSeries(seriesSince),
      recentLeads(),
      recentEvents(),
    ]);

  const counts = Object.fromEntries(
    OVERVIEW_TABLES.map((t, i) => [t, countsList[i]]),
  ) as Record<OverviewTable, number | null>;

  return {
    counts,
    leads: { total: counts.leads, last7, prev7, series },
    recentLeads: leadsRecent,
    recentEvents: eventsRecent,
  };
}
