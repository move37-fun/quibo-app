import { describe, expect, it, vi } from "vitest";
import { categoriseGroups, matchNeverAllowable } from "./categorise";
import type { MerchantGroup } from "./types";

function group(
  merchantKey: string,
  description = merchantKey.toUpperCase(),
): MerchantGroup {
  return {
    merchantKey,
    exampleDescription: description,
    lines: [{ date: "2025-06-02", description, moneyOutPence: 4599 }],
    totalPence: 4599,
  };
}

function response(assignments: unknown) {
  return JSON.stringify({ assignments });
}

describe("categoriseGroups", () => {
  it("turns a well-formed response into proposals", () => {
    const result = categoriseGroups(
      [group("screwfix")],
      response([
        {
          merchantKey: "screwfix",
          category: "tools_and_equipment",
          confidence: "high",
          reason: "Trade tool merchant.",
        },
      ]),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toHaveLength(1);
    expect(result.value[0].outcome).toEqual({
      kind: "proposed",
      category: "tools_and_equipment",
      confidence: "high",
      reason: "Trade tool merchant.",
    });
  });

  it("accepts a fenced response", () => {
    const raw = `\`\`\`json\n${response([
      {
        merchantKey: "screwfix",
        category: "materials",
        confidence: "low",
        reason: "Builders' merchant.",
      },
    ])}\n\`\`\``;

    expect(categoriseGroups([group("screwfix")], raw).ok).toBe(true);
  });

  it("maps unknown to unplaceable rather than guessing a category", () => {
    const result = categoriseGroups(
      [group("mystery ltd")],
      response([
        {
          merchantKey: "mystery ltd",
          category: "unknown",
          confidence: "low",
          reason: "Cannot tell.",
        },
      ]),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value[0].outcome.kind).toBe("unplaceable");
  });

  it("treats a category outside the config as unplaceable, never as other", () => {
    // Coercing to `other` would be a silent claim on the subbie's behalf. The
    // schema should stop this at the API, so reaching here means something is
    // already wrong — fail toward asking, not toward claiming.
    const result = categoriseGroups(
      [group("odd")],
      response([
        {
          merchantKey: "odd",
          category: "entertainment",
          confidence: "high",
          reason: "Nights out.",
        },
      ]),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value[0].outcome.kind).toBe("unplaceable");
  });

  it("rejects a response that omits a merchant it was given", () => {
    const result = categoriseGroups(
      [group("screwfix"), group("shell")],
      response([
        {
          merchantKey: "screwfix",
          category: "materials",
          confidence: "high",
          reason: "Merchant.",
        },
      ]),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("shell");
  });

  it("rejects a merchantKey that was never sent", () => {
    // An invented key means the model was not answering the question asked.
    const result = categoriseGroups(
      [group("screwfix")],
      response([
        {
          merchantKey: "screwfix",
          category: "materials",
          confidence: "high",
          reason: "Merchant.",
        },
        {
          merchantKey: "invented",
          category: "other",
          confidence: "low",
          reason: "?",
        },
      ]),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("invented");
  });

  it("rejects a duplicate merchantKey", () => {
    const result = categoriseGroups(
      [group("screwfix")],
      response([
        {
          merchantKey: "screwfix",
          category: "materials",
          confidence: "high",
          reason: "A.",
        },
        {
          merchantKey: "screwfix",
          category: "tools_and_equipment",
          confidence: "high",
          reason: "B.",
        },
      ]),
    );

    expect(result.ok).toBe(false);
  });

  it("fails closed on malformed JSON", () => {
    expect(
      categoriseGroups([group("screwfix")], "sorry, I cannot help").ok,
    ).toBe(false);
  });

  it("names only the field in a schema error, never the narrative", () => {
    // Error text can reach an operator surface or a log; a full dump would
    // carry transcribed financial data with it.
    const result = categoriseGroups(
      [group("screwfix", "SCREWFIX SECRET REF")],
      response([
        {
          merchantKey: "screwfix",
          category: "materials",
          confidence: 9,
          reason: "x",
        },
      ]),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).not.toContain("SECRET");
  });
});

describe("the deny list", () => {
  it("has no effect while it is empty", () => {
    // Documents today's reality rather than pretending: Aaron has not supplied
    // a list, so nothing is caught yet.
    expect(matchNeverAllowable(group("parking fine"))).toBeNull();
  });

  it("overrides the model when an entry matches", async () => {
    // Confidence must not be able to talk its way past the deny list, so this
    // stubs a populated list rather than waiting on Aaron.
    vi.resetModules();
    vi.doMock("@/config/expense-categories", async () => {
      const actual = await vi.importActual<
        typeof import("@/config/expense-categories")
      >("@/config/expense-categories");
      return { ...actual, NEVER_ALLOWABLE: ["parking fine"] };
    });

    const { categoriseGroups: withDenyList } = await import("./categorise");
    const result = withDenyList(
      [group("ncp parking fine", "NCP PARKING FINE")],
      response([
        {
          merchantKey: "ncp parking fine",
          category: "motor_and_fuel",
          confidence: "high",
          reason: "Parking for a job.",
        },
      ]),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value[0].outcome).toEqual({
      kind: "never_allowable",
      matched: "parking fine",
    });

    vi.doUnmock("@/config/expense-categories");
    vi.resetModules();
  });
});
