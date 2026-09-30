import { describe, expect, it } from "vitest";
import {
  EXPENSE_CATEGORIES,
  expenseCategoryById,
} from "@/config/expense-categories";
import * as protocol from "./protocol";
import {
  buildCategorizePrompt,
  CATEGORIZE_LEAK_MARKERS,
  CATEGORIZE_RESPONSE_SCHEMA,
  renderGroupsForPrompt,
} from "./protocol";

const prompt = buildCategorizePrompt();

describe("CATEGORIZE_LEAK_MARKERS", () => {
  it("is non-empty", () => {
    // Meta-guard: the assertions below are all "contains none of these", which
    // would pass vacuously if the list were emptied. Same reasoning as
    // RECONCILIATION_LEAK_MARKERS in lib/statement-parse/protocol.ts.
    expect(CATEGORIZE_LEAK_MARKERS.length).toBeGreaterThan(0);
  });
});

describe("buildCategorizePrompt", () => {
  it("is generated from the config, so a new category cannot be forgotten", () => {
    for (const category of EXPENSE_CATEGORIES) {
      expect(prompt).toContain(category.id);
      expect(prompt).toContain(category.hint);
    }
  });

  it("never contains Aaron's allowability rules", () => {
    // The rules describe CLAIMING practice ("in practice we claim for
    // workwear"). This step only classifies; a classifier fed claim-practice
    // language starts making claim decisions that belong to the customer.
    for (const category of EXPENSE_CATEGORIES) {
      expect(prompt).not.toContain(category.rule);
    }
    expect(prompt.toLowerCase()).not.toContain("allowable");
    expect(prompt.toLowerCase()).not.toContain("claim");
  });

  it("NEVER states what a downstream check will do", () => {
    // The generalised reconciliation-leak lesson. A model told that a deny list
    // will catch fines, or that a human confirms everything afterwards, can
    // lean on that instead of answering carefully — and the output still looks
    // like success.
    const lowered = prompt.toLowerCase();
    for (const marker of CATEGORIZE_LEAK_MARKERS) {
      expect(lowered).not.toContain(marker);
    }
  });

  it("offers an explicit way to decline rather than forcing a guess", () => {
    // Same design as `unreadable` in the parse prompts: without a legitimate
    // escape hatch, "be complete" beats "do not guess" every time.
    expect(prompt).toContain("unknown");
  });

  it("asks for one entry per merchant key it was given", () => {
    expect(prompt).toContain("merchantKey");
  });

  it("offers a personal classification and restricts other to business costs", () => {
    const prompt = buildCategorizePrompt();
    expect(prompt).toContain("personal");
    // The model was previously forced into `other` for a merchant it knew was
    // personal, because `other`'s only description called it a business cost and
    // `unknown` means "I cannot tell". Both halves have to be present.
    expect(prompt).toMatch(/household/i);
  });

  // `personal` must stay OUT of the taxonomy: that is what keeps it out of
  // ExpenseCategoryId and therefore out of box 20.
  it("does not add personal to the signed-off category list", () => {
    expect(EXPENSE_CATEGORIES.map((c) => c.id)).not.toContain("personal");
    expect(expenseCategoryById("personal")).toBeUndefined();
  });
});

describe("the prompt-caching split", () => {
  it("builds the instruction without any per-request data", () => {
    // LOAD-BEARING SEPARATION, not a style choice. The instruction is the
    // cacheable prefix and the merchant batch goes after the cache breakpoint,
    // so many batches reuse one cached prefix. Merging these into a single
    // buildPrompt(groups) would put varying data in the prefix and destroy
    // caching on every request — with no test failing and nothing looking
    // wrong. This assertion is what makes that refactor fail loudly.
    expect(buildCategorizePrompt.length).toBe(0);
    expect(buildCategorizePrompt()).toBe(buildCategorizePrompt());
  });

  it("keeps merchant data out of the instruction", () => {
    expect(prompt).not.toContain("SCREWFIX");
    expect(prompt).not.toContain("merchantKey: ");
  });
});

describe("renderGroupsForPrompt", () => {
  it("sends the merchant key, an example narrative and the line count", () => {
    const rendered = renderGroupsForPrompt([
      {
        merchantKey: "screwfix",
        exampleDescription: "SCREWFIX DIRECT 1234",
        lines: [
          {
            date: "2025-06-02",
            description: "SCREWFIX DIRECT 1234",
            moneyOutPence: 4599,
          },
          {
            date: "2025-06-09",
            description: "SCREWFIX DIRECT 5678",
            moneyOutPence: 1250,
          },
        ],
        totalPence: 5849,
      },
    ]);

    expect(rendered).toContain("screwfix");
    expect(rendered).toContain("SCREWFIX DIRECT 1234");
    // The LABELLED count, not a bare "2": the fixture's own narrative
    // ("SCREWFIX DIRECT 1234") contains a 2, so `toContain("2")` passed even if
    // the transaction count were dropped from the rendering entirely — it pinned
    // nothing. The count is what tells the model a merchant is recurring, so it
    // has to be asserted as the field it is.
    expect(rendered).toContain("transactions: 2");
  });

  it("sends no amount", () => {
    // Data minimisation, and a nudge the model should not have: a big number is
    // not evidence about what a merchant sells, and every field named here is a
    // field sent to a third-party model (UK GDPR Art. 5(1)(c)).
    const rendered = renderGroupsForPrompt([
      {
        merchantKey: "shell",
        exampleDescription: "SHELL 1111",
        lines: [
          {
            date: "2025-06-02",
            description: "SHELL 1111",
            moneyOutPence: 6000,
          },
        ],
        totalPence: 6000,
      },
    ]);

    expect(rendered).not.toContain("6000");
    expect(rendered).not.toContain("60.00");
  });
});

describe("CATEGORIZE_RESPONSE_SCHEMA", () => {
  it("requires a nullable structured personal reason on each assignment", () => {
    const item = CATEGORIZE_RESPONSE_SCHEMA.properties.assignments.items;
    expect(item.required).toContain("personalReason");
    expect(item.properties.personalReason).toMatchObject({
      enum: ["food_shopping", "ordinary_clothing", "other", null],
    });
  });
  it("constrains category to the nine ids plus personal and unknown", () => {
    // Cast through `unknown`: the schema is `as const`, so a direct cast to a
    // mutable shape is rejected as a possible mistake.
    const schema = CATEGORIZE_RESPONSE_SCHEMA as unknown as {
      properties: {
        assignments: {
          items: { properties: { category: { enum: string[] } } };
        };
      };
    };
    const allowed =
      schema.properties.assignments.items.properties.category.enum;

    expect(allowed).toEqual([
      ...EXPENSE_CATEGORIES.map((c) => c.id),
      "personal",
      "unknown",
    ]);
  });

  it("forbids extra properties so a stray field fails at the API rather than here", () => {
    expect(JSON.stringify(CATEGORIZE_RESPONSE_SCHEMA)).toContain(
      '"additionalProperties":false',
    );
  });
});

describe("the module surface", () => {
  it("exports no sampling parameter", () => {
    // temperature/top_p/top_k were removed from the Messages API: a request
    // carrying one is rejected with a 400 (see PR #200, which removed
    // PARSE_TEMPERATURE for exactly this reason). An exported constant reads as
    // a setting the transport should pass, so keep the surface clean.
    const offenders = Object.keys(protocol).filter((name) =>
      /temperature|top_?p|top_?k/i.test(name),
    );
    expect(offenders).toEqual([]);
  });
});
