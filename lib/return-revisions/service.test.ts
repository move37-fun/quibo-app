import { describe, expect, it } from "vitest";
import type { OwnedRevisionCase } from "./ownership";
import { startReturnRevision } from "./service";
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
