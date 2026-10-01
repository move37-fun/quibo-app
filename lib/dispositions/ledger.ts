/**
 * One flat list of every payment in a case, across every merchant group.
 *
 * FLAT IS THE POINT. Grouping is what makes the AI affordable and what makes a
 * question askable once for seven payments; it is not a useful shape for
 * finding one payment among four hundred. Filtering and searching are only
 * possible over the flat list, so this is where the two views part company.
 *
 * Newest payment first, because a subbie looking for something they remember
 * buying is looking for a recent thing.
 */
import type { ExpenseCategoryId } from "@/config/expense-categories";
import type {
  CandidateLine,
  MerchantGroup,
  Proposal,
} from "@/lib/expense-categorize/types";
import { dispositionKeys } from "@/lib/expense-form/scope";
import type { Pence } from "@/lib/statement-parse/money";
import {
  categoryAfterMerchantCorrection,
  type LineSource,
  type NotEditableReason,
  notEditableReasonFor,
  type ResolvedLine,
  reconciledWorkUsePercent,
  resolveGroupLines,
} from "./resolve";
import type { Disposition } from "./store";

/** One payment, flattened out of its merchant group, for the ledger screen. */
export interface LedgerRow {
  lineKey: string;
  merchantKey: string;
  date: string;
  description: string;
  amountPence: Pence;
  category: ExpenseCategoryId | null;
  workUsePercent: number;
  source: LineSource;
  sourceFileIndex: number | null;
  sourceBatchId?: string | null;
  /**
   * What the merchant GROUP's own current answer implies for work-use share —
   * `expected ?? 100`, the same figure `reconciledWorkUsePercent` uses to seed
   * an undecided row. Present on every row `buildLedger` produces; optional
   * only so a hand-built fixture elsewhere in the test suite keeps compiling.
   *
   * ⛔ THE ONE RELIABLE WAY TO RECOVER "WHAT THE GROUP SAYS" ONCE A ROW IS
   * `"line"`-sourced. `workUsePercent` above is `reconciledWorkUsePercent`'s
   * OUTPUT, which is deliberately untouched for a `"line"` row in both
   * directions (see that function's own doc) — so once a payment has been
   * individually excluded (`category: null, workUsePercent: 0`), the row's own
   * `workUsePercent` no longer says anything about the group's real share.
   * `PaymentInclusion`'s re-tick control reads THIS field, never
   * `row.workUsePercent`, to restore a re-included payment to the group's
   * actual current answer rather than to whatever fixed figure it last held.
   */
  groupWorkUsePercent?: number;
  /**
   * Why correcting THIS payment on its own would change nothing, or `null` when
   * it would.
   *
   * ⛔ NON-NULL MEANS THE LEDGER DECLINES TO OFFER THE CONTROL, and says which
   * of the two reasons applies. Derived by `notEditableReasonFor` from
   * `applyAnswers`' own `lineEditableMerchantKeys`, so it reflects whether that
   * function will ACTUALLY reach its disposition path for this group rather
   * than merely which outcome kind the proposal carries.
   * `POST /api/dashboard/dispositions` refuses the same lines from the same
   * call, so this is not merely a presentational hint.
   */
  notEditableReason: NotEditableReason | null;
}

/** Every field is ANDed by `filterLedger` below: two chips narrow, never widen. */
export type LedgerFilter = {
  needsYou?: boolean;
  notClaimed?: boolean;
  category?: ExpenseCategoryId;
  merchantKey?: string;
  /** Any of these merchants. Used by aggregate confirmation totals. */
  merchantKeys?: readonly string[];
  /** Exact payments behind a derived aggregate such as "Not claimed". */
  lineKeys?: readonly string[];
  month?: string;
  search?: string;
};

/**
 * `resolveGroupLines`' shape for a group with NO proposal.
 *
 * A group with no proposal has never been classified: there is nothing to
 * fall back to, so every line resolves to an unanswered "suggested" null
 * rather than being dropped from the ledger, which would hide real spend from
 * the one screen whose job is showing everything.
 */
function unclassifiedLines(
  group: MerchantGroup,
  dispositions: ReadonlyMap<string, Disposition>,
): readonly ResolvedLine[] {
  const keys = dispositionKeys(group.lines);
  return group.lines.map((line: CandidateLine, i) => {
    const lineKey = keys[i];
    const stored = dispositions.get(lineKey);
    if (!stored) {
      return {
        lineKey,
        line,
        category: null,
        workUsePercent: 100,
        source: "suggested" as const,
        decided: false,
      };
    }
    return {
      lineKey,
      line,
      category: stored.category,
      workUsePercent: stored.workUsePercent,
      source: stored.decidedBy,
      decided: true,
    };
  });
}

/**
 * What `applyAnswers` knows about per-line editing for a case: which groups
 * would actually READ a per-line decision, and the work share each of those
 * groups' own answers implies.
 *
 * ⚠️ THEY TRAVEL TOGETHER BECAUSE THEY MEAN NOTHING APART. A group the ledger
 * may offer a control for is exactly a group whose seed value has to be right.
 */
export interface LedgerEditability {
  /** `applyAnswers(...).lineEditableMerchantKeys`. */
  lineEditableMerchantKeys: ReadonlySet<string>;
  /** `applyAnswers(...).groupWorkShareByMerchantKey`. */
  groupWorkShareByMerchantKey: ReadonlyMap<string, number>;
  /** Same corrected category that `applyAnswers` uses for selected lines. */
  correctedCategoryByMerchantKey?: ReadonlyMap<string, ExpenseCategoryId>;
}

/**
 * The honest answer for a caller that cannot say: no group is line-editable, so
 * no control is offered and no seed is ever read.
 */
export const NO_LINE_EDITING: LedgerEditability = {
  lineEditableMerchantKeys: new Set(),
  groupWorkShareByMerchantKey: new Map(),
  correctedCategoryByMerchantKey: new Map(),
};

export function buildLedger(
  groups: readonly MerchantGroup[],
  proposalsByMerchantKey: ReadonlyMap<string, Proposal>,
  dispositions: ReadonlyMap<string, Disposition>,
  /**
   * The two facts `applyAnswers` produces about per-line editing, taken as ONE
   * value.
   *
   * ⛔ ONE PARAMETER, NOT TWO, AND THAT IS THE WHOLE PROTECTION. The producer
   * side already makes them inseparable — `noteLineEditable` records the
   * line-editable key and the group's share in a single call. The consumer side
   * did not: while the share was a separate, defaulted argument, a caller could
   * pass a real `lineEditableMerchantKeys`, omit the share map, compile clean,
   * and silently reproduce the whole defect — the ledger showing an undecided
   * line at 100% work while the claim gave it the group's share, so a Save that
   * changed nothing minted a cap-exempt `"line"` row at 100. Bundled, omitting
   * one is a TYPE ERROR rather than a quiet 100.
   *
   * Defaulted to `NO_LINE_EDITING`, which declines every control: a caller that
   * cannot say is a caller that must not offer one, and with no control offered
   * the seed is unreachable.
   */
  editability: LedgerEditability = NO_LINE_EDITING,
): readonly LedgerRow[] {
  const {
    lineEditableMerchantKeys,
    groupWorkShareByMerchantKey,
    correctedCategoryByMerchantKey,
  } = editability;
  const rows: LedgerRow[] = [];
  for (const group of groups) {
    const proposal = proposalsByMerchantKey.get(group.merchantKey);
    // What this group's own answers imply, or null when none of them would have
    // reduced its claim. Fed to `reconciledWorkUsePercent` below — the SAME
    // function `reconcileGroupLines` uses to build the claim, so what the ledger
    // shows is what the return will carry.
    const expected = groupWorkShareByMerchantKey.get(group.merchantKey) ?? null;
    // Why a payment here cannot be corrected on its own, or null when it can —
    // the SAME call `POST /api/dashboard/dispositions` makes to decide what to
    // 409, so the screen and the route cannot disagree.
    const notEditableReason = notEditableReasonFor(
      proposal?.outcome ?? null,
      lineEditableMerchantKeys,
      group.merchantKey,
    );
    // A group with no proposal has never been classified. Skipping it would
    // hide real spend from the one screen that claims to show everything, so
    // it is rendered with a null category and no decision instead.
    const resolved = proposal
      ? resolveGroupLines(group, proposal, dispositions)
      : unclassifiedLines(group, dispositions);
    for (const r of resolved) {
      rows.push({
        lineKey: r.lineKey,
        merchantKey: group.merchantKey,
        date: r.line.date,
        description: r.line.description,
        amountPence: r.line.moneyOutPence,
        category: categoryAfterMerchantCorrection(
          r.category,
          proposal?.outcome.kind === "proposed"
            ? proposal.outcome.category
            : null,
          correctedCategoryByMerchantKey?.get(group.merchantKey),
        ),
        // ⛔ THE RECONCILED SHARE, NOT THE RAW ONE. `r.workUsePercent` is what
        // the row literally stores (or an invented 100 when it stores nothing),
        // and showing that is what let a no-change Save over-claim. `source`
        // below stays the HONEST authority — a reconciled share does not make a
        // suggestion into a decision.
        workUsePercent: reconciledWorkUsePercent(
          r.source,
          r.workUsePercent,
          expected,
        ),
        // The group's own current answer, independent of what THIS row
        // stores — see the field's own doc for why `workUsePercent` above
        // cannot serve the same purpose once a row is `"line"`-sourced.
        groupWorkUsePercent: expected ?? 100,
        source: r.source,
        // ⚠️ `?? null`, never left undefined: the row type promises a null and
        // a `StatementLink` tests `=== null` rather than falsiness, because 0
        // is the FIRST file of a batch and therefore the commonest value.
        sourceFileIndex: r.line.sourceFileIndex ?? null,
        sourceBatchId: r.line.sourceBatchId ?? null,
        notEditableReason,
      });
    }
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date));
}

/**
 * Narrow the ledger. Every field is ANDed: two chips narrow, never widen.
 *
 * ⛔ `search` IS A LITERAL SUBSTRING, NEVER A PATTERN. It runs client-side
 * today, so the worst outcome is a wrong list, and the test pins it anyway so
 * that nobody moving this server-side later reintroduces the defect that let an
 * unauthenticated `*@*.*` match the newest lead in the table (fixed in
 * `99d5ee0`). If it ever does move, it needs `escapeForIlike` from
 * lib/live-questions/adopt.ts, which drops `*` rather than escaping it because
 * PostgREST rewrites `*` to `%` before Postgres sees the pattern.
 */
export function filterLedger(
  rows: readonly LedgerRow[],
  filter: LedgerFilter,
): readonly LedgerRow[] {
  const needle = filter.search?.toLowerCase();
  return rows.filter((r) => {
    if (filter.needsYou && r.source !== "suggested") return false;
    // `LedgerRow` deliberately carries no `decided` field, so "decided" is
    // inferred here as "not the AI's own fall-back reading".
    if (filter.notClaimed && !(r.category === null && r.source !== "suggested"))
      return false;
    if (filter.category && r.category !== filter.category) return false;
    if (filter.merchantKey && r.merchantKey !== filter.merchantKey)
      return false;
    if (filter.merchantKeys && !filter.merchantKeys.includes(r.merchantKey))
      return false;
    if (filter.lineKeys && !filter.lineKeys.includes(r.lineKey)) return false;
    // The STATEMENT date, which is what `date` holds. A decided-at filter would
    // answer a different question and is deliberately not offered.
    if (filter.month && !r.date.startsWith(filter.month)) return false;
    if (needle && !r.description.toLowerCase().includes(needle)) return false;
    return true;
  });
}
