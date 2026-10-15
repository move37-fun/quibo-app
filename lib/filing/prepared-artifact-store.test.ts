import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, expect, it, vi } from "vitest";
import { MemoryRenderingProfileStore } from "@/lib/pdf-rendering/profile-store";
import {
  MemoryPreparedArtifactStore,
  SupabasePreparedArtifactStore,
} from "./prepared-artifact-store";
import { fillPreparedReturnPdf } from "./sa103s-pdf";
import { prepareSa103sReturn } from "./sa103s-return";
import { SAMPLE_RETURN_INPUT } from "./sample-return";

let bytes: Uint8Array;
beforeAll(async () => {
  bytes = await fillPreparedReturnPdf(
    prepareSa103sReturn(SAMPLE_RETURN_INPUT),
    {
      sa100: readFileSync("public/hmrc/SA100-2026.pdf"),
      sa103s: readFileSync("public/hmrc/SA103S-2026.pdf"),
    },
    { overlayCoordinates: true },
  );
});
it("binding_survives_artifact_cleanup", async () => {
  vi.useFakeTimers();
  try {
    const profiles = new MemoryRenderingProfileStore();
    const store = new MemoryPreparedArtifactStore(profiles);
    const id = await store.stage({
      leadId: "lead",
      figureDigest: "digest",
      bytes,
      renderingProfile: "gotenberg-v1",
    });
    if (!id) throw new Error("stage failed");
    const before = await profiles.lookup(id, "lead", "digest");
    vi.advanceTimersByTime(31 * 24 * 60 * 60 * 1000);
    expect(await store.cleanupExpired()).toBe(1);
    expect(await profiles.lookup(id, "lead", "digest")).toEqual(before);
  } finally {
    vi.useRealTimers();
  }
});
it("same_figures_wrong_profile_is_not_reused", async () => {
  const store = new MemoryPreparedArtifactStore(
    new MemoryRenderingProfileStore(),
  );
  const first = await store.stage({
    leadId: "lead",
    figureDigest: "digest",
    bytes,
    renderingProfile: "gotenberg-v1",
  });
  const second = await store.stage({
    leadId: "lead",
    figureDigest: "digest",
    bytes,
    renderingProfile: "legacy-v1",
  });
  if (!first || !second) throw new Error("stage failed");
  await store.markReady(first, "lead", "digest");
  await store.markReady(second, "lead", "digest");
  expect(
    (await store.latestReady("lead", "digest", undefined, "gotenberg-v1"))?.id,
  ).toBe(first);
  expect(
    await store.readyById(second, "lead", "digest", "gotenberg-v1"),
  ).toBeNull();
});
function client(error: { code: string; message: string } | null) {
  const remove = vi.fn().mockResolvedValue({ error: null });
  const insert = vi.fn().mockResolvedValue({ error: null });
  const rpc = vi.fn().mockResolvedValue({ data: null, error });
  return {
    db: {
      rpc,
      from: vi.fn().mockReturnValue({ insert }),
      storage: {
        from: vi.fn().mockReturnValue({
          upload: vi.fn().mockResolvedValue({ error: null }),
          remove,
        }),
      },
    } as unknown as SupabaseClient,
    remove,
    insert,
    rpc,
  };
}
it("failed_binding_insert_leaves_no_usable_artifact", async () => {
  const { db, remove, insert } = client({
    code: "23505",
    message: "do not print provider error",
  });
  expect(
    await new SupabasePreparedArtifactStore(db).stage({
      leadId: "lead",
      figureDigest: "a".repeat(64),
      bytes,
      renderingProfile: "gotenberg-v1",
    }),
  ).toBeNull();
  expect(remove).toHaveBeenCalledOnce();
  expect(insert).not.toHaveBeenCalled();
});
it("missing_registry_allows_only_legacy", async () => {
  const error = {
    code: "PGRST202",
    message:
      "Could not find the function public.stage_prepared_return_with_profile in the schema cache",
  };
  const got = client(error);
  expect(
    await new SupabasePreparedArtifactStore(got.db).stage({
      leadId: "lead",
      figureDigest: "a".repeat(64),
      bytes,
      renderingProfile: "gotenberg-v1",
    }),
  ).toBeNull();
  expect(got.insert).not.toHaveBeenCalled();
  const legacy = client(error);
  expect(
    await new SupabasePreparedArtifactStore(legacy.db).stage({
      leadId: "lead",
      figureDigest: "a".repeat(64),
      bytes,
      renderingProfile: "legacy-v1",
    }),
  ).not.toBeNull();
  expect(legacy.insert).toHaveBeenCalledOnce();
});

it("rpc_transport_failure_removes_uploaded_pdf_and_refuses", async () => {
  const fake = client(null);
  fake.rpc.mockRejectedValueOnce(new Error("private provider sentinel"));
  expect(
    await new SupabasePreparedArtifactStore(fake.db).stage({
      leadId: "lead",
      figureDigest: "a".repeat(64),
      bytes,
      renderingProfile: "gotenberg-v1",
    }),
  ).toBeNull();
  expect(fake.remove).toHaveBeenCalledOnce();
});
it("provider_storage_errors_are_not_logged", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const db = {
    storage: {
      from: () => ({
        upload: async () => ({
          error: { message: "private provider sentinel" },
        }),
        remove: vi.fn(async () => ({ error: null })),
      }),
    },
  } as unknown as SupabaseClient;
  try {
    expect(
      await new SupabasePreparedArtifactStore(db).stage({
        leadId: "lead",
        figureDigest: "a".repeat(64),
        bytes,
        renderingProfile: "gotenberg-v1",
      }),
    ).toBeNull();
    expect(JSON.stringify(log.mock.calls)).not.toContain(
      "private provider sentinel",
    );
  } finally {
    log.mockRestore();
  }
});
