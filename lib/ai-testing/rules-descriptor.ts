import {
  EXPENSE_CATEGORIES,
  NEVER_ALLOWABLE,
} from "@/config/expense-categories";

/** Read-only explanations. Counts derive from the same code-owned taxonomy. */
export function rulesDescriptor() {
  return [
    {
      id: "bank",
      title: "Bank statement reconciliation",
      authority: "Code validation",
      detail:
        "Each statement needs readable opening and closing balances. Code checks opening balance plus money in minus money out against the printed closing balance, then checks continuity across a batch.",
      source: "lib/statement-parse/bank-statement.ts",
    },
    {
      id: "card",
      title: "Credit card reconciliation",
      authority: "Code validation",
      detail:
        "Code checks the card balance movement and continuity across statements. A failed file stays visible and cannot supply category candidates.",
      source: "lib/statement-parse/card-statement.ts",
    },
    {
      id: "cis",
      title: "CIS statement reconciliation",
      authority: "Code validation",
      detail:
        "Code requires gross paid, materials, liable amount, deduction rate and deduction. It checks the printed figures against their arithmetic identities.",
      source: "lib/statement-parse/cis-statement.ts",
    },
    {
      id: "taxonomy",
      title: "Expense categories",
      authority: "Code vocabulary",
      detail: `${EXPENSE_CATEGORIES.length} configured categories guide the model. A category outside that vocabulary becomes a customer question rather than a claim.`,
      source: "config/expense-categories.ts",
    },
    {
      id: "exclusions",
      title: "Deterministic exclusions",
      authority: "Code override",
      detail: `${NEVER_ALLOWABLE.length} narrow deny-list phrases are checked before a model category is honoured. Other personal-versus-business judgments remain for customer review.`,
      source: "lib/expense-categorize/categorize.ts",
    },
    {
      id: "confirmation",
      title: "Customer confirmation",
      authority: "Downstream review",
      detail:
        "The model produces proposals. Only the customer questions step can turn a proposal into a confirmed expense; unanswered or refused groups do not become claims.",
      source: "lib/live-questions/types.ts",
    },
  ] as const;
}
