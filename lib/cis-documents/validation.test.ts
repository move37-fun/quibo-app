import { describe, expect, it } from "vitest";
import {
  CIS_MAX_AGE_YEARS,
  CIS_MIN_AGE_YEARS,
  MAX_STATEMENT_FILE_MB,
  MAX_STATEMENT_FILES,
  MAX_STATEMENT_TOTAL_MB,
} from "@/config/uploads";
import {
  type FileLike,
  isNonEmptyText,
  isValidDob,
  isValidNino,
  isValidPostcode,
  isValidUkPhone,
  isValidUtr,
  normalizeNino,
  normalizePostcode,
  sanitizeFilename,
  validateStatementFiles,
} from "./validation";

const file = (over: Partial<FileLike> = {}): FileLike => ({
  name: "statement.pdf",
  size: 1024,
  type: "application/pdf",
  ...over,
});

/**
 * Build an ISO "YYYY-MM-DD" date exactly `years` before today (UTC), so DOB tests stay
 * correct whenever they run rather than pinning to a fixed date. Negative = future.
 */
const isoYearsAgo = (years: number): string => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  return d.toISOString().slice(0, 10);
};

describe("isValidUtr", () => {
  it("accepts exactly 10 digits (trimming surrounding space)", () => {
    expect(isValidUtr("1234567890")).toBe(true);
    expect(isValidUtr("  1234567890 ")).toBe(true);
  });
  it("rejects the wrong length or non-digits", () => {
    expect(isValidUtr("123456789")).toBe(false); // 9
    expect(isValidUtr("12345678901")).toBe(false); // 11
    expect(isValidUtr("12345 6789")).toBe(false);
    expect(isValidUtr("abcdefghij")).toBe(false);
  });
});

describe("isValidNino / normalizeNino", () => {
  it("accepts a well-formed NINO regardless of spacing/case", () => {
    expect(isValidNino("QQ123456C")).toBe(true);
    expect(isValidNino("qq 12 34 56 c")).toBe(true);
    expect(normalizeNino("qq 12 34 56 c")).toBe("QQ123456C");
  });
  it("rejects a bad suffix or shape", () => {
    expect(isValidNino("QQ123456E")).toBe(false); // suffix must be A–D
    expect(isValidNino("Q1234567C")).toBe(false); // one letter prefix
    expect(isValidNino("QQ12345C")).toBe(false); // 5 digits
  });
});

describe("sanitizeFilename", () => {
  it("strips directory components and path traversal", () => {
    expect(sanitizeFilename("../../etc/passwd")).toBe("passwd");
    expect(sanitizeFilename("a/b/c/statement.pdf")).toBe("statement.pdf");
    expect(sanitizeFilename("..")).toBe("statement"); // nothing usable left
  });
  it("collapses spaces and exotic chars to dashes", () => {
    expect(sanitizeFilename("my statement (final).pdf")).toBe(
      "my-statement-final-.pdf",
    );
  });
  it("never returns an empty string", () => {
    expect(sanitizeFilename("")).toBe("statement");
    expect(sanitizeFilename("///")).toBe("statement");
  });
});

describe("validateStatementFiles", () => {
  it("requires at least one file", () => {
    expect(validateStatementFiles([])).toMatch(/at least one/i);
  });
  it("passes a normal set", () => {
    expect(
      validateStatementFiles([
        file(),
        file({ name: "two.pdf", type: "application/pdf" }),
      ]),
    ).toBeNull();
  });
  // Intake narrowed to PDF on 22 Sep 2026. This set used to pass with a JPEG in it,
  // so the assertion is inverted rather than reworded: the old shape would go on
  // passing against an intake list that still accepted photos.
  it("rejects a photo now that intake is PDF only", () => {
    expect(
      validateStatementFiles([file({ name: "two.jpg", type: "image/jpeg" })]),
    ).toMatch(/must be a PDF/i);
  });
  it("rejects too many files", () => {
    const many = Array.from({ length: MAX_STATEMENT_FILES + 1 }, () => file());
    expect(validateStatementFiles(many)).toMatch(/no more than/i);
  });
  it("honours a caller-supplied maxFiles (bank flow uses a higher cap)", () => {
    // One file over the CIS default is rejected by default, but accepted when the
    // caller raises the cap — this is how the bank flow admits a full tax year.
    const overCisDefault = Array.from({ length: MAX_STATEMENT_FILES + 1 }, () =>
      file(),
    );
    expect(validateStatementFiles(overCisDefault)).toMatch(/no more than/i);
    expect(
      validateStatementFiles(overCisDefault, MAX_STATEMENT_FILES + 1),
    ).toBeNull();
  });
  it("rejects a disallowed mime type", () => {
    expect(validateStatementFiles([file({ type: "application/zip" })])).toMatch(
      /must be a PDF/i,
    );
  });
  it("rejects an oversized single file", () => {
    const big = file({ size: (MAX_STATEMENT_FILE_MB + 1) * 1024 * 1024 });
    expect(validateStatementFiles([big])).toMatch(/or smaller/i);
  });
  it("rejects when the aggregate exceeds the total cap", () => {
    // Each file is within the per-file cap, but together they exceed the total.
    const perFile = MAX_STATEMENT_FILE_MB * 1024 * 1024;
    const count =
      Math.ceil((MAX_STATEMENT_TOTAL_MB * 1024 * 1024) / perFile) + 1;
    const set = Array.from(
      { length: Math.min(count, MAX_STATEMENT_FILES) },
      () => file({ size: perFile }),
    );
    // With MAX_STATEMENT_FILES files at the per-file cap, total = 8*15=120 > 90.
    expect(validateStatementFiles(set)).toMatch(/under .*MB/i);
  });
});

describe("isNonEmptyText", () => {
  it("accepts any non-blank text", () => {
    expect(isNonEmptyText("Allen Living")).toBe(true);
    expect(isNonEmptyText("12 Example Street")).toBe(true);
  });
  it("rejects empty or whitespace-only input", () => {
    expect(isNonEmptyText("")).toBe(false);
    expect(isNonEmptyText("   ")).toBe(false);
  });
});

describe("isValidPostcode / normalizePostcode", () => {
  it("accepts UK postcodes regardless of spacing/case", () => {
    expect(isValidPostcode("SW1A 1AA")).toBe(true);
    expect(isValidPostcode("m1 1aa")).toBe(true);
    expect(isValidPostcode("ec1a1bb")).toBe(true);
    expect(normalizePostcode("sw1a 1aa")).toBe("SW1A1AA");
  });
  it("rejects things that aren't postcode-shaped", () => {
    expect(isValidPostcode("")).toBe(false);
    expect(isValidPostcode("ABC")).toBe(false);
    expect(isValidPostcode("12345")).toBe(false);
  });
});

describe("isValidUkPhone", () => {
  it("accepts common UK formats (spacing/punctuation ignored)", () => {
    expect(isValidUkPhone("07123 456789")).toBe(true);
    expect(isValidUkPhone("+44 7123 456789")).toBe(true);
    expect(isValidUkPhone("(0113) 496 0000")).toBe(true);
  });
  it("rejects clearly-wrong input", () => {
    expect(isValidUkPhone("")).toBe(false);
    expect(isValidUkPhone("123")).toBe(false); // too short
    expect(isValidUkPhone("not a phone")).toBe(false);
  });
});

describe("isValidDob", () => {
  it("accepts a plausible working-age date of birth", () => {
    expect(isValidDob(isoYearsAgo(30))).toBe(true);
    expect(isValidDob(isoYearsAgo(CIS_MIN_AGE_YEARS + 1))).toBe(true);
    expect(isValidDob(isoYearsAgo(CIS_MAX_AGE_YEARS - 1))).toBe(true);
  });
  it("rejects ages below the minimum or above the maximum", () => {
    expect(isValidDob(isoYearsAgo(CIS_MIN_AGE_YEARS - 1))).toBe(false); // too young
    expect(isValidDob(isoYearsAgo(CIS_MAX_AGE_YEARS + 2))).toBe(false); // too old
  });
  it("rejects future dates", () => {
    expect(isValidDob(isoYearsAgo(-1))).toBe(false);
  });
  it("rejects malformed or non-calendar dates", () => {
    expect(isValidDob("")).toBe(false);
    expect(isValidDob("14/05/1990")).toBe(false); // wrong format
    expect(isValidDob("1990-13-01")).toBe(false); // no month 13
    expect(isValidDob("2020-02-30")).toBe(false); // rolled-over date
  });
});

// The isValidEmployerRef suite was deleted on 2026-08-13 with the validator and the
// field itself (Aaron, 2026-08-10). Nothing replaces it: there is no behaviour left to
// assert once we neither ask for the value nor accept one.
