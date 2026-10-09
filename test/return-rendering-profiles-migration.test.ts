import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";

let db: PGlite;
const id = "10000000-0000-4000-8000-000000000001",
  lead = "20000000-0000-4000-8000-000000000001",
  digest = "a".repeat(64);
beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role;
 create table public.prepared_return_artifacts (id uuid primary key,lead_id uuid,figure_digest text,replaces_artifact_id uuid,object_path text unique,content_sha256 text,expires_at timestamptz);`);
  await db.exec(
    readFileSync(
      "supabase/migrations/20261009160000_return_rendering_profiles.sql",
      "utf8",
    ),
  );
}, 20000);
afterAll(async () => {
  await db?.close();
});
it("atomically_stages_and_preserves_binding_after_cleanup", async () => {
  await db.query(
    `select stage_prepared_return_with_profile($1,$2,$3,null,'test.pdf',$3,now()+interval '30 days','gotenberg-v1')`,
    [id, lead, digest],
  );
  await db.query("delete from prepared_return_artifacts where id=$1", [id]);
  expect(
    (
      await db.query(
        "select * from prepared_return_rendering_profiles where artifact_id=$1",
        [id],
      )
    ).rows,
  ).toHaveLength(1);
  await expect(
    db.query(
      `update prepared_return_rendering_profiles set profile_id='legacy-v1' where artifact_id=$1`,
      [id],
    ),
  ).rejects.toThrow();
  await expect(
    db.query(
      `select stage_prepared_return_with_profile($1,$2,$3,null,'test.pdf',$3,now()+interval '30 days','legacy-v1')`,
      [id, lead, digest],
    ),
  ).rejects.toThrow();
  expect(
    (
      await db.query("select * from prepared_return_artifacts where id=$1", [
        id,
      ])
    ).rows,
  ).toHaveLength(0);
});
it("api_roles_cannot_execute_or_read", async () => {
  const name =
    "public.stage_prepared_return_with_profile(uuid,uuid,text,uuid,text,text,timestamptz,text)";
  for (const role of ["anon", "authenticated"]) {
    expect(
      (
        await db.query<{ allowed: boolean }>(
          "select has_function_privilege($1,$2,'EXECUTE') as allowed",
          [role, name],
        )
      ).rows[0].allowed,
    ).toBe(false);
    expect(
      (
        await db.query<{ allowed: boolean }>(
          "select has_table_privilege($1,'public.prepared_return_rendering_profiles','SELECT') as allowed",
          [role],
        )
      ).rows[0].allowed,
    ).toBe(false);
  }
  expect(
    (
      await db.query<{ allowed: boolean }>(
        "select has_function_privilege('service_role',$1,'EXECUTE') as allowed",
        [name],
      )
    ).rows[0].allowed,
  ).toBe(true);
});
