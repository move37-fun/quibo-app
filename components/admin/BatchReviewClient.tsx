"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  CategoriseReviewTable,
  type OverrideRequest,
} from "@/components/categorise-review/CategoriseReviewTable";
import { FieldError } from "@/components/ui/field";
import type { CategoriseReview } from "@/lib/categorise-review/types";

/**
 * The admin's writable wrapper around the shared review table.
 *
 * The table itself is audience-agnostic and read-only unless given `onOverride`; this
 * component is what supplies it. When the same view reaches the customer dashboard it
 * gets its own wrapper (or none), rather than this one growing a `role` prop.
 *
 * `router.refresh()` after a successful override rather than local state: the row is
 * APPENDED server-side and the winning proposal is resolved by `summariseProposals`,
 * so re-reading is the only way to show what actually won. Patching local state would
 * be guessing at the server's answer, and it would diverge the moment two admins had
 * the page open.
 */
export function BatchReviewClient({
  batchId,
  review,
  filePaths,
}: {
  batchId: string;
  review: CategoriseReview;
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

  async function onOverride(merchantKey: string, next: OverrideRequest) {
    setError(null);
    try {
      const res = await fetch(
        `/api/admin/bank-statements/${batchId}/proposals`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ merchantKey, ...next }),
        },
      );
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        setError(messageFor(data?.error, res.status));
        return;
      }
      router.refresh();
    } catch {
      setError("Couldn't save that. Check your connection and try again.");
    }
  }

  /**
   * Mint a 60-second signed URL for a statement and open it in a new tab.
   *
   * THE ADMIN ROUTE, which is correct here and would be wrong on a customer screen —
   * it authorises by staff role, not by whose lead the file belongs to. That is why
   * CategoriseReviewTable takes a minter rather than calling one itself.
   *
   * The index → path step happens HERE because this route takes a path, while the
   * customer route takes the index directly. Both index into the same list: the
   * batch's own `files`, which is also what `summariseParsedFiles` aligns its statuses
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
      <CategoriseReviewTable
        review={review}
        onOverride={onOverride}
        onOpenSource={onOpenSource}
      />
    </div>
  );
}

/** Route codes → staff-facing copy. Branch on the code, never the prose. */
function messageFor(code: string | undefined, status: number): string {
  switch (code) {
    case "not_found":
      return "That batch no longer exists.";
    case "unknown_merchant":
      return "That merchant isn't in this batch any more — reload the page.";
    case "batch_not_ready":
      return "This batch isn't fully parsed and chained, so its merchants can't be grouped yet.";
    case "lead_missing_tax_year":
      return "This lead has no tax year, so a proposal can't be attributed to a year.";
    case "batch_without_lead":
      return "This batch isn't attached to a lead.";
    case "read_failed":
    case "write_failed":
      return "Couldn't save that just now — nothing was changed. Try again.";
    // Revert, when the batch holds no model proposal for that merchant. Says what to
    // do instead, because the category is still correctable by hand.
    case "no_model_proposal":
      return "There's no AI proposal to go back to for this merchant — set the category directly instead.";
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
