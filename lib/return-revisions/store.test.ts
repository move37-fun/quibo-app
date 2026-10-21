import { describe, expect, it } from "vitest";
import { MemoryRevisionStore } from "./store";
import type { PaidReturnPurchase, RevisionCandidate } from "./types";

const purchase: PaidReturnPurchase = {
  id: "purchase",
  leadId: "lead",
  taxYear: "2025/26",
  paymentId: "payment",
  originalAuthorizationId: "authorization",
};
const candidate: RevisionCandidate = {
  snapshot: {
    taxYear: "2025/26",
    taxRegion: "rest_of_uk",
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

describe("paid revision persistence", () => {
  function setup() {
    const store = new MemoryRevisionStore([purchase]);
    const start = async () => {
      const draft = await store.startDraft({
        purchaseId: purchase.id,
        predecessorId: null,
        filingStatus: "not_filed",
        guidanceAcknowledged: false,
        profileId: null,
      });
      if (!draft) throw new Error("Fixture draft missing");
      return draft;
    };
    return { store, start };
  }
  it("reuses one active draft across simultaneous starts", async () => {
    const { store, start } = setup();
    const [a, b] = await Promise.all([start(), start()]);
    expect(a).toEqual(b);
    expect(await store.activeDraft(purchase.id)).toEqual(a);
    expect(await store.getRevision(a.id, "other-lead")).toBeNull();
  });
  it("requires filed guidance and a predecessor from the same purchase", async () => {
    const { store } = setup();
    expect(
      await store.startDraft({
        purchaseId: purchase.id,
        predecessorId: "foreign",
        filingStatus: "not_filed",
        guidanceAcknowledged: false,
        profileId: null,
      }),
    ).toBeNull();
    expect(
      await store.startDraft({
        purchaseId: purchase.id,
        predecessorId: null,
        filingStatus: "filed",
        guidanceAcknowledged: false,
        profileId: null,
      }),
    ).toBeNull();
  });
  it("rejects a revision publication after a concurrent source change", async () => {
    const { store, start } = setup();
    const draft = await start();
    store.recordDeclaration("declaration", draft.id, "lead", candidate.digest);
    store.recordArtifact("artifact", "lead");
    store.advanceSourceVersion("lead");
    expect(
      await store.publish({
        draftId: draft.id,
        leadId: "lead",
        candidate,
        declarationId: "declaration",
        artifactId: "artifact",
        acknowledgedFlagCodes: [],
      }),
    ).toEqual({ kind: "error", code: "figure_changed" });
    expect(await store.listPublished(purchase.id)).toHaveLength(0);
  });
  it("publishes once under concurrency, freezes snapshots and numbers the next version", async () => {
    const { store, start } = setup();
    const draft = await start();
    store.recordDeclaration("declaration", draft.id, "lead", candidate.digest);
    store.recordArtifact("artifact", "lead");
    const input = {
      draftId: draft.id,
      leadId: "lead",
      candidate,
      declarationId: "declaration",
      artifactId: "artifact",
      acknowledgedFlagCodes: [],
    };
    const [a, b] = await Promise.all([
      store.publish(input),
      store.publish(input),
    ]);
    expect(a).toEqual(b);
    expect(a.kind).toBe("published");
    if (a.kind !== "published") throw new Error("publication failed");
    expect(a.revision.version).toBe(1);
    a.revision.snapshot.box20 = 99;
    expect((await store.listPublished(purchase.id))[0].snapshot.box20).toBe(
      5000,
    );
    const second = await store.startDraft({
      purchaseId: purchase.id,
      predecessorId: draft.id,
      filingStatus: "filed",
      guidanceAcknowledged: true,
      profileId: null,
    });
    if (!second) throw new Error("Second fixture draft missing");
    store.recordDeclaration(
      "second-declaration",
      second.id,
      "lead",
      candidate.digest,
    );
    const result = await store.publish({
      ...input,
      draftId: second.id,
      declarationId: "second-declaration",
    });
    expect(result.kind === "published" && result.revision.version).toBe(2);
  });
  it("publishes a guide revision without a PDF artifact", async () => {
    const { store, start } = setup();
    const draft = await start();
    store.recordDeclaration("declaration", draft.id, "lead", candidate.digest);
    const result = await store.publish({
      draftId: draft.id,
      leadId: "lead",
      candidate,
      declarationId: "declaration",
      artifactId: null,
      acknowledgedFlagCodes: [],
    });
    expect(result.kind).toBe("published");
    if (result.kind !== "published") throw new Error("publication failed");
    expect(result.revision.artifactId).toBeNull();
  });
  it("refuses missing or mismatched consent, artifacts, years and second checks", async () => {
    const { store, start } = setup();
    const draft = await start();
    const input = {
      draftId: draft.id,
      leadId: "lead",
      candidate,
      declarationId: "declaration",
      artifactId: "artifact",
      acknowledgedFlagCodes: [],
    };
    expect(await store.publish(input)).toEqual({
      kind: "error",
      code: "declaration_required",
    });
    store.recordDeclaration("declaration", draft.id, "lead", candidate.digest);
    expect(await store.publish(input)).toEqual({
      kind: "error",
      code: "pdf_unavailable",
    });
    store.recordArtifact("artifact", "lead");
    expect(
      await store.publish({
        ...input,
        candidate: {
          ...candidate,
          snapshot: { ...candidate.snapshot, taxYear: "2024/25" },
        },
      }),
    ).toEqual({ kind: "error", code: "purchase_unavailable" });
    expect(
      await store.publish({
        ...input,
        candidate: {
          ...candidate,
          flags: [
            { code: "expense_ratio_high", message: "Check", merchantKey: null },
          ],
        },
      }),
    ).toMatchObject({ kind: "error", code: "second_check_flags" });
  });
  it("refuses a PDF staged for a different publication number", async () => {
    const { store, start } = setup();
    const draft = await start();
    store.recordDeclaration("declaration", draft.id, "lead", candidate.digest);
    store.recordArtifact("artifact", "lead");
    expect(
      await store.publish({
        draftId: draft.id,
        leadId: "lead",
        candidate,
        declarationId: "declaration",
        artifactId: "artifact",
        acknowledgedFlagCodes: [],
        expectedVersion: 2,
      }),
    ).toEqual({ kind: "error", code: "figure_changed" });
    expect(await store.listPublished(purchase.id)).toHaveLength(0);
  });
});
