/**
 * Prompt contract and response schema for expense categorisation.
 *
 * Provider-neutral and PURE: no network, no secrets, no `server-only`, so unit
 * tests and a future route handler can both import it. Mirrors the split in
 * lib/statement-parse/protocol.ts, where the pure protocol lives apart from the
 * transport that speaks to a vendor. Nothing here transmits anything.
 *
 * NO SAMPLING PARAMETER IS DEFINED OR SENT. `temperature`, `top_p` and `top_k`
 * were removed from the Messages API — a request carrying one is rejected with
 * a 400 (PR #200 removed `PARSE_TEMPERATURE` for exactly this reason). Shape
 * behaviour with the prompt and `output_config.effort` instead.
 *
 * THE TWO-FUNCTION SPLIT IS LOAD-BEARING. `buildCategorizePrompt()` takes no
 * arguments and `renderGroupsForPrompt()` is separate, because the instruction
 * is the CACHEABLE PREFIX and the merchant batch belongs after the cache
 * breakpoint. A year of transactions is many batches against one unchanging
 * taxonomy, so the prefix is read far more often than it is written. Collapsing
 * these into one `buildPrompt(groups)` would move varying data into the prefix
 * and lose the cache on every single request — and nothing would look wrong,
 * which is why protocol.test.ts asserts the split directly.
 */

import { EXPENSE_CATEGORIES } from "@/config/expense-categories";
import type { MerchantGroup } from "./types";

/**
 * Phrases that must NEVER appear in a categorise prompt.
 *
 * The reconciliation-leak lesson, generalised. In lib/statement-parse the model
 * is never told the balance identity, because a model that knows it will
 * SATISFY it by inventing the closing transaction. The same failure shape
 * applies here in two ways: a model told a deny list will catch fines can stop
 * being careful about fines, and a model told a human confirms everything
 * afterwards can stop being careful full stop. Both produce output that looks
 * exactly like success.
 *
 * Exported so the prompt test asserts against this list rather than an inline
 * copy, and so emptying the list fails its own non-empty test instead of
 * silently retiring every assertion.
 */
export const CATEGORIZE_LEAK_MARKERS: readonly string[] = [
  "deny list",
  "denylist",
  "never allowable",
  "not allowable",
  "will be rejected",
  "will be checked",
  "will be confirmed",
  "the customer will confirm",
  "someone will review",
  "a human will",
  "downstream",
  "second pass",
];

/** The category menu, generated from config so a new category cannot be missed. */
function renderCategoryMenu(): string {
  return EXPENSE_CATEGORIES.map(
    (category) => `- ${category.id} (${category.label}): ${category.hint}`,
  ).join("\n");
}

/**
 * The instruction sent with every categorise call.
 *
 * Note what is absent: any allowability or claiming language, and any statement
 * about what happens to the answer afterwards. The model is asked one narrow
 * question — what kind of spend is this merchant — because that is the only
 * part of the decision it is qualified to make. Whether the spend is claimable,
 * and in what proportion, is Aaron's rule set and the customer's private-use
 * percentage, applied later in code.
 *
 * That question now has one more legitimate answer than the taxonomy has
 * categories. `personal` is descriptive — it says what KIND of spend this is,
 * not whether it may be claimed — so it stays inside what this step is
 * qualified to decide, and no allowability wording enters the prompt.
 */
export function buildCategorizePrompt(): string {
  return [
    "You are sorting a sole trader's business bank transactions by the kind of spend each merchant represents.",
    "",
    "You will be given a list of merchants. Each has a merchantKey, an example narrative as printed on the statement, and how many transactions it covers.",
    "",
    "Assign each merchant to exactly one of these kinds:",
    renderCategoryMenu(),
    "",
    'If you cannot tell what a merchant sells, use "unknown". A merchant marked "unknown" is expected and useful; a confident-looking answer for a merchant you did not recognise is a serious error.',
    "",
    'If you can tell what a merchant sells and it is private or household spending (entertainment, streaming, gyms, holidays, personal shopping, ordinary groceries bought for home), use "personal". This is a different answer from "unknown": use it when you DO recognise the merchant and it simply has nothing to do with running a trade.',
    'For a "personal" assignment, set personalReason to "food_shopping" for groceries or household food shopping, "ordinary_clothing" for everyday clothes or footwear, or "other" for other personal spending. Set personalReason to null for every other category.',
    "",
    "Rules you must not break:",
    "- Return exactly one entry for every merchantKey you were given, using that exact string.",
    "- Do not invent a merchantKey, and do not merge or split the merchants you were given.",
    '- Use only the kind identifiers listed above, or "personal", or "unknown". Never invent a new one.',
    '- Judge only from the narrative in front of you. If it is ambiguous, that is "unknown".',
    '- Use "other" only for a cost that is genuinely for the business. If a merchant does not sell anything a trade would buy, it is "personal", never "other".',
    "- Set confidence to high only when the narrative names a merchant whose trade you recognise unambiguously.",
    "- Keep each reason to one short sentence describing what the merchant sells.",
    "- Return ONE JSON object and nothing else: no prose, no explanation, no markdown fences.",
  ].join("\n");
}

/**
 * Render the merchant list for the prompt.
 *
 * DELIBERATELY NO AMOUNTS. Two reasons. The spend total is not evidence about
 * what a merchant sells, so it adds nothing but does invite the model to reason
 * from size ("this is large, it must be materials"). And every field named here
 * is a field sent to a third-party model — sending less is the data-minimisation
 * position (UK GDPR Art. 5(1)(c)), the same argument that keeps UTR and NI out
 * of `ParsedCisStatement`.
 */
export function renderGroupsForPrompt(
  groups: readonly MerchantGroup[],
): string {
  return groups
    .map(
      (group) =>
        `- merchantKey: ${group.merchantKey} | example: ${group.exampleDescription} | transactions: ${group.lines.length}`,
    )
    .join("\n");
}

/**
 * JSON Schema for `output_config.format`.
 *
 * Structured outputs rather than the hand-rolled extract-then-validate route
 * lib/statement-parse uses: the API enforces the shape and the model retries on
 * mismatch, which is strictly stronger than tolerating prose and hoping. The
 * schema is flat with no recursion and no numeric constraints, so it stays
 * inside what structured outputs support.
 *
 * `additionalProperties: false` throughout, and `unknown` is in the category
 * enum so declining is a valid answer rather than something the model has to
 * smuggle out in the reason field.
 */
export const CATEGORIZE_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    assignments: {
      type: "array",
      items: {
        type: "object",
        properties: {
          merchantKey: { type: "string" },
          category: {
            type: "string",
            // `personal` and `unknown` sit ALONGSIDE the taxonomy, never inside
            // it: neither is an ExpenseCategoryId, so neither can be resolved by
            // `expenseCategoryById` or filed as a claim. That is what makes a
            // personal classification structurally incapable of reaching box 20.
            enum: [
              ...EXPENSE_CATEGORIES.map((category) => category.id),
              "personal",
              "unknown",
            ],
          },
          confidence: { type: "string", enum: ["high", "medium", "low"] },
          reason: { type: "string" },
          personalReason: {
            enum: ["food_shopping", "ordinary_clothing", "other", null],
          },
        },
        required: [
          "merchantKey",
          "category",
          "confidence",
          "reason",
          "personalReason",
        ],
        additionalProperties: false,
      },
    },
  },
  required: ["assignments"],
  additionalProperties: false,
} as const;
