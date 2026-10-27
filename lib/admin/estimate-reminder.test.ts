import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  fetchById: vi.fn(),
  loadCaseArtefacts: vi.fn(),
  loadDeclaredMonthlyPay: vi.fn(),
  declaredEstimateFrom: vi.fn(),
  findActiveTokenForLead: vi.fn(),
  createUploadLink: vi.fn(),
  logAdminAction: vi.fn(),
}));

vi.mock("@/lib/admin/data", () => ({ fetchById: h.fetchById }));
vi.mock("@/lib/case-status/store", () => ({
  loadCaseArtefacts: h.loadCaseArtefacts,
}));
vi.mock("@/lib/estimate/store", () => ({
  loadDeclaredMonthlyPay: h.loadDeclaredMonthlyPay,
}));
vi.mock("@/lib/estimate/declared-estimate", () => ({
  declaredEstimateFrom: h.declaredEstimateFrom,
}));
vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({
    findActiveTokenForLead: h.findActiveTokenForLead,
    createUploadLink: h.createUploadLink,
  }),
}));
vi.mock("@/lib/admin/audit", () => ({ logAdminAction: h.logAdminAction }));
vi.mock("@/lib/env", () => ({ readEnv: () => "https://quibo.co.uk" }));

import { prepareEstimateReminder } from "./estimate-reminder";

const ID = "00000000-0000-4000-8000-000000000001";

beforeEach(() => {
  vi.clearAllMocks();
  h.fetchById.mockResolvedValue({
    id: ID,
    name: "Dave Smith",
    consent_method: "web_form",
  });
  h.loadCaseArtefacts.mockResolvedValue({
    cisDocumentsReceived: false,
    statementBatchCount: 0,
  });
  h.loadDeclaredMonthlyPay.mockResolvedValue(3000);
  h.declaredEstimateFrom.mockReturnValue({
    kind: "estimate",
    estimate: { low: 1200, high: 1800, noRefundDue: false },
  });
  h.findActiveTokenForLead.mockResolvedValue("existing-token");
  h.createUploadLink.mockResolvedValue({
    ok: true,
    token: "new-token",
    link: "https://quibo.co.uk/upload/new-token",
  });
  h.logAdminAction.mockResolvedValue(true);
});

it("prepares the first name, refund range, and this lead's existing upload link", async () => {
  expect(await prepareEstimateReminder(ID, null)).toEqual({
    kind: "ready",
    variables: {
      "1": "Dave",
      "2": "£1,200 - £1,800",
      "3": "https://quibo.co.uk/upload/existing-token",
    },
  });
  expect(h.createUploadLink).not.toHaveBeenCalled();
});

it.each([
  [
    { cisDocumentsReceived: true, statementBatchCount: 0 },
    "documents_uploaded",
  ],
  [
    { cisDocumentsReceived: false, statementBatchCount: 1 },
    "documents_uploaded",
  ],
  [null, "documents_unavailable"],
])("does not prefill when document state is %j", async (artifacts, reason) => {
  h.loadCaseArtefacts.mockResolvedValue(artifacts);
  expect(await prepareEstimateReminder(ID, null)).toEqual({
    kind: "unavailable",
    reason,
  });
  expect(h.findActiveTokenForLead).not.toHaveBeenCalled();
});

it("does not prefill a non-calculator lead", async () => {
  h.fetchById.mockResolvedValue({
    id: ID,
    name: "Dave",
    consent_method: "meta_lead_form",
  });
  expect(await prepareEstimateReminder(ID, null)).toEqual({
    kind: "unavailable",
    reason: "not_calculator_signup",
  });
});

it("does not quote a gated or zero refund", async () => {
  h.declaredEstimateFrom.mockReturnValue({ kind: "vat" });
  expect(await prepareEstimateReminder(ID, null)).toEqual({
    kind: "unavailable",
    reason: "estimate_unavailable",
  });
  h.declaredEstimateFrom.mockReturnValue({
    kind: "estimate",
    estimate: { low: 0, high: 0, noRefundDue: true },
  });
  expect(await prepareEstimateReminder(ID, null)).toEqual({
    kind: "unavailable",
    reason: "estimate_unavailable",
  });
});

it("mints and audits a new link before returning it", async () => {
  h.findActiveTokenForLead.mockResolvedValue(null);
  expect((await prepareEstimateReminder(ID, null)).kind).toBe("ready");
  expect(h.createUploadLink).toHaveBeenCalledWith(ID);
  expect(h.logAdminAction).toHaveBeenCalledWith(
    expect.objectContaining({
      action: "upload_link_generated",
      leadId: ID,
      metadata: expect.not.objectContaining({
        token: expect.anything(),
        link: expect.anything(),
      }),
    }),
  );
  const auditEntry = JSON.stringify(h.logAdminAction.mock.calls[0]?.[0]);
  expect(auditEntry).not.toContain("new-token");
  expect(auditEntry).not.toContain("/upload/");
});

it("withholds a newly minted private link when the audit write fails", async () => {
  h.findActiveTokenForLead.mockResolvedValue(null);
  h.logAdminAction.mockResolvedValue(false);
  expect(await prepareEstimateReminder(ID, null)).toEqual({
    kind: "unavailable",
    reason: "audit_unavailable",
  });
});

it("does not disclose a persisted token on retry while audit remains unavailable", async () => {
  h.findActiveTokenForLead
    .mockResolvedValueOnce(null)
    .mockResolvedValue("new-token");
  h.logAdminAction.mockResolvedValue(false);

  expect((await prepareEstimateReminder(ID, null)).kind).toBe("unavailable");
  expect(await prepareEstimateReminder(ID, null)).toEqual({
    kind: "unavailable",
    reason: "audit_unavailable",
  });
  expect(h.logAdminAction).toHaveBeenCalledTimes(2);
});
