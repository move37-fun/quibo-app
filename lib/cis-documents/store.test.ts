import { describe, expect, it, vi } from "vitest";
import { MAX_STATEMENT_FILES } from "@/config/uploads";
import type { UploadFile } from "@/lib/uploads/files";
import {
  cisFileMetadata,
  MemoryCisDocumentStore,
  memoryCisDocumentStore,
  type RecordStatementsInput,
} from "./store";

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

describe("MemoryCisDocumentStore.revokeUploadLink", () => {
  it("treats a revoked token as expired, not as valid", async () => {
    // A fresh instance, not the shared singleton, so this test's token can't
    // collide with tokens minted by other tests in this file.
    const store = new MemoryCisDocumentStore();
    const { link } = await store.createUploadLink("lead_1");
    // biome-ignore lint/style/noNonNullAssertion: createUploadLink succeeded, so link is present
    const token = link!.split("/upload/")[1];

    expect((await store.resolveToken(token)).status).toBe("valid");

    await store.revokeUploadLink("lead_1");

    // "expired" rather than a new status: the customer-facing copy must not
    // distinguish a revoked link from a lapsed one, and MessagePanel already
    // renders the friendly explanation for expired.
    expect((await store.resolveToken(token)).status).toBe("expired");
  });

  it("is idempotent and reports the count of rows it newly revoked", async () => {
    const store = new MemoryCisDocumentStore();
    await store.createUploadLink("lead_2");
    await store.createUploadLink("lead_2");
    await store.createUploadLink("other-lead");

    const first = await store.revokeUploadLink("lead_2");
    expect(first).toEqual({ ok: true, revoked: 2 });

    // Revoking again finds nothing left to revoke — already-revoked rows don't
    // get re-counted, and the other lead's link is untouched.
    const second = await store.revokeUploadLink("lead_2");
    expect(second).toEqual({ ok: true, revoked: 0 });
  });

  it("also closes the bank-statement door for a revoked token", async () => {
    // findLeadForUnexpiredToken deliberately ignores submitted_at (bank statements
    // are repeatable through the same link), but revocation is an off-switch for
    // the WHOLE link, not just the single-use CIS submission, so it must gate this
    // path too.
    const store = new MemoryCisDocumentStore();
    const { link } = await store.createUploadLink("lead_3");
    // biome-ignore lint/style/noNonNullAssertion: createUploadLink succeeded, so link is present
    const token = link!.split("/upload/")[1];

    expect(await store.findLeadForUnexpiredToken(token)).toBe("lead_3");

    await store.revokeUploadLink("lead_3");

    expect(await store.findLeadForUnexpiredToken(token)).toBeNull();
  });

  it("refuses submitCisDocuments on a revoked token — the door revocation exists for", async () => {
    // The gap this test exists to close: resolveToken honoured revocation, but
    // submitCisDocuments (which POST /api/cis-documents/submit calls with NO
    // resolveToken pre-check) did not, so a revoked link could still accept UTR, NI,
    // date of birth, address, phone and files. This asserts the actual PII-accepting
    // write refuses a revoked token, not just the classification the upload page reads.
    const store = new MemoryCisDocumentStore();
    const { link } = await store.createUploadLink("lead_4");
    // biome-ignore lint/style/noNonNullAssertion: createUploadLink succeeded, so link is present
    const token = link!.split("/upload/")[1];

    await store.revokeUploadLink("lead_4");

    const result = await store.submitCisDocuments({
      token,
      ...identity,
      files: [pdf()],
    });

    expect(result.ok).toBe(false);
    // Same non-revealing message as expired/used — the caller must not be able to tell
    // a revoked link apart from any other kind of invalid one.
    expect(result.error).toBe(
      "This link has already been used or has expired. Ask Quibo for a fresh one.",
    );
  });
});

/**
 * cis_documents carried NO file metadata at all until 1 Sep 2026 — files were
 * enumerated by listing the bucket, so there was no size, no MIME and no record
 * once an object was gone. This helper closes that, and the risk worth pinning is
 * DRIFT: it exists to mirror lib/bank-statements/store.ts's `fileMetadata` field
 * for field, so a reader that handles one shape handles both. Dropping `size`
 * here — the field this was added for — would be silent, because nothing displays
 * it yet.
 */
describe("cisFileMetadata", () => {
  it("records name, type, size and path — never the bytes", () => {
    const meta = cisFileMetadata(
      {
        name: "october.pdf",
        type: "application/pdf",
        size: 20_480,
        bytes: new Uint8Array([1, 2, 3]),
      },
      "lead-1/tok-1/october.pdf",
    );

    expect(meta).toEqual({
      name: "october.pdf",
      type: "application/pdf",
      size: 20_480,
      path: "lead-1/tok-1/october.pdf",
    });
    // The bytes must never reach a column: this row is metadata about storage,
    // not a second copy of the document.
    expect(Object.keys(meta)).not.toContain("bytes");
  });

  it("sanitises the filename, so the stored name matches the stored path", () => {
    const meta = cisFileMetadata(
      {
        name: "../../etc/pass wd.pdf",
        type: "application/pdf",
        size: 1,
        bytes: new Uint8Array(),
      },
      "lead-1/tok-1/whatever.pdf",
    );

    // The upload path is built from sanitiseFilename(file.name), so recording the
    // RAW name here would put a name in the row that addresses no object.
    expect(meta.name).not.toContain("..");
    expect(meta.name).not.toContain("/");
  });
});

describe("recordStatements — files-only CIS statements", () => {
  const input = (over: Partial<RecordStatementsInput> = {}) => ({
    leadId: "lead-1",
    sessionId: "sid-1",
    consent: true,
    consentAt: new Date().toISOString(),
    files: [pdf()],
    ...over,
  });

  it("accepts a statements-only batch", async () => {
    const store = new MemoryCisDocumentStore();
    const res = await store.recordStatements(input());
    expect(res.ok).toBe(true);
  });

  it("DOES NOT claim the token — the emailed link keeps working", async () => {
    // The invariant the whole design rests on. Claiming it here would make
    // resolveToken report "used", closing the identity door and the repeatable
    // bank-statement door on the subbie's own link.
    const store = new MemoryCisDocumentStore();
    const link = await store.createUploadLink("lead-1");
    expect(link.ok).toBe(true);

    await store.recordStatements(input());

    const token = link.token as string;
    expect((await store.resolveToken(token)).status).toBe("valid");
  });

  it("refuses an empty file set", async () => {
    const store = new MemoryCisDocumentStore();
    const res = await store.recordStatements(input({ files: [] }));
    expect(res.ok).toBe(false);
    expect(res.error).toBeTruthy();
  });

  it("refuses more files than the CIS cap", async () => {
    const store = new MemoryCisDocumentStore();
    const tooMany = Array.from({ length: MAX_STATEMENT_FILES + 1 }, pdf);
    const res = await store.recordStatements(input({ files: tooMany }));
    expect(res.ok).toBe(false);
  });

  it("refuses a missing session id", async () => {
    const store = new MemoryCisDocumentStore();
    const res = await store.recordStatements(input({ sessionId: "  " }));
    expect(res.ok).toBe(false);
  });

  it("refuses an unticked consent box", async () => {
    const store = new MemoryCisDocumentStore();
    const res = await store.recordStatements(input({ consent: false }));
    expect(res.ok).toBe(false);
  });

  it("never logs file contents or the token", async () => {
    const store = new MemoryCisDocumentStore();
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const link = await store.createUploadLink("lead-1");
    await store.recordStatements(input());
    const logged = [...spy.mock.calls, ...errSpy.mock.calls]
      .flat()
      .map(String)
      .join(" ");
    expect(logged).not.toContain(link.token as string);
    expect(logged).not.toContain("statement.pdf");
    spy.mockRestore();
    errSpy.mockRestore();
  });
});
