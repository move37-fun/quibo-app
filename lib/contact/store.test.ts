import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { SupabaseContactStore } from "./store";

const enquiry = {
  name: "Dave",
  email: "dave@example.com",
  message: "Help with uploads",
  consent: true,
  consentAt: "2026-10-14T12:00:00Z",
  sourcePage: "/upload/[token]/documents",
  entryPoint: "footer",
};

function store(responses: { status: number; body: unknown }[]) {
  const rows: Record<string, unknown>[] = [];
  const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    rows.push(JSON.parse(String(init?.body)));
    const response = responses.shift();
    if (!response) throw new Error("Unexpected retry");
    return new Response(JSON.stringify(response.body), {
      status: response.status,
      headers: { "Content-Type": "application/json" },
    });
  });
  const client = createClient("http://localhost:9999", "fixture-key", {
    global: { fetch },
    auth: { persistSession: false },
  });
  return { store: new SupabaseContactStore(client), rows, fetch };
}

it("persists attribution in separate database columns", async () => {
  const fixture = store([{ status: 201, body: { id: "saved" } }]);
  expect(await fixture.store.save(enquiry)).toEqual({ ok: true, id: "saved" });
  expect(fixture.rows[0]).toMatchObject({
    message: enquiry.message,
    source_page: enquiry.sourcePage,
    entry_point: "footer",
  });
});

it("keeps submissions working against the pre-migration schema", async () => {
  const fixture = store([
    {
      status: 400,
      body: {
        code: "PGRST204",
        message: "Could not find the 'source_page' column in the schema cache",
      },
    },
    { status: 201, body: { id: "saved" } },
  ]);
  expect(await fixture.store.save(enquiry)).toEqual({ ok: true, id: "saved" });
  expect(fixture.rows).toHaveLength(2);
  expect(fixture.rows[1].message).toBe(enquiry.message);
  expect(fixture.rows[1]).not.toHaveProperty("source_page");
  expect(fixture.rows[1]).not.toHaveProperty("entry_point");
});

it("does not retry unrelated insert failures", async () => {
  const fixture = store([
    { status: 400, body: { code: "23514", message: "constraint failed" } },
  ]);
  expect((await fixture.store.save(enquiry)).ok).toBe(false);
  expect(fixture.fetch).toHaveBeenCalledOnce();
});

it("persists attachment manifests for general enquiries without a lead id", async () => {
  const fixture = store([{ status: 201, body: { id: "saved" } }]);
  const attachments = [
    { name: "support.pdf", path: "enquiries/fixture/0-support.pdf", size: 18 },
  ];
  expect((await fixture.store.save({ ...enquiry, attachments })).ok).toBe(true);
  expect(fixture.rows[0]).toHaveProperty("attachments", attachments);
  expect(fixture.rows[0]).not.toHaveProperty("lead_id");
});
