import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  inboundCustomerNumber,
  mapInboundMessage,
  validateTwilioSignature,
} from "./incoming";

// Independent reference implementation of Twilio's signing algorithm, using
// Node's crypto (a different HMAC-SHA1 implementation than the SubtleCrypto one
// under test). Twilio hashes: url + each POST param sorted by key, concatenated
// key-immediately-followed-by-value, HMAC-SHA1 keyed by the auth token, base64.
// See https://www.twilio.com/docs/usage/security#validating-requests
function twilioSign(
  authToken: string,
  url: string,
  params: Record<string, string>,
): string {
  const data =
    url +
    Object.keys(params)
      .sort()
      .map((k) => k + params[k])
      .join("");
  return createHmac("sha1", authToken).update(data, "utf8").digest("base64");
}

const TOKEN = "test-auth-token";
const URL = "https://quibo.co.uk/api/twilio/incoming";
const PARAMS = {
  MessageSid: "SM0123456789abcdef",
  From: "whatsapp:+447911123456",
  To: "whatsapp:+447728327316",
  Body: "Hello Quibo",
  SmsStatus: "received",
};

describe("validateTwilioSignature", () => {
  it("accepts a genuine Twilio-style signature", async () => {
    const sig = twilioSign(TOKEN, URL, PARAMS);
    expect(await validateTwilioSignature(TOKEN, URL, PARAMS, sig)).toBe(true);
  });
  it("rejects a tampered signature", async () => {
    expect(
      await validateTwilioSignature(TOKEN, URL, PARAMS, "not-the-signature"),
    ).toBe(false);
  });
  it("rejects the wrong auth token", async () => {
    const sig = twilioSign("some-other-token", URL, PARAMS);
    expect(await validateTwilioSignature(TOKEN, URL, PARAMS, sig)).toBe(false);
  });
  it("rejects a missing signature", async () => {
    expect(await validateTwilioSignature(TOKEN, URL, PARAMS, null)).toBe(false);
  });
  it("rejects when a signed param was altered in transit", async () => {
    const sig = twilioSign(TOKEN, URL, PARAMS);
    // Body changed after signing — the recomputed digest must differ.
    expect(
      await validateTwilioSignature(
        TOKEN,
        URL,
        { ...PARAMS, Body: "Give me your bank details" },
        sig,
      ),
    ).toBe(false);
  });
  it("rejects when the URL differs from the one Twilio signed", async () => {
    const sig = twilioSign(TOKEN, URL, PARAMS);
    expect(
      await validateTwilioSignature(
        TOKEN,
        "https://evil.example/api/twilio/incoming",
        PARAMS,
        sig,
      ),
    ).toBe(false);
  });
});

describe("mapInboundMessage", () => {
  it("maps an inbound WhatsApp message, normalising numbers", () => {
    expect(mapInboundMessage(PARAMS)).toEqual({
      direction: "inbound",
      channel: "whatsapp",
      from_number: "+447911123456",
      to_number: "+447728327316",
      body: "Hello Quibo",
      twilio_sid: "SM0123456789abcdef",
      status: "received",
    });
  });
  it("classifies a bare +E164 (no whatsapp: prefix) as SMS", () => {
    const row = mapInboundMessage({
      MessageSid: "SM999",
      From: "+447911123456",
      To: "+447728327316",
      Body: "Txt me",
    });
    expect(row?.channel).toBe("sms");
    // Falls back to the default status when Twilio sends none.
    expect(row?.status).toBe("received");
  });
  it("stores an empty body as null", () => {
    const row = mapInboundMessage({
      MessageSid: "SM1",
      From: "+447911123456",
      To: "+447728327316",
      Body: "",
    });
    expect(row?.body).toBeNull();
  });
  it("accepts the legacy SmsSid / SmsMessageSid param names", () => {
    expect(
      mapInboundMessage({ SmsSid: "SM2", From: "+447911123456" })?.twilio_sid,
    ).toBe("SM2");
    expect(
      mapInboundMessage({ SmsMessageSid: "SM3", From: "+447911123456" })
        ?.twilio_sid,
    ).toBe("SM3");
  });
  it("returns null when there is no message SID (not a recordable webhook)", () => {
    expect(mapInboundMessage({ From: "+447911123456", Body: "x" })).toBeNull();
  });
  it("keeps the raw value when a number can't be normalised", () => {
    const row = mapInboundMessage({
      MessageSid: "SM4",
      From: "garbage",
      To: "+447728327316",
      Body: "x",
    });
    expect(row?.from_number).toBe("garbage");
  });

  // Delivery receipts belong to app/api/twilio/status. If one ever reached the
  // inbound route, recording it would rewrite that OUTBOUND message's row as
  // inbound (same twilio_sid, upserted) and falsely reopen the 24h WhatsApp
  // window. These guard that.
  it.each(["queued", "sent", "delivered", "undelivered", "failed", "read"])(
    "refuses to record a %s delivery receipt as an inbound message",
    (status) => {
      expect(
        mapInboundMessage({
          MessageSid: "SM0123456789abcdef",
          MessageStatus: status,
          From: "whatsapp:+447728327316",
          To: "whatsapp:+447911123456",
        }),
      ).toBeNull();
    },
  );

  it("still records a genuine inbound message (status 'received')", () => {
    expect(mapInboundMessage(PARAMS)?.direction).toBe("inbound");
  });

  it("still records an inbound message with an unrecognised status", () => {
    // The guard is a reject-list, so anything unknown is kept rather than lost.
    const row = mapInboundMessage({
      MessageSid: "SM6",
      SmsStatus: "something-new",
      From: "+447911123456",
      To: "+447728327316",
      Body: "x",
    });
    expect(row?.direction).toBe("inbound");
    expect(row?.status).toBe("something-new");
  });
});

describe("inboundCustomerNumber", () => {
  it("returns the normalised From (the customer) for inbound", () => {
    expect(inboundCustomerNumber(PARAMS)).toBe("+447911123456");
  });
  it("returns null when the From can't be parsed", () => {
    expect(
      inboundCustomerNumber({ From: "garbage", To: "+447728327316" }),
    ).toBeNull();
  });
});
