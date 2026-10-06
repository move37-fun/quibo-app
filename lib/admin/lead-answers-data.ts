import type { ExpenseCategoryId } from "@/config/expense-categories";
import type { Disposition } from "@/lib/dispositions/store";
import { getDispositionStore } from "@/lib/dispositions/store";
import { workUsePercentFromAnswer } from "@/lib/dispositions/work-use";
import type { Proposal } from "@/lib/expense-categorize/types";
import type { ReviewCostGroupId } from "@/lib/expense-form/manual-costs";
import {
  excludedReviewGroups,
  reviewGroups,
} from "@/lib/expense-form/review-groups";
import { deriveReviewSurface } from "@/lib/expense-form/review-surface";
import { dispositionKeys } from "@/lib/expense-form/scope";
import { loadCaseProposals } from "@/lib/live-questions/case-proposals";
import {
  decidingAnswer,
  effectiveCategory,
} from "@/lib/live-questions/effective-category";
import type { ArtefactOwner } from "@/lib/live-questions/owner";
import {
  getLiveQuestionStore,
  type LiveQuestionStore,
} from "@/lib/live-questions/store";
import type { Answer } from "@/lib/live-questions/types";

export interface AdminExpenseTransaction {
  id: string;
  date: string;
  description: string;
  amountPence: number;
  category: ExpenseCategoryId | null;
  workUsePercent: number | null;
  decision: "included" | "excluded" | "awaiting" | "needs_review";
}

export interface AdminExpenseMerchant {
  id: string;
  name: string;
  totalPence: number;
  decision: "included" | "excluded" | "awaiting" | "needs_review" | "mixed";
  transactions: readonly AdminExpenseTransaction[];
}

export interface AdminExpenseGroup {
  id: ReviewCostGroupId | string;
  title: string;
  description?: string;
  merchants: readonly AdminExpenseMerchant[];
}

export type AdminExpenseState =
  | { status: "none" }
  | { status: "awaiting_processing" }
  | { status: "unavailable" }
  | {
      status: "ready";
      groups: readonly AdminExpenseGroup[];
      excludedGroups: readonly AdminExpenseGroup[];
    };

export interface AdminLeadAnswersData {
  answerStatus: "ready" | "unavailable";
  proposalStatus: "none" | "awaiting_processing" | "unavailable" | "ready";
  expense: AdminExpenseState;
  taxAnswers: readonly Answer[];
  vehicleAnswers: readonly Answer[];
  otherExpenseAnswers: readonly Answer[];
}

export interface AdminLeadAnswersInput {
  leadId: string;
  taxYear: string;
  owner: ArtefactOwner;
}

export interface AdminLeadAnswersDependencies {
  loadProposals: typeof loadCaseProposals;
  questionStore: Pick<
    LiveQuestionStore,
    "listAnswers" | "listAnswerScopes" | "listMethodLocks" | "listVehicles"
  >;
  dispositionStore: Pick<
    ReturnType<typeof getDispositionStore>,
    "listDispositions"
  >;
}

const defaultDependencies = (): AdminLeadAnswersDependencies => ({
  loadProposals: loadCaseProposals,
  questionStore: getLiveQuestionStore(),
  dispositionStore: getDispositionStore(),
});

const TAX_ANSWER_KINDS = new Set<Answer["kind"]>([
  "turnover_declared",
  "cis_materials_declared",
  "disposal_proceeds",
  "disposal_asset_kind",
]);

const VEHICLE_ANSWER_KINDS = new Set<Answer["kind"]>([
  "vehicle_roster",
  "motor_method",
  "vehicle_attribution",
  "missing_vehicle_costs",
  "vehicle_private_use",
  "van_details",
  "vehicle_acquisition",
  "vehicle_co2",
  "vehicle_new_and_unused",
  "vehicle_finance_type",
  "vehicle_finance_owner_option",
]);

function isVehicleAnswer(answer: Answer): boolean {
  return VEHICLE_ANSWER_KINDS.has(answer.kind);
}

type Decision = AdminExpenseTransaction["decision"];

function decisionForCard(status: string): Decision {
  if (status === "ready_for_draft") return "included";
  if (status === "excluded") return "excluded";
  if (status === "needs_review") return "needs_review";
  return "awaiting";
}

function decisionForTransaction(
  excluded: boolean,
  proposal: Proposal | undefined,
  hasGroupAnswer: boolean,
  category: ExpenseCategoryId | null,
  workUsePercent: number | null,
  hasDisposition: boolean,
): Decision {
  if (excluded || category === null || workUsePercent === 0) return "excluded";
  if (hasDisposition || hasGroupAnswer) return "included";
  if (proposal?.outcome.kind === "unplaceable") return "needs_review";
  if (
    proposal?.outcome.kind === "personal" ||
    proposal?.outcome.kind === "never_allowable"
  )
    return "excluded";
  return "awaiting";
}

function projectGroups(
  groups:
    | ReturnType<typeof reviewGroups>
    | ReturnType<typeof excludedReviewGroups>,
  proposals: readonly Proposal[],
  answers: readonly Answer[],
  dispositions: ReadonlyMap<string, Disposition>,
  excluded = false,
): readonly AdminExpenseGroup[] {
  const answersById = new Map(
    answers.map((answer) => [answer.questionId, answer]),
  );
  const proposalsByKey = new Map(
    proposals.map((proposal) => [proposal.group.merchantKey, proposal]),
  );

  return groups.map((group) => {
    const merchants: AdminExpenseMerchant[] = [];
    for (const card of group.cards) {
      for (const merchantGroup of card.groups) {
        const proposal = proposalsByKey.get(merchantGroup.merchantKey);
        const answer = proposal
          ? decidingAnswer(proposal, answersById)
          : undefined;
        const groupCategory = proposal
          ? effectiveCategory(proposal.outcome, answer)
          : card.claimCategory;
        const groupWorkUse = answer
          ? workUsePercentFromAnswer(answer, merchantGroup.totalPence)
          : null;
        const keys = dispositionKeys(merchantGroup.lines);
        const transactions = merchantGroup.lines.map((line, index) => {
          const disposition = dispositions.get(keys[index]);
          const category = disposition ? disposition.category : groupCategory;
          const workUsePercent = disposition?.workUsePercent ?? groupWorkUse;
          return {
            id: `${merchantGroup.merchantKey}:${keys[index]}`,
            date: line.date,
            description: line.description,
            amountPence: line.moneyOutPence,
            category,
            workUsePercent,
            decision: decisionForTransaction(
              excluded,
              proposal,
              answer !== undefined,
              category,
              workUsePercent,
              disposition !== undefined,
            ),
          } satisfies AdminExpenseTransaction;
        });
        const lineDecisions = new Set(
          transactions.map((line) => line.decision),
        );
        const categoryDecision: AdminExpenseMerchant["decision"] =
          lineDecisions.size > 1
            ? "mixed"
            : (lineDecisions.values().next().value ??
              decisionForCard(card.status));
        merchants.push({
          id: merchantGroup.merchantKey,
          name: merchantGroup.exampleDescription,
          totalPence: merchantGroup.totalPence,
          decision: categoryDecision,
          transactions,
        });
      }
    }
    for (const manualCost of "manualCosts" in group ? group.manualCosts : []) {
      merchants.push({
        id: `manual:${manualCost.id}`,
        name: manualCost.label,
        totalPence: manualCost.workPence,
        decision: "included",
        transactions: [
          {
            id: `manual:${manualCost.id}`,
            date: manualCost.month,
            description: manualCost.label,
            amountPence: manualCost.workPence,
            category: manualCost.category,
            workUsePercent: 100,
            decision: "included",
          },
        ],
      });
    }
    return {
      id: group.id,
      title: group.title,
      ...("description" in group ? { description: group.description } : {}),
      merchants,
    };
  });
}

/** Build the server-only current view; immutable submission history is separate. */
export async function loadAdminLeadAnswers(
  { leadId, taxYear, owner }: AdminLeadAnswersInput,
  dependencies: AdminLeadAnswersDependencies = defaultDependencies(),
): Promise<AdminLeadAnswersData> {
  const [
    proposalRead,
    answerRead,
    scopeRead,
    lockRead,
    vehicleRead,
    dispositionRead,
  ] = await Promise.allSettled([
    dependencies.loadProposals(leadId, {
      allowIncompleteForQuestions: true,
    }),
    dependencies.questionStore.listAnswers(leadId),
    dependencies.questionStore.listAnswerScopes(leadId),
    dependencies.questionStore.listMethodLocks(owner),
    dependencies.questionStore.listVehicles(owner),
    dependencies.dispositionStore.listDispositions(leadId),
  ]);

  const answers = answerRead.status === "fulfilled" ? answerRead.value : null;
  const scopes = scopeRead.status === "fulfilled" ? scopeRead.value : null;
  const locks = lockRead.status === "fulfilled" ? lockRead.value : null;
  const vehicles =
    vehicleRead.status === "fulfilled" ? vehicleRead.value : null;
  const dispositionMap =
    dispositionRead.status === "fulfilled" ? dispositionRead.value : null;
  const answerStatus = answers === null ? "unavailable" : "ready";

  const taxAnswers =
    answers?.filter((answer) => TAX_ANSWER_KINDS.has(answer.kind)) ?? [];
  const vehicleAnswers = answers?.filter(isVehicleAnswer) ?? [];
  const otherExpenseAnswers =
    answers?.filter(
      (answer) =>
        !TAX_ANSWER_KINDS.has(answer.kind) && !isVehicleAnswer(answer),
    ) ?? [];

  if (
    answers === null ||
    scopes === null ||
    locks === null ||
    vehicles === null ||
    dispositionMap === null
  ) {
    return {
      answerStatus,
      proposalStatus:
        proposalRead.status === "fulfilled"
          ? proposalRead.value.kind
          : "unavailable",
      expense: { status: "unavailable" },
      taxAnswers,
      vehicleAnswers,
      otherExpenseAnswers,
    };
  }

  if (proposalRead.status === "rejected") {
    return {
      answerStatus,
      proposalStatus: "unavailable",
      expense: { status: "unavailable" },
      taxAnswers,
      vehicleAnswers,
      otherExpenseAnswers,
    };
  }

  const proposalState = proposalRead.value;
  if (proposalState.kind !== "ready" && proposalState.kind !== "none") {
    return {
      answerStatus,
      proposalStatus: proposalState.kind,
      expense: { status: proposalState.kind },
      taxAnswers,
      vehicleAnswers,
      otherExpenseAnswers,
    };
  }

  const surface = deriveReviewSurface({
    proposals: proposalState.kind === "ready" ? proposalState.proposals : [],
    answers,
    answerScopes: scopes,
    locks,
    knownVehicles: vehicles,
    taxYear,
    dispositions: dispositionMap,
  });

  return {
    answerStatus,
    proposalStatus: proposalState.kind,
    expense:
      proposalState.kind === "ready"
        ? {
            status: "ready",
            groups: projectGroups(
              reviewGroups(surface.expenseForm),
              proposalState.proposals,
              answers,
              dispositionMap,
            ),
            excludedGroups: projectGroups(
              excludedReviewGroups(surface.expenseForm),
              proposalState.proposals,
              answers,
              dispositionMap,
              true,
            ),
          }
        : { status: "none" },
    taxAnswers,
    vehicleAnswers,
    otherExpenseAnswers,
  };
}
