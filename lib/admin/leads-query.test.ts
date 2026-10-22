import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { queryLeads } from "./leads-query";

it("passes inclusion, search, sort and offset to the server page RPC", async () => {
  const rpc = vi.fn().mockResolvedValue({
    data: { rows: [{ id: "real", is_test: false }], total: 2005 },
    error: null,
  });
  const result = await queryLeads(
    {
      includeTest: false,
      search: " Ana ",
      sort: "name",
      descending: false,
      page: 80,
      pageSize: 25,
    },
    { rpc } as unknown as SupabaseClient,
  );
  expect(result).toMatchObject({ total: 2005, rows: [{ id: "real" }] });
  expect(rpc).toHaveBeenCalledWith("list_admin_leads_page", {
    p_include_test: false,
    p_search: "Ana",
    p_sort: "name",
    p_desc: false,
    p_offset: 2000,
    p_limit: 25,
  });
});

it("rejects unapproved sorts and an unreadable page", async () => {
  const rpc = vi
    .fn()
    .mockResolvedValue({ data: null, error: { message: "down" } });
  await expect(
    queryLeads(
      {
        includeTest: false,
        search: "",
        sort: "is_test" as never,
        descending: true,
        page: 0,
        pageSize: 25,
      },
      { rpc } as unknown as SupabaseClient,
    ),
  ).rejects.toThrow("Invalid");
  expect(rpc).not.toHaveBeenCalled();
  await expect(
    queryLeads(
      {
        includeTest: false,
        search: "",
        sort: "created_at",
        descending: true,
        page: 0,
        pageSize: 25,
      },
      { rpc } as unknown as SupabaseClient,
    ),
  ).rejects.toThrow("unavailable");
});
