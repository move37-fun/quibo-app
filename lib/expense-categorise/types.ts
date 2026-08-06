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
  /** Money out, unsigned, exact pence. */
  moneyOutPence: Pence;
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
  /** Normalised key produced by `normaliseNarrative`. */
  merchantKey: string;
  /** The first raw narrative seen, so the customer sees something recognisable. */
  exampleDescription: string;
  lines: readonly CandidateLine[];
  /** Exact sum of the group's money-out lines. */
  totalPence: Pence;
}

/**
 * What we concluded about a group. Four outcomes, and only one of them is a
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
 * `capital_item` exists because of Aaron's 5 Aug 2026 caveat — "for assets we
 * need to remember to claim capital allowances". Capital spend is therefore kept
 * OFF the never-allowable list in config/expense-categories.ts: denying it would
 * silently discard a legitimate AIA/WDA claim, which is the mirror image of
 * over-claiming and just as invisible on the page.
 *
 * DELIBERATELY UNCONSTRUCTIBLE IN THIS LIBRARY, exactly like `Confirmed` below.
 * Nothing here returns one, and that is not an omission: the classifier is
 * amount-blind by design (`renderGroupsForPrompt` sends the merchant key, one
 * example narrative and a count — never an amount), while capital-versus-revenue
 * turns largely on amount. A £30 drill is revenue; a £3,000 mini-digger is not.
 * Any threshold dividing them would be a new regulated figure Aaron has not
 * given, so inventing one here is precisely what the sign-off gates exist to
 * stop. The AIA/WDA engine work owns the constructor — see the Things task
 * "Build Aaron's AIA/WDA asset-treatment rule into the engine", which carries its
 * own traps (no AIA on cars; the £12,570 floor cap).
 *
 * Declaring it here still earns its place: every consumer that switches on `kind`
 * is a compile error until it decides what a capital item means, which is how
 * this repo already forces `Reconciled<T>` and `Proposal`/`Confirmed` decisions.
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
  | {
      kind: "never_allowable";
      /** The deny-list entry that matched. */
      matched: string;
    }
  | {
      kind: "capital_item";
      /** One short sentence, safe to show a customer. */
      reason: string;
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
