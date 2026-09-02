"use client";

import { createContext, type ReactNode, useContext, useMemo } from "react";

/**
 * "Open the statement this payment came from", made available to the whole
 * customer dashboard.
 *
 * WHY THE SUBBIE GETS THIS AT ALL. Aaron approved per-merchant-group confirmation on
 * 7 Aug 2026 on the condition that the individual payments behind a group can be
 * expanded before anyone answers for it, and his 10 Aug ruling adds that the customer
 * must be able to see how each payment has been dealt with before authorising. Both
 * are about the figures. This is the next step down: the DOCUMENT the figures were
 * transcribed from, so a subbie who does not recognise a line can check it against
 * their own statement rather than taking our transcription on trust.
 *
 * A CONTEXT RATHER THAN A PROP, and not to save typing. Every payment list on this
 * surface is rendered by `GroupLines`, which is mounted at eight call sites spread
 * across `QuestionRunner`'s question components and `AuthorisationSummary` — none of
 * which have anything to do with documents. Threading an opener through them would put
 * file access into the signature of every question type in the flow, and the next
 * question type added would silently render payments with no link. Which case and
 * which batch is a fact about the PAGE, so the page supplies it once.
 *
 * `null` IS A FIRST-CLASS VALUE. With no batch — a labour-only subbie, or a batch not
 * yet reconciled — there is no document to address, and `GroupLines` then renders
 * exactly what it did before: the count, the dates and the amounts, with no link.
 */

/**
 * Open the statement at `fileIndex` in the case's batch.
 *
 * Resolves once the document has been opened. REJECTS with customer-facing copy in
 * `Error.message` when it could not be — the caller renders that message and nothing
 * else, so no route wording ever reaches the screen.
 */
export type StatementOpener = (fileIndex: number) => Promise<void>;

const StatementOpenerContext = createContext<StatementOpener | null>(null);

/** The page's opener, or null when there is no document to open. */
export function useStatementOpener(): StatementOpener | null {
  return useContext(StatementOpenerContext);
}

export function StatementOpenerProvider({
  leadId,
  batchId,
  children,
}: {
  /** The case. Re-checked server-side against the session's own verified email. */
  leadId: string;
  /**
   * The batch a `sourceFileIndex` indexes into, or null when there isn't one.
   *
   * Null covers every state that is not `ready` in `loadCaseProposals` — no upload at
   * all, or statements still being processed. Deliberately not defaulted to anything:
   * an index into the wrong batch would open a real document belonging to the right
   * customer, which is the one failure nothing on screen would reveal.
   */
  batchId: string | null;
  children: ReactNode;
}) {
  const opener = useMemo<StatementOpener | null>(() => {
    if (!batchId) return null;

    return async (fileIndex: number) => {
      // THE CUSTOMER ROUTE, and the reason this file exists rather than the admin
      // minter being reused: /api/admin/file-url authorises by staff role and takes a
      // storage path, so pointing a subbie's screen at it would be both a privilege
      // check that cannot pass and a client-named capability. This one takes the batch
      // id and an index, re-derives the lead from the session's own verified email,
      // and resolves the path itself.
      const res = await fetch("/api/dashboard/documents/file-url", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          leadId,
          groupId: batchId,
          kind: "statement",
          index: fileIndex,
        }),
      }).catch(() => null);

      const data = res
        ? ((await res.json().catch(() => null)) as {
            url?: string;
            error?: string;
          } | null)
        : null;

      if (!res?.ok || !data?.url) {
        throw new Error(messageFor(data?.error, res?.status));
      }

      // AFTER the await, with the URL in hand. Opening a blank tab first is what popup
      // blockers treat most kindly, but it leaves an orphan tab when minting fails —
      // and it can fail, since the route is fail-closed on its audit row. A blocked
      // popup is visible and recoverable; a blank tab claiming to be a bank statement
      // is neither.
      window.open(data.url, "_blank", "noopener,noreferrer");
    };
  }, [leadId, batchId]);

  return (
    <StatementOpenerContext.Provider value={opener}>
      {children}
    </StatementOpenerContext.Provider>
  );
}

/**
 * Route outcome → copy for the subbie.
 *
 * Branches on the CODE and never renders `data.error` itself: the route's own strings
 * ("Not found.", "Invalid request.") describe the request, not the person's document,
 * and one of them is the deliberate 404 that must not confirm whether a case exists.
 */
function messageFor(
  code: string | undefined,
  status: number | undefined,
): string {
  if (code === "unavailable") {
    return "We can't open that statement — it looks like the file is no longer there. Let us know and we'll sort it.";
  }
  // Fail-closed on the audit row: nothing is wrong with the file, and retrying works.
  if (code === "audit_unavailable") {
    return "We couldn't open that just now. Please try again in a moment.";
  }
  if (status === 401) {
    return "Please sign in again to open your statement.";
  }
  return "We couldn't open that statement. Check your connection and try again.";
}
