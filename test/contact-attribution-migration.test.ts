import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";

it("adds nullable attribution without changing historical messages or RLS", async () => {
  const db = new PGlite();
  try {
    await db.exec(
      readFileSync(
        "supabase/migrations/20260630120000_create_contact_enquiries.sql",
        "utf8",
      ),
    );
    await db.exec(
      "INSERT INTO public.contact_enquiries(name,email,message,consent) VALUES ('Dave','dave@example.invalid','Questions feedback',true)",
    );
    const migration = readFileSync(
      "supabase/migrations/20261014130000_contact_enquiry_attribution.sql",
      "utf8",
    );
    await db.exec(migration);
    expect(
      (
        await db.query(
          "SELECT message,source_page,entry_point FROM public.contact_enquiries",
        )
      ).rows,
    ).toEqual([
      { message: "Questions feedback", source_page: null, entry_point: null },
    ]);
    await db.exec(
      "INSERT INTO public.contact_enquiries(name,email,message,source_page,entry_point) VALUES ('Jane','jane@example.invalid','Please help','/upload/[token]/documents','footer')",
    );
    expect(
      (
        await db.query(
          "SELECT source_page,entry_point FROM public.contact_enquiries WHERE name='Jane'",
        )
      ).rows,
    ).toEqual([
      { source_page: "/upload/[token]/documents", entry_point: "footer" },
    ]);
    expect(
      (
        await db.query(
          "SELECT relrowsecurity FROM pg_class WHERE oid='public.contact_enquiries'::regclass",
        )
      ).rows,
    ).toEqual([{ relrowsecurity: true }]);
  } finally {
    await db.close();
  }
});
