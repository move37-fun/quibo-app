import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";

it("adds private support documents without changing historical enquiries or opening RLS", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create table public.leads (id uuid primary key);
      create schema storage;
      create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    `);
    await db.exec(
      readFileSync(
        "supabase/migrations/20260630120000_create_contact_enquiries.sql",
        "utf8",
      ),
    );
    await db.exec(
      "insert into public.contact_enquiries(name,email,message,consent) values ('Synthetic','synthetic@example.invalid','Historical message',true)",
    );
    const migration = readFileSync(
      "supabase/migrations/20261020180000_contact_support_documents.sql",
      "utf8",
    );
    await db.exec(migration);
    await db.exec(migration);
    expect(
      (
        await db.query(
          "select message,lead_id,attachments from public.contact_enquiries",
        )
      ).rows,
    ).toEqual([
      { message: "Historical message", lead_id: null, attachments: [] },
    ]);
    expect(
      (
        await db.query(
          "select public,file_size_limit,allowed_mime_types from storage.buckets where id='contact-documents'",
        )
      ).rows,
    ).toEqual([
      {
        public: false,
        file_size_limit: 15728640,
        allowed_mime_types: ["application/pdf"],
      },
    ]);
    expect(
      (
        await db.query(
          "select relrowsecurity from pg_class where oid='public.contact_enquiries'::regclass",
        )
      ).rows,
    ).toEqual([{ relrowsecurity: true }]);
    await db.exec(
      'insert into public.leads values (\'00000000-0000-0000-0000-000000000001\'); update public.contact_enquiries set lead_id=\'00000000-0000-0000-0000-000000000001\', attachments=\'[{"name":"p60.pdf","path":"private-path","size":18}]\'; delete from public.leads',
    );
    const row = (
      await db.query<{ lead_id: string | null; attachments: unknown[] }>(
        "select lead_id,attachments from public.contact_enquiries",
      )
    ).rows[0];
    expect(row.lead_id).toBeNull();
    expect(row.attachments).toHaveLength(1);
  } finally {
    await db.close();
  }
});
