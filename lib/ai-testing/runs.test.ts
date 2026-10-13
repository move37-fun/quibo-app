import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { currentRunContract, startTestRun, TestRunError } from "./runs";

const caseId = "aaaaaaaa-0000-4000-8000-000000000001";
const documentId = "bbbbbbbb-0000-4000-8000-000000000001";
const runId = "cccccccc-0000-4000-8000-000000000001";
const actor = {
  id: "dddddddd-0000-4000-8000-000000000001",
  email: "admin@example.invalid",
  role: "admin",
};

it("starts only through the atomic RPC with the server-owned settings and hashes", async () => {
  const rpc = vi.fn().mockResolvedValue({ data: runId, error: null });
  const client = { rpc } as unknown as SupabaseClient;
  expect(
    await startTestRun(client, {
      caseId,
      documentIds: [documentId],
      actor: actor as never,
    }),
  ).toEqual({ id: runId });
  const contract = await currentRunContract();
  expect(rpc).toHaveBeenCalledWith("start_admin_ai_test_run", {
    p_case_id: caseId,
    p_document_ids: [documentId],
    p_draft_id: null,
    p_actor: actor.id,
    p_settings: contract.settings,
    p_schema_hashes: contract.schemaHashes,
  });
  expect(contract.settings.bank_parse).toMatchObject({
    model: "claude-opus-5",
    maxTokens: 64000,
    effort: "high",
  });
  expect(contract.settings.bank_parse).not.toHaveProperty("temperature");
  expect(contract.schemaHashes.bank_parse).toMatch(/^[0-9a-f]{64}$/);
});

it("rejects non-admins and duplicate or invalid document IDs before a database call", async () => {
  const rpc = vi.fn();
  const client = { rpc } as unknown as SupabaseClient;
  await expect(
    startTestRun(client, {
      caseId,
      documentIds: [documentId],
      actor: { ...actor, role: "customer" } as never,
    }),
  ).rejects.toMatchObject({ code: "forbidden" });
  await expect(
    startTestRun(client, {
      caseId,
      documentIds: [documentId, documentId],
      actor: actor as never,
    }),
  ).rejects.toMatchObject({ code: "invalid" });
  expect(rpc).not.toHaveBeenCalled();
});

it("reports the unique active-run constraint as a conflict", async () => {
  const rpc = vi
    .fn()
    .mockResolvedValue({ data: null, error: { code: "23505" } });
  await expect(
    startTestRun({ rpc } as unknown as SupabaseClient, {
      caseId,
      documentIds: [documentId],
      actor: actor as never,
    }),
  ).rejects.toEqual(new TestRunError("conflict"));
});
