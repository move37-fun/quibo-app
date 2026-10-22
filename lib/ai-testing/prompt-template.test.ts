import { expect, it } from "vitest";
import { buildCategorizePrompt } from "@/lib/expense-categorize/protocol";
import { buildBankStatementPrompt } from "@/lib/statement-parse/bank-statement";
import { buildCardStatementPrompt } from "@/lib/statement-parse/card-statement";
import { buildCisStatementPrompt } from "@/lib/statement-parse/cis-statement";
import {
  CATEGORY_MENU_PLACEHOLDER,
  MAX_PROMPT_CHARS,
  renderPromptTemplate,
  seedPromptTemplate,
  validatePromptTemplate,
} from "./prompt-template";
import { PROMPT_KINDS } from "./types";

it("renders all four seed templates byte for byte like the deployed instructions", () => {
  const existing = [
    buildBankStatementPrompt(),
    buildCardStatementPrompt(),
    buildCisStatementPrompt(),
    buildCategorizePrompt(),
  ];
  PROMPT_KINDS.forEach((kind, index) => {
    const template = seedPromptTemplate(kind);
    expect(validatePromptTemplate(kind, template)).toBeNull();
    expect(renderPromptTemplate(kind, template)).toBe(existing[index]);
  });
  expect(seedPromptTemplate("merchant_category")).toContain(
    CATEGORY_MENU_PLACEHOLDER,
  );
});

it("rejects blank, oversized, malformed placeholder and rule-leaking drafts", () => {
  expect(validatePromptTemplate("bank_parse", "   ")).toBe("invalid_length");
  expect(
    validatePromptTemplate("bank_parse", "x".repeat(MAX_PROMPT_CHARS + 1)),
  ).toBe("invalid_length");
  expect(validatePromptTemplate("bank_parse", "{{CATEGORY_MENU}}")).toBe(
    "invalid_placeholder",
  );
  expect(
    validatePromptTemplate("merchant_category", "Classify merchants"),
  ).toBe("invalid_placeholder");
  expect(
    validatePromptTemplate(
      "merchant_category",
      `${CATEGORY_MENU_PLACEHOLDER}\n${CATEGORY_MENU_PLACEHOLDER}`,
    ),
  ).toBe("invalid_placeholder");
  expect(
    validatePromptTemplate(
      "merchant_category",
      `${CATEGORY_MENU_PLACEHOLDER} {{OTHER}}`,
    ),
  ).toBe("invalid_placeholder");
  expect(
    validatePromptTemplate(
      "bank_parse",
      "Make the closing balance match the opening balance",
    ),
  ).toBe("rule_disclosure");
  expect(
    validatePromptTemplate(
      "merchant_category",
      `${CATEGORY_MENU_PLACEHOLDER}\nThe customer will confirm this later`,
    ),
  ).toBe("rule_disclosure");
});
