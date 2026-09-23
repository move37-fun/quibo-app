/**
 * What an answer was ABOUT, so a later upload cannot widen it.
 *
 * See supabase/migrations/20260908130000_live_question_answers_scope.sql for the
 * defect this closes.
 */
import { createHash } from "node:crypto";
import type {
  CandidateLine,
  MerchantGroup,
} from "@/lib/expense-categorize/types";

/**
 * A stable digest of a transaction-id set.
 *
 * SORTED before hashing. The set is what matters, not the order the
 * categoriser happened to return; an order-sensitive digest would re-ask every
 * question whenever grouping reshuffled an unchanged group — and look exactly
 * like the feature working.
 *
 * Hashed via `JSON.stringify` of the sorted array rather than a plain
 * `.join(separator)`. A hand-picked separator has to survive two hazards at
 * once: it must be a character that cannot occur inside an id (fragile —
 * `lineKeys` ids are built from free-text narratives), AND a bare join cannot
 * tell `[]` from `[""]` apart — both join to `""` regardless of which
 * separator is chosen, silently merging "no transactions" with "one
 * transaction with an empty id". `JSON.stringify`'s brackets, quoting and
 * escaping give every distinct array a distinct string — `"[]"` vs `'[""]'`
 * — with no separator to pick and nothing that can collide.
 */
export function scopeDigest(transactionIds: readonly string[]): string {
  const sorted = [...transactionIds].sort();
  return createHash("sha256").update(JSON.stringify(sorted)).digest("hex");
}

/**
 * One stable key per line, derived from the three fields a re-parse of the
 * same statement reproduces exactly: `date`, `description` and
 * `moneyOutPence`. `sourceFileIndex` is deliberately excluded — its own
 * docblock (lib/expense-categorize/types.ts) says it is neither stable nor
 * stored, so keying on it would make the same statement re-parsed into a
 * different file order produce a different scope for no real reason.
 *
 * This is the one place a `CandidateLine`'s identity is defined; a later
 * caller derives a group's scope as `scopeDigest(lineKeys(group.lines))`
 * rather than inventing its own notion of "what makes a line the same line".
 *
 * Built with `JSON.stringify` of the three-field tuple for the same reason as
 * `scopeDigest`: a printable join separator could in principle appear inside
 * a free-text narrative and shift a field boundary — e.g. description "AB" +
 * moneyOut 100 vs. description "AB 100" + moneyOut 0 joined with a plain
 * space would both read "AB 100". `JSON.stringify`'s quoting keeps the
 * boundary unambiguous regardless of what the narrative contains.
 */
export function lineKeys(lines: readonly CandidateLine[]): readonly string[] {
  return lines.map((line) =>
    JSON.stringify([line.date, line.description, line.moneyOutPence]),
  );
}

/** Diagnostic only — never used for a decision. */
export function scopeLineCount(group: MerchantGroup): number {
  return group.lines.length;
}

/**
 * Whether a stored answer still covers this group.
 *
 * NULL scope means UNKNOWN, and unknown re-asks. That is the safe direction: the
 * cost is friction, whereas assuming an unknown scope still applies is exactly
 * the silent widening this module exists to prevent.
 */
export function scopeStillCovers(
  storedDigest: string | null,
  transactionIds: readonly string[],
): boolean {
  if (storedDigest === null) return false;
  return storedDigest === scopeDigest(transactionIds);
}

/**
 * One stable key per line, for a DISPOSITION rather than a scope digest.
 *
 * WHY THIS IS NOT `lineKeys`, AND WHY `lineKeys` MUST NOT SIMPLY GROW AN
 * ORDINAL. The two answer different questions and only one of them can tolerate
 * a collision. `lineKeys` feeds `scopeDigest`, which SORTS and hashes the whole
 * array, so two identical payments collapsing to one key changes nothing about
 * the digest. A disposition is keyed per row: the same collision would give two
 * genuinely separate payments one shared decision, and the customer could never
 * categorise them differently — the exact defect this whole change exists to fix.
 *
 * `lineKeys` ALSO HAS STORED CONSUMERS. Its output is already hashed into
 * `live_question_answers.scope_digest` rows in production. Changing it would not
 * fail a test; it would silently invalidate every stored scope and re-ask every
 * answered question, which reads as the staleness feature working.
 *
 * `sourceFileIndex` IS DELIBERATELY EXCLUDED, exactly as in `lineKeys`. Its own
 * docblock (lib/expense-categorize/types.ts) says it is neither stable nor stored,
 * so keying on it would make the same statement re-parsed in a different file
 * order produce different identities and orphan every disposition on it.
 *
 * The ordinal is the 0-based position among OTHERWISE IDENTICAL lines, counted
 * within the array passed in — which is always one group's lines. Group rather
 * than batch, because a group is what resolution reads and what a re-parse
 * reproduces; a batch-wide ordinal would shift every key in a group whenever an
 * unrelated earlier group gained a duplicate.
 */
export function dispositionKeys(
  lines: readonly CandidateLine[],
): readonly string[] {
  const seen = new Map<string, number>();
  return lines.map((line) => {
    const base = JSON.stringify([
      line.date,
      line.description,
      line.moneyOutPence,
    ]);
    const ordinal = seen.get(base) ?? 0;
    seen.set(base, ordinal + 1);
    // `JSON.stringify` of the four-field tuple for the same reason `lineKeys`
    // uses it: a printable separator could appear inside a free-text narrative
    // and shift a field boundary. Quoting keeps the boundary unambiguous.
    return JSON.stringify([
      line.date,
      line.description,
      line.moneyOutPence,
      ordinal,
    ]);
  });
}
