import { describe, expect, it, vi } from "vitest";

const stagePdf = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error("renderer unavailable");
  }),
);
vi.mock("./pdf", () => ({ stageRevisionPdf: stagePdf }));

import type { OwnedRevisionCase } from "./ownership";
import { publishReturnRevision, startReturnRevision } from "./service";
import { MemoryRevisionStore } from "./store";
import type { PaidReturnPurchase } from "./types";

const owner: OwnedRevisionCase = {
  leadId: "lead",
  profileId: null,
  taxYear: "2025/26",
  subject: { kind: "lead", leadId: "lead" },
  proof: { kind: "token", token: "private" },
};
const purchase: PaidReturnPurchase = {
  id: "purchase",
  leadId: "lead",
  taxYear: "2025/26",
  paymentId: "paid",
  originalAuthorizationId: "original",
};
describe("start paid return revision", () => {
  it("requires amendment guidance acknowledgment for an already-filed return", async () => {
    const store = new MemoryRevisionStore([purchase]);
    expect(
      await startReturnRevision(
        owner,
        { filingStatus: "filed", guidanceAcknowledged: false },
        { store, purchase: async () => purchase },
      ),
    ).toEqual({ kind: "error", code: "guidance_required" });
    expect(await store.activeDraft(purchase.id)).toBeNull();
  });
  it("starts one draft under concurrent requests and resumes it on reload", async () => {
    const store = new MemoryRevisionStore([purchase]);
    const deps = { store, purchase: async () => purchase };
    const input = {
      filingStatus: "not_filed" as const,
      guidanceAcknowledged: false,
    };
    const results = await Promise.all([
      startReturnRevision(owner, input, deps),
      startReturnRevision(owner, input, deps),
    ]);
    expect(results[0].kind).toBe("draft");
    const result = results[0];
    if (result.kind !== "draft") throw new Error("No draft");
    expect(result.questionsHref).toBe(
      `/upload/private/questions?revision=${result.draft.id}`,
    );
    expect(await startReturnRevision(owner, input, deps)).toMatchObject({
      kind: "draft",
      resumed: true,
      draft: { id: result.draft.id },
    });
    expect(
      (await store.purchaseForCase("lead", "2025/26"))?.originalAuthorizationId,
    ).toBe("original");
  });
  it.each(["unpaid", "pending", "failed"])(
    "refuses a %s case without creating a draft",
    async () => {
      const store = new MemoryRevisionStore();
      expect(
        await startReturnRevision(
          owner,
          { filingStatus: "not_filed", guidanceAcknowledged: false },
          {
            store,
            purchase: async () => ({
              kind: "error",
              code: "purchase_unavailable",
            }),
          },
        ),
      ).toEqual({ kind: "error", code: "purchase_unavailable" });
      expect(await store.activeDraft("purchase")).toBeNull();
    },
  );
});

describe("publish paid revisions without billing", () => {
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
  async function setup() {
    const store = new MemoryRevisionStore([purchase]);
    const draft = await store.startDraft({
      purchaseId: purchase.id,
      predecessorId: null,
      filingStatus: "not_filed",
      guidanceAcknowledged: false,
      profileId: null,
    });
    if (!draft) throw new Error("draft missing");
    store.recordDeclaration("declaration", draft.id, "lead", candidate.digest);
    const deps = {
      store,
      purchase: async () => purchase,
      candidate: vi.fn(async () => structuredClone(candidate)),
      declaration: vi.fn(async () => ({ id: "declaration", leadId: "lead" })),
    };
    return {
      store,
      draft,
      deps,
      input: {
        draftId: draft.id,
        declarationId: "declaration",
        acknowledgedFlagCodes: [],
      },
    };
  }
  it("publishes once after a lost response and never rereads live answers on retry", async () => {
    const { store, deps, input } = await setup();
    const first = await publishReturnRevision(owner, input, deps);
    expect(first.kind).toBe("published");
    deps.candidate.mockRejectedValue(new Error("live answers changed"));
    expect(await publishReturnRevision(owner, input, deps)).toEqual(first);
    expect(await store.listPublished(purchase.id)).toHaveLength(1);
    expect(first.kind === "published" && first.revision.artifactId).toBeNull();
    expect(billingForbidden.charge).not.toHaveBeenCalled();
    expect(billingForbidden.setup).not.toHaveBeenCalled();
    expect(
      await publishReturnRevision(
        owner,
        { ...input, declarationId: "another" },
        deps,
      ),
    ).toMatchObject({ kind: "error" });
  });
  it("publishes a paid guide revision when PDF rendering is unavailable", async () => {
    const { deps, input } = await setup();
    const result = await publishReturnRevision(owner, input, deps);
    expect(result.kind).toBe("published");
    expect(
      result.kind === "published" && result.revision.artifactId,
    ).toBeNull();
    expect(stagePdf).not.toHaveBeenCalled();
  });
  it("rejects mismatched consent before publishing", async () => {
    const { store, deps, input } = await setup();
    deps.declaration.mockResolvedValue({
      id: "old-declaration",
      leadId: "lead",
    });
    expect(await publishReturnRevision(owner, input, deps)).toEqual({
      kind: "error",
      code: "declaration_required",
    });
    expect(await store.listPublished(purchase.id)).toHaveLength(0);
  });
  it("refuses a changed source version before publication", async () => {
    const { store, deps, input } = await setup();
    deps.candidate.mockImplementation(async () => {
      store.advanceSourceVersion("lead");
      return structuredClone(candidate);
    });
    expect(await publishReturnRevision(owner, input, deps)).toEqual({
      kind: "error",
      code: "figure_changed",
    });
    expect(await store.listPublished(purchase.id)).toHaveLength(0);
  });
  it("rejects extra flag acknowledgments", async () => {
    const { store, deps, input } = await setup();
    expect(
      await publishReturnRevision(
        owner,
        { ...input, acknowledgedFlagCodes: ["expense_ratio_high"] },
        deps,
      ),
    ).toMatchObject({ kind: "error", code: "second_check_flags" });
    expect(await store.listPublished(purchase.id)).toHaveLength(0);
  });
  it("refuses foreign drafts", async () => {
    const { deps, input } = await setup();
    expect(
      await publishReturnRevision({ ...owner, leadId: "other" }, input, deps),
    ).toEqual({ kind: "error", code: "not_found" });
  });
});

const billingForbidden = vi.hoisted(() => ({
  charge: vi.fn(() => {
    throw new Error("revision must not charge");
  }),
  setup: vi.fn(() => {
    throw new Error("revision must not set up payment");
  }),
}));
vi.mock("@/lib/billing/charge", () => ({
  chargeFilingFee: billingForbidden.charge,
}));
vi.mock("@/lib/stripe/server", () => ({ getStripe: billingForbidden.setup }));
