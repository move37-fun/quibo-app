import { execFileSync } from "node:child_process";

/** Execute fixture SQL only against this task's isolated loopback database. */
export function migrationSql(sql: string): string {
  const value = process.env.MIGRATION_TEST_DATABASE_URL;
  if (!value) throw new Error("MIGRATION_TEST_DATABASE_URL is required");
  const url = new URL(value);
  if (
    !["localhost", "127.0.0.1"].includes(url.hostname) ||
    url.port !== "55439"
  ) {
    throw new Error(
      "Migration tests require the isolated local database on port 55439",
    );
  }
  return execFileSync(
    "docker",
    [
      "exec",
      "-i",
      "supabase_db_quibo-admin-records",
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-At",
    ],
    { input: sql, encoding: "utf8" },
  );
}
