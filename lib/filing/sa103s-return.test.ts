import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DECLARATION_VERSION } from "@/config/declaration";
import { formatGBP } from "@/lib/format";
import {
  PREPARE_AND_POST_NOTICE,
  prepareSa103sReturn,
  renderPreparedReturnHtml,
  type Sa103sReturnInput,
} from "./sa103s-return";

// Synthetic figures + synthetic personal details — NEVER real data. This mirrors how the
// generator is used until PII collection is unblocked: everything is a supplied parameter.
function fixture(
  overrides: Partial<Sa103sReturnInput> = {},
): Sa103sReturnInput {
  return {
    figures: {
      turnover: 42_000,
      totalAllowableExpenses: 9_000,
      cisDeducted: 8_400,
    },
    personal: {
      fullName: "Jordan Reyes",
      utr: "1234567890",
      nino: "AB123456C",
      dateOfBirth: "1985-03-07",
      address: {
        line1: "12 Example Row",
        town: "Newcastle",
        postcode: "NE1 1AA",
      },
      businessDescription: "Plumber",
      taxYear: "2025-26",
      // Traded the whole year — "No" to both 5Q and 6Q, the common case.
      trading: { startedInYear: false, ceasedInYear: false },
      // bankDetails intentionally omitted — the optional repayment block's default state.
    },
    ...overrides,
  };
}

/** Look up a prepared SA103S box by its number. */
function box(prepared: ReturnType<typeof prepareSa103sReturn>, num: string) {
  return prepared.sa103s.find((b) => b.box === num);
}

describe("prepareSa103sReturn — box mapping (SSOT)", () => {
  const prepared = prepareSa103sReturn(fixture());

  it("maps turnover → Box 9, total expenses → Box 20, CIS → Box 38", () => {
    expect(box(prepared, "9")?.value).toBe(42_000);
    expect(box(prepared, "20")?.value).toBe(9_000);
    expect(box(prepared, "38")?.value).toBe(8_400);
  });

  it("computes net profit (Box 21) as Box 9 − Box 20 exactly", () => {
    const box9 = box(prepared, "9")?.value as number;
    const box20 = box(prepared, "20")?.value as number;
    expect(box(prepared, "21")?.value).toBe(box9 - box20);
    expect(box(prepared, "21")?.value).toBe(33_000);
  });

  it("exposes exactly the filing boxes in the form's reading order", () => {
    expect(prepared.sa103s.map((b) => b.box)).toEqual([
      "9",
      "20",
      "21",
      "28",
      "31",
      "38",
    ]);
  });

  it("sets boxes 28 and 31 to box 21, and omits them when it isn't a profit", () => {
    // Aaron's formula: both are totals that collapse to box 21 on this route. "Complete if
    // positive", so a nil profit drops them from the prepared return entirely rather than
    // carrying a 0 that would be printed into the form.
    expect(box(prepared, "28")?.value).toBe(box(prepared, "21")?.value);
    expect(box(prepared, "31")?.value).toBe(box(prepared, "28")?.value);

    const nilProfit = prepareSa103sReturn(
      fixture({
        figures: {
          turnover: 42_000,
          totalAllowableExpenses: 42_000,
          cisDeducted: 8_400,
        },
      }),
    );
    expect(box(nilProfit, "21")?.value).toBe(0);
    expect(box(nilProfit, "28")).toBeUndefined();
    expect(box(nilProfit, "31")).toBeUndefined();
  });

  it("rounds fractional figures to whole pounds", () => {
    const p = prepareSa103sReturn(
      fixture({
        figures: {
          turnover: 42_000.4,
          totalAllowableExpenses: 9_000.6,
          cisDeducted: 8_399.5,
        },
      }),
    );
    expect(box(p, "9")?.value).toBe(42_000);
    expect(box(p, "20")?.value).toBe(9_001);
    expect(box(p, "38")?.value).toBe(8_400);
    // identity still holds on the rounded figures
    expect(box(p, "21")?.value).toBe(42_000 - 9_001);
  });
});

describe("prepareSa103sReturn — SA100 details + framing", () => {
  const prepared = prepareSa103sReturn(fixture());

  it("surfaces the supplied personal details in the SA100 section", () => {
    expect(prepared.sa100).toMatchObject({
      fullName: "Jordan Reyes",
      utr: "1234567890",
      nino: "AB123456C",
      taxYear: "2025-26",
      sa103sEnclosed: true,
    });
    expect(prepared.sa100.address.town).toBe("Newcastle");
  });

  it("carries the prepare-and-post notice (software-not-agent framing)", () => {
    expect(prepared.notice).toBe(PREPARE_AND_POST_NOTICE);
    expect(prepared.notice.toLowerCase()).toContain("sign and post");
    expect(prepared.notice.toLowerCase()).toContain("does not file");
  });

  it("references the version-locked declaration by version, not by reproducing its copy", () => {
    expect(prepared.declarationVersion).toBe(DECLARATION_VERSION);
    // The four verbatim declaration statements must NOT be reproduced by the generator.
    expect(prepared.notice).not.toContain("true and accurate");
  });

  it("is deterministic — same input, same output", () => {
    expect(prepareSa103sReturn(fixture())).toEqual(
      prepareSa103sReturn(fixture()),
    );
  });
});

describe("renderPreparedReturnHtml", () => {
  it("renders the figures and personal details into print-ready HTML", () => {
    const html = renderPreparedReturnHtml(prepareSa103sReturn(fixture()));
    expect(html).toContain("<!doctype html>");
    expect(html).toContain("@page { size: A4");
    expect(html).toContain("Jordan Reyes");
    expect(html).toContain("Box 9");
    expect(html).toContain(formatGBP(42_000));
    expect(html).toContain(formatGBP(33_000)); // net profit
    expect(html).toContain(DECLARATION_VERSION);
  });

  it("HTML-escapes user-supplied details (no injection)", () => {
    const html = renderPreparedReturnHtml(
      prepareSa103sReturn(
        fixture({
          personal: {
            fullName: "<script>alert(1)</script>",
            utr: "1234567890",
            nino: "AB123456C",
            dateOfBirth: "1985-03-07",
            address: {
              line1: "12 Example Row",
              town: "Newcastle",
              postcode: "NE1 1AA",
            },
            businessDescription: "Plumber",
            taxYear: "2025-26",
            trading: { startedInYear: false, ceasedInYear: false },
          },
        }),
      ),
    );
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });
});

describe("purity — no PII collection / no side effects", () => {
  // Strip comments before scanning so prose that MENTIONS a banned pattern (e.g. the header
  // comment "no `Date.now()`") can't false-positive — we only care about real code.
  const code = readFileSync(
    fileURLToPath(new URL("./sa103s-return.ts", import.meta.url)),
    "utf8",
  )
    .replace(/\/\*[\s\S]*?\*\//g, "") // block comments
    .replace(/\/\/[^\n]*/g, ""); // line comments

  it("imports nothing from Supabase, env, or a store", () => {
    expect(code).not.toMatch(/lib\/supabase/);
    expect(code).not.toMatch(/lib\/env/);
    expect(code).not.toMatch(/\/store["']/);
  });

  it("makes no network call and reads no clock", () => {
    expect(code).not.toMatch(/\bfetch\s*\(/);
    expect(code).not.toMatch(/\bDate\.now\s*\(/);
    expect(code).not.toMatch(/new Date\s*\(/);
  });
});
