import {
  MAX_BANK_STATEMENT_FILES,
  MAX_CARD_STATEMENT_FILES,
  MAX_STATEMENT_FILES,
} from "@/config/uploads";
import {
  type UploadFile,
  validateCombinedTotalSize,
  validateStatementFiles,
} from "@/lib/uploads/files";

export type TestUploadFileShape = UploadFile & {
  documentType: "bank" | "credit_card" | "cis";
};

/** The pure boundary check used by the admin test upload and the local corpus runner. */
export function validateTestUploadFiles(
  files: readonly TestUploadFileShape[],
): string | null {
  if (!files.length) return "empty";
  if (
    files.some(
      (file) => !["bank", "credit_card", "cis"].includes(file.documentType),
    )
  )
    return "invalid_type";
  for (const [kind, limit] of [
    ["bank", MAX_BANK_STATEMENT_FILES],
    ["credit_card", MAX_CARD_STATEMENT_FILES],
    ["cis", MAX_STATEMENT_FILES],
  ] as const) {
    const selected = files.filter((file) => file.documentType === kind);
    if (selected.length) {
      const error = validateStatementFiles(selected, limit);
      if (error) return error;
    }
  }
  const totalError = validateCombinedTotalSize(files);
  if (totalError) return totalError;
  if (
    files.some(
      (file) =>
        file.size !== file.bytes.byteLength ||
        file.size === 0 ||
        file.bytes[0] !== 0x25 ||
        file.bytes[1] !== 0x50 ||
        file.bytes[2] !== 0x44 ||
        file.bytes[3] !== 0x46 ||
        file.bytes[4] !== 0x2d,
    )
  )
    return "invalid_pdf_header";
  return null;
}
