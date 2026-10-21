import type { CaseOwnership } from "@/lib/upload/case-ownership";

/** A receipt may record this scope answer only; it grants no case editing rights. */
export type ReturnScopeProof =
  | CaseOwnership
  | { kind: "receipt"; token: string };
export type ReturnScopeAnswer = "yes" | "no";
export interface ReturnScopeAnswerView {
  id: string;
  seq: number;
  answer: ReturnScopeAnswer;
  submittedAt: string;
}

export function isScopeAnswerView(
  value: unknown,
): value is ReturnScopeAnswerView {
  if (!value || typeof value !== "object") return false;
  const row = value as ReturnScopeAnswerView;
  return (
    typeof row.id === "string" &&
    Number.isSafeInteger(row.seq) &&
    row.seq > 0 &&
    (row.answer === "yes" || row.answer === "no") &&
    typeof row.submittedAt === "string" &&
    Number.isFinite(Date.parse(row.submittedAt))
  );
}
