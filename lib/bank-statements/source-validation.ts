import "server-only";
import { isBankSourceValidationEnabled } from "@/config/bank-source-validation";
import {
  listDocumentParseAttempts,
  listParseDocumentsForBatch,
} from "@/lib/documents/parse-store";
import { verifyBankSource } from "@/lib/statement-parse/bank-source";
import { assessRunningBalance } from "@/lib/statement-parse/running-balance";
import type { ParsedBankStatement } from "@/lib/statement-parse/types";
import {
  beginBankSourceValidation,
  finishBankSourceValidation,
  getBankValidationSnapshot,
} from "./source-validation-store";
import type {
  BankValidationResult,
  BankValidationRunResult,
} from "./source-validation-types";
import { getBankStatementStore } from "./store";

const MAX_BYTES = 15 * 1024 * 1024;
/** Bounded read: a storage response cannot allocate an unbounded ArrayBuffer. */
async function readBytes(response: Response): Promise<Uint8Array | null> {
  if (Number(response.headers.get("content-length")) > MAX_BYTES) return null;
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Missing PDF body");
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

/** Local computation only. The durable before-work claim handles killed Workers. */
export async function runBankSourceValidation(input: {
  batchId: string;
  index: number;
  testRunId?: string;
}): Promise<BankValidationRunResult> {
  if (!isBankSourceValidationEnabled())
    return { kind: "unavailable", reason: "disabled" };
  let claimId: string | undefined;
  try {
    const files = await listParseDocumentsForBatch(input.batchId);
    const file = files.find((f) => f.fileIndex === input.index);
    if (file?.documentType !== "bank") return { kind: "unavailable" };
    const snapshot = await getBankValidationSnapshot(
      input.batchId,
      file.id,
      input.testRunId,
    );
    if (!snapshot || snapshot.sha256 !== file.sha256)
      return { kind: "unavailable" };
    const attempts = await listDocumentParseAttempts({
      documentId: file.id,
      testRunId: input.testRunId,
    });
    const attempt = attempts.at(-1);
    if (!attempt || attempt.id !== snapshot.attemptId) return { kind: "stale" };
    const claim = await beginBankSourceValidation(snapshot);
    if (claim.kind !== "claimed")
      return claim.kind === "retry" ? { kind: "busy" } : claim;
    claimId = claim.id;
    const parsed = attempt.parsed as ParsedBankStatement;
    let result: BankValidationResult;
    if (!parsed || assessRunningBalance(parsed).kind !== "candidate")
      result = { kind: "rejected", reason: "invalid_evidence" };
    else {
      const url = await getBankStatementStore().createSignedUrl(
        input.batchId,
        input.index,
      );
      if (!url) throw new Error("Source unavailable");
      const response = await fetch(url, {
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) throw new Error("Source unavailable");
      const bytes = await readBytes(response);
      if (!bytes) result = { kind: "rejected", reason: "resource_limit" };
      else {
        const digest = await crypto.subtle.digest(
          "SHA-256",
          bytes as Uint8Array<ArrayBuffer>,
        );
        const hash = Array.from(new Uint8Array(digest), (n) =>
          n.toString(16).padStart(2, "0"),
        ).join("");
        result =
          hash === snapshot.sha256
            ? await verifyBankSource(bytes, parsed)
            : { kind: "rejected", reason: "hash_mismatch" };
      }
    }
    const finished = await finishBankSourceValidation(claimId, result);
    return finished.kind === "retry"
      ? { kind: "busy" }
      : finished.kind === "claimed"
        ? { kind: "unavailable" }
        : finished;
  } catch {
    if (claimId) {
      const finished = await finishBankSourceValidation(claimId, {
        kind: "transient",
      });
      if (finished.kind === "retry")
        return { kind: "busy", reason: "local_retry" };
      if (finished.kind !== "claimed") return finished;
    }
    return { kind: "unavailable" };
  }
}
