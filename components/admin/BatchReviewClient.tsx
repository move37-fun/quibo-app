"use client";

import { useState } from "react";
import { CategorizeReviewTable } from "@/components/categorize-review/CategorizeReviewTable";
import { FieldError } from "@/components/ui/field";
import type { CategorizeReview } from "@/lib/categorize-review/types";

/** View-only batch review with audited access to each transaction's source file. */
export function BatchReviewClient({
  review,
  filePaths,
}: {
  review: CategorizeReview;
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
  const [error, setError] = useState<string | null>(null);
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
      <CategorizeReviewTable review={review} onOpenSource={onOpenSource} />
    </div>
  );
}

/** File-access route codes distinguish missing files from audit or authority failures. */
function messageFor(code: string | undefined, status: number): string {
  switch (code) {
    case "not_available":
      return "That statement file isn't in storage any more.";
    case "audit_unavailable":
      return "Couldn't record that file access, so the statement wasn't opened. Try again.";
    default:
      return status === 403
        ? "You don't have permission to open that statement."
        : "Couldn't open that statement. Try again.";
  }
}
