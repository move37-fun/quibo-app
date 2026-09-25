import { beforeEach, describe, expect, it, vi } from "vitest";

const { enroll, homeEnabled, closed, record, meta, tracking } = vi.hoisted(
  () => ({
    enroll: vi.fn(),
    homeEnabled: vi.fn(),
    closed: vi.fn(),
    record: vi.fn(),
    meta: vi.fn(),
    tracking: vi.fn(),
  }),
);
vi.mock("@/lib/waitlist/enroll", async () => ({
  parseWaitlistRequest: (body: unknown) => body,
  enrollWaitlist: enroll,
}));
vi.mock("@/config/waitlist", () => ({
  waitlistHomepageEnabled: homeEnabled,
  waitlistSignupClosed: closed,
}));
vi.mock("@/lib/waitlist/analytics", () => ({
  recordWaitlistJoined: record,
  sendMetaLead: meta,
  trackingForRequest: tracking,
}));

import { POST } from "./route";

describe("POST /api/waitlist", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    homeEnabled.mockReturnValue(true);
    closed.mockReturnValue(false);
    enroll.mockResolvedValue({ newMembership: true, leadId: "private-id" });
    tracking.mockReturnValue({
      consentAnalytics: false,
      sessionId: "server:waitlist-join",
    });
  });
  it("returns one generic success body for new and repeat membership", async () => {
    const request = () =>
      new Request("http://localhost/api/waitlist", {
        method: "POST",
        body: JSON.stringify({
          name: "Sam",
          mobile: "07412 345678",
          email: "sam@example.com",
          monthlyPay: "3,000",
        }),
      });
    const first = await POST(request());
    enroll.mockResolvedValue({ newMembership: false, leadId: "private-id" });
    const repeat = await POST(request());
    expect(first.status).toBe(200);
    expect(repeat.status).toBe(200);
    expect(await first.json()).toEqual({ ok: true });
    expect(await repeat.json()).toEqual({ ok: true });
    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith({
      leadId: "private-id",
      consentAnalytics: false,
      sessionId: "server:waitlist-join",
    });
    expect(meta).not.toHaveBeenCalled();
  });
  it("closes signup after launch", async () => {
    closed.mockReturnValue(true);
    const response = await POST(
      new Request("http://localhost/api/waitlist", {
        method: "POST",
        body: "{}",
      }),
    );
    expect(response.status).toBe(404);
    expect(enroll).not.toHaveBeenCalled();
  });
  it("returns identical acknowledgements for two simultaneous outcomes but records one conversion", async () => {
    enroll
      .mockResolvedValueOnce({ newMembership: true, leadId: "one-lead" })
      .mockResolvedValueOnce({ newMembership: false, leadId: "one-lead" });
    const request = () =>
      new Request("http://localhost/api/waitlist", {
        method: "POST",
        body: JSON.stringify({
          name: "Sam",
          mobile: "07412 345678",
          email: "sam@example.com",
          monthlyPay: "3,000",
        }),
      });
    const responses = await Promise.all([POST(request()), POST(request())]);
    expect(
      await Promise.all(responses.map((response) => response.json())),
    ).toEqual([{ ok: true }, { ok: true }]);
    expect(record).toHaveBeenCalledTimes(1);
  });
});
