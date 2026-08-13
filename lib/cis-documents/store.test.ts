import { describe, expect, it, vi } from "vitest";
import type { UploadFile } from "@/lib/uploads/files";
import { memoryCisDocumentStore } from "./store";

// A minimal, valid statement file for the memory stub (it never reads the bytes).
const pdf = (): UploadFile => ({
  name: "statement.pdf",
  type: "application/pdf",
  size: 1024,
  bytes: new Uint8Array([1, 2, 3]),
});

// A complete, valid SA100 page TR 1 identity payload (the six new fields + UTR/NI).
const identity = {
  utr: "1234567890",
  ni: "QQ123456C",
  fullName: "Allen Living",
  dateOfBirth: "1990-05-14",
  address: "12 Example Street, Leeds",
  postcode: "LS1 4DY",
  phone: "07123 456789",
  consent: true,
};

// The seven identity PII values that must never appear in any log line. (Employer
// reference used to be an eighth; it is no longer collected — Aaron, 2026-08-10.)
const PII_VALUES = [
  identity.utr,
  identity.ni,
  identity.fullName,
  identity.dateOfBirth,
  identity.address,
  identity.postcode,
  identity.phone,
];

/** Mint a fresh single-use token from the stub and pull it out of the returned link. */
async function mintToken(leadId = "lead-1"): Promise<string> {
  const res = await memoryCisDocumentStore.createUploadLink(leadId);
  expect(res.ok).toBe(true);
  // biome-ignore lint/style/noNonNullAssertion: res.ok asserted true above, so link is present
  return res.link!.split("/upload/")[1];
}

describe("MemoryCisDocumentStore.submitCisDocuments (identity fields)", () => {
  it("accepts a full identity submission", async () => {
    const token = await mintToken();
    const result = await memoryCisDocumentStore.submitCisDocuments({
      token,
      ...identity,
      files: [pdf()],
    });
    expect(result).toEqual({ ok: true });
  });

  // The employer reference is no longer part of SubmitInput at all (Aaron, 2026-08-10),
  // so its old "optional field accepts blank" case is gone rather than adapted — there
  // is no longer a field whose optionality could be asserted. This replaces it with the
  // property that now matters: the identity set is complete WITHOUT it.
  it("accepts a submission carrying no employer reference at all", async () => {
    const token = await mintToken();
    const result = await memoryCisDocumentStore.submitCisDocuments({
      token,
      ...identity,
      files: [pdf()],
    });
    expect(result.ok).toBe(true);
  });

  it("rejects a submission whose identity fields fail validation", async () => {
    const token = await mintToken();
    const result = await memoryCisDocumentStore.submitCisDocuments({
      token,
      ...identity,
      postcode: "not-a-postcode",
      files: [pdf()],
    });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/postcode/i);
  });

  it("never logs any PII — mint + submit emit only opaque token/file metadata", async () => {
    const spy = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      const token = await mintToken();
      const result = await memoryCisDocumentStore.submitCisDocuments({
        token,
        ...identity,
        files: [pdf()],
      });
      expect(result.ok).toBe(true);

      // Flatten every console.info argument to a single searchable string.
      const logged = spy.mock.calls
        .map((args) => args.map((a) => JSON.stringify(a)).join(" "))
        .join(" ");
      for (const value of PII_VALUES) {
        expect(logged).not.toContain(value);
      }
    } finally {
      spy.mockRestore();
    }
  });
});
