import { describe, expect, it } from "vitest";
import {
  formatPence,
  parseAmountToPence,
  parsePercentToBasisPoints,
  sumPence,
} from "./money";

describe("parseAmountToPence", () => {
  it("reads the forms a UK statement actually prints", () => {
    expect(parseAmountToPence("1234.56")).toBe(123456);
    expect(parseAmountToPence("1,234.56")).toBe(123456);
    expect(parseAmountToPence("£1,234.56")).toBe(123456);
    expect(parseAmountToPence("£ 1,234.56")).toBe(123456);
    expect(parseAmountToPence("  1,234.56  ")).toBe(123456);
  });

  it("treats a whole number and a single decimal place as pence-exact", () => {
    // "1234" is £1,234.00, not 1234p — and "1234.5" is 50p, not 5p.
    expect(parseAmountToPence("1234")).toBe(123400);
    expect(parseAmountToPence("1234.5")).toBe(123450);
    expect(parseAmountToPence("0.05")).toBe(5);
    expect(parseAmountToPence("0.00")).toBe(0);
  });

  it("reads both negative forms, and normalises a negative zero", () => {
    expect(parseAmountToPence("-1234.56")).toBe(-123456);
    // Accounting parentheses — how plenty of statements print money out.
    expect(parseAmountToPence("(1,234.56)")).toBe(-123456);
    // -0 and 0 must compare equal, or a zero balance would depend on its spelling.
    expect(parseAmountToPence("(0.00)")).toBe(0);
    expect(Object.is(parseAmountToPence("(0.00)"), -0)).toBe(false);
  });

  it("rejects a third decimal place rather than rounding it", () => {
    // The float route (Math.round(parseFloat(s) * 100)) would silently accept
    // this as 123. A 3-dp figure on a statement means we misread it, so it must
    // fail loudly instead.
    expect(parseAmountToPence("1.234")).toBeNull();
    expect(parseAmountToPence("0.005")).toBeNull();
  });

  it("rejects malformed input instead of salvaging it", () => {
    expect(parseAmountToPence("")).toBeNull();
    expect(parseAmountToPence("   ")).toBeNull();
    expect(parseAmountToPence("abc")).toBeNull();
    expect(parseAmountToPence("12.34.56")).toBeNull();
    expect(parseAmountToPence("1234.")).toBeNull();
    // Half-grouped digits mean the transcription went wrong.
    expect(parseAmountToPence("1,23.45")).toBeNull();
    // Unbalanced parenthesis is malformed, not negative.
    expect(parseAmountToPence("(1,234.56")).toBeNull();
    expect(parseAmountToPence("1,234.56)")).toBeNull();
  });

  it("rejects a non-string, so a JSON number can never sneak in", () => {
    // The response contract demands strings precisely because a JSON number has
    // already been through IEEE-754 by the time we see it.
    expect(parseAmountToPence(1234.56)).toBeNull();
    expect(parseAmountToPence(null)).toBeNull();
    expect(parseAmountToPence(undefined)).toBeNull();
    expect(parseAmountToPence({})).toBeNull();
  });

  it("accepts the numeric(14,2) ceiling and rejects anything above it", () => {
    expect(parseAmountToPence("999999999999.99")).toBe(99_999_999_999_999);
    // £1tn will not fit the column, so it fails here where the digits are still
    // in hand rather than at an insert that reports only a column name.
    expect(parseAmountToPence("1000000000000.00")).toBeNull();
  });
});

describe("sumPence", () => {
  it("is empty-safe", () => {
    expect(sumPence([])).toBe(0);
  });

  it("totals exactly where a float implementation drifts", () => {
    // 0.1 + 0.2 !== 0.3 in binary floating point. In pence it is just 10 + 20.
    expect(sumPence([10, 20])).toBe(30);

    // A hundred 7p lines. As pounds this accumulates visible error
    // (0.07 * 100 === 7.000000000000001), which against an equality gate would
    // be a false failure. As integers it is exact.
    const sevens = Array.from(
      { length: 100 },
      () => parseAmountToPence("0.07") ?? 0,
    );
    expect(sumPence(sevens)).toBe(700);
  });

  it("keeps a mixed-sign total exact", () => {
    expect(sumPence([123456, -23456, -100000])).toBe(0);
  });
});

describe("parsePercentToBasisPoints", () => {
  it("reads a printed CIS rate", () => {
    expect(parsePercentToBasisPoints("20")).toBe(2000);
    expect(parsePercentToBasisPoints("20%")).toBe(2000);
    expect(parsePercentToBasisPoints("30")).toBe(3000);
    expect(parsePercentToBasisPoints(" 30 % ")).toBe(3000);
  });

  it("keeps fractional percentages exact in basis points", () => {
    expect(parsePercentToBasisPoints("20.5")).toBe(2050);
    expect(parsePercentToBasisPoints("20.50%")).toBe(2050);
    expect(parsePercentToBasisPoints("0.2")).toBe(20);
  });

  it("rejects malformed rates", () => {
    expect(parsePercentToBasisPoints("")).toBeNull();
    expect(parsePercentToBasisPoints("twenty")).toBeNull();
    expect(parsePercentToBasisPoints("20.555")).toBeNull();
    expect(parsePercentToBasisPoints(20)).toBeNull();
  });
});

describe("formatPence", () => {
  it("renders sterling for a diagnostic, sign before the symbol", () => {
    expect(formatPence(123456)).toBe("£1,234.56");
    expect(formatPence(-123456)).toBe("-£1,234.56");
    expect(formatPence(0)).toBe("£0.00");
    expect(formatPence(5)).toBe("£0.05");
    expect(formatPence(50)).toBe("£0.50");
  });

  it("renders the largest storable amount without losing a digit", () => {
    expect(formatPence(99_999_999_999_999)).toBe("£999,999,999,999.99");
  });
});
