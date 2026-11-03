import type { loadRunResults } from "@/lib/ai-testing/results";
import { normalizeNarrative } from "@/lib/expense-categorize/merchant";

type RunResults = Awaited<ReturnType<typeof loadRunResults>>;

interface TransactionLike {
  date?: string;
  description?: string;
  moneyInPence?: number | null;
  moneyOutPence?: number | null;
  purchasePence?: number | null;
  paymentOrCreditPence?: number | null;
}

function amountPence(tx: TransactionLike): number | string {
  if (typeof tx.moneyInPence === "number") return tx.moneyInPence;
  if (typeof tx.moneyOutPence === "number") return -tx.moneyOutPence;
  if (typeof tx.purchasePence === "number") return -tx.purchasePence;
  if (typeof tx.paymentOrCreditPence === "number")
    return tx.paymentOrCreditPence;
  return "unknown";
}

function stableTransactions(
  files: RunResults["files"],
): Record<string, TransactionLike> {
  const occurrences = new Map<string, number>();
  const result: Record<string, TransactionLike> = {};
  for (const file of files) {
    const parsed = file.parsed as { transactions?: TransactionLike[] } | null;
    for (const tx of parsed?.transactions ?? []) {
      const base = `${file.document.sha256}|${tx.date ?? "unknown"}|${amountPence(tx)}|${normalizeNarrative(tx.description ?? "")}`;
      const occurrence = (occurrences.get(base) ?? 0) + 1;
      occurrences.set(base, occurrence);
      result[`${base}|${occurrence}`] = tx;
    }
  }
  return result;
}

export function projectRunResults(results: RunResults) {
  const proposals = [...results.proposals]
    .map((proposal) => ({
      batchId: proposal.batchId,
      merchantKey: proposal.merchantKey,
      outcome: proposal.outcome,
      category: proposal.category,
      confidence: proposal.confidence,
      modelCategory: proposal.modelCategory,
      codeOverride: proposal.codeOverride,
    }))
    .sort(
      (a, b) =>
        a.merchantKey.localeCompare(b.merchantKey) ||
        a.batchId.localeCompare(b.batchId),
    );
  const proposalsByMerchant = Object.fromEntries(
    proposals.map((proposal) => [proposal.merchantKey, proposal]),
  );
  const proposalsBySourceNarrative: Record<string, (typeof proposals)[number]> =
    {};
  for (const file of results.files) {
    const parsed = file.parsed as { transactions?: TransactionLike[] } | null;
    for (const tx of parsed?.transactions ?? []) {
      if (!tx.description) continue;
      const proposal = proposalsByMerchant[normalizeNarrative(tx.description)];
      if (proposal) proposalsBySourceNarrative[tx.description] = proposal;
    }
  }
  return {
    runStatus: results.run.status,
    modelVersions: [
      ...new Set(
        Object.values(results.run.settingsSnapshot ?? {})
          .map((settings) => settings?.model)
          .filter((model): model is string => typeof model === "string"),
      ),
    ].sort(),
    promptVersions: results.run.promptVersionIds ?? {},
    documents: results.files.map((file) => ({
      sha256: file.document.sha256,
      documentType: file.document.documentType,
      outcome: file.outcome,
      ...(file.validationMode
        ? {
            validationMode: file.validationMode,
            sourceVerification: file.sourceVerification,
          }
        : {}),
      code: file.code,
      parsed: file.parsed,
      // JSON Pointer arrays expose indices, not JavaScript's length property.
      transactionCount: Array.isArray(
        (file.parsed as { transactions?: unknown } | null)?.transactions,
      )
        ? (file.parsed as { transactions: unknown[] }).transactions.length
        : 0,
      promptSha256: file.promptSha256,
      schemaSha256: file.schemaSha256,
      attempts: file.attempts,
    })),
    transactionsByKey: stableTransactions(results.files),
    proposals,
    proposalsByMerchant,
    proposalsBySourceNarrative,
    proposalCount: proposals.length,
    batchCodes: [
      ...new Set(
        results.run.stepResults
          .map((step) => step.code)
          .filter((code): code is string => typeof code === "string"),
      ),
    ].sort(),
    modelCalls: results.run.requestSnapshots.length,
  };
}
