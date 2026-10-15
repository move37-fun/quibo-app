import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";

it("creates exactly one URL setting, inaccessible to browser database roles", async () => {
  const db = new PGlite();
  try {
    await db.exec(
      "CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;",
    );
    await db.exec(
      readFileSync(
        "supabase/migrations/20261015140000_journey_video.sql",
        "utf8",
      ),
    );
    expect(
      (await db.query("SELECT id, url FROM public.journey_video")).rows,
    ).toEqual([{ id: true, url: "https://youtu.be/4TYv2PhG89A" }]);
    await expect(
      db.exec(
        "INSERT INTO public.journey_video(id,url) VALUES(false,'https://youtu.be/abcdefghijk')",
      ),
    ).rejects.toThrow();
    await db.exec("SET ROLE anon");
    await expect(
      db.query("SELECT * FROM public.journey_video"),
    ).rejects.toThrow(/permission denied/);
    await db.exec("RESET ROLE; SET ROLE authenticated");
    await expect(
      db.exec(
        "UPDATE public.journey_video SET url='https://youtu.be/abcdefghijk'",
      ),
    ).rejects.toThrow(/permission denied/);
    await db.exec(
      "RESET ROLE; SET ROLE service_role; UPDATE public.journey_video SET url='https://youtu.be/abcdefghijk'",
    );
    expect(
      (await db.query("SELECT url FROM public.journey_video")).rows,
    ).toEqual([{ url: "https://youtu.be/abcdefghijk" }]);
  } finally {
    await db.close();
  }
});
