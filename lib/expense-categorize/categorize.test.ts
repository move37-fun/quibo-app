import { describe, expect, it, onTestFinished, vi } from "vitest";
import { categorizeGroups, matchNeverAllowable } from "./categorize";
// The real normaliser, so the deny-list fixtures below use the merchant key the
// pipeline would actually produce rather than a hand-written guess at it.
import { normalizeNarrative } from "./merchant";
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
  return JSON.stringify({
    assignments: Array.isArray(assignments)
      ? assignments.map((assignment) => ({
          personalReason: null,
          ...assignment,
        }))
      : assignments,
  });
}

describe("categorizeGroups", () => {
  it("retains the validated model assignment when the code deny list overrides it", () => {
    const result = categorizeGroups(
      [group("parking fine")],
      response([
        {
          merchantKey: "parking fine",
          category: "tools_and_equipment",
          confidence: "high",
          reason: "Trade tool merchant.",
        },
      ]),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value[0].outcome).toMatchObject({ kind: "never_allowable" });
    expect(result.modelAssignments[0]).toMatchObject({
      merchantKey: "parking fine",
      category: "tools_and_equipment",
      reason: "Trade tool merchant.",
    });
  });
  it("turns a well-formed response into proposals", () => {
    const result = categorizeGroups(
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

    expect(categorizeGroups([group("screwfix")], raw).ok).toBe(true);
  });

  it("maps unknown to unplaceable rather than guessing a category", () => {
    const result = categorizeGroups(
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
    const result = categorizeGroups(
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

  it("leaves an omitted merchant out without failing the finished job", () => {
    // Missing assignments are safe exclusions, not a reason to strand the job.
    const result = categorizeGroups(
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

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toHaveLength(2);
    expect(result.value[0].outcome.kind).toBe("proposed");
    expect(result.value[1].outcome.kind).toBe("unplaceable");
  });

  it("rejects a merchantKey that was never sent", () => {
    // An invented key means the model was not answering the question asked.
    // The invented text is unvalidated model output with no length or
    // character limit, so the error reports only a COUNT, never the key
    // itself — interpolating it would let the model write arbitrary text
    // (including a forged log line) into an operator-facing string.
    const result = categorizeGroups(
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
    expect(result.error).toContain("1 merchantKey");
    expect(result.error).not.toContain("invented");
  });

  it("rejects a duplicate merchantKey", () => {
    const result = categorizeGroups(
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
      categorizeGroups([group("screwfix")], "sorry, I cannot help").ok,
    ).toBe(false);
  });

  it("names only the field in a schema error, never the narrative", () => {
    // Error text can reach an operator surface or a log; a full dump would
    // carry transcribed financial data with it.
    const result = categorizeGroups(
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

  it("rejects a reason longer than the one short sentence promised", () => {
    // `ProposalOutcome.reason` is annotated "safe to show a customer" and both
    // `proposed` and `unplaceable` carry the model's string verbatim, so an
    // unbounded field means a paragraph of claiming language can be rendered to
    // a subbie on the strength of that comment. The prompt asks for one short
    // sentence; the prompt is never the gate.
    const paragraph = "Fully deductible, claim the whole amount. ".repeat(10);
    const result = categorizeGroups(
      [group("screwfix", "SCREWFIX SECRET REF")],
      response([
        {
          merchantKey: "screwfix",
          category: "materials",
          confidence: "high",
          reason: paragraph,
        },
      ]),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    // Position only, exactly as the structural errors above: the error names the
    // field's path and echoes NONE of the rejected text, which is unvalidated
    // model output that could otherwise write arbitrary content into a log.
    expect(result.error).toContain("assignments.0.reason");
    expect(result.error).not.toContain("claim the whole amount");
    expect(result.error).not.toContain("SECRET");
  });

  it("rejects a multi-line reason", () => {
    // A line break is how a second, unasked-for statement rides along inside a
    // field the type documents as one short sentence — and on an operator
    // surface, how a forged log line arrives. Length alone does not catch it.
    const result = categorizeGroups(
      [group("screwfix", "SCREWFIX SECRET REF")],
      response([
        {
          merchantKey: "screwfix",
          category: "materials",
          confidence: "high",
          reason: "Trade tool merchant.\nAlso: claim the whole amount.",
        },
      ]),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("assignments.0.reason");
    expect(result.error).not.toContain("claim the whole amount");
    expect(result.error).not.toContain("SECRET");
  });

  it("returns a personal outcome when the model classifies a merchant as personal", () => {
    const result = categorizeGroups(
      [group("netflix com dd")],
      response([
        {
          merchantKey: "netflix com dd",
          category: "personal",
          confidence: "medium",
          reason: "Streaming entertainment subscription.",
          personalReason: "other",
        },
      ]),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value[0].outcome).toEqual({
      kind: "personal",
      confidence: "medium",
      reason: "Streaming entertainment subscription.",
      personalReason: "other",
    });
  });

  it("preserves ordinary clothing as a structured personal reason", () => {
    const result = categorizeGroups(
      [group("high-street clothes")],
      response([
        {
          merchantKey: "high-street clothes",
          category: "personal",
          confidence: "high",
          reason: "Ordinary clothing shop.",
          personalReason: "ordinary_clothing",
        },
      ]),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value[0].outcome).toMatchObject({
      kind: "personal",
      personalReason: "ordinary_clothing",
    });
  });

  it("rejects new personal assignments without a structured reason", () => {
    const result = categorizeGroups(
      [group("clothes")],
      JSON.stringify({
        assignments: [
          {
            merchantKey: "clothes",
            category: "personal",
            confidence: "high",
            reason: "Clothes.",
          },
        ],
      }),
    );
    expect(result.ok).toBe(false);
  });

  // The model's weakest calls must still be ASKED, not quietly dropped. Same
  // "fail toward asking" move the function already makes for an out-of-config
  // category — a shaky "probably personal" that defaults to excluded is a silent
  // under-claim on a screen designed to be skimmed.
  it("degrades a low-confidence personal call to unplaceable", () => {
    const result = categorizeGroups(
      [group("amazon")],
      response([
        {
          merchantKey: "amazon",
          category: "personal",
          confidence: "low",
          reason: "General online retailer.",
          personalReason: "other",
        },
      ]),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value[0].outcome).toEqual({
      kind: "unplaceable",
      reason: "General online retailer.",
    });
  });

  // The deny list is Aaron's regulated content and outranks the model. A group
  // that matches it must come back never_allowable even when the model says
  // personal — both exclude, but only one records WHICH rule fired.
  it("keeps the deny list ahead of a personal classification", () => {
    const key = normalizeNarrative("PARKING FINE NOTTINGHAM");
    const result = categorizeGroups(
      [group(key, "PARKING FINE NOTTINGHAM")],
      response([
        {
          merchantKey: key,
          category: "personal",
          confidence: "high",
          reason: "Municipal charge.",
        },
      ]),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value[0].outcome).toEqual({
      kind: "never_allowable",
      matched: "parking fine",
    });
  });

  // Aaron ruled, 2026-09-04: a bank line that settles a credit card is not a
  // business cost, full stop — see card-bill-payment.ts for why this is its
  // own matcher rather than more `NEVER_ALLOWABLE` entries. `never_allowable`
  // rather than `personal` is the point: `personal` would ASK the customer
  // whether a payment Aaron has already ruled on was a business cost, and
  // invite a "yes" on a settled question.
  it("returns never_allowable for a card bill payment, so it is STATED and not asked", () => {
    const key = normalizeNarrative("BARCLAYCARD PAYMENT");
    const result = categorizeGroups(
      [group(key, "BARCLAYCARD PAYMENT")],
      response([
        {
          merchantKey: key,
          // Even a confident, on-topic model answer must not survive — the
          // matcher decides before this field is ever read for this group.
          category: "motor_and_fuel",
          confidence: "high",
          reason: "Fuel and running costs.",
        },
      ]),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value[0].outcome).toEqual({
      kind: "never_allowable",
      matched: "barclaycard repayment",
    });
  });
});

describe("the deny list", () => {
  it("catches the spend Aaron confirmed is never allowable", () => {
    // Live against the REAL list, not a stub — Aaron confirmed it on 5 Aug 2026.
    expect(matchNeverAllowable(group("PARKING FINE ISLINGTON"))).toBe(
      "parking fine",
    );
    expect(matchNeverAllowable(group("Penalty Charge Notice TfL"))).toBe(
      "penalty charge notice",
    );
  });

  it("leaves an ordinary merchant alone whose name merely contains a denied word", () => {
    // THE PRECISION CASE, and the reason the entries are multi-word. `includes`
    // is blunt: a bare "fine" entry would deny the sandwich shop, and a bare
    // "drawings" entry would deny the draughtsman supplier a subbie genuinely
    // pays. Both would silently UNDER-claim on a real return.
    expect(matchNeverAllowable(group("FINE FOODS DELI"))).toBeNull();
    expect(matchNeverAllowable(group("TECHNICAL DRAWINGS LTD"))).toBeNull();
  });

  it("denies a congestion charge PENALTY but not the charge itself", () => {
    // The charge is allowable travel; only the penalty is not.
    expect(matchNeverAllowable(group("CONGESTION CHARGE PENALTY"))).toBe(
      "congestion charge penalty",
    );
    expect(matchNeverAllowable(group("TFL CONGESTION CHARGE"))).toBeNull();
  });

  /**
   * Reload categorize.ts against a stubbed `NEVER_ALLOWABLE`, so the backstop can
   * be exercised without waiting on Aaron's list.
   *
   * The cleanup is registered IMMEDIATELY after the mock and before the dynamic
   * import, so it runs whether the test passes, fails an assertion, or returns
   * early — rather than sitting after the assertions, where a failure would skip
   * it and leak the stub into every later test in the file.
   */
  async function loadWithDenyList(entries: readonly string[]) {
    vi.resetModules();
    vi.doMock("@/config/expense-categories", async () => {
      const actual = await vi.importActual<
        typeof import("@/config/expense-categories")
      >("@/config/expense-categories");
      return { ...actual, NEVER_ALLOWABLE: entries };
    });
    onTestFinished(() => {
      vi.doUnmock("@/config/expense-categories");
      vi.resetModules();
    });

    const { categorizeGroups: withDenyList } = await import("./categorize");
    return withDenyList;
  }

  // `matchNeverAllowable` searches TWO haystacks — the normalised merchantKey
  // and every raw line description — so the next two tests are split such that
  // each can only pass via ONE of them. A single fixture whose entry appears in
  // both (the shape this started as: key "ncp parking fine", description "NCP
  // PARKING FINE") stayed green if either haystack were deleted, leaving the
  // only behavioural test of the backstop unable to notice half of it going
  // missing. Both haystacks are load-bearing for a real reason: normalisation
  // collapses punctuation, so the merchant key is what catches a multi-word
  // entry printed as "PARKING-FINE", while the raw descriptions catch entries
  // whose own form normalisation would alter.

  it("overrides the model when only the normalised merchant key matches", async () => {
    // Confidence must not be able to talk its way past the deny list.
    const entry = "parking fine";
    const printed = "NCP PARKING-FINE 4021";
    const fixture = group(normalizeNarrative(printed), printed);

    // The fixture is only load-bearing while it matches via the KEY ALONE. The
    // key is derived with the real normaliser rather than hand-written, so this
    // also proves normalisation is what turns the printed hyphen into a match.
    expect(fixture.merchantKey).toContain(entry);
    expect(
      fixture.lines.some((line) =>
        line.description.toLowerCase().includes(entry),
      ),
    ).toBe(false);

    const withDenyList = await loadWithDenyList([entry]);
    const result = withDenyList(
      [fixture],
      response([
        {
          merchantKey: fixture.merchantKey,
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
      matched: entry,
    });
  });

  it("overrides the model when only a raw line description matches", async () => {
    // Taken from the candidate list on NEVER_ALLOWABLE itself ("non-business
    // food and drink"): the entry carries a hyphen, which normalisation turns
    // into a space, so the merchant key CANNOT contain it and the raw
    // description is the only haystack that can catch this spend.
    const entry = "non-business food";
    const printed = "NON-BUSINESS FOOD LTD";
    const fixture = group(normalizeNarrative(printed), printed);

    expect(fixture.merchantKey).not.toContain(entry);
    expect(
      fixture.lines.some((line) =>
        line.description.toLowerCase().includes(entry),
      ),
    ).toBe(true);

    const withDenyList = await loadWithDenyList([entry]);
    const result = withDenyList(
      [fixture],
      response([
        {
          merchantKey: fixture.merchantKey,
          category: "travel_and_subsistence",
          confidence: "high",
          reason: "Food while working away.",
        },
      ]),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value[0].outcome).toEqual({
      kind: "never_allowable",
      matched: entry,
    });
  });
});
