/**
 * Narrative normalisation and money-out grouping.
 *
 * PURE and model-free — this is the stage that decides what gets classified,
 * and doing it in code rather than asking a model is what makes the grouping
 * deterministic. Two runs over the same statements produce the same groups.
 */

import { sumPence } from "@/lib/statement-parse/money";
import type {
  ParsedBankStatement,
  Reconciled,
} from "@/lib/statement-parse/types";
import type { CandidateLine, MerchantGroup } from "./types";

/** Payment-method noise banks prepend. Matched only as a leading prefix. */
const LEADING_NOISE = [
  "card payment to",
  "card payment",
  "direct debit",
  "standing order",
  "faster payment",
  "bank transfer",
  "contactless",
  "payment to",
  "pos",
];

const MONTHS = "jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec";

/**
 * Reduce a printed narrative to a stable merchant key.
 *
 * The judgement call here is how aggressive to be. Stripping every digit run
 * would merge "APEX 1 LTD" with "APEX 2 LTD" — different companies, one key,
 * and a private-use percentage answered for one silently applied to the other.
 * So only runs of FOUR OR MORE digits are treated as references; shorter ones
 * are assumed to be part of the name. That errs toward too many groups rather
 * than too few, which costs a few extra questions instead of mis-grouping spend.
 *
 * Returns the trimmed, lowercased original if normalisation would empty the
 * string, so a narrative that is nothing but a reference still groups somewhere
 * instead of vanishing.
 */
export function normaliseNarrative(description: string): string {
  const original = description.trim().toLowerCase();
  let text = original;

  for (const prefix of LEADING_NOISE) {
    if (text.startsWith(`${prefix} `)) {
      text = text.slice(prefix.length + 1);
      break;
    }
  }

  text = text
    // Dates: 12/06/25, 12-06-2025, 12/06
    .replace(/\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/g, " ")
    // Day-month and month-day: "12 jun", "jun 12"
    .replace(new RegExp(`\\b\\d{1,2}\\s+(?:${MONTHS})\\b`, "g"), " ")
    .replace(new RegExp(`\\b(?:${MONTHS})\\s+\\d{1,2}\\b`, "g"), " ")
    // Bare "on" left behind once a trailing date is stripped (e.g. "screwfix on
    // 12/06/25" -> "screwfix on"). Anchored to end-of-string only, so merchant
    // names that legitimately start with "on" are untouched.
    .replace(/\bon\b\s*$/, " ")
    // Card masks: xxxx1234, ****5678
    .replace(/\b[x*]{2,}\s*\d+\b/g, " ")
    // Explicit reference markers, with or without the number attached
    .replace(/\bref(?:erence)?\b\s*\d*/g, " ")
    // Long digit runs — card suffixes and transaction references
    .replace(/\b\d{4,}\b/g, " ")
    // Everything that is not a letter, digit or space becomes a separator
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return text.length > 0 ? text : original;
}

/**
 * Group every money-out line across a batch of reconciled statements.
 *
 * Money IN is skipped: it is income, and this step is about expenses. The two
 * arrive as separate unsigned fields on `ParsedBankTransaction` precisely so
 * nothing downstream has to guess a sign convention.
 *
 * Takes `Reconciled<ParsedBankStatement>` so unreconciled figures cannot reach
 * this stage — a compile error, not a convention.
 *
 * Groups come back ordered by total spend, largest first: that is where a wrong
 * category costs the most, so it is what belongs at the top of a question list.
 */
export function groupMoneyOut(
  statements: readonly Reconciled<ParsedBankStatement>[],
  /**
   * Optional: which file of the batch each statement came from, as an INDEX into that
   * batch's file list, so a line can point back at its source document. Called once
   * per statement, not per transaction.
   *
   * A RESOLVER RATHER THAN A FIELD ON THE STATEMENT. `ParsedBankStatement` carries
   * transcribed content and no file identity, and it is what gets stored — so the
   * caller that happens to know the ordering passes it in, and callers that do not are
   * unaffected. Two callers know, and both learn it the same way: `loadBatchReview`
   * and `loadCaseProposals`, because `summariseParsedFiles` returns statuses
   * index-aligned with the batch's own file list.
   */
  resolveSourceIndex?: (
    statement: Reconciled<ParsedBankStatement>,
  ) => number | null,
): readonly MerchantGroup[] {
  const byKey = new Map<string, { example: string; lines: CandidateLine[] }>();

  for (const statement of statements) {
    // Resolved once per statement: every line in it shares a source, and calling the
    // resolver per transaction would be the same lookup a few hundred times.
    const sourceFileIndex = resolveSourceIndex?.(statement) ?? null;

    for (const transaction of statement.transactions) {
      if (transaction.moneyOutPence === null) continue;

      const key = normaliseNarrative(transaction.description);
      const existing = byKey.get(key);
      const line: CandidateLine = {
        date: transaction.date,
        description: transaction.description,
        moneyOutPence: transaction.moneyOutPence,
        sourceFileIndex,
      };

      if (existing) existing.lines.push(line);
      else byKey.set(key, { example: transaction.description, lines: [line] });
    }
  }

  const groups: MerchantGroup[] = [];
  for (const [merchantKey, { example, lines }] of byKey) {
    groups.push({
      merchantKey,
      exampleDescription: example,
      lines,
      totalPence: sumPence(lines.map((line) => line.moneyOutPence)),
    });
  }

  // Largest spend first. Tie-break on the key so the order is fully determined
  // rather than depending on Map insertion order for equal totals.
  return groups.sort(
    (a, b) =>
      b.totalPence - a.totalPence || a.merchantKey.localeCompare(b.merchantKey),
  );
}
