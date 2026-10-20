import { notFound } from "next/navigation";
import {
  SPECIMEN_VAN,
  specimenAnswers,
  specimenPreviewProposals,
  specimenPreviewStatementFiles,
} from "@/lib/expense-form/specimen-fixture";
import { type Answer, questionId } from "@/lib/live-questions/types";
import { QuestionsPreview } from "./preview";

export const dynamic = "force-dynamic";

export default async function QuestionsPreviewPage({
  searchParams,
}: {
  searchParams: Promise<{ excluded?: string; confirmation?: string }>;
}) {
  if (process.env.NODE_ENV !== "development") notFound();
  const { excluded, confirmation } = await searchParams;
  const proposals = specimenPreviewProposals({
    includeExcluded: excluded === "1",
  });
  const initialAnswers: readonly Answer[] = [
    ...specimenAnswers(),
    // The reference shows these AI-left-out merchants in the separate card.
    // A saved null answer keeps the real app's customer-confirmation rule.
    ...(excluded === "1"
      ? proposals
          .filter((proposal) => proposal.outcome.kind === "personal")
          .map((proposal) => ({
            questionId: questionId(
              "personal_spend",
              proposal.group.merchantKey,
            ),
            kind: "personal_spend" as const,
            category: null,
          }))
      : []),
    // The specimen records one Materials answer; the preview separates
    // Screwfix from Travis Perkins so each merchant has its own payment list.
    {
      questionId: "confirm_batch:materials-screwfix",
      kind: "confirm_batch",
      accepted: true,
      category: "materials",
    },
    {
      questionId: "additional_expenses",
      kind: "additional_expenses",
      items: [
        {
          id: "1d597f62-2b73-4a1a-b441-0509a376c21c",
          label: "Public liability insurance",
          group: "professional_fees",
          category: "professional_fees",
          month: "2025-09",
          workPence: 12_000,
        },
      ],
    },
  ];
  return (
    <QuestionsPreview
      confirmationPreview={confirmation === "1"}
      proposals={proposals}
      initialAnswers={initialAnswers}
      fileNames={specimenPreviewStatementFiles().map(
        (file) => file.split("/").at(-1) ?? file,
      )}
      fileFamilies={specimenPreviewStatementFiles().map(() => "bank" as const)}
      van={SPECIMEN_VAN}
    />
  );
}
