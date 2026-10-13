import { beforeEach, expect, it, vi } from "vitest";
import { listCisFiles } from "./files";

const { from, signed } = vi.hoisted(() => ({ from: vi.fn(), signed: vi.fn() }));
vi.mock("@/lib/admin/data", () => ({
  getAdminSupabase: () => ({
    from,
    storage: { from: () => ({ createSignedUrl: signed }) },
  }),
}));

beforeEach(() => {
  from.mockReset();
  signed.mockReset();
});

it("lists only canonical CIS documents linked to the requested token", async () => {
  const tables: string[] = [];
  from.mockImplementation((table: string) => {
    tables.push(table);
    const query = {
      select: () => query,
      eq: () => query,
      in: () => query,
      is: () => query,
      order: () => query,
      maybeSingle: async () => ({ data: { id: "link-1" }, error: null }),
      // biome-ignore lint/suspicious/noThenProperty: PostgREST query builders are intentionally awaitable.
      then: (resolve: (value: unknown) => unknown) =>
        resolve({
          data:
            table === "document_batches"
              ? [{ id: "batch-1" }]
              : [
                  {
                    name: "cis.pdf",
                    storage_path: "lead/token/cis.pdf",
                    size_bytes: 2048,
                    mime_type: "application/pdf",
                  },
                ],
          error: null,
        }),
    };
    return query;
  });
  expect(await listCisFiles("lead", "token")).toEqual([
    {
      name: "cis.pdf",
      path: "lead/token/cis.pdf",
      size: 2048,
      type: "application/pdf",
    },
  ]);
  expect(tables).toEqual(["upload_links", "document_batches", "documents"]);
});

it("fails closed if canonical inventory is unreadable", async () => {
  from.mockImplementation(() => ({
    select: () => ({
      eq: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: null,
            error: { message: "offline" },
          }),
        }),
      }),
    }),
  }));
  await expect(listCisFiles("lead", "token")).rejects.toThrow();
});
