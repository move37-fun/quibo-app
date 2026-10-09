/** Customer-safe receipt for an exact file already stored on this claim. */
export interface DuplicateFile {
  name: string;
  originalName: string;
  accountLabel: string | null;
  receivedAt: string | null;
}

export interface UploadReceipt {
  acceptedCount?: number;
  duplicates?: DuplicateFile[];
}
