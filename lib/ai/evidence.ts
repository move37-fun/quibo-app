import { createHash } from "node:crypto";
import {
  EXPENSE_CATEGORIES,
  NEVER_ALLOWABLE,
} from "@/config/expense-categories";
import {
  buildCategorizePrompt,
  CATEGORIZE_RESPONSE_SCHEMA,
} from "@/lib/expense-categorize/protocol";
import { buildBankStatementPrompt } from "@/lib/statement-parse/bank-statement";
import { buildCardStatementPrompt } from "@/lib/statement-parse/card-statement";
import { buildCisStatementPrompt } from "@/lib/statement-parse/cis-statement";
import {
  BANK_RESPONSE_JSON_SCHEMA,
  CARD_RESPONSE_JSON_SCHEMA,
  CIS_RESPONSE_JSON_SCHEMA,
} from "@/lib/statement-parse/response-schema";

export type AiEvidenceKind =
  | "bank_parse"
  | "card_parse"
  | "cis_parse"
  | "categorize";

/** Bump when deterministic reconciliation or categorization code changes. */
export const PARSE_RULE_VERSION = "2026-10-02";
export const CATEGORIZE_RULE_VERSION = "2026-10-02";

const sha256 = (value: unknown) =>
  createHash("sha256")
    .update(typeof value === "string" ? value : JSON.stringify(value))
    .digest("hex");

/** Hash the actual request contract; no document contents or model text is stored. */
export function aiEvidenceFor(
  kind: AiEvidenceKind,
  promptText?: string | null,
) {
  const promptHash = (legacy: string) =>
    promptText === null ? null : sha256(promptText ?? legacy);
  switch (kind) {
    case "bank_parse":
      return {
        promptSha256: promptHash(buildBankStatementPrompt()),
        schemaSha256: sha256(BANK_RESPONSE_JSON_SCHEMA),
        ruleVersion: PARSE_RULE_VERSION,
      };
    case "card_parse":
      return {
        promptSha256: promptHash(buildCardStatementPrompt()),
        schemaSha256: sha256(CARD_RESPONSE_JSON_SCHEMA),
        ruleVersion: PARSE_RULE_VERSION,
      };
    case "cis_parse":
      return {
        promptSha256: promptHash(buildCisStatementPrompt()),
        schemaSha256: sha256(CIS_RESPONSE_JSON_SCHEMA),
        ruleVersion: PARSE_RULE_VERSION,
      };
    case "categorize":
      return {
        promptSha256: promptHash(buildCategorizePrompt()),
        schemaSha256: sha256(CATEGORIZE_RESPONSE_SCHEMA),
        ruleVersion: `${CATEGORIZE_RULE_VERSION}:${sha256({ EXPENSE_CATEGORIES, NEVER_ALLOWABLE }).slice(0, 16)}`,
      };
  }
}
