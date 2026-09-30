/**
 * Domain types for expense categorisation, and the brand that keeps a proposal
 * from being mistaken for a claim.
 *
 * Pure types plus one brand helper. No runtime behaviour beyond the brand.
 */

import type { ExpenseCategoryId } from "@/config/expense-categories";
import type { Pence } from "@/lib/statement-parse/money";

/**
 * How sure the classifier is.
 *
 * Note what this does NOT do: it never decides whether something is claimed.
 * Aaron's position is that anything the AI pulled off a bank statement gets
 * confirmed by the customer regardless — on clothing, generalising to the whole
 * flow, "if ai pulls it from bank statements we should be getting them to
 * confirm anyway." So confidence only chooses how the question is asked: high
 * confidence can be batched into one bulk sweep, lower confidence gets asked
 * individually.
 */
export type ConfidenceBand = "high" | "medium" | "low";

/**
 * One money-out line, carried through to the proposal.
 *
 * Kept rather than reduced to a total because the backup pack has to show a
 * subbie (or HMRC) the individual transactions behind a figure, not just the
 * sum. `moneyOutPence` is unsigned, matching `ParsedBankTransaction`.
 */
export interface CandidateLine {
  /** ISO date as printed on the statement. */
  date: string;
  /** Narrative exactly as printed. */
  description: string;
  /**
   * Money out, unsigned, exact pence. A bank money-out line OR a card
   * PURCHASE — never a card payment or credit, which settles the card's own
   * liability rather than spending anything (see `candidateLinesFromCard`).
   * That is the field a future reader would most plausibly mistake for
   * "money out": it is, after all, cash leaving the card account.
   */
  moneyOutPence: Pence;
  /**
   * Which file of the batch this line was transcribed from, as an INDEX into that
   * batch's own file list, when the caller supplied a resolver. Lets a reviewer — or
   * the subbie — open the source document behind a figure.
   *
   * AN INDEX RATHER THAN A STORAGE PATH, and that is what makes one field serve both
   * audiences. `POST /api/dashboard/documents/file-url` deliberately REFUSES a path
   * from the body, because a customer may read only their own file: it takes a group
   * and an index and resolves the path server-side from rows already proven to belong
   * to that session. A path here would therefore have been admin-only by construction,
   * and the customer link would have had to either weaken that route or borrow the
   * admin one — which authorises by staff role.
   *
   * OPTIONAL, and NOT part of what reaches the model. `buildCategoriseGroupsBlock`
   * sends only the merchant key, one example narrative and a line COUNT, so adding a
   * field here changes no prompt — keep it that way.
   *
   * It is also deliberately NOT stored. `parsed_statements.parsed` holds transcribed
   * content only; persisting a position into a file list that lives in another table
   * would be a second copy of that list's order, free to drift from the first.
   */
  sourceFileIndex?: number | null;
  /** Batch owning sourceFileIndex; absent on legacy or hand-built lines. */
  sourceBatchId?: string | null;
}

/**
 * All the money-out lines sharing one normalised merchant key.
 *
 * The grouping unit, and therefore the classification unit. Grouping earns its
 * place three times over: it cuts model cost on a year of data, it guarantees
 * identical narratives get identical categories (inconsistency here produces
 * *contradictory questions*, which reads as broken software), and it matches
 * Aaron's apportionment model — "Shell is 80% business" is naturally a
 * per-merchant answer, not a per-transaction one.
 */
export interface MerchantGroup {
  /** Normalised key produced by `normalizeNarrative`. */
  merchantKey: string;
  /** The first raw narrative seen, so the customer sees something recognisable. */
  exampleDescription: string;
  lines: readonly CandidateLine[];
  /** Exact sum of the group's money-out lines. */
  totalPence: Pence;
}

/**
 * What we concluded about a group. Three outcomes, and only one of them is a
 * category.
 *
 * `unplaceable` is the load-bearing one, and it exists for the same reason
 * `UnreadableNote` does in lib/statement-parse: a classifier told to categorise
 * everything faces two contradictory instructions — be complete, and do not
 * guess — and completeness wins. Giving it a legitimate way to decline is what
 * makes "ask, don't guess" followable rather than aspirational. Aaron confirmed
 * that default explicitly: when the AI cannot tell, do not claim it, ask the
 * customer. "Agreed."
 *
 * THERE IS NO CAPITAL OUTCOME, and its absence is a decision rather than a gap.
 * Aaron chose the CASH BASIS for everyone on 7 Aug 2026: "payments for tools,
 * plant and equipment are simply claimed as ordinary expenses in the year they're
 * paid, so they go into the box 20 total like any other cost — the £3,000 digger
 * is treated the same as the £30 drill, and you don't need a pound threshold to
 * separate capital from revenue at all." So capital spend is not a separate kind
 * of conclusion here; `tools_and_equipment` already classifies it and box 20
 * already receives it, exactly like every other running cost.
 *
 * That also removes the reason the classifier's amount-blindness used to matter.
 * `renderGroupsForPrompt` still sends only the merchant key, one example narrative
 * and a count — never an amount — and under the cash basis no outcome turns on the
 * amount, so there is nothing it needs an amount to decide.
 *
 * The ONE survivor of capital treatment is a car claimed on actual costs, whose
 * allowances go in SA103S box 25. That is not a categorise-step concern: it is
 * owned by the Tax-correctness task "Build capital allowances for the
 * car-on-actuals case only". Until that lands, box 25 must stay empty — the
 * `box 28 = box 21` shortcut in config/hmrc-boxes.ts holds only while it is.
 */
export type ProposalOutcome =
  | {
      kind: "proposed";
      category: ExpenseCategoryId;
      confidence: ConfidenceBand;
      /** One short sentence, safe to show a customer. */
      reason: string;
    }
  | { kind: "unplaceable"; reason: string }
  /**
   * Spend the classifier recognised as PRIVATE OR HOUSEHOLD, not a trade cost.
   *
   * Exists because the classifier previously had nowhere to put a merchant it
   * knew was personal: `unknown` means "I cannot tell what this sells", and
   * every other option is a kind of business cost — so Netflix and a gym came
   * back as `other`, an allowable category, with reasons that argued the
   * opposite ("Gym membership, not a trade supply.").
   *
   * NOT A RULING THAT THE SPEND IS DISALLOWED. This is a proposal to EXCLUDE,
   * and the customer confirms it exactly as they confirm a proposal to include
   * — the `personal_spend` question defaults to leaving it out, with a route
   * back in. Contrast `never_allowable`, which is Aaron's signed-off deny list
   * and is stated to the customer rather than asked.
   *
   * `confidence` is carried for AUDIT, not for the claim: it is how the first
   * real batch gets reviewed for how often the classifier reaches for this. In
   * practice only `high` and `medium` ever reach here — `categorizeGroups`
   * degrades a `low` call to `unplaceable` so the weakest judgements are asked
   * about properly rather than skimmed past.
   */
  | {
      kind: "personal";
      confidence: ConfidenceBand;
      reason: string;
      /** Optional for proposals stored before this structured explanation existed. */
      personalReason?: "food_shopping" | "ordinary_clothing" | "other";
    }
  | {
      kind: "never_allowable";
      /** The deny-list entry that matched. */
      matched: string;
    };

/** The data half of a proposal, before branding. */
export interface ProposalData {
  group: MerchantGroup;
  outcome: ProposalOutcome;
}

declare const proposalBrand: unique symbol;

/**
 * A categorisation PROPOSAL — never a claim.
 *
 * Same instinct as `Reconciled<T>` in lib/statement-parse/types.ts: make the
 * unsafe path unrepresentable rather than merely discouraged. Only `asProposal`
 * below produces one, and nothing in this library produces a `Confirmed`, so a
 * downstream signature that demands `Confirmed` cannot be handed raw
 * categoriser output. The categoriser proposes; the customer decides.
 */
export type Proposal = ProposalData & { readonly [proposalBrand]: true };

declare const confirmedBrand: unique symbol;

/**
 * A proposal the CUSTOMER has confirmed.
 *
 * Declared here so the contract is visible from the producing side, but
 * deliberately UNCONSTRUCTIBLE here — there is no function in this library that
 * returns one. The live-questions step owns the constructor, and the recompute
 * step should accept only this type. That is what makes "no AI-proposed
 * category reaches a return unconfirmed" a compile error rather than a rule
 * someone has to remember.
 */
export type Confirmed = Proposal & { readonly [confirmedBrand]: true };

/**
 * Brand a proposal. The only way to produce a `Proposal`.
 *
 * A cast, exactly as the `reconcile*` functions in lib/statement-parse do —
 * the value is unchanged at runtime and the brand is a compile-time token.
 */
export function asProposal(data: ProposalData): Proposal {
  return data as Proposal;
}
