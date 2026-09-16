/**
 * Answer-route spelling of the shared case-ownership discriminant.
 *
 * MOVED 16 SEP 2026 to `lib/upload/case-ownership.ts`, because Stage 4 gave
 * three more routes the same two proofs and a second copy of the parser is
 * exactly how two ends of one wire drift apart. These aliases stay so the
 * answers route and its two client callers need no churn; they are the same
 * values, not a parallel definition.
 */
export type {
  CaseOwnership as AnswerOwnership,
  SessionCaseOwnership as SessionAnswerOwnership,
  TokenCaseOwnership as TokenAnswerOwnership,
} from "@/lib/upload/case-ownership";
export { parseCaseOwnership as parseAnswerOwnership } from "@/lib/upload/case-ownership";
