import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  client: null as unknown,
  find: vi.fn(),
  cisEnabled: false,
  alert: vi.fn(),
}));
vi.mock("@/config/auto-pipeline", () => ({
  isCisAiAdmissionEnabled: () => state.cisEnabled,
}));
vi.mock("@/lib/pipeline/ai-admission-alert", () => ({
  alertStaffForAiHold: state.alert,
}));
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => state.client,
}));
vi.mock("@/lib/documents/parse-store", () => ({
  findParseDocumentByPath: state.find,
}));

import {
  claimCisPipelineFile,
  nextCisPipelineChainDepth,
  withinCisPipelineCaps,
} from "./pipeline-lease";

const claimInput = {
  documentId: "link-1",
  leadId: "lead-1",
  filePath: "lead/tok/cis.pdf",
  fileIndex: 0,
  hop: 0,
};
beforeEach(() => {
  state.client = null;
  state.cisEnabled = false;
  state.alert.mockReset();
  state.find.mockReset();
  state.find.mockResolvedValue({
    id: "file-1",
    documentType: "cis",
    leadId: "lead-1",
    storagePath: claimInput.filePath,
  });
});

it("claims the exact canonical CIS file through the atomic RPC", async () => {
  const rpc = vi.fn().mockResolvedValue({
    data: {
      kind: "claimed",
      id: "claim-1",
      documentId: "file-1",
      leadId: "lead-1",
      filePath: claimInput.filePath,
      fileIndex: 0,
    },
    error: null,
  });
  state.client = { rpc };
  expect(await claimCisPipelineFile(claimInput)).toEqual({
    kind: "claimed",
    claim: {
      id: "claim-1",
      documentId: "file-1",
      leadId: "lead-1",
      filePath: claimInput.filePath,
      fileIndex: 0,
    },
  });
  expect(state.find).toHaveBeenCalledWith(
    "cis-statements",
    claimInput.filePath,
    state.client,
  );
  expect(rpc).toHaveBeenCalledWith("claim_canonical_cis_pipeline_file", {
    p_upload_link_id: "link-1",
    p_document_id: "file-1",
    p_file_index: 0,
    p_hop: 0,
  });
});

it("does not claim a mismatched family or an unreadable canonical file", async () => {
  const rpc = vi.fn();
  state.client = { rpc };
  state.find.mockResolvedValue({
    id: "file-1",
    documentType: "bank",
    leadId: "lead-1",
  });
  expect(await claimCisPipelineFile(claimInput)).toEqual({
    kind: "unavailable",
  });
  state.find.mockRejectedValue(new Error("offline"));
  expect(await claimCisPipelineFile(claimInput)).toEqual({
    kind: "unavailable",
  });
  expect(rpc).not.toHaveBeenCalled();
});

it("reports an existing live claim without inventing a second lease", async () => {
  state.client = { rpc: async () => ({ data: { kind: "busy" }, error: null }) };
  expect(await claimCisPipelineFile(claimInput)).toEqual({ kind: "busy" });
});

it("uses the CIS-only controlled claim and keeps saturation out of claim rows", async () => {
  state.cisEnabled = true;
  const rpc = vi.fn().mockResolvedValue({
    data: { kind: "waiting_capacity", retryAt: "2026-10-22T20:00:00Z" },
    error: null,
  });
  state.client = { rpc };
  expect(await claimCisPipelineFile(claimInput)).toEqual({
    kind: "waiting_capacity",
    retryAt: "2026-10-22T20:00:00Z",
  });
  expect(rpc).toHaveBeenCalledWith(
    "claim_budgeted_cis_pipeline_file",
    expect.objectContaining({
      p_upload_link_id: "link-1",
      p_document_id: "file-1",
      p_admission_id: expect.any(String),
    }),
  );
});

describe("CIS pipeline caps", () => {
  it("continues a local-development chain after ten files without needing a cron sweep", () => {
    expect(nextCisPipelineChainDepth(8, true)).toBe(9);
    expect(nextCisPipelineChainDepth(9, true)).toBe(0);
  });

  it("leaves production continuation to its sweep at the chain boundary", () => {
    expect(nextCisPipelineChainDepth(8, false)).toBe(9);
    expect(nextCisPipelineChainDepth(9, false)).toBeNull();
  });

  it("allows a sweep to continue after the first ten CIS files", () => {
    // A chain stops at depth ten; the next sweep starts a fresh chain at hop ten.
    for (let hop = 10; hop < 12; hop += 1) {
      expect(
        withinCisPipelineCaps({
          stepsForSubmission: hop,
          stepsForLeadToday: hop,
          stepsToday: hop,
          hop,
        }),
      ).toBe(true);
    }
  });

  it("still stops at the per-submission claim limit", () => {
    expect(
      withinCisPipelineCaps({
        stepsForSubmission: 29,
        stepsForLeadToday: 29,
        stepsToday: 29,
        hop: 29,
      }),
    ).toBe(true);
    expect(
      withinCisPipelineCaps({
        stepsForSubmission: 30,
        stepsForLeadToday: 30,
        stepsToday: 30,
        hop: 30,
      }),
    ).toBe(false);
  });
});
