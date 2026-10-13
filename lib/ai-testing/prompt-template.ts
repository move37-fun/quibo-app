import { EXPENSE_CATEGORIES } from "@/config/expense-categories";
import {
  buildCategorizePrompt,
  CATEGORIZE_LEAK_MARKERS,
} from "@/lib/expense-categorize/protocol";
import { buildBankStatementPrompt } from "@/lib/statement-parse/bank-statement";
import { buildCardStatementPrompt } from "@/lib/statement-parse/card-statement";
import { buildCisStatementPrompt } from "@/lib/statement-parse/cis-statement";
import { RECONCILIATION_LEAK_MARKERS } from "@/lib/statement-parse/protocol";
import type { PromptKind } from "./types";

export const CATEGORY_MENU_PLACEHOLDER = "{{CATEGORY_MENU}}";
export const MAX_PROMPT_CHARS = 12_000;

export function renderCategoryMenu(): string {
  return EXPENSE_CATEGORIES.map(
    (category) => `- ${category.id} (${category.label}): ${category.hint}`,
  ).join("\n");
}

/** The original deployed instructions, expressed as immutable version-one templates. */
export function seedPromptTemplate(kind: PromptKind): string {
  if (kind === "bank_parse") return buildBankStatementPrompt();
  if (kind === "card_parse") return buildCardStatementPrompt();
  if (kind === "cis_parse") return buildCisStatementPrompt();
  const current = buildCategorizePrompt();
  const menu = renderCategoryMenu();
  if (current.split(menu).length !== 2)
    throw new Error("Category menu seed is ambiguous");
  return current.replace(menu, CATEGORY_MENU_PLACEHOLDER);
}

export function renderPromptTemplate(
  kind: PromptKind,
  template: string,
): string {
  if (kind !== "merchant_category") return template;
  return template.replace(CATEGORY_MENU_PLACEHOLDER, renderCategoryMenu());
}

/** Saved drafts cannot edit code-owned taxonomy, maths or allowability rules. */
export function validatePromptTemplate(
  kind: PromptKind,
  text: string,
): string | null {
  if (text.trim().length === 0 || text.length > MAX_PROMPT_CHARS)
    return "invalid_length";
  const placeholders = text.match(/{{[^{}]*}}/g) ?? [];
  if (kind === "merchant_category") {
    if (
      placeholders.length !== 1 ||
      placeholders[0] !== CATEGORY_MENU_PLACEHOLDER ||
      text.split(CATEGORY_MENU_PLACEHOLDER).length !== 2 ||
      /{{|}}/.test(text.replace(CATEGORY_MENU_PLACEHOLDER, ""))
    )
      return "invalid_placeholder";
  } else if (placeholders.length || /{{|}}/.test(text)) {
    return "invalid_placeholder";
  }
  const lower = text.toLowerCase();
  const forbidden =
    kind === "merchant_category"
      ? [
          ...CATEGORIZE_LEAK_MARKERS,
          "claimable",
          "allowable",
          "tax relief",
          "private-use percentage",
        ]
      : [
          ...RECONCILIATION_LEAK_MARKERS,
          "balance match",
          "balance equals",
          "opening balance plus",
        ];
  if (forbidden.some((marker) => lower.includes(marker)))
    return "rule_disclosure";
  return null;
}
