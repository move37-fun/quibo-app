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

export const DEFAULT_PAGE_SIZE = 25;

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

export interface PageResult<T = Record<string, unknown>> {
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

/** One page of a table, newest-first by default, with an exact total count. */
export async function fetchPage(
  table: string,
  opts: {
    page?: number;
    pageSize?: number;
    select?: string;
    orderBy?: string;
    ascending?: boolean;
  } = {},
): Promise<PageResult> {
  const page = Math.max(1, opts.page ?? 1);
  const pageSize = opts.pageSize ?? DEFAULT_PAGE_SIZE;
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  let query = getAdminSupabase()
    .from(table)
    .select(opts.select ?? "*", { count: "exact" })
    .range(from, to);
  query = query.order(opts.orderBy ?? "created_at", {
    ascending: opts.ascending ?? false,
  });

  const { data, error, count } = await query;
  if (error) {
    throw new Error(`admin fetchPage(${table}) failed: ${error.message}`);
  }
  const total = count ?? 0;
  return {
    rows: (data ?? []) as unknown as Record<string, unknown>[],
    total,
    page,
    pageSize,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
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
