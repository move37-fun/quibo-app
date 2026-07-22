import { describe, expect, it } from "vitest";
import { customerNumber, normalizeE164, stripChannelPrefix } from "./phone";

// NB: uses a real-format UK mobile (07911 123456). The Ofcom "drama" range
// 07700 900xxx parses but is isValid()=false, so it would (correctly) not match.

describe("stripChannelPrefix", () => {
  it("removes the whatsapp: prefix, case-insensitively", () => {
    expect(stripChannelPrefix("whatsapp:+447911123456")).toBe("+447911123456");
    expect(stripChannelPrefix("WhatsApp:+447911123456")).toBe("+447911123456");
  });
  it("leaves bare numbers untouched", () => {
    expect(stripChannelPrefix("+447911123456")).toBe("+447911123456");
  });
});

describe("normalizeE164", () => {
  it("normalises a UK national mobile to E.164", () => {
    expect(normalizeE164("07911 123456")).toBe("+447911123456");
    expect(normalizeE164("(07911) 123456")).toBe("+447911123456");
  });
  it("keeps an already-E.164 number", () => {
    expect(normalizeE164("+44 7911 123456")).toBe("+447911123456");
  });
  it("handles the whatsapp: prefix", () => {
    expect(normalizeE164("whatsapp:+447911123456")).toBe("+447911123456");
  });
  it("returns null for empty / unparseable / invalid input", () => {
    expect(normalizeE164("")).toBeNull();
    expect(normalizeE164(null)).toBeNull();
    expect(normalizeE164(undefined)).toBeNull();
    expect(normalizeE164("not a phone")).toBeNull();
  });
});

describe("customerNumber", () => {
  it("uses the from-number for inbound messages", () => {
    expect(
      customerNumber(
        "inbound",
        "whatsapp:+447911123456",
        "whatsapp:+441134960000",
      ),
    ).toBe("+447911123456");
  });
  it("uses the to-number for outbound messages", () => {
    expect(
      customerNumber("outbound", "whatsapp:+441134960000", "07911 123456"),
    ).toBe("+447911123456");
  });
  it("returns null when the customer number can't be parsed", () => {
    expect(customerNumber("inbound", "unknown", "+447911123456")).toBeNull();
  });
});
