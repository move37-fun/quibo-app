/**
 * Admin read-only data layer (server-only).
 *
 * Every read here goes through the SERVICE-ROLE client — the only way to see the
 * RLS-locked operational tables. These helpers are generic (table name + column
 * projection) rather than one bespoke store per table, because the admin views are
 * uniform read-and-paginate; the per-table shape lives in lib/admin/tables.ts.
 *
 * Nothing here writes, decrypts, or returns storage file contents. PII bytea
 * columns are never selected by the list views (see tables.ts); the lead-detail
 * view reads them only to report presence (provided / not), never their value.
 */

import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getServiceSupabase } from "@/lib/supabase/server";

/** Service client or throw — admin pages require a configured environment. */
export function getAdminSupabase(): SupabaseClient {
  const client = getServiceSupabase();
  if (!client) {
    throw new Error(
      "Supabase is not configured — admin data layer unavailable.",
    );
  }
  return client;
}

/** Default upper bound on rows pulled into the client tables. */
export const DEFAULT_ROW_CAP = 2000;

export interface AllRowsResult<T = Record<string, unknown>> {
  rows: T[];
  total: number;
  /** True when `total` exceeded `cap`, so `rows` is only the newest `cap`. */
  capped: boolean;
}

/**
 * Fetch up to `cap` rows for a table, newest-first, with an exact total count.
 * Backs the client-side TanStack tables (sort/filter/paginate happen in-browser),
 * so we pull the whole table once. `capped` lets the UI warn when a table is
 * larger than the cap — a signal to move that view to server-side paging later.
 */
export async function fetchAllRows(
  table: string,
  opts: {
    select?: string;
    orderBy?: string;
    ascending?: boolean;
    cap?: number;
  } = {},
): Promise<AllRowsResult> {
  const cap = opts.cap ?? DEFAULT_ROW_CAP;
  const { data, error, count } = await getAdminSupabase()
    .from(table)
    .select(opts.select ?? "*", { count: "exact" })
    .order(opts.orderBy ?? "created_at", { ascending: opts.ascending ?? false })
    .range(0, cap - 1);
  if (error) {
    throw new Error(`admin fetchAllRows(${table}) failed: ${error.message}`);
  }
  const total = count ?? 0;
  return {
    rows: (data ?? []) as unknown as Record<string, unknown>[],
    total,
    capped: total > cap,
  };
}

/** Exact row count (HEAD request, no rows transferred). */
export async function countRows(table: string): Promise<number> {
  const { count, error } = await getAdminSupabase()
    .from(table)
    .select("*", { count: "exact", head: true });
  if (error) {
    throw new Error(`admin countRows(${table}) failed: ${error.message}`);
  }
  return count ?? 0;
}

/** A single row by id, or null if not found. */
export async function fetchById(
  table: string,
  id: string,
  select = "*",
): Promise<Record<string, unknown> | null> {
  const { data, error } = await getAdminSupabase()
    .from(table)
    .select(select)
    .eq("id", id)
    .maybeSingle();
  if (error) {
    throw new Error(`admin fetchById(${table}) failed: ${error.message}`);
  }
  return (data as unknown as Record<string, unknown> | null) ?? null;
}

/** All rows where `column === value`, newest-first by default. */
export async function fetchWhere(
  table: string,
  column: string,
  value: string,
  opts: { select?: string; orderBy?: string; ascending?: boolean } = {},
): Promise<Record<string, unknown>[]> {
  let query = getAdminSupabase()
    .from(table)
    .select(opts.select ?? "*")
    .eq(column, value);
  query = query.order(opts.orderBy ?? "created_at", {
    ascending: opts.ascending ?? false,
  });
  const { data, error } = await query;
  if (error) {
    throw new Error(
      `admin fetchWhere(${table}.${column}) failed: ${error.message}`,
    );
  }
  return (data ?? []) as unknown as Record<string, unknown>[];
}
