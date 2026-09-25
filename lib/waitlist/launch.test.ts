import { beforeEach, describe, expect, it, vi } from "vitest";
import { WAITLIST_WHATSAPP_NOTICE } from "@/config/consent-statements";
import {
  launchReadiness,
  sendWaitlistBatch,
  usableTokenForLaunch,
} from "./launch";

const candidate = {
  id: "lead-1",
  name: "Sam Smith",
  mobile: "07412 345678",
  email: "sam@example.com",
  declaredMonthlyPay: 3000,
  noticeVersion: WAITLIST_WHATSAPP_NOTICE.version,
  claimedAt: "2026-09-25T12:00:00.000Z",
};

const h = {
  store: { claimBatch: vi.fn(), markSent: vi.fn(), markHeld: vi.fn() },
  tokens: { tokenForLeadState: vi.fn(), createUploadLink: vi.fn() },
  send: vi.fn(),
  ensureAccount: vi.fn(),
  linkFor: vi.fn(),
  readiness: vi.fn(),
};

beforeEach(() => {
  vi.clearAllMocks();
  h.store.claimBatch.mockResolvedValue([candidate]);
  h.store.markSent.mockResolvedValue(true);
  h.store.markHeld.mockResolvedValue(undefined);
  h.tokens.tokenForLeadState.mockResolvedValue({
    kind: "active",
    value: "opaque",
  });
  h.tokens.createUploadLink.mockResolvedValue({ ok: true, token: "fresh" });
  h.ensureAccount.mockResolvedValue({ ok: true });
  h.send.mockResolvedValue({ messageSent: true, messageSid: "SMone" });
  h.linkFor.mockReturnValue("https://quibo.co.uk/estimate/opaque");
  h.readiness.mockResolvedValue({ ready: true, reasons: [] });
});

describe("staff-triggered launch batch", () => {
  const deps = h;
  it("refuses to claim while production still hides token routes", async () => {
    const result = await launchReadiness({
      publicOpen: false,
      homepageOff: false,
      pricePence: 9_901,
      templateSid: "HXlaunch",
      baseUrl: "https://quibo.co.uk",
      fetchTemplates: async () => ({
        ok: true,
        templates: [
          {
            sid: "HXlaunch",
            name: "launch",
            language: "en",
            body: "Hi {{1}} {{2}}",
            variables: { "1": "Sam", "2": "https://quibo.co.uk" },
          },
        ],
      }),
    });
    expect(result.ready).toBe(false);
    h.readiness.mockResolvedValue(result);
    expect(await sendWaitlistBatch(20, deps)).toEqual({ sent: 0, held: 0 });
    expect(h.store.claimBatch).not.toHaveBeenCalled();
  });

  it("sends one bounded batch using the stored contact and records the Twilio SID", async () => {
    expect(await sendWaitlistBatch(200, deps)).toEqual({ sent: 1, held: 0 });
    expect(h.store.claimBatch).toHaveBeenCalledWith(20);
    expect(h.send).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "waitlist_launch",
        mobile: candidate.mobile,
        link: "https://quibo.co.uk/estimate/opaque",
      }),
    );
    expect(h.store.markSent).toHaveBeenCalledWith(
      "lead-1",
      "SMone",
      candidate.claimedAt,
    );
  });

  it("holds a revoked token without minting or messaging", async () => {
    h.tokens.tokenForLeadState.mockResolvedValue({ kind: "revoked" });
    expect(await sendWaitlistBatch(20, deps)).toEqual({ sent: 0, held: 1 });
    expect(h.tokens.createUploadLink).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
    expect(h.store.markHeld).toHaveBeenCalledWith(
      "lead-1",
      "token_revoked",
      candidate.claimedAt,
    );
  });

  it("refreshes an expired token before sending", async () => {
    h.tokens.tokenForLeadState.mockResolvedValue({ kind: "expired" });
    h.linkFor.mockReturnValue("https://quibo.co.uk/estimate/fresh");
    expect(await sendWaitlistBatch(20, deps)).toEqual({ sent: 1, held: 0 });
    expect(h.tokens.createUploadLink).toHaveBeenCalledWith("lead-1");
    expect(h.send).toHaveBeenCalledWith(
      expect.objectContaining({ link: "https://quibo.co.uk/estimate/fresh" }),
    );
  });

  it("holds an uncertain send and never reclaims it automatically", async () => {
    h.send.mockResolvedValue({ messageSent: false });
    expect(await sendWaitlistBatch(20, deps)).toEqual({ sent: 0, held: 1 });
    expect(h.store.markHeld).toHaveBeenCalledWith(
      "lead-1",
      "send_unconfirmed",
      candidate.claimedAt,
    );
  });

  it("keeps a confirmed Twilio send held for review if the database update fails", async () => {
    h.store.markSent.mockRejectedValue(new Error("db unavailable"));
    expect(await sendWaitlistBatch(20, deps)).toEqual({ sent: 0, held: 1 });
    expect(h.store.markHeld).toHaveBeenCalledWith(
      "lead-1",
      "sent_status_unconfirmed",
      candidate.claimedAt,
    );
  });

  it("holds an unrecognised notice version before touching Twilio", async () => {
    h.store.claimBatch.mockResolvedValue([
      { ...candidate, noticeVersion: "legacy" },
    ]);
    expect(await sendWaitlistBatch(20, deps)).toEqual({ sent: 0, held: 1 });
    expect(h.send).not.toHaveBeenCalled();
  });
});

describe("launch token refresh", () => {
  it("never refreshes an explicit revocation or a read error", async () => {
    for (const kind of ["revoked", "error"]) {
      h.tokens.tokenForLeadState.mockResolvedValue({ kind });
      expect((await usableTokenForLaunch("lead-1", h.tokens)).ok).toBe(false);
    }
    expect(h.tokens.createUploadLink).not.toHaveBeenCalled();
  });
});
