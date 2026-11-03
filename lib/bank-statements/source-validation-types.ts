import { z } from "zod";
import { isIsoDate } from "@/lib/statement-parse/protocol";
import { BANK_SOURCE_VALIDATOR_VERSION } from "@/lib/statement-parse/running-balance";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const isoDate = z.string().refine(isIsoDate);
export const bankValidationSnapshotSchema = z.object({
  batchId: z.uuid(),
  leadId: z.uuid(),
  documentId: z.uuid(),
  sha256: hash,
  attemptId: z.uuid(),
  parseDigest: hash,
  manifestDigest: hash,
  recoveryGeneration: z.number().int().nonnegative(),
  validatorVersion: z.literal(BANK_SOURCE_VALIDATOR_VERSION),
  testRunId: z.uuid().nullable(),
});
export type BankValidationSnapshot = z.infer<
  typeof bankValidationSnapshotSchema
>;
export const bankSourceEvidenceSchema = z.object({
  validatorVersion: z.literal(BANK_SOURCE_VALIDATOR_VERSION),
  pageCount: z.number().int().min(1).max(200),
  rowCount: z.number().int().min(2).max(10000),
  pageNumberCue: z.boolean(),
  currency: z.literal("GBP"),
  periodStart: isoDate,
  periodEnd: isoDate,
  accountNumberLast4: z.string().regex(/^\d{4}$/),
  openingBalancePrinted: z.boolean(),
  closingBalancePrinted: z.boolean(),
  orderedRowsDigest: hash,
});
export const bankValidationResultSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("verified"), evidence: bankSourceEvidenceSchema }),
  z.object({
    kind: z.literal("rejected"),
    reason: z.enum([
      "resource_limit",
      "unsupported_pdf",
      "unsupported_layout",
      "incomplete_pages",
      "source_mismatch",
      "missing_source_identity",
      "invalid_evidence",
      "hash_mismatch",
      "technical_exhaustion",
    ]),
  }),
]);
export const currentBankValidationSchema = z.object({
  id: z.uuid(),
  snapshot: bankValidationSnapshotSchema,
  result: bankValidationResultSchema,
});
export type CurrentBankValidation = z.infer<typeof currentBankValidationSchema>;
export type BankValidationResult = z.infer<typeof bankValidationResultSchema>;
export type BankValidationRunResult =
  | BankValidationResult
  | { kind: "busy" | "stale" | "unavailable"; reason?: string };
