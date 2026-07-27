import { describe, expect, it } from "vitest";
import { isDeliveryStatus, mapStatusCallback } from "./status";

describe("mapStatusCallback", () => {
  it("maps a delivery-status callback", () => {
    expect(
      mapStatusCallback({
        MessageSid: "SM0123456789abcdef",
        MessageStatus: "delivered",
        To: "whatsapp:+447911123456",
        From: "whatsapp:+447728327316",
      }),
    ).toEqual({ sid: "SM0123456789abcdef", status: "delivered" });
  });

  it("prefers MessageStatus over SmsStatus", () => {
    // Twilio sends both on a status callback; MessageStatus is the documented
    // field, and SmsStatus is the legacy alias.
    expect(
      mapStatusCallback({
        MessageSid: "SM1",
        MessageStatus: "delivered",
        SmsStatus: "sent",
      })?.status,
    ).toBe("delivered");
  });

  it("accepts the legacy SmsSid / SmsMessageSid param names", () => {
    expect(mapStatusCallback({ SmsSid: "SM2", SmsStatus: "sent" })?.sid).toBe(
      "SM2",
    );
    expect(
      mapStatusCallback({ SmsMessageSid: "SM3", SmsStatus: "sent" })?.sid,
    ).toBe("SM3");
  });

  it("returns null without a SID (nothing to match a row on)", () => {
    expect(mapStatusCallback({ MessageStatus: "delivered" })).toBeNull();
  });

  it("returns null without a status (nothing to update)", () => {
    expect(mapStatusCallback({ MessageSid: "SM4" })).toBeNull();
  });

  it("carries a failure status through so the inbox can show it", () => {
    // UK SMS geo-permission failures surface here (see PHASE2.md).
    expect(
      mapStatusCallback({ MessageSid: "SM5", MessageStatus: "undelivered" }),
    ).toEqual({ sid: "SM5", status: "undelivered" });
  });
});

describe("isDeliveryStatus", () => {
  it.each([
    "queued",
    "sending",
    "sent",
    "delivered",
    "undelivered",
    "failed",
    "read",
    "canceled",
    "accepted",
    "scheduled",
  ])("treats %s as an outbound delivery status", (status) => {
    expect(isDeliveryStatus(status)).toBe(true);
  });

  it("is case-insensitive", () => {
    expect(isDeliveryStatus("DELIVERED")).toBe(true);
  });

  it("does not treat an inbound 'received' as a delivery status", () => {
    expect(isDeliveryStatus("received")).toBe(false);
  });

  it("treats a missing/unknown status as not-a-delivery-status", () => {
    // Deliberately a reject-list, not an allow-list on "received": an unknown
    // value must fall through to being recorded as inbound rather than dropped.
    expect(isDeliveryStatus(undefined)).toBe(false);
    expect(isDeliveryStatus("")).toBe(false);
    expect(isDeliveryStatus("something-new")).toBe(false);
  });
});
