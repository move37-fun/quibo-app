/** Columns introduced by the AI review migration, absent on older deployments. */
const EVIDENCE_COLUMNS = [
  "seq",
  "prompt_sha256",
  "schema_sha256",
  "rule_version",
  "source_proposal_id",
  "model_proposal_id",
  "review_error_type",
  "review_note",
  "reused_from_proposal_id",
] as const;

const INSERT_EVIDENCE_COLUMNS = EVIDENCE_COLUMNS.filter(
  (column) => column !== "seq",
);

/** Only an absent review column permits retrying against the previous schema. */
export function missingAiReviewColumn(
  error: { code?: string; message?: string } | null,
): boolean {
  if (!error?.message) return false;
  if (
    error.code !== "42703" &&
    error.code !== "PGRST204" &&
    !/column.*(?:does not exist|schema cache)/i.test(error.message)
  )
    return false;
  return EVIDENCE_COLUMNS.some((column) => error.message?.includes(column));
}

export function withoutAiReviewColumns(
  row: Record<string, unknown>,
): Record<string, unknown> {
  const legacy = { ...row };
  for (const column of INSERT_EVIDENCE_COLUMNS) delete legacy[column];
  return legacy;
}
