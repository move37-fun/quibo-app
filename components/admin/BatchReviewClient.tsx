"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  CategorizeReviewTable,
  type OverrideRequest,
} from "@/components/categorize-review/CategorizeReviewTable";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { CategorizeReview } from "@/lib/categorize-review/types";

/**
 * The admin's writable wrapper around the shared review table.
 *
 * The table itself is audience-agnostic and read-only unless given `onOverride`; this
 * component is what supplies it. When the same view reaches the customer dashboard it
 * gets its own wrapper (or none), rather than this one growing a `role` prop.
 *
 * `router.refresh()` after a successful override rather than local state: the row is
 * APPENDED server-side and the winning proposal is resolved by `summarizeProposals`,
 * so re-reading is the only way to show what actually won. Patching local state would
 * be guessing at the server's answer, and it would diverge the moment two admins had
 * the page open.
 */
export function BatchReviewClient({
  batchId,
  review,
  confirmedModelIds,
  filePaths,
}: {
  batchId: string;
  review: CategorizeReview;
  confirmedModelIds: readonly string[] | null;
  /**
   * The batch's file paths, in the batch's own order — what a `sourceFileIndex`
   * indexes into.
   *
   * PASSED IN RATHER THAN CARRIED ON THE LINES, so the shared review model stays free
   * of storage paths and the customer surface can render the same table without ever
   * receiving one. A path is not a credential (both buckets are private, and reaching
   * a file means asking a route that checks authority and audits the disclosure), but
   * it IS what the ADMIN route takes, and that route authorises by staff role — so it
   * belongs to the admin wrapper, not to the view both audiences share.
   */
  filePaths: readonly (string | null)[];
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<{
    merchantKey: string;
    next: OverrideRequest;
  } | null>(null);
  const [errorType, setErrorType] = useState("wrong_category");
  const [reviewNote, setReviewNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmPending, setConfirmPending] = useState<{
    merchantKey: string;
    modelProposalId: string;
    value: string;
  } | null>(null);
  const [confirmNote, setConfirmNote] = useState("");
  const [confirmSaving, setConfirmSaving] = useState(false);

  async function onOverride(merchantKey: string, next: OverrideRequest) {
    setPending({ merchantKey, next });
    setErrorType(
      next.outcome === "revert"
        ? "restored"
        : next.outcome === "personal"
          ? "private_spend"
          : "wrong_category",
    );
    setReviewNote("");
  }

  async function saveReview() {
    if (!pending || reviewNote.trim().length < 10) return;
    setError(null);
    setSaving(true);
    try {
      const res = await fetch(
        `/api/admin/bank-statements/${batchId}/proposals`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            merchantKey: pending.merchantKey,
            ...pending.next,
            errorType,
            reviewNote: reviewNote.trim(),
          }),
        },
      );
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        setError(messageFor(data?.error, res.status));
        return;
      }
      setPending(null);
      router.refresh();
    } catch {
      setError("Couldn't save that. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  async function onConfirmModel(
    merchantKey: string,
    modelProposalId: string,
    value: string,
  ) {
    setConfirmPending({ merchantKey, modelProposalId, value });
    setConfirmNote("");
    setError(null);
  }

  async function saveConfirmation() {
    if (!confirmPending || confirmNote.trim().length < 10) return;
    setConfirmSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/ai-review/labels", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sourceKind: "merchant_category",
          sourceRowId: confirmPending.modelProposalId,
          fieldPath: "category",
          correctValue: confirmPending.value,
          errorType: "confirmed",
          reviewNote: confirmNote.trim(),
        }),
      });
      if (!res.ok) {
        setError("Couldn't save this confirmation. Reload and try again.");
        return;
      }
      setConfirmPending(null);
      router.refresh();
    } catch {
      setError("Couldn't save this confirmation. Check your connection.");
    } finally {
      setConfirmSaving(false);
    }
  }

  /**
   * Mint a 60-second signed URL for a statement and open it in a new tab.
   *
   * THE ADMIN ROUTE, which is correct here and would be wrong on a customer screen —
   * it authorises by staff role, not by whose lead the file belongs to. That is why
   * CategorizeReviewTable takes a minter rather than calling one itself.
   *
   * The index → path step happens HERE because this route takes a path, while the
   * customer route takes the index directly. Both index into the same list: the
   * batch's own `files`, which is also what `summarizeParsedFiles` aligns its statuses
   * with, so the position a line carries and the position resolved here cannot drift.
   *
   * `window.open` AFTER the await, with the URL in hand: opening a blank tab first and
   * assigning later is the pattern popup blockers treat most kindly, but it also leaves
   * an orphan tab open when minting fails (which it can — the route is fail-closed on
   * audit and returns 503 rather than a URL). A blocked popup is recoverable and
   * visible; a blank tab claiming to be a bank statement is neither.
   */
  async function onOpenSource(fileIndex: number) {
    setError(null);
    // An index with no path is a file the batch lists but Storage has nothing for.
    // `loadBatchReview` already skips those when stamping, so this is belt and braces
    // against a page rendered from one read and clicked after another.
    const path = filePaths[fileIndex];
    if (!path) {
      setError("That statement isn't available any more.");
      return;
    }
    try {
      const res = await fetch("/api/admin/file-url", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ bucket: "bank-statements", path }),
      });
      const data = (await res.json().catch(() => null)) as {
        url?: string;
        error?: string;
      } | null;
      if (!res.ok || !data?.url) {
        setError(messageFor(data?.error, res.status));
        return;
      }
      window.open(data.url, "_blank", "noopener,noreferrer");
    } catch {
      setError("Couldn't open that statement. Check your connection.");
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {error ? <FieldError className="font-medium">{error}</FieldError> : null}
      <CategorizeReviewTable
        review={review}
        onOverride={onOverride}
        onConfirmModel={confirmedModelIds ? onConfirmModel : undefined}
        confirmedModelIds={confirmedModelIds ?? []}
        onOpenSource={onOpenSource}
      />
      <Dialog
        open={confirmPending !== null}
        onOpenChange={(open) => {
          if (!open && !confirmSaving) setConfirmPending(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm the AI answer</DialogTitle>
            <DialogDescription>
              Record that you checked this merchant against its source
              statement. This label is for evaluation and does not change the
              customer’s claim.
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm font-medium">{confirmPending?.merchantKey}</p>
          <div className="space-y-2">
            <Label htmlFor="confirm-note">What did you verify?</Label>
            <Textarea
              id="confirm-note"
              value={confirmNote}
              onChange={(event) => setConfirmNote(event.target.value)}
              maxLength={500}
              placeholder="Describe the source evidence you checked."
            />
            <p className="text-xs text-muted-foreground">
              At least 10 characters.
            </p>
          </div>
          {error ? <FieldError>{error}</FieldError> : null}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setConfirmPending(null)}
              disabled={confirmSaving}
            >
              Cancel
            </Button>
            <Button
              onClick={() => void saveConfirmation()}
              disabled={confirmSaving || confirmNote.trim().length < 10}
            >
              Save confirmation
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open && !saving) setPending(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record this review</DialogTitle>
            <DialogDescription>
              The original AI proposal stays in the audit trail. This correction
              changes the question shown to the customer, not their claim.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="review-error-type">What was wrong?</Label>
              <Select
                value={errorType}
                onValueChange={(value) => setErrorType(String(value))}
                items={REVIEW_ERROR_TYPES}
              >
                <SelectTrigger id="review-error-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {REVIEW_ERROR_TYPES.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="review-note">
                Evidence and correction reason
              </Label>
              <Textarea
                id="review-note"
                value={reviewNote}
                onChange={(event) => setReviewNote(event.target.value)}
                maxLength={500}
                placeholder="What did you verify on the source statement?"
              />
              <p className="text-xs text-muted-foreground">
                At least 10 characters. Avoid copying unnecessary personal
                details.
              </p>
            </div>
          </div>
          {error ? <FieldError>{error}</FieldError> : null}
          <DialogFooter>
            <Button
              variant="outline"
              type="button"
              onClick={() => setPending(null)}
              disabled={saving}
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => void saveReview()}
              disabled={saving || reviewNote.trim().length < 10}
            >
              Save review
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const REVIEW_ERROR_TYPES = [
  { value: "wrong_category", label: "Wrong category" },
  { value: "private_spend", label: "Personal spending" },
  { value: "merchant_identity", label: "Merchant misunderstood" },
  { value: "other", label: "Other" },
  { value: "restored", label: "Restored AI answer" },
];

/** Route codes → staff-facing copy. Branch on the code, never the prose. */
function messageFor(code: string | undefined, status: number): string {
  switch (code) {
    case "not_found":
      return "That batch no longer exists.";
    case "unknown_merchant":
      return "That merchant isn't in this batch any more. Reload the page.";
    case "batch_not_ready":
      return "This batch isn't fully parsed and chained, so its merchants can't be grouped yet.";
    case "lead_missing_tax_year":
      return "This lead has no tax year, so a proposal can't be attributed to a year.";
    case "batch_without_lead":
      return "This batch isn't attached to a lead.";
    case "read_failed":
    case "write_failed":
      return "Couldn't save that just now: nothing was changed. Try again.";
    // Revert, when the batch holds no model proposal for that merchant. Says what to
    // do instead, because the category is still correctable by hand.
    case "no_model_proposal":
      return "There's no AI proposal to go back to for this merchant: set the category directly instead.";
    // Opening a statement. `not_available` means the object is missing from the
    // bucket, which is a different problem from a permissions or audit failure and
    // sends someone to look somewhere else.
    case "not_available":
      return "That statement file isn't in storage any more.";
    // /api/admin/file-url is fail-closed on audit: no audit row, no URL. Worth its own
    // wording — nothing is wrong with the file, and retrying may well work.
    case "audit_unavailable":
      return "Couldn't record that file access, so the statement wasn't opened. Try again.";
    default:
      return status === 403
        ? "You don't have permission to do that."
        : "Couldn't save that. Try again.";
  }
}
