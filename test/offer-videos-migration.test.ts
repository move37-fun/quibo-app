import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";

it("copies the shared URL to both paid offers and isolates the £99 setting", async () => {
  const db = new PGlite();
  try {
    await db.exec(
      "CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;",
    );
    await db.exec(
      "CREATE TABLE public.offer_hero_video (id boolean primary key, url text); INSERT INTO public.offer_hero_video VALUES (true, 'https://youtu.be/4TYv2PhG89A');",
    );
    await db.exec(
      readFileSync(
        "supabase/migrations/20261109111116_offer_hero_videos.sql",
        "utf8",
      ),
    );
    expect(
      (
        await db.query(
          "SELECT offer, url FROM public.offer_hero_videos ORDER BY offer",
        )
      ).rows,
    ).toEqual([
      { offer: "guided_149", url: "https://youtu.be/4TYv2PhG89A" },
      { offer: "upfront_49", url: "https://youtu.be/4TYv2PhG89A" },
      { offer: "when_ready_99", url: null },
    ]);
    await db.exec("SET ROLE anon");
    await expect(
      db.query("SELECT * FROM public.offer_hero_videos"),
    ).rejects.toThrow(/permission denied/);
  } finally {
    await db.close();
  }
});
