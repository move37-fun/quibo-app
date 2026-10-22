import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";

it("supports the real consent upsert conflict target and multiple admin changes", async () => {
  const db = new PGlite();
  try {
    await db.exec("create role anon; create role authenticated;");
    await db.exec(
      readFileSync(
        new URL(
          "../supabase/migrations/20260901150000_whatsapp_consent_events.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    const insert =
      "insert into public.whatsapp_consent_events (contact_e164,new_state,source,message_sid) values ('+15555550101',false,'inbound_stop','meta:wamid.stop') on conflict (message_sid) do nothing";
    await expect(db.exec(insert)).rejects.toMatchObject({ code: "42P10" });
    await db.exec(
      readFileSync(
        new URL(
          "../supabase/migrations/20261016110000_whatsapp_consent_conflict_index.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    await db.exec(insert);
    await db.exec(insert);
    await db.exec(
      "insert into public.whatsapp_consent_events (contact_e164,new_state,source) values ('+15555550101',true,'admin'),('+15555550101',false,'admin')",
    );
    expect(
      (
        await db.query<{ count: number }>(
          "select count(*)::int as count from public.whatsapp_consent_events",
        )
      ).rows[0].count,
    ).toBe(3);
  } finally {
    await db.close();
  }
}, 20000);
