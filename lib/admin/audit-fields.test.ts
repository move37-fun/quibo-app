import { describe, expect, it } from "vitest";
import {
  isUuid,
  leadIdFromStoragePath,
  sendAuditMetadata,
} from "./audit-fields";

// A stable, canonical-form uuid to stand in for a lead id.
const LEAD = "3f8a1c2e-9b04-4d7a-8e51-6c2b7f0d9a34";

describe("isUuid", () => {
  it("accepts a canonical uuid, in either case", () => {
    expect(isUuid(LEAD)).toBe(true);
    expect(isUuid(LEAD.toUpperCase())).toBe(true);
  });

  it("rejects the shapes a client could actually send", () => {
    expect(isUuid("abc")).toBe(false);
    expect(isUuid("")).toBe(false);
    // Right character count, wrong grouping.
    expect(isUuid("3f8a1c2e9b044d7a8e516c2b7f0d9a34")).toBe(false);
    // A non-hex character in an otherwise well-formed uuid.
    expect(isUuid("3f8a1c2e-9b04-4d7a-8e51-6c2b7f0d9a3g")).toBe(false);
    // Surrounding whitespace would fail the Postgres cast too.
    expect(isUuid(` ${LEAD} `)).toBe(false);
  });

  it("rejects non-strings", () => {
    expect(isUuid(null)).toBe(false);
    expect(isUuid(undefined)).toBe(false);
    expect(isUuid(42)).toBe(false);
  });
});

describe("leadIdFromStoragePath", () => {
  it("extracts the lead id from a CIS path (lead/token/filename)", () => {
    expect(leadIdFromStoragePath(`${LEAD}/tok_123/statement.pdf`)).toBe(LEAD);
  });

  it("extracts the lead id from a bank path (lead/batch/filename)", () => {
    const batch = "0c1d2e3f-4a5b-6c7d-8e9f-0a1b2c3d4e5f";
    expect(leadIdFromStoragePath(`${LEAD}/${batch}/march.pdf`)).toBe(LEAD);
  });

  it("returns null when the first segment isn't a uuid", () => {
    // A legacy or hand-made path must degrade to null, never poison the insert.
    expect(leadIdFromStoragePath("misc/statement.pdf")).toBeNull();
    expect(leadIdFromStoragePath("statement.pdf")).toBeNull();
    expect(leadIdFromStoragePath("")).toBeNull();
    // Leading slash makes the first segment empty.
    expect(leadIdFromStoragePath(`/${LEAD}/tok/file.pdf`)).toBeNull();
  });
});

describe("sendAuditMetadata", () => {
  const body = "Hi Dave — your refund landed, call me on 07911 123456.";

  it("records the length but never the body", () => {
    const meta = sendAuditMetadata({
      channel: "whatsapp",
      to: "+447911123456",
      body,
      persisted: true,
    });
    expect(meta.length).toBe(body.length);
    // The PII rule, asserted rather than trusted: no field may carry the text.
    expect(JSON.stringify(meta)).not.toContain("refund landed");
  });

  it("omits the recipient when the message row persisted", () => {
    const meta = sendAuditMetadata({
      channel: "sms",
      to: "+447911123456",
      body,
      persisted: true,
      twilioSid: "SM123",
    });
    expect(meta).toEqual({
      channel: "sms",
      length: body.length,
      persisted: true,
    });
  });

  it("records the recipient and sid when the row did NOT persist", () => {
    // This branch is the only surviving record of a delivered message, so it has to
    // say who was contacted.
    const meta = sendAuditMetadata({
      channel: "whatsapp",
      to: "+447911123456",
      body,
      persisted: false,
      twilioSid: "SM123",
    });
    expect(meta.to).toBe("+447911123456");
    expect(meta.twilioSid).toBe("SM123");
    expect(JSON.stringify(meta)).not.toContain("refund landed");
  });

  it("omits a missing sid even when unpersisted", () => {
    const meta = sendAuditMetadata({
      channel: "sms",
      to: "+447911123456",
      body,
      persisted: false,
      twilioSid: null,
    });
    expect(meta.to).toBe("+447911123456");
    expect("twilioSid" in meta).toBe(false);
  });
});
