"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CollapsibleSection } from "@/components/ui/collapsible-section";
import { Textarea } from "@/components/ui/textarea";
import type { BankPromptRecoveryReview } from "@/lib/bank-statements/prompt-recovery-types";

const refusalMessages: Record<string, string> = {
  busy: "Processing is active. Review again when it has finished.",
  already_current: "This batch already uses the published bank prompt.",
  failed_documents_required:
    "Every document must have a failed attempt and no reconciled history.",
  source_verified_evidence:
    "Running balances already verified against the source PDF.",
  existing_proposals: "This batch already has categorization results.",
  return_locked: "This return has been authorized or paid.",
  active_execution:
    "A parse invocation has not finished. Check its saved request and result evidence.",
  active_claim: "A pipeline claim is still active or unresolved.",
  active_admission: "An AI request reservation is still active or unresolved.",
  uncertain_transmission:
    "An earlier request has no confirmed durable result. Review its evidence first.",
  processing_hold: "A document has an unresolved processing hold.",
  unused_send_permit: "An earlier retry permission has not been used.",
  live_batch_required: "Recovery is available only for live bank batches.",
  bank_manifest_required:
    "Recovery requires a batch containing only active bank documents.",
  empty_batch: "This batch has no active documents.",
  prompt_unavailable: "The pinned or published bank prompt is unavailable.",
  batch_unavailable: "This batch is unavailable or has been superseded.",
};

/** Review is an exact snapshot; POST rechecks it atomically and never starts a parse. */
export function BankPromptRecovery({
  batchId,
  leadHref,
}: {
  batchId: string;
  leadHref: string | null;
}) {
  const router = useRouter();
  const pending = useRef(false);
  const [working, setWorking] = useState(false);
  const [review, setReview] = useState<BankPromptRecoveryReview | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [recovered, setRecovered] = useState(false);
  const endpoint = `/api/admin/bank-statements/${encodeURIComponent(batchId)}/recover-prompt`;
  async function act(confirm: boolean) {
    if (
      pending.current ||
      (confirm && (review?.kind !== "eligible" || reason.trim().length < 10))
    )
      return;
    pending.current = true;
    setWorking(true);
    setError(null);
    try {
      const response = await fetch(
        endpoint,
        confirm && review?.kind === "eligible"
          ? {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                oldPromptId: review.oldPrompt.id,
                newPromptId: review.newPrompt.id,
                manifest: review.manifest,
                reason: reason.trim(),
              }),
            }
          : { cache: "no-store" },
      );
      if (!response.ok) {
        setReview(null);
        throw new Error(
          response.status === 409
            ? "The evidence changed or recovery is no longer eligible. Review the batch again."
            : "Recovery is unavailable. Review the batch again after checking its processing status.",
        );
      }
      const result = await response.json();
      if (confirm) {
        if (result.kind !== "recovered")
          throw new Error(
            "Recovery could not be confirmed. Review the batch again.",
          );
        setRecovered(true);
        setReview(null);
        router.refresh();
      } else setReview(result);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Recovery is unavailable. Review the batch again.",
      );
    } finally {
      pending.current = false;
      setWorking(false);
    }
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Bank prompt recovery</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {recovered ? (
          <p role="status" className="text-sm">
            Bank prompt updated. Prior attempts are retained.{" "}
            {leadHref ? (
              <Link className="underline" href={leadHref}>
                Return to the lead to parse and categorize the documents.
              </Link>
            ) : (
              "Use the existing parse and categorize controls."
            )}
          </p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              Review a wholly failed bank batch before switching it to the
              published prompt. This action saves an audit record; parsing is a
              separate step.
            </p>
            <Button
              variant="outline"
              disabled={working}
              onClick={() => act(false)}
            >
              Review prompt recovery
            </Button>
            {review?.kind === "refused" ? (
              <p role="status" className="text-sm">
                {refusalMessages[review.reason] ??
                  "This batch is not eligible for prompt recovery. Check its processing evidence."}
              </p>
            ) : null}
            {review?.kind === "eligible" ? (
              <div className="space-y-3">
                <p className="text-sm font-medium">
                  Bank prompt v{review.oldPrompt.version} → published v
                  {review.newPrompt.version}
                </p>
                <p className="text-sm">
                  {review.manifest.length} document
                  {review.manifest.length === 1 ? "" : "s"} reviewed
                </p>
                <CollapsibleSection
                  title="Exact document manifest and prompt hashes"
                  defaultOpen={false}
                >
                  <div className="mt-2 space-y-2 break-all font-mono text-xs">
                    <p>Previous prompt: {review.oldPrompt.sha256}</p>
                    <p>Published prompt: {review.newPrompt.sha256}</p>
                    {review.manifest.map((file) => (
                      <p key={file.id}>
                        {file.id}
                        <br />
                        SHA-256: {file.sha256}
                      </p>
                    ))}
                  </div>
                </CollapsibleSection>
                <label
                  className="block space-y-2 text-sm"
                  htmlFor={`recovery-reason-${batchId}`}
                >
                  <span>Reason for recovery</span>
                  <Textarea
                    id={`recovery-reason-${batchId}`}
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    minLength={10}
                    maxLength={1000}
                    rows={3}
                    disabled={working}
                  />
                </label>
                <Button
                  disabled={working || reason.trim().length < 10}
                  onClick={() => act(true)}
                >
                  Use published bank prompt
                </Button>
              </div>
            ) : null}
          </>
        )}
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
