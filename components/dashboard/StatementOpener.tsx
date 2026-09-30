"use client";

import { createContext, type ReactNode, useContext, useMemo } from "react";
import type { StatementSourceType } from "@/lib/bank-statements/parsed-store";
import type { CaseOwnership } from "@/lib/upload/case-ownership";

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
 * across `QuestionRunner`'s question components and `AuthorizationSummary` — none of
 * which have anything to do with documents. Threading an opener through them would put
 * file access into the signature of every question type in the flow, and the next
 * question type added would silently render payments with no link. Which case and
 * which batch is a fact about the PAGE, so the page supplies it once.
 *
 * `null` IS A FIRST-CLASS VALUE. With no batch — a labour-only subbie, or a batch not
 * yet reconciled — there is no document to address, and `GroupLines` then renders
 * exactly what it did before: the count, the dates and the amounts, with no link.
 *
 * ⚠️ IT IS MOUNTED ON THE TOKEN JOURNEY TOO SINCE 22 SEP 2026. That page used to
 * pass `batchId={null}` deliberately, because this route was session-only. The
 * route now takes the same `CaseOwnership` proof as the rest of the journey, so
 * the page passes its real batch. The reasoning for the reversal lives on the
 * route, which is where the disclosure actually happens.
 */

/**
 * Open the statement at `fileIndex` in its source batch.
 *
 * Resolves once the document has been opened. REJECTS with customer-facing copy in
 * `Error.message` when it could not be — the caller renders that message and nothing
 * else, so no route wording ever reaches the screen.
 */
export type StatementOpener = (
  fileIndex: number,
  sourceBatchId?: string | null,
) => Promise<void>;

const StatementOpenerContext = createContext<StatementOpener | null>(null);

/**
 * The documents behind each contributing batch, by source file index.
 *
 * ⛔ A SEPARATE CONTEXT FROM THE OPENER, not a field on it, because the two are
 * independently absent. A batch can be openable with no names to hand (an
 * older page that has not been taught to pass them) and, in principle,
 * nameable with no opener. Folding them together would make one of those
 * states unrepresentable and the other a lie.
 */

const StatementNamesContext = createContext<
  ReadonlyMap<string, readonly string[]>
>(new Map());
const StatementFamiliesContext = createContext<
  readonly (StatementSourceType | null)[]
>([]);
const StatementFamiliesByBatchContext = createContext<
  ReadonlyMap<string, readonly (StatementSourceType | null)[]>
>(new Map());

export function useStatementFileFamilies(): readonly (StatementSourceType | null)[] {
  return useContext(StatementFamiliesContext);
}

export function useStatementFileFamiliesByBatch(): ReadonlyMap<
  string,
  readonly (StatementSourceType | null)[]
> {
  return useContext(StatementFamiliesByBatchContext);
}

/** The page's opener, or null when there is no document to open. */
export function useStatementOpener(): StatementOpener | null {
  return useContext(StatementOpenerContext);
}

/**
 * What the document at `fileIndex` is called, or null when the page did not
 * say.
 *
 * ⚠️ NULL IS A REAL ANSWER AND CALLERS MUST HANDLE IT. The name comes from the
 * page, and a page mounted before this shipped supplies none; the two call
 * sites fall back to the word "Statement", which is what they both said
 * before. An index past the end is the same case, deliberately: a list that
 * has drifted out of step with the batch must not name the wrong document.
 */
export function useStatementName(
  fileIndex: number | null,
  sourceBatchId?: string | null,
): string | null {
  const names = useContext(StatementNamesContext);
  if (fileIndex === null) return null;
  return names.get(sourceBatchId ?? "")?.[fileIndex] ?? null;
}

/** Supply the same per-payment source controls from either a case or a local preview. */
export function StatementSourceProvider({
  opener,
  fileNames,
  fileFamilies = [],
  sourceBatches = [],
  children,
}: {
  opener: StatementOpener | null;
  fileNames: readonly string[];
  fileFamilies?: readonly (StatementSourceType | null)[];
  sourceBatches?: readonly {
    batchId: string;
    fileNames: readonly string[];
    fileFamilies?: readonly (StatementSourceType | null)[];
  }[];
  children: ReactNode;
}) {
  const namesByBatch = useMemo(() => {
    const names = new Map<string, readonly string[]>([["", fileNames]]);
    for (const source of sourceBatches)
      names.set(source.batchId, source.fileNames);
    return names;
  }, [fileNames, sourceBatches]);
  const familiesByBatch = useMemo(() => {
    const families = new Map<string, readonly (StatementSourceType | null)[]>();
    for (const source of sourceBatches)
      if (source.fileFamilies)
        families.set(source.batchId, source.fileFamilies);
    return families;
  }, [sourceBatches]);
  return (
    <StatementOpenerContext.Provider value={opener}>
      <StatementNamesContext.Provider value={namesByBatch}>
        <StatementFamiliesContext.Provider value={fileFamilies}>
          <StatementFamiliesByBatchContext.Provider value={familiesByBatch}>
            {children}
          </StatementFamiliesByBatchContext.Provider>
        </StatementFamiliesContext.Provider>
      </StatementNamesContext.Provider>
    </StatementOpenerContext.Provider>
  );
}

export function StatementOpenerProvider({
  ownership,
  batchId,
  fileNames = [],
  sourceBatches = [],
  fileFamilies = [],
  children,
}: {
  /**
   * How this page proves it may read the case's documents: a signed-in
   * session, or the holder of the upload link.
   *
   * ⚠️ A CLAIM, NEVER A CREDENTIAL CHECK. The route re-derives the lead from
   * the verified session email, or from the token, and never from anything a
   * body asserts — see `lib/upload/case-ownership.ts`.
   */
  ownership: CaseOwnership;
  /**
   * The batch a `sourceFileIndex` indexes into, or null when there isn't one.
   *
   * Null covers every state that is not `ready` in `loadCaseProposals` — no upload at
   * all, or statements still being processed. Deliberately not defaulted to anything:
   * an index into the wrong batch would open a real document belonging to the right
   * customer, which is the one failure nothing on screen would reveal.
   */
  batchId: string | null;
  /**
   * The batch's file names, in `sourceFileIndex` order. Optional: a page that
   * cannot cheaply produce them still gets a working opener, and the controls
   * fall back to the word "Statement".
   */
  fileNames?: readonly string[];
  sourceBatches?: readonly {
    batchId: string;
    fileNames: readonly string[];
    fileFamilies?: readonly (StatementSourceType | null)[];
  }[];
  fileFamilies?: readonly (StatementSourceType | null)[];
  children: ReactNode;
}) {
  const namesByBatch = useMemo(() => {
    const names = new Map<string, readonly string[]>([["", fileNames]]);
    for (const source of sourceBatches)
      names.set(source.batchId, source.fileNames);
    return names;
  }, [fileNames, sourceBatches]);
  const opener = useMemo<StatementOpener | null>(() => {
    if (!batchId) return null;

    return async (fileIndex: number, sourceBatchId?: string | null) => {
      if (sourceBatchId && !namesByBatch.has(sourceBatchId))
        throw new Error(
          "We couldn't identify that statement. Please refresh and try again.",
        );
      const resolvedBatchId = sourceBatchId ?? batchId;
      // Reserve the tab during the click. Opening after the signed-URL request
      // completes loses the browser's user gesture and can be popup-blocked.
      const tab = window.open("about:blank", "_blank");
      if (!tab)
        throw new Error(
          "Your browser blocked the new tab. Allow pop-ups and try again.",
        );
      tab.opener = null;
      try {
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
            ownership,
            groupId: resolvedBatchId,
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

        tab.location.replace(data.url);
      } catch (cause) {
        tab.close();
        throw cause;
      }
    };
  }, [ownership, batchId, namesByBatch]);

  return (
    <StatementSourceProvider
      opener={opener}
      fileNames={fileNames}
      fileFamilies={fileFamilies}
      sourceBatches={sourceBatches}
    >
      {children}
    </StatementSourceProvider>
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
    return "We can't open that statement: it looks like the file is no longer there. Let us know and we'll sort it.";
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
