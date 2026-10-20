import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";

let db: PGlite;
const payment = "10000000-0000-4000-8000-000000000001";
beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create table public.payments(id uuid primary key); insert into payments values ('${payment}');`);
  await db.exec(
    readFileSync(
      "supabase/migrations/20261020093000_payment_receipts.sql",
      "utf8",
    ),
  );
}, 20000);
afterAll(async () => {
  await db?.close();
});

it("reserves a payment once without rotating the original link on duplicate deliveries", async () => {
  const claim = (hash: string) =>
    db.query(
      "insert into payment_receipts(payment_id,token_hash) values ($1,$2) on conflict(payment_id) do nothing returning payment_id",
      [payment, hash],
    );
  const outcomes = await Promise.all([
    claim("a".repeat(64)),
    claim("b".repeat(64)),
  ]);
  expect(outcomes.map((r) => r.rows.length)).toEqual([1, 0]);
  expect(
    (await db.query("select token_hash,delivery_status from payment_receipts"))
      .rows,
  ).toEqual([{ token_hash: "a".repeat(64), delivery_status: "claimed" }]);
  await db.query(
    "update payment_receipts set revoked_at=now() where payment_id=$1",
    [payment],
  );
  expect(
    (await db.query("select * from payment_receipts where revoked_at is null"))
      .rows,
  ).toHaveLength(0);
});
it("keeps bearer hashes and delivery state inaccessible to browser API roles", async () => {
  for (const role of ["anon", "authenticated"])
    for (const privilege of ["SELECT", "INSERT", "UPDATE", "DELETE"])
      expect(
        (
          await db.query<{ allowed: boolean }>(
            "select has_table_privilege($1,'public.payment_receipts',$2) as allowed",
            [role, privilege],
          )
        ).rows[0].allowed,
      ).toBe(false);
  expect(
    (
      await db.query<{ allowed: boolean }>(
        "select has_table_privilege('service_role','public.payment_receipts','INSERT') as allowed",
      )
    ).rows[0].allowed,
  ).toBe(true);
  expect(
    (
      await db.query<{ enabled: boolean }>(
        "select relrowsecurity as enabled from pg_class where oid='public.payment_receipts'::regclass",
      )
    ).rows[0].enabled,
  ).toBe(true);
});
it("allows only one retry to reclaim an explicitly unsubmitted receipt", async () => {
  await db.query(
    "update payment_receipts set delivery_status='retryable', revoked_at=null where payment_id=$1",
    [payment],
  );
  const retry = (hash: string) =>
    db.query(
      "update payment_receipts set delivery_status='claimed',token_hash=$2 where payment_id=$1 and delivery_status='retryable' and revoked_at is null returning payment_id",
      [payment, hash],
    );
  expect(
    (await Promise.all([retry("c".repeat(64)), retry("d".repeat(64))])).map(
      (r) => r.rows.length,
    ),
  ).toEqual([1, 0]);
  await db.query(
    "update payment_receipts set delivery_status='accepted' where payment_id=$1",
    [payment],
  );
  expect((await retry("e".repeat(64))).rows).toHaveLength(0);
});
