import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  owner: vi.fn(),
  payment: vi.fn(),
  binding: vi.fn(),
  original: vi.fn(),
  receipt: vi.fn(),
  getPayment: vi.fn(),
  records: vi.fn(),
  bind: vi.fn(),
}));
vi.mock("@/lib/upload/resolve-case-request", () => ({
  resolveCaseRequest: h.owner,
}));
vi.mock("@/lib/billing/store", () => ({
  getPaymentStore: () => ({
    successfulPaymentForLead: h.payment,
    authorizationForPayment: h.binding,
    get: h.getPayment,
    bindPaymentAuthorization: h.bind,
  }),
}));
vi.mock("@/lib/recompute/authorization-store", () => ({
  getAuthorizationStore: () => ({
    recordById: h.original,
    recordsForLead: h.records,
  }),
}));
vi.mock("@/lib/billing/payment-receipt-store", () => ({
  resolvePaymentReceiptPurchase: h.receipt,
}));

import { resolveScopeAccess } from "./access";

beforeEach(() => {
  vi.resetAllMocks();
  h.owner.mockResolvedValue({ leadId: "verified", profileId: "actor" });
  h.payment.mockResolvedValue({
    id: "paid",
    leadId: "verified",
    status: "succeeded",
    currency: "gbp",
    amountPence: 9900,
  });
  h.binding.mockResolvedValue("original");
  h.getPayment.mockResolvedValue({ id: "paid", leadId: "verified" });
  h.records.mockResolvedValue([
    {
      id: "original",
      artifactId: "artifact",
      figures: {
        taxYear: "2025/26",
        box9: 30000,
        box10: 0,
        box20: 5000,
        box38: 6000,
      },
    },
  ]);
  h.bind.mockResolvedValue(true);
  h.original.mockResolvedValue({
    id: "original",
    figures: { taxYear: "2025/26" },
  });
});
it("restores an older paid case with one unambiguous authorization before saving its answer", async () => {
  h.binding.mockResolvedValue(null);
  expect(await resolveScopeAccess({ kind: "token", token: "private" })).toEqual(
    {
      leadId: "verified",
      profileId: "actor",
      authorizationId: "original",
      taxYear: "2025/26",
      actorKind: "token",
    },
  );
  expect(h.bind).toHaveBeenCalledWith("paid", "original", "verified");
});
it.each(["token", "session"] as const)(
  "uses the %s proof's verified owner and exact purchased authorization",
  async (kind) => {
    const proof =
      kind === "token"
        ? { kind, token: "private" }
        : { kind, leadId: "claimed" };
    expect(await resolveScopeAccess(proof)).toEqual({
      leadId: "verified",
      profileId: "actor",
      authorizationId: "original",
      taxYear: "2025/26",
      actorKind: kind,
    });
    expect(h.original).toHaveBeenCalledWith("original", "verified");
  },
);
it("preserves session MFA refusals without touching payment or storage", async () => {
  const blocked = new Response(null, { status: 403 });
  h.owner.mockResolvedValue(blocked);
  expect(await resolveScopeAccess({ kind: "session", leadId: "claimed" })).toBe(
    blocked,
  );
  expect(h.payment).not.toHaveBeenCalled();
});
it.each([
  null,
  { status: "pending" },
  { leadId: "foreign" },
  { currency: "usd" },
  { amountPence: 0 },
])("rejects an absent or invalid purchase %j", async (override) => {
  h.payment.mockResolvedValue(
    override && {
      id: "paid",
      leadId: "verified",
      status: "succeeded",
      currency: "gbp",
      amountPence: 9900,
      ...override,
    },
  );
  expect(
    await resolveScopeAccess({ kind: "token", token: "private" }),
  ).toBeNull();
  expect(h.original).not.toHaveBeenCalled();
});
it("binds a receipt only to its verified original purchase, independently of case access", async () => {
  h.receipt.mockResolvedValue({
    leadId: "receipt-owner",
    original: { id: "receipt-original", figures: { taxYear: "2024/25" } },
  });
  expect(
    await resolveScopeAccess({ kind: "receipt", token: "a".repeat(64) }),
  ).toEqual({
    leadId: "receipt-owner",
    profileId: null,
    authorizationId: "receipt-original",
    taxYear: "2024/25",
    actorKind: "receipt",
  });
  expect(h.owner).not.toHaveBeenCalled();
  expect(h.payment).not.toHaveBeenCalled();
  h.receipt.mockResolvedValue(null);
  expect(
    await resolveScopeAccess({ kind: "receipt", token: "a".repeat(64) }),
  ).toBeNull();
});
