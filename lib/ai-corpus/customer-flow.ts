/** Execute the same pure answer and recompute path used by both question doors. */

import type { ExpenseCategoryId } from "@/config/expense-categories";
import type { TaxRegion } from "@/config/tax-rates";
import { reusableProposalIds } from "@/lib/bank-statements/proposal-reuse";
import { summarizeProposals } from "@/lib/bank-statements/proposal-status";
import type { ProposalRecord } from "@/lib/bank-statements/proposal-store";
import type { Disposition } from "@/lib/dispositions/store";
import {
  candidateLinesFromBank,
  candidateLinesFromCard,
} from "@/lib/expense-categorize/candidate-lines";
import { groupCandidates } from "@/lib/expense-categorize/merchant";
import type {
  CandidateLine,
  MerchantGroup,
  Proposal,
} from "@/lib/expense-categorize/types";
import {
  isDefaultSelectedPayment,
  isVanFinancePayment,
} from "@/lib/expense-form/payment-selection";
import { applyAnswers } from "@/lib/live-questions/apply";
import type { MethodLock, Vehicle } from "@/lib/live-questions/method-lock";
import type { Answer } from "@/lib/live-questions/types";
import { recomputeInputFromAnswers } from "@/lib/recompute/from-answers";
import { recompute } from "@/lib/recompute/recompute";
import { reconcileBankStatement } from "@/lib/statement-parse/bank-statement";
import { reconcileCardStatement } from "@/lib/statement-parse/card-statement";
import type {
  ParsedBankStatement,
  ParsedCardStatement,
} from "@/lib/statement-parse/types";
import { compareCorpusActual } from "./compare";
import type { CorpusResult, CorpusScenario } from "./types";

export interface CorpusRunEvidence {
  files: {
    document: { batchId: string; documentType: "bank" | "credit_card" | "cis" };
    outcome: string;
    parsed: unknown;
  }[];
  proposals: {
    id?: string;
    batchId: string;
    merchantKey: string;
    outcome: string;
    category: string | null;
    confidence: string | null;
    reason: string | null;
    matched: string | null;
    personalReason?: string | null;
  }[];
}

export interface CorpusDecision {
  merchantKey: string;
  category: ExpenseCategoryId | null;
}

/** Customer choices are keyed by merchant, then adapted to the question the AI outcome actually produced. */
export function answersForDecisions(
  proposals: readonly Proposal[],
  decisions: readonly CorpusDecision[],
): Answer[] {
  const byKey = new Map(
    decisions.map((decision) => [decision.merchantKey, decision]),
  );
  if (byKey.size !== decisions.length)
    throw new Error("Duplicate scripted merchant decision");
  const answers: Answer[] = [];
  for (const proposal of proposals) {
    const decision = byKey.get(proposal.group.merchantKey);
    if (!decision) continue;
    const outcome = proposal.outcome;
    if (outcome.kind === "never_allowable")
      throw new Error(
        `Cannot override a deny-list rule in scripted answers: ${decision.merchantKey}`,
      );
    if (outcome.kind === "proposed") {
      const kind =
        outcome.confidence === "high" ? "confirm_batch" : "confirm_group";
      answers.push({
        questionId: `${kind}:${decision.merchantKey}`,
        kind,
        accepted: decision.category !== null,
        category: decision.category,
      });
    } else if (outcome.kind === "unplaceable") {
      answers.push({
        questionId: `place_unknown:${decision.merchantKey}`,
        kind: "place_unknown",
        category: decision.category,
      });
    } else {
      answers.push({
        questionId: `personal_spend:${decision.merchantKey}`,
        kind: "personal_spend",
        category: decision.category,
      });
    }
    byKey.delete(decision.merchantKey);
  }
  if (byKey.size)
    throw new Error(
      `Scripted merchant absent from parsed statements: ${[...byKey.keys()].join(", ")}`,
    );
  return answers;
}

export function proposalRowsFromRunEvidence(
  evidence: CorpusRunEvidence,
  batchId: string,
): ProposalRecord[] {
  return evidence.proposals
    .filter((row) => row.batchId === batchId)
    .map((row, index) => ({
      id: row.id,
      batchId,
      leadId: null,
      taxYear: "",
      merchantKey: row.merchantKey,
      outcome: row.outcome as ProposalRecord["outcome"],
      category: row.category as ProposalRecord["category"],
      confidence: row.confidence as ProposalRecord["confidence"],
      reason: row.reason,
      personalReason: row.personalReason as ProposalRecord["personalReason"],
      matched: row.matched,
      model: "test-run",
      usage: null,
      proposedAt: new Date(index).toISOString(),
      proposedBy: null,
    }));
}

/** Rebuild branded proposals from the test run's reconciled statements and saved decisions. */
export function proposalsFromRunEvidence(evidence: CorpusRunEvidence): {
  proposals: Proposal[];
  groups: MerchantGroup[];
  missingMerchantKeys: string[];
} {
  const linesByBatch = new Map<string, CandidateLine[]>();
  for (const [index, file] of evidence.files.entries()) {
    if (file.document.documentType === "cis") continue;
    if (file.outcome !== "reconciled" || !file.parsed)
      throw new Error("Customer flow needs reconciled bank and card evidence");
    let lines: readonly CandidateLine[];
    if (file.document.documentType === "bank") {
      const reconciled = reconcileBankStatement(
        file.parsed as ParsedBankStatement,
      );
      if (reconciled.status !== "reconciled")
        throw new Error("Customer flow source failed bank reconciliation");
      lines = candidateLinesFromBank(reconciled.statement, index);
    } else {
      const reconciled = reconcileCardStatement(
        file.parsed as ParsedCardStatement,
      );
      if (reconciled.status !== "reconciled")
        throw new Error("Customer flow source failed card reconciliation");
      lines = candidateLinesFromCard(reconciled.statement, index);
    }
    linesByBatch.set(file.document.batchId, [
      ...(linesByBatch.get(file.document.batchId) ?? []),
      ...lines,
    ]);
  }
  const proposals: Proposal[] = [];
  const groups: MerchantGroup[] = [];
  const missingMerchantKeys: string[] = [];
  for (const [batchId, lines] of linesByBatch) {
    const rows = proposalRowsFromRunEvidence(evidence, batchId);
    const batchGroups = groupCandidates(lines);
    groups.push(...batchGroups);
    const summary = summarizeProposals(batchGroups, rows);
    proposals.push(...summary.proposals);
    missingMerchantKeys.push(...summary.missingMerchantKeys);
  }
  return { proposals, groups, missingMerchantKeys };
}

function resultFor(scenario: CorpusScenario, actual: unknown): CorpusResult {
  const compared = compareCorpusActual(scenario, actual);
  return {
    scenarioId: scenario.id,
    status: compared.status,
    executor: scenario.executor,
    caseIds: [],
    runIds: [],
    actual,
    diffs: compared.diffs,
    sourceHashes: Object.fromEntries(
      scenario.inputs.map((input) => [input.path, input.sha256]),
    ),
    modelCalls: 0,
    artifacts: [],
  };
}

export function runCustomerAssertions(input: {
  scenario: CorpusScenario;
  proposals: readonly Proposal[];
  answers: readonly Answer[];
  taxYear: string;
  region: TaxRegion;
  locks?: readonly MethodLock[];
  knownVehicles?: readonly Vehicle[];
  dispositions?: ReadonlyMap<string, Disposition>;
  sourceActual?: Record<string, unknown>;
}): CorpusResult {
  const financeAnswer = input.answers.find(
    (answer) => answer.kind === "van_details" && answer.onFinance,
  );
  const financeProvider =
    financeAnswer?.kind === "van_details"
      ? financeAnswer.financeProvider
      : null;
  const financeBadgeMerchantKeys = financeAnswer
    ? input.proposals
        .filter((proposal) =>
          isVanFinancePayment(
            proposal.group.exampleDescription,
            financeProvider,
          ),
        )
        .map((proposal) => proposal.group.merchantKey)
        .sort()
    : [];
  const initiallySelectedMotorMerchantKeys = input.proposals
    .filter(
      (proposal) =>
        proposal.outcome.kind === "proposed" &&
        proposal.outcome.category === "motor_and_fuel" &&
        isDefaultSelectedPayment(
          "motor_and_fuel",
          proposal.group.exampleDescription,
          financeProvider,
        ),
    )
    .map((proposal) => proposal.group.merchantKey)
    .sort();
  const applied = applyAnswers(
    input.proposals,
    input.answers,
    input.locks,
    input.knownVehicles,
    input.dispositions,
  );
  const recomputeInput = recomputeInputFromAnswers({
    applied,
    answers: input.answers,
    taxYear: input.taxYear,
    region: input.region,
  });
  const computed = recomputeInput.ok ? recompute(recomputeInput.input) : null;
  const recomputeActual = !recomputeInput.ok
    ? { status: "missing_turnover" }
    : !computed?.ok
      ? { status: computed?.refusal ?? "unavailable" }
      : {
          status: computed.result.status,
          box9: computed.result.boxes.box9,
          box20: computed.result.boxes.box20,
          box25: computed.result.boxes.box25,
          overpaidPence: computed.result.overpaidPence,
          outstandingCount: computed.result.outstandingCount,
        };
  return resultFor(input.scenario, {
    ...input.sourceActual,
    customer: {
      financeBadgeMerchantKeys,
      initiallySelectedMotorMerchantKeys,
      confirmedCount: applied.confirmed.length,
      confirmedPence: applied.confirmed.reduce(
        (sum, claim) => sum + claim.claimablePence,
        0,
      ),
      confirmedMerchantKeys: applied.confirmed
        .map((claim) => claim.proposal.group.merchantKey)
        .sort(),
      excludedMerchantKeys: applied.excluded
        .map((item) => item.group.merchantKey)
        .sort(),
      outstandingKinds: applied.outstanding
        .map((question) => question.kind)
        .sort(),
      recompute: recomputeActual,
    },
  });
}

/** Replay source changes using the exact proposal-reuse predicate used on removal. */
export function runReplacementSequence(input: {
  scenario: CorpusScenario;
  previousGroups: readonly MerchantGroup[];
  replacementGroups: readonly MerchantGroup[];
  previousRows: readonly ProposalRecord[];
  priorAnswers: readonly Answer[];
  sourceActual?: Record<string, unknown>;
}): CorpusResult {
  const reusedProposalIds = reusableProposalIds(
    input.previousGroups,
    input.replacementGroups,
    input.previousRows,
  );
  const reusedKeys = new Set(
    input.previousRows
      .filter((row) => row.id && reusedProposalIds.includes(row.id))
      .map((row) => row.merchantKey),
  );
  const retainedAnswers = input.priorAnswers.filter((answer) => {
    const key = answer.questionId.split(":").slice(1).join(":");
    return key && reusedKeys.has(key);
  });
  const staleAnswerReused = retainedAnswers.some(
    (answer) =>
      !reusedKeys.has(answer.questionId.split(":").slice(1).join(":")),
  );
  return resultFor(input.scenario, {
    ...input.sourceActual,
    replacement: {
      activeDebitPence: input.replacementGroups.reduce(
        (sum, group) => sum + group.totalPence,
        0,
      ),
      reusedProposalIds,
      retainedAnswerIds: retainedAnswers.map((answer) => answer.questionId),
      staleAnswerReused,
      reviewMerchantKeys: input.replacementGroups
        .filter((group) => !reusedKeys.has(group.merchantKey))
        .map((group) => group.merchantKey)
        .sort(),
    },
  });
}
