import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getAdminSupabase } from "./data";

export const LEADS_SORT_COLUMNS = [
  "created_at",
  "name",
  "email",
  "mobile",
  "product",
  "source",
] as const;
export type LeadsSort = (typeof LEADS_SORT_COLUMNS)[number];

export interface LeadsQuery {
  includeTest: boolean;
  search: string;
  sort: LeadsSort;
  descending: boolean;
  page: number;
  pageSize: number;
}

/** Shared URL contract for the list and its CSV export. */
export function parseLeadsQuery(params: URLSearchParams): LeadsQuery {
  const rawSort = params.get("sort") ?? "created_at";
  const rawPage = Number(params.get("page") ?? "0");
  const rawSize = Number(params.get("size") ?? "25");
  return {
    includeTest: params.get("includeTest") === "1",
    search: (params.get("q") ?? "").trim().slice(0, 80),
    sort: LEADS_SORT_COLUMNS.includes(rawSort as LeadsSort)
      ? (rawSort as LeadsSort)
      : "created_at",
    descending: params.get("dir") !== "asc",
    page: Number.isSafeInteger(rawPage) && rawPage >= 0 ? rawPage : 0,
    pageSize: [10, 25, 50, 100].includes(rawSize) ? rawSize : 25,
  };
}

export interface LeadListRow {
  id: string;
  created_at: string;
  name: string | null;
  email: string | null;
  mobile: string | null;
  product: string | null;
  source: string | null;
  campaign: string | null;
  consent: boolean;
  consent_method: string | null;
  assigned_to: string | null;
  is_test: boolean;
}

/** All list controls are server-side; the SQL RPC applies is_test before LIMIT. */
export async function queryLeads(
  input: LeadsQuery,
  client: SupabaseClient = getAdminSupabase(),
): Promise<{ rows: LeadListRow[]; total: number }> {
  if (
    typeof input.includeTest !== "boolean" ||
    typeof input.search !== "string" ||
    input.search.length > 80 ||
    !LEADS_SORT_COLUMNS.includes(input.sort) ||
    typeof input.descending !== "boolean" ||
    !Number.isSafeInteger(input.page) ||
    input.page < 0 ||
    !Number.isSafeInteger(input.pageSize) ||
    input.pageSize < 1 ||
    input.pageSize > 100
  )
    throw new Error("Invalid Leads query");
  const { data, error } = await client.rpc("list_admin_leads_page", {
    p_include_test: input.includeTest,
    p_search: input.search.trim(),
    p_sort: input.sort,
    p_desc: input.descending,
    p_offset: input.page * input.pageSize,
    p_limit: input.pageSize,
  });
  if (
    error ||
    !data ||
    !Array.isArray(data.rows) ||
    !Number.isSafeInteger(data.total)
  )
    throw new Error("Leads page unavailable");
  return { rows: data.rows as LeadListRow[], total: data.total };
}
