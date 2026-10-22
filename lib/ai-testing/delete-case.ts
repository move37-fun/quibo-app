import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Profile } from "@/lib/admin/session";
import { requireAdminActor, TestRunError } from "./runs";

const BUCKETS = ["bank-statements", "cis-statements"] as const;
type Bucket = (typeof BUCKETS)[number];

/** Includes orphan objects from a previously failed upload, not just document rows. */
async function listObjects(
  client: SupabaseClient,
  bucket: Bucket,
  prefix: string,
): Promise<string[]> {
  const paths: string[] = [];
  const folders = [prefix];
  while (folders.length) {
    const folder = folders.pop();
    if (!folder) break;
    for (let offset = 0; ; offset += 100) {
      const { data, error } = await client.storage.from(bucket).list(folder, {
        limit: 100,
        offset,
        sortBy: { column: "name", order: "asc" },
      });
      if (error || !data) throw new TestRunError("unavailable");
      for (const object of data) {
        if (
          !object.name ||
          object.name === "." ||
          object.name === ".." ||
          object.name.includes("/")
        )
          throw new TestRunError("unavailable");
        const path = `${folder}/${object.name}`;
        if (object.id) paths.push(path);
        else folders.push(path);
      }
      if (data.length < 100) break;
    }
  }
  return paths;
}

export async function deleteTestCase(
  client: SupabaseClient,
  input: { caseId: string; actor: Profile },
): Promise<{
  status: "deleted" | "retry_required";
  remainingObjectCount: number;
}> {
  requireAdminActor(input.actor);
  const { data, error } = await client.rpc(
    "begin_admin_ai_test_case_deletion",
    {
      p_case_id: input.caseId,
    },
  );
  if (error) {
    if (error.code === "PT404") throw new TestRunError("not_found");
    if (error.code === "PT409") throw new TestRunError("conflict");
    throw new TestRunError("unavailable");
  }
  if (!data || !Array.isArray(data.documents))
    throw new TestRunError("unavailable");
  if (data.alreadyDeleted === true)
    return { status: "deleted", remainingObjectCount: 0 };
  const prefix = `test/${input.caseId}`;
  const known = new Map<Bucket, Set<string>>(
    BUCKETS.map((bucket) => [bucket, new Set<string>()]),
  );
  for (const document of data.documents as { bucket: Bucket; path: string }[]) {
    if (
      !BUCKETS.includes(document.bucket) ||
      typeof document.path !== "string" ||
      !document.path.startsWith(`${prefix}/`)
    )
      throw new TestRunError("unavailable");
    known.get(document.bucket)?.add(document.path);
  }
  try {
    const inventory = await Promise.all(
      BUCKETS.map(async (bucket) => ({
        bucket,
        paths: await listObjects(client, bucket, prefix),
      })),
    );
    for (const item of inventory)
      for (const path of item.paths) known.get(item.bucket)?.add(path);
    for (const bucket of BUCKETS) {
      const paths = [...(known.get(bucket) ?? [])];
      for (let offset = 0; offset < paths.length; offset += 100) {
        const chunk = paths.slice(offset, offset + 100);
        const removed = await client.storage.from(bucket).remove(chunk);
        if (removed.error) throw new TestRunError("unavailable");
        for (const path of chunk) known.get(bucket)?.delete(path);
      }
    }
    const remaining = await Promise.all(
      BUCKETS.map((bucket) => listObjects(client, bucket, prefix)),
    );
    const remainingObjectCount = remaining.reduce(
      (total, paths) => total + paths.length,
      0,
    );
    if (remainingObjectCount)
      return { status: "retry_required", remainingObjectCount };
    const purged = await client.rpc("purge_admin_ai_test_case", {
      p_case_id: input.caseId,
      p_actor_id: input.actor.id,
      p_actor_email: input.actor.email,
    });
    if (purged.error || purged.data !== true)
      return { status: "retry_required", remainingObjectCount: 0 };
    return { status: "deleted", remainingObjectCount: 0 };
  } catch {
    return {
      status: "retry_required",
      remainingObjectCount: [...known.values()].reduce(
        (total, paths) => total + paths.size,
        0,
      ),
    };
  }
}
