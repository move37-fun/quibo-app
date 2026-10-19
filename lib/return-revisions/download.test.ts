import { expect, it, vi } from "vitest";
import type { PreparedArtifactStore } from "@/lib/filing/prepared-artifact-store";
import { downloadRevision } from "./download";
import type { OwnedRevisionCase } from "./ownership";
import { MemoryRevisionStore } from "./store";

const owner: OwnedRevisionCase = {
  leadId: "lead",
  taxYear: "2025/26",
  profileId: null,
  subject: { kind: "lead", leadId: "lead" },
  proof: { kind: "token", token: "private" },
};
const purchase = {
  id: "purchase",
  leadId: "lead",
  taxYear: "2025/26",
  paymentId: "paid",
  originalAuthorizationId: "original",
};
async function setup() {
  const store = new MemoryRevisionStore([purchase]);
  const draft = await store.startDraft({
    purchaseId: "purchase",
    predecessorId: null,
    filingStatus: "filed",
    guidanceAcknowledged: true,
    profileId: null,
  });
  if (!draft) throw new Error("draft");
  const candidate = {
    snapshot: {
      taxYear: "2025/26",
      taxRegion: "rest_of_uk" as const,
      box9: 30000,
      box10: 0,
      box20: 5000,
      box38: 6000,
      box25: null,
      box24_1: null,
    },
    digest: "a".repeat(64),
    sourceVersion: 0,
    flags: [],
  };
  store.recordDeclaration("decl", draft.id, "lead", candidate.digest);
  store.recordArtifact("pdf", "lead");
  const artifacts = {
    readyById: vi.fn(async () => null),
    latestReady: vi.fn(async () => null),
    markReady: vi.fn(async () => true),
  } as unknown as PreparedArtifactStore;
  const deps = {
    store,
    purchase: async () => purchase,
    artifacts,
    profiles: {
      lookup: vi.fn(
        async (): Promise<
          import("@/lib/pdf-rendering/profiles").ProfileLookup
        > => ({ kind: "legacy", reason: "absent" }),
      ),
    },
    stage: vi.fn(
      async (
        _candidate: import("./types").RevisionCandidate,
        _context: import("./filing-guidance").RevisionPdfContext,
        _digest: string,
        _leadId: string,
        _recovery?: {
          originalArtifactId: string;
          profile: import("@/lib/pdf-rendering/profiles").RenderingProfileId;
        },
      ) => "replacement",
    ),
  };
  return { deps, draft, candidate };
}
it("rejects draft and foreign revision downloads", async () => {
  const { deps, draft } = await setup();
  expect(await downloadRevision(owner, draft.id, deps)).toMatchObject({
    kind: "error",
    code: "revision_required",
  });
  expect(
    await downloadRevision({ ...owner, leadId: "other" }, draft.id, deps),
  ).toMatchObject({ kind: "error", code: "not_found" });
  expect(deps.stage).not.toHaveBeenCalled();
});
it("recovers an expired publication only from its frozen snapshot and saved instructions", async () => {
  const { deps, draft, candidate } = await setup();
  await deps.store.publish({
    draftId: draft.id,
    leadId: "lead",
    candidate,
    declarationId: "decl",
    artifactId: "pdf",
    acknowledgedFlagCodes: [],
  });
  const bytes = new Uint8Array([37, 80, 68, 70]);
  vi.mocked(deps.artifacts.readyById).mockImplementation(async (id) =>
    id === "replacement"
      ? { id, leadId: "lead", figureDigest: "stored", bytes }
      : null,
  );
  deps.store.advanceSourceVersion("lead");
  const result = await downloadRevision(owner, draft.id, deps);
  expect(result).toMatchObject({ bytes });
  expect(deps.stage.mock.calls[0][0]).toMatchObject({
    snapshot: candidate.snapshot,
  });
  expect(deps.stage.mock.calls[0][1]).toEqual({
    version: 1,
    filingStatus: "filed",
  });
  expect(deps.artifacts.markReady).toHaveBeenCalledOnce();
});
it("refuses a recovery whose artifact cannot be made ready", async () => {
  const { deps, draft, candidate } = await setup();
  await deps.store.publish({
    draftId: draft.id,
    leadId: "lead",
    candidate,
    declarationId: "decl",
    artifactId: "pdf",
    acknowledgedFlagCodes: [],
  });
  vi.mocked(deps.artifacts.markReady).mockResolvedValue(false);
  expect(await downloadRevision(owner, draft.id, deps)).toMatchObject({
    kind: "error",
    code: "pdf_unavailable",
  });
});

async function published() {
  const data = await setup();
  await data.deps.store.publish({
    draftId: data.draft.id,
    leadId: "lead",
    candidate: data.candidate,
    declarationId: "decl",
    artifactId: "pdf",
    acknowledgedFlagCodes: [],
  });
  return data;
}
it("expired_revision_recovers_original_profile_with_flag_off", async () => {
  const { deps, draft, candidate } = await published();
  deps.profiles.lookup.mockResolvedValue({
    kind: "bound",
    binding: {
      artifactId: "pdf",
      leadId: "lead",
      figureDigest: "digest",
      profile: "gotenberg-v1",
    },
  });
  await downloadRevision(owner, draft.id, deps);
  expect(deps.stage.mock.calls[0][4]).toEqual({
    originalArtifactId: "pdf",
    profile: "gotenberg-v1",
  });
  expect(deps.stage.mock.calls[0][0].snapshot).toEqual(candidate.snapshot);
  expect(deps.artifacts.latestReady).toHaveBeenCalledWith(
    "lead",
    expect.any(String),
    "pdf",
    "gotenberg-v1",
  );
});
it("ready_revision_download_ignores_renderer_outage", async () => {
  const { deps, draft } = await published();
  deps.profiles.lookup.mockResolvedValue({ kind: "unavailable" });
  const exact = {
    id: "pdf",
    leadId: "lead",
    figureDigest: "digest",
    bytes: new Uint8Array([1]),
  };
  vi.mocked(deps.artifacts.readyById).mockResolvedValue(exact);
  expect(await downloadRevision(owner, draft.id, deps)).toEqual(exact);
  const { onlineFilingPdf } = await import("@/lib/filing/online-filing-pdf");
  expect(onlineFilingPdf).toHaveBeenCalledWith(
    exact.bytes,
    owner.taxYear,
    expect.objectContaining({
      version: expect.any(Number),
      filingStatus: expect.any(String),
    }),
  );
  expect(deps.profiles.lookup).not.toHaveBeenCalled();
  expect(deps.stage).not.toHaveBeenCalled();
});
it("registry_read_failure_refuses_recovery", async () => {
  const { deps, draft } = await published();
  deps.profiles.lookup.mockResolvedValue({ kind: "unavailable" });
  expect(await downloadRevision(owner, draft.id, deps)).toEqual({
    kind: "error",
    code: "pdf_unavailable",
  });
  expect(deps.stage).not.toHaveBeenCalled();
});

// PDF layout and preservation are tested with real packs in online-filing-pdf.test.
vi.mock("@/lib/filing/online-filing-pdf", () => ({
  onlineFilingPdf: vi.fn(async (bytes: Uint8Array) => bytes),
}));
