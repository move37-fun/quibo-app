import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  loadCaseProposals,
  mobileFor,
  lastParseReadySentAt,
  recordParseReadySent,
  findActiveTokenForLead,
  sendSmsMessage,
} = vi.hoisted(() => ({
  loadCaseProposals: vi.fn(),
  mobileFor: vi.fn(),
  lastParseReadySentAt: vi.fn(),
  recordParseReadySent: vi.fn(),
  findActiveTokenForLead: vi.fn(),
  sendSmsMessage: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/live-questions/case-proposals", () => ({ loadCaseProposals }));
vi.mock("@/lib/leads/store", () => ({
  getLeadStore: () => ({
    mobileFor,
    lastParseReadySentAt,
    recordParseReadySent,
  }),
}));
vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({ findActiveTokenForLead }),
}));
vi.mock("@/lib/env", () => ({
  readEnv: (key: string) =>
    key === "BASE_URL" ? "https://app.quibo.test" : undefined,
}));
vi.mock("@/lib/whatsapp/send", () => ({ sendSmsMessage }));

import { sendParseReadyText } from "./parse-ready";

beforeEach(() => {
  vi.clearAllMocks();
  loadCaseProposals.mockResolvedValue({ kind: "ready" });
  mobileFor.mockResolvedValue("07728 327 316");
  lastParseReadySentAt.mockResolvedValue(null);
  findActiveTokenForLead.mockResolvedValue("tok_secret");
  sendSmsMessage.mockResolvedValue({ ok: true, sid: "SM1" });
});

describe("sendParseReadyText", () => {
  it("waits until the whole case is ready for review", async () => {
    loadCaseProposals.mockResolvedValue({ kind: "awaiting_processing" });

    await expect(sendParseReadyText("lead-1")).resolves.toBe(false);
    expect(mobileFor).not.toHaveBeenCalled();
    expect(sendSmsMessage).not.toHaveBeenCalled();
  });

  it("sends the existing journey link to the lead's stored mobile", async () => {
    await expect(sendParseReadyText("lead-1")).resolves.toBe(true);

    expect(sendSmsMessage).toHaveBeenCalledWith(
      "+447728327316",
      expect.stringContaining("https://app.quibo.test/upload/tok_secret"),
    );
    expect(recordParseReadySent).toHaveBeenCalledWith("lead-1");
  });

  it("sends when review is complete with no payments to propose", async () => {
    loadCaseProposals.mockResolvedValue({ kind: "none" });

    await expect(sendParseReadyText("lead-1")).resolves.toBe(true);
    expect(sendSmsMessage).toHaveBeenCalledOnce();
  });

  it("does not mint a credential when the lead has no active token", async () => {
    findActiveTokenForLead.mockResolvedValue(null);

    await expect(sendParseReadyText("lead-1")).resolves.toBe(false);
    expect(sendSmsMessage).not.toHaveBeenCalled();
  });

  it("does not promise a send when the lead has no dialable mobile", async () => {
    mobileFor.mockResolvedValue("not a number");

    await expect(sendParseReadyText("lead-1")).resolves.toBe(false);
    expect(findActiveTokenForLead).not.toHaveBeenCalled();
    expect(sendSmsMessage).not.toHaveBeenCalled();
  });

  it("uses its own throttle and does not stamp a failed send", async () => {
    lastParseReadySentAt.mockResolvedValue(new Date().toISOString());
    await expect(sendParseReadyText("lead-1")).resolves.toBe(true);
    expect(sendSmsMessage).not.toHaveBeenCalled();

    lastParseReadySentAt.mockResolvedValue(null);
    sendSmsMessage.mockResolvedValue({ ok: false, error: "quoted PII" });
    await expect(sendParseReadyText("lead-1")).resolves.toBe(false);
    expect(recordParseReadySent).not.toHaveBeenCalled();
  });
});
