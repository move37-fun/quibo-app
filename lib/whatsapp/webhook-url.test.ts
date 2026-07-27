import { describe, expect, it } from "vitest";
import { twilioWebhookUrl } from "./webhook-url";

describe("twilioWebhookUrl", () => {
  it("joins the base URL and the path", () => {
    expect(twilioWebhookUrl("https://quibo.co.uk", "/api/twilio/status")).toBe(
      "https://quibo.co.uk/api/twilio/status",
    );
  });

  it("tolerates a trailing slash on the base URL", () => {
    // Twilio signs the exact URL string, so a doubled slash would break
    // verification — normalise it away.
    expect(twilioWebhookUrl("https://quibo.co.uk/", "/api/twilio/status")).toBe(
      "https://quibo.co.uk/api/twilio/status",
    );
  });

  it("returns null when BASE_URL is unset", () => {
    expect(twilioWebhookUrl(undefined, "/api/twilio/status")).toBeNull();
    expect(twilioWebhookUrl("", "/api/twilio/status")).toBeNull();
  });

  it("builds the same string for the same inputs", () => {
    // The invariant the whole signature check rests on: the URL we hand Twilio
    // as StatusCallback and the URL we later hash must be byte-identical.
    expect(twilioWebhookUrl("https://quibo.co.uk", "/api/twilio/status")).toBe(
      twilioWebhookUrl("https://quibo.co.uk", "/api/twilio/status"),
    );
  });
});
