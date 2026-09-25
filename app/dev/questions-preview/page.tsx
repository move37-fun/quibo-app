import { notFound } from "next/navigation";
import { asProposal } from "@/lib/expense-categorize/types";
import {
  SPECIMEN_VAN,
  specimenAnswers,
  specimenProposals,
} from "@/lib/expense-form/specimen-fixture";
import type { Answer } from "@/lib/live-questions/types";
import { QuestionsPreview } from "./preview";

export const dynamic = "force-dynamic";

export default function QuestionsPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  const proposals = specimenProposals().map((proposal) =>
    asProposal({
      group: {
        ...proposal.group,
        lines: [
          {
            date: "2025-09-15",
            description: proposal.group.exampleDescription,
            moneyOutPence: proposal.group.totalPence,
          },
        ],
      },
      outcome: proposal.outcome,
    }),
  );
  const initialAnswers: readonly Answer[] = [
    ...specimenAnswers(),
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
      proposals={proposals}
      initialAnswers={initialAnswers}
      van={SPECIMEN_VAN}
    />
  );
}
