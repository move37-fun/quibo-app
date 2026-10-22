import { AI_STEP_DEADLINE_MS } from "@/config/auto-pipeline";
import { assessStatementTransmission } from "./ai-transmission-guard";
import type { DocumentFamily } from "./processing-hold";

export async function runStatementAiStep<T>(input: {
  documentId: string;
  leadId: string;
  family: DocumentFamily;
  sha256: string | null;
  claimId: string;
  hasSavedResult: () => Promise<boolean>;
  work: (signal: AbortSignal) => Promise<T>;
}): Promise<{ kind: "completed"; value: T } | { kind: "needs_review" }> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("Statement AI step deadline exceeded"));
    }, AI_STEP_DEADLINE_MS);
  });
  let value: T | undefined;
  let failure: unknown;
  try {
    value = await Promise.race([input.work(controller.signal), deadline]);
  } catch (error) {
    failure = error;
  } finally {
    if (timer) clearTimeout(timer);
  }
  const hasSavedResult = await input.hasSavedResult();
  const assessment = await assessStatementTransmission({
    documentId: input.documentId,
    leadId: input.leadId,
    family: input.family,
    sha256: input.sha256,
    hasSavedResult,
  });
  if (assessment === "needs_review") return { kind: "needs_review" };
  if (failure) throw failure;
  return { kind: "completed", value: value as T };
}
