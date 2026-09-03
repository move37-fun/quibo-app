import { describe, expect, it } from "vitest";
import { classifyOptOutKeyword } from "@/lib/whatsapp/opt-out";

describe("classifyOptOutKeyword", () => {
  it("recognises the stop keywords whatever the casing or padding", () => {
    for (const body of [
      "STOP",
      "stop",
      " Stop ",
      "STOP.",
      "stop!",
      "unsubscribe",
      "UNSUBSCRIBE",
      "OPT OUT",
      "opt-out",
      "optout",
      "QUIT",
      "END",
      "CANCEL",
      "STOPALL",
    ]) {
      expect(classifyOptOutKeyword(body)).toBe("stop");
    }
  });

  it("recognises the start keywords", () => {
    for (const body of ["START", "start", " Start!", "UNSTOP", "unstop"]) {
      expect(classifyOptOutKeyword(body)).toBe("start");
    }
  });

  // The whole reason this matches the WHOLE message rather than searching inside it.
  // A keyword in a sentence is ordinary conversation, and unsubscribing someone on it
  // would be a silent bug: they would simply stop hearing from us with no way to tell why.
  it("ignores a keyword used inside a sentence", () => {
    for (const body of [
      "stop by tomorrow with the forms",
      "don't stop chasing HMRC",
      "I want to cancel my claim not the messages",
      "when does it end?",
      "can you start my claim please",
    ]) {
      expect(classifyOptOutKeyword(body)).toBeNull();
    }
  });

  // Excluded on purpose, though Twilio's canonical START list includes it: a "yes" to an
  // unrelated question must never manufacture a consent record on a row nobody ever asked.
  it("does not treat YES as a start", () => {
    expect(classifyOptOutKeyword("yes")).toBeNull();
    expect(classifyOptOutKeyword("YES")).toBeNull();
  });

  it("handles an empty or absent body", () => {
    expect(classifyOptOutKeyword(null)).toBeNull();
    expect(classifyOptOutKeyword(undefined)).toBeNull();
    expect(classifyOptOutKeyword("")).toBeNull();
    expect(classifyOptOutKeyword("   ")).toBeNull();
  });

  // WhatsApp bodies arrive with whatever the keyboard produced. A trailing emoji or a
  // non-breaking space must not stop us honouring an otherwise unambiguous STOP.
  it("tolerates surrounding punctuation and odd whitespace", () => {
    expect(classifyOptOutKeyword(" STOP ")).toBe("stop");
    expect(classifyOptOutKeyword("*STOP*")).toBe("stop");
    expect(classifyOptOutKeyword("“STOP”")).toBe("stop");
  });
});
