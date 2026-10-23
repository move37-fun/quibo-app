"use client";

import { useState } from "react";
import { ExpenseFormPage } from "@/components/dashboard/ExpenseFormPage";
import { QuestionSection } from "@/components/dashboard/QuestionSection";
import {
  ConfirmAnswersButton,
  QuestionsFormNavigation,
} from "@/components/dashboard/QuestionsFormNavigation";
import {
  type StatementOpener,
  StatementSourceProvider,
} from "@/components/dashboard/StatementOpener";
import { CisFiguresSummary } from "@/components/upload/CisFiguresSummary";
import { CisTaxReview } from "@/components/upload/CisTaxReview";
import { StatementCoverage } from "@/components/upload/StatementCoverage";
import { buildLedger } from "@/lib/dispositions/ledger";
import type { Disposition, DispositionEdit } from "@/lib/dispositions/store";
import type { Proposal } from "@/lib/expense-categorize/types";
import { buildExpenseForm } from "@/lib/expense-form/build";
import { manualVanEligible } from "@/lib/expense-form/manual-costs";
import { dispositionKeys } from "@/lib/expense-form/scope";
import { applyAnswers } from "@/lib/live-questions/apply";
import type { Vehicle } from "@/lib/live-questions/method-lock";
import { methodsFromAnswers } from "@/lib/live-questions/method-lock";
import type { Answer, AnswerDraft } from "@/lib/live-questions/types";

function savedAnswer(draft: AnswerDraft): Answer {
  if (draft.kind === "apportionment_work_use")
    return {
      questionId: draft.questionId,
      kind: "apportionment",
      privateUsePercent: 100 - draft.workUsePercent,
    };
  if (draft.kind === "vehicle_work_use")
    return {
      questionId: draft.questionId,
      kind: "vehicle_private_use",
      vehicleId: draft.vehicleId,
      privateUsePercent: 100 - draft.workUsePercent,
    };
  if (draft.kind === "vehicle_roster")
    return {
      questionId: draft.questionId,
      kind: "vehicle_roster",
      vehicles: draft.vehicles.map((vehicle) => ({
        ...vehicle,
        id: vehicle.id ?? crypto.randomUUID(),
      })),
    };
  return draft;
}

export function QuestionsPreview({
  confirmationPreview = false,
  proposals,
  initialAnswers,
  fileNames,
  fileFamilies,
  van,
}: {
  /** A complete synthetic case for checking CIS labels and Form navigation. */
  confirmationPreview?: boolean;
  proposals: readonly Proposal[];
  initialAnswers: readonly Answer[];
  fileNames: readonly string[];
  fileFamilies: readonly ("bank" | "credit_card" | null)[];
  van: Vehicle;
}) {
  const [answers, setAnswers] = useState(initialAnswers);
  const [dispositions, setDispositions] = useState<
    ReadonlyMap<string, Disposition>
  >(new Map());
  const form = buildExpenseForm({
    proposals,
    answers,
    knownVehicles: [van],
    taxYear: "2025/26",
    isSpecimen: true,
    dispositions,
  });
  const completeForm = confirmationPreview
    ? buildExpenseForm({
        proposals: [],
        answers: [
          {
            questionId: "vehicle_roster",
            kind: "vehicle_roster",
            vehicles: [],
          },
        ],
        taxYear: "2025/26",
        isSpecimen: true,
      })
    : null;
  const applied = applyAnswers(proposals, answers, [], [van], dispositions);
  const ledgerRows = buildLedger(
    proposals.map((proposal) => proposal.group),
    new Map(
      proposals.map((proposal) => [proposal.group.merchantKey, proposal]),
    ),
    dispositions,
    applied,
  );
  async function save(drafts: readonly AnswerDraft[]): Promise<boolean> {
    const saved = drafts.map(savedAnswer);
    setDispositions((current) => {
      const next = new Map(current);
      for (const answer of saved) {
        if (
          (answer.kind !== "confirm_batch" &&
            answer.kind !== "confirm_group") ||
          answer.selectedLineKeys === undefined
        )
          continue;
        const merchantKey = answer.questionId.slice(
          answer.questionId.indexOf(":") + 1,
        );
        const group = proposals.find(
          (proposal) => proposal.group.merchantKey === merchantKey,
        )?.group;
        if (!group) continue;
        const selected = new Set(answer.selectedLineKeys);
        for (const lineKey of dispositionKeys(group.lines)) {
          const counted = answer.accepted && selected.has(lineKey);
          next.set(lineKey, {
            lineKey,
            merchantKey,
            category: counted ? answer.category : null,
            workUsePercent: counted ? 100 : 0,
            exclusionReason: counted ? null : "declined",
            decidedBy:
              answer.category === "travel_and_subsistence" ? "line" : "bulk",
            decidedAt: new Date().toISOString(),
          });
        }
      }
      return next;
    });
    setAnswers((current) => [
      ...current.filter(
        (answer) =>
          !drafts.some((draft) => draft.questionId === answer.questionId),
      ),
      ...saved,
    ]);
    return true;
  }
  async function saveDispositions(
    edits: readonly DispositionEdit[],
  ): Promise<boolean> {
    const editable = new Map(
      ledgerRows
        .filter((row) => row.notEditableReason === null)
        .map((row) => [row.lineKey, row.merchantKey]),
    );
    if (edits.some((edit) => editable.get(edit.lineKey) !== edit.merchantKey))
      return false;
    setDispositions((current) => {
      const next = new Map(current);
      for (const edit of edits)
        next.set(edit.lineKey, {
          ...edit,
          exclusionReason: edit.category === null ? "declined" : null,
          decidedBy: "line",
          decidedAt: new Date().toISOString(),
        });
      return next;
    });
    return true;
  }
  const openSourceFile: StatementOpener = async (fileIndex) => {
    if (
      !Number.isInteger(fileIndex) ||
      fileIndex < 0 ||
      fileIndex >= fileNames.length
    )
      throw new Error(
        "We couldn't find the source statement for this payment.",
      );
    const tab = window.open(
      `/dev/questions-preview/source/${fileIndex}`,
      "_blank",
    );
    if (!tab)
      throw new Error(
        "Your browser blocked the new tab. Allow pop-ups and try again.",
      );
    tab.opener = null;
  };
  const content = (
    <main className="mx-auto w-full max-w-6xl space-y-6 p-6">
      <div className="rounded-xl border border-border bg-secondary p-4 text-sm">
        <strong>Questions design preview</strong>
        <p className="mt-1 text-muted-foreground">
          Fictional sample costs and statement payments. Open a merchant’s
          payments, open a source statement in a new tab, or untick an item to
          see the totals update. Changes stay in this browser tab; reload to
          reset them.
        </p>
      </div>
      <StatementCoverage
        taxYear="2025/26"
        ownership={{ kind: "token", token: "preview-only" }}
        files={[
          {
            name: "bank-April.pdf",
            family: "bank",
            state: "read",
            periodStart: "2025-04-06",
            periodEnd: "2025-05-05",
            address: null,
          },
          {
            name: "card-April.pdf",
            family: "credit_card",
            state: "read",
            periodStart: "2025-04-06",
            periodEnd: "2025-05-05",
            address: null,
          },
          {
            name: "bank-May-unreadable.pdf",
            family: "bank",
            state: "unreadable",
            periodStart: null,
            periodEnd: null,
            address: null,
          },
        ]}
      />
      <CisFiguresSummary
        draft={{
          status: "ready",
          grossPence: 4_200_000,
          deductedPence: 840_000,
          materialsPence: 20_000,
          reconciledFiles: 3,
          failedFiles: 0,
          outOfYearFiles: 0,
          evidenceVersion: "preview",
          confirmed: true,
          claimMaterials: false,
        }}
      />
      {confirmationPreview ? (
        <QuestionSection title="Check your CIS figures">
          <CisTaxReview token="preview-only" />
        </QuestionSection>
      ) : null}
      <StatementSourceProvider
        opener={openSourceFile}
        fileNames={fileNames}
        fileFamilies={fileFamilies}
      >
        <ExpenseFormPage
          ownership={{ kind: "token", token: "preview-only" }}
          form={completeForm ?? form}
          proposals={proposals}
          applied={applied}
          ledgerRows={confirmationPreview ? [] : ledgerRows}
          nextStepHref={confirmationPreview ? "/dev/return-preview" : undefined}
          presentation="review"
          manualVanEligible={manualVanEligible(
            [van],
            methodsFromAnswers(answers),
          )}
          onSaveRequest={save}
          onSaveDispositions={saveDispositions}
        />
      </StatementSourceProvider>
      {confirmationPreview ? (
        <div className="mx-auto w-full max-w-sm">
          <ConfirmAnswersButton />
        </div>
      ) : null}
    </main>
  );
  return confirmationPreview ? (
    <QuestionsFormNavigation formHref="/dev/return-preview">
      {content}
    </QuestionsFormNavigation>
  ) : (
    content
  );
}
