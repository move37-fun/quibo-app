import { expect, it, vi } from "vitest";
import type { OwnedRevisionCase } from "./ownership";
import { MemoryRevisionStore } from "./store";
import { loadRevisionView, type ViewDependencies } from "./view";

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
const snapshot = {
  taxYear: "2025/26",
  taxRegion: "rest_of_uk" as const,
  box9: 30000,
  box10: 0,
  box20: 5000,
  box38: 6000,
  box25: null,
  box24_1: null,
  overpaidPence: 100000,
};
function deps() {
  return {
    store: new MemoryRevisionStore([purchase]),
    purchase: async () => purchase,
    original: async () => snapshot,
    candidate: vi.fn(async () => ({
      snapshot: { ...snapshot, overpaidPence: 150000 },
      digest: "a".repeat(64),
      sourceVersion: 0,
      flags: [],
    })),
  };
}
it("defaults to original and keeps it available when revision lookup fails", async () => {
  const d = deps();
  expect(await loadRevisionView(owner, undefined, d)).toMatchObject({
    kind: "original",
    original: snapshot,
    available: true,
  });
  d.purchase = async () => ({ kind: "error", code: "unavailable" }) as never;
  expect(await loadRevisionView(owner, undefined, d)).toMatchObject({
    kind: "original",
    original: snapshot,
    available: false,
  });
  expect(d.candidate).not.toHaveBeenCalled();
});
it("loads draft figures only for the owned active selector", async () => {
  const d = deps();
  const draft = await d.store.startDraft({
    purchaseId: "purchase",
    predecessorId: null,
    filingStatus: "not_filed",
    guidanceAcknowledged: false,
    profileId: null,
  });
  if (!draft) throw new Error("draft");
  expect(await loadRevisionView(owner, draft.id, d)).toMatchObject({
    kind: "draft",
    candidate: { snapshot: { overpaidPence: 150000 } },
    previousRefundPence: 100000,
  });
  expect(await loadRevisionView(owner, "foreign", d)).toEqual({
    kind: "error",
    code: "not_found",
  });
});
it("uses a frozen publication without reading the next draft's live figures", async () => {
  const d = deps();
  const draft = await d.store.startDraft({
    purchaseId: "purchase",
    predecessorId: null,
    filingStatus: "filed",
    guidanceAcknowledged: true,
    profileId: null,
  });
  if (!draft) throw new Error("draft");
  const c = await d.candidate();
  d.store.recordDeclaration("decl", draft.id, "lead", c.digest);
  d.store.recordArtifact("pdf", "lead");
  await d.store.publish({
    draftId: draft.id,
    leadId: "lead",
    candidate: c,
    declarationId: "decl",
    artifactId: "pdf",
    acknowledgedFlagCodes: [],
  });
  d.candidate.mockRejectedValue(new Error("changed"));
  expect(await loadRevisionView(owner, draft.id, d)).toMatchObject({
    kind: "published",
    selected: { snapshot: c.snapshot },
    published: [{ version: 1 }],
  });
  expect(d.candidate).toHaveBeenCalledOnce();
});

it("keeps the original accessible if revision reads throw", async () => {
  const d = deps();
  d.store.listPublished = async () => {
    throw new Error("store offline");
  };
  expect(await loadRevisionView(owner, undefined, d)).toMatchObject({
    kind: "original",
    original: snapshot,
    available: false,
  });
});

it("preserves an unprovable purchase reason for actionable original-page guidance", async () => {
  const d: ViewDependencies = deps();
  d.purchase = async () => ({ kind: "error", code: "purchase_unavailable" });
  expect(await loadRevisionView(owner, undefined, d)).toMatchObject({
    kind: "original",
    available: false,
    unavailableReason: "purchase_unavailable",
  });
});
