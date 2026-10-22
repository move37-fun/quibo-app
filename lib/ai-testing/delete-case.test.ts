import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import type { Profile } from "@/lib/admin/session";
import { deleteTestCase } from "./delete-case";

const actor = {
  id: "admin",
  role: "admin",
  email: "admin@example.invalid",
} as Profile;
const caseId = "aaaaaaaa-0000-4000-8000-000000000001";
const prefix = `test/${caseId}`;

function harness(
  options: {
    beginError?: string;
    removeError?: boolean;
    purgeError?: boolean;
  } = {},
) {
  const objects = new Map([
    [
      "bank-statements",
      new Set([`${prefix}/batch/bank.pdf`, `${prefix}/orphan.pdf`]),
    ],
    ["cis-statements", new Set([`${prefix}/batch/cis.pdf`])],
  ]);
  const calls: string[] = [];
  const rpc = vi.fn(async (name: string) => {
    calls.push(name);
    if (name === "begin_admin_ai_test_case_deletion")
      return options.beginError
        ? { error: { code: options.beginError }, data: null }
        : {
            error: null,
            data: {
              documents: [
                { bucket: "bank-statements", path: `${prefix}/batch/bank.pdf` },
                { bucket: "cis-statements", path: `${prefix}/batch/cis.pdf` },
              ],
            },
          };
    if (name === "purge_admin_ai_test_case")
      return {
        data: options.purgeError ? null : true,
        error: options.purgeError ? { code: "XX000" } : null,
      };
    throw new Error(name);
  });
  const client = {
    rpc,
    storage: {
      from: (bucket: string) => ({
        list: async (
          folder: string,
          page: { offset: number; limit: number },
        ) => {
          calls.push(`list:${bucket}`);
          const children = new Map<
            string,
            { name: string; id: string | null }
          >();
          for (const path of objects.get(bucket) ?? []) {
            if (!path.startsWith(`${folder}/`)) continue;
            const relative = path.slice(folder.length + 1);
            const [name] = relative.split("/");
            children.set(name, {
              name,
              id: relative.includes("/") ? null : "object-id",
            });
          }
          return {
            data: [...children.values()]
              .sort((a, b) => a.name.localeCompare(b.name))
              .slice(page.offset, page.offset + page.limit),
            error: null,
          };
        },
        remove: async (paths: string[]) => {
          calls.push(`remove:${bucket}`);
          if (options.removeError)
            return { error: { message: "storage unavailable" } };
          for (const path of paths) objects.get(bucket)?.delete(path);
          return { error: null };
        },
      }),
    },
  } as unknown as SupabaseClient;
  return { client, objects, rpc, calls, options };
}

it("refuses ordinary cases and active work before any private storage access", async () => {
  for (const [beginError, code] of [
    ["PT404", "not_found"],
    ["PT409", "conflict"],
  ]) {
    const h = harness({ beginError });
    await expect(
      deleteTestCase(h.client, { caseId, actor }),
    ).rejects.toMatchObject({ code });
    expect(h.calls).toEqual(["begin_admin_ai_test_case_deletion"]);
  }
});

it("removes registered and orphan PDF copies before the scoped database purge", async () => {
  const h = harness();
  expect(await deleteTestCase(h.client, { caseId, actor })).toEqual({
    status: "deleted",
    remainingObjectCount: 0,
  });
  expect([...h.objects.values()].every((paths) => paths.size === 0)).toBe(true);
  expect(h.calls.at(-1)).toBe("purge_admin_ai_test_case");
  expect(h.rpc).toHaveBeenLastCalledWith("purge_admin_ai_test_case", {
    p_case_id: caseId,
    p_actor_id: actor.id,
    p_actor_email: actor.email,
  });
});

it("reports storage failure as retryable and keeps the database case intact", async () => {
  const h = harness({ removeError: true });
  expect(await deleteTestCase(h.client, { caseId, actor })).toMatchObject({
    status: "retry_required",
    remainingObjectCount: 3,
  });
  expect(h.calls).not.toContain("purge_admin_ai_test_case");
  h.options.removeError = false;
  expect(await deleteTestCase(h.client, { caseId, actor })).toEqual({
    status: "deleted",
    remainingObjectCount: 0,
  });
});

it("never reports success when the sensitive database purge fails after storage removal", async () => {
  const h = harness({ purgeError: true });
  expect(await deleteTestCase(h.client, { caseId, actor })).toEqual({
    status: "retry_required",
    remainingObjectCount: 0,
  });
});
