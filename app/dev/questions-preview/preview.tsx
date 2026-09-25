"use client";

import { useState } from "react";
import { ExpenseFormPage } from "@/components/dashboard/ExpenseFormPage";
import { buildLedger } from "@/lib/dispositions/ledger";
import type { Proposal } from "@/lib/expense-categorize/types";
import { buildExpenseForm } from "@/lib/expense-form/build";
import { manualVanEligible } from "@/lib/expense-form/manual-costs";
import { applyAnswers } from "@/lib/live-questions/apply";
import type { Vehicle } from "@/lib/live-questions/method-lock";
import { methodsFromAnswers } from "@/lib/live-questions/method-lock";
import type { Answer, AnswerDraft } from "@/lib/live-questions/types";

export function QuestionsPreview({
  proposals,
  initialAnswers,
  van,
}: {
  proposals: readonly Proposal[];
  initialAnswers: readonly Answer[];
  van: Vehicle;
}) {
  const [answers, setAnswers] = useState(initialAnswers);
  const form = buildExpenseForm({
    proposals,
    answers,
    knownVehicles: [van],
    taxYear: "2025/26",
    isSpecimen: true,
  });
  const applied = applyAnswers(proposals, answers, [], [van], new Map());
  const ledgerRows = buildLedger(
    proposals.map((proposal) => proposal.group),
    new Map(
      proposals.map((proposal) => [proposal.group.merchantKey, proposal]),
    ),
    new Map(),
    applied,
  );
  async function save(drafts: readonly AnswerDraft[]): Promise<boolean> {
    // The preview exercises the saved-cost UI locally; ordinary customer
    // answers still use the real route on the two protected Questions pages.
    if (drafts.some((draft) => draft.kind !== "additional_expenses"))
      return false;
    setAnswers((current) => [
      ...current.filter(
        (answer) =>
          !drafts.some((draft) => draft.questionId === answer.questionId),
      ),
      ...(drafts as readonly Answer[]),
    ]);
    return true;
  }
  return (
    <main className="mx-auto w-full max-w-6xl space-y-6 p-6">
      <div className="rounded-xl border border-border bg-secondary p-4 text-sm">
        <strong>Questions design preview</strong>
        <p className="mt-1 text-muted-foreground">
          Fictional sample costs and illustrative payment rows. Added costs save
          only in this browser tab. Other answer controls use a real case.
        </p>
      </div>
      <ExpenseFormPage
        ownership={{ kind: "token", token: "preview-only" }}
        form={form}
        ledgerRows={ledgerRows}
        presentation="review"
        manualVanEligible={manualVanEligible(
          [van],
          methodsFromAnswers(answers),
        )}
        onSaveRequest={save}
      />
    </main>
  );
}
