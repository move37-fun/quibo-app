import { describe, expect, it } from "vitest";
import { authorizeRevisionEdit } from "./edit-guard";
import { MemoryRevisionStore } from "./store";
import type { PaidReturnPurchase } from "./types";

const purchase: PaidReturnPurchase = {
  id: "purchase",
  leadId: "lead",
  taxYear: "2025/26",
  paymentId: "paid",
  originalAuthorizationId: "original",
};
const owner = { leadId: "lead", taxYear: "2025/26" };
describe("paid answer edit boundary", () => {
  async function setup() {
    const store = new MemoryRevisionStore([purchase]);
    const draft = await store.startDraft({
      purchaseId: purchase.id,
      predecessorId: null,
      filingStatus: "not_filed",
      guidanceAcknowledged: false,
      profileId: null,
    });
    if (!draft) throw new Error("Missing draft");
    return {
      draft,
      deps: {
        enabled: true,
        store,
        payments: {
          successfulPaymentForLead: async () => ({ id: "paid" }) as never,
        },
        purchase: async () => purchase,
      },
    };
  }
  it("refuses a paid save without a draft selector", async () => {
    const { deps } = await setup();
    expect(await authorizeRevisionEdit(owner, undefined, deps)).toEqual({
      kind: "error",
      code: "contact_support",
    });
  });
  it("refuses paid edits even with an existing amendment draft", async () => {
    const { draft, deps } = await setup();
    expect(await authorizeRevisionEdit(owner, draft.id, deps)).toEqual({
      kind: "error",
      code: "contact_support",
    });
    expect(await authorizeRevisionEdit(owner, "foreign", deps)).toMatchObject({
      kind: "error",
    });
  });
  it("enforces the paid lock when the revisions feature is disabled", async () => {
    const { deps } = await setup();
    const disabled = { ...deps, enabled: false };
    expect(await authorizeRevisionEdit(owner, undefined, disabled)).toEqual({
      kind: "error",
      code: "contact_support",
    });
  });
  it("keeps unpaid editing unchanged and refuses errors instead of treating them as absence", async () => {
    const { deps } = await setup();
    expect(
      await authorizeRevisionEdit(owner, undefined, {
        ...deps,
        payments: { successfulPaymentForLead: async () => null },
      }),
    ).toEqual({ kind: "unpaid" });
    expect(
      await authorizeRevisionEdit(owner, undefined, {
        ...deps,
        payments: {
          successfulPaymentForLead: async () => {
            throw new Error("DB down");
          },
        },
      }),
    ).toEqual({ kind: "error", code: "unavailable" });
  });
});
