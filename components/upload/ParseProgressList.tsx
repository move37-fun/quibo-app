"use client";

import { useEffect, useRef, useState } from "react";
import { BlockedDocumentsNotice } from "@/components/dashboard/BlockedDocumentsNotice";
import type { ParseFailureReason } from "@/lib/upload/parse-failure-reason";
import type {
  CustomerFileState,
  ParseProgress,
} from "@/lib/upload/parse-progress";
import { cn } from "@/lib/utils";

/** What the route returns: the projection plus what this request's resume did. */
type WatchedProgress = ParseProgress & { restarted: boolean };

/** How often to ask again while anything is still waiting to be read. */
const POLL_MS = 4_000;

/**
 * A hard stop on a tab left open.
 *
 * NOT a timeframe promise and never shown: nothing on screen changes when it is
 * reached, the component simply stops asking. A tab left open overnight would
 * otherwise poll ~21,000 times.
 */
const MAX_POLLS = 150;

/**
 * What each state says. A Record over the union, so adding a `CustomerFileState`
 * without writing its copy is a compile error rather than a blank row on a
 * customer's screen — the same guard JOURNEY_STATION_COPY uses.
 *
 * ⚠️ `unreadable` and `missing` BOTH OFFER A RE-UPLOAD AND NEITHER OFFERS A RETRY.
 * A parse that failed fails identically on a second run — a password-protected PDF
 * is the clearest case — so a retry button would spend a model call to show the same
 * message. The bank-statement form below this list is the answer, and it already
 * exists.
 *
 * ⛔ `unreadable`'S ENTRY MAKES NO DIAGNOSIS — the action alone. It used to open
 * with "We couldn't read this one", which is FALSE for a `figures_missing` row:
 * every one of a customer's card statements can hit that code while having been
 * transcribed perfectly, so the row told a subbie skimming on a phone that a
 * fine document was unreadable, they re-scanned it, and never sent the summary
 * page that would actually fix it. `REASON_COPY` below is now the ONLY place a
 * failed row diagnoses anything; this Record only ever says what to DO.
 *
 * APOSTROPHES ARE THE LITERAL ’ THROUGHOUT, never `&apos;` — an entity in a JSX text
 * node that opens with a space after an expression and wraps onto a second line
 * makes Turbopack drop the leading space and weld two words together in live copy,
 * and Vitest cannot reproduce it. See .claude/rules/design-system.md.
 */
const STATE_COPY: Record<CustomerFileState, string> = {
  waiting: "Waiting to be read",
  read: "Read and checked",
  unreadable: "Send it again below and we’ll try the new copy",
  missing: "This one didn’t reach us. Send it again below",
};

/**
 * WHY a `failed` file couldn’t be used — the ONE place a failed row makes a
 * diagnosis (see the warning on `STATE_COPY` above, which deliberately makes
 * none). Mapped server-side by `failureReasonFor`
 * (lib/upload/parse-failure-reason.ts) from a closed set of recon codes, so
 * this Record can never render a raw internal code: an unrecognised one always
 * arrives here as `generic`. Every `failed` row carries a `reason` by
 * construction, so no row loses its explanation by this Record existing
 * separately from `STATE_COPY`.
 *
 * ⚠️ `figures_missing` reads "we could not CHECK it", not "we could not read
 * it" — that distinction is the whole reason this Record exists. It is the
 * case every one of a customer's card statements can hit: transcribed fine,
 * simply missing the balance the reconciliation check needs.
 *
 * ⚠️ `generic` covers `transport_failed` and `file_unavailable` too — both
 * failures at OUR end (the model call failed; we could not read the file back
 * out of storage), never evidence the document itself was unreadable. Its
 * copy must not assert anything about the document or imply the subbie did
 * anything wrong.
 *
 * ⚠️ `wrong_document` is mapped from `invalid_response`, which fires BOTH on a
 * genuine document-kind mismatch AND when the model returns a malformed
 * response about a perfectly good statement — `ParseResult` carries only a
 * free-text `error` with a `source_mismatch:` prefix convention, so this
 * boundary cannot currently tell the two apart (and this module must not
 * change lib/statement-parse/ to make it able to). The copy below asserts only
 * what we actually know — that we could not tell what the document is — which
 * is true under both causes. A distinct `source_mismatch` recon code would let
 * this go back to asserting the mismatch directly; that is a deliberate
 * follow-up, not an oversight.
 */
const REASON_COPY: Record<ParseFailureReason, string> = {
  figures_missing:
    "This one does not show both a previous and a new balance, so we could not check it adds up. Please send the summary page too.",
  does_not_add_up:
    "The payments on this one do not add up to the balances shown, so a page may be missing.",
  unreadable_pages:
    "Some of the pages were too blurry to read. A clear PDF from your banking app works best.",
  wrong_document:
    "We could not tell what kind of document this is. Please check it is a bank or credit card statement and send it again.",
  generic:
    "Something went wrong on our end while we were checking this one. Please send it again and we will take another look.",
};

/**
 * "How far have you got with my statements?" — the watched per-file list.
 *
 * ---------------------------------------------------------------------------
 * THIS IS WHERE THE PRODUCT'S CLAIM LANDS, NOT A PROGRESS WIDGET.
 * ---------------------------------------------------------------------------
 * The subbie reviews their spending as question cards, not as a line-level table, so
 * they never see the underlying transactions — which means the "AI did this for you"
 * transparency has to be carried here, in real figures: files read, payments found,
 * merchants grouped. The sub-line is also the AI disclosure itself. The consent tick
 * box at upload says only "so we can store and check your statements"; this is where
 * a subbie is told that an AI reads them, and that the check is theirs.
 *
 * ⛔ NO PERCENTAGE, NO PROGRESS BAR, NO SPINNER-AS-PROGRESS. A file is unparsed or
 * parsed; there is no fraction inside one to report, and inventing one would promise
 * precision the pipeline cannot produce.
 *
 * ⛔ NO "KEEP THIS TAB OPEN". The pipeline is entirely server-side —
 * `kickOffStatementPipeline` is awaited inside the upload route and every later hop
 * is a server-to-server POST — so closing the tab changes nothing, and a warning
 * would state a dependency that does not exist. Polling is how this SCREEN learns
 * what happened, not how the work gets done.
 *
 * ⛔ NO TIMEFRAME. `CASE_RESPONSE_TIME` is null until somebody sets one.
 *
 * IT RENDERS NOTHING ON EVERY FAILURE, for the reason `loadCaseArtefacts` gives: an
 * empty list reads as "nothing has happened", which to someone whose statements were
 * read last week says we lost them. Absent is strictly better.
 */
/**
 * The credential this list runs on. A token and nothing else: the `leadId` arm
 * was the calculator's, and the calculator no longer has a screen past capture.
 */
export type ParseProgressCredential = { token: string };

/**
 * Whether this instance may send the subbie onward on its own.
 *
 * ⛔ THE OPT-OUT IS A PLAIN BOOLEAN, NOT A CALLBACK. Both pages that pass it
 * are SERVER COMPONENTS, and any function crossing that boundary throws at
 * render as the masked React error #441, invisible to both tsc and the jsdom
 * suite.
 *
 * ⚠️ IT DEFAULTS TO `true` AND NOTHING IN PRODUCTION TAKES THAT DEFAULT ANY MORE.
 * The default was written for the calculator's done screen, which Stage 1
 * deleted along with every other calculator step past capture, so both
 * remaining mounters (`/upload/[token]` and `/upload/[token]/bank`) pass
 * `false`. It is kept rather than flipped because auto-advance is the behaviour
 * a subbie asked for and the next non-station mounter should get it without
 * remembering to opt in. Read a bare `<ParseProgressList token=… />` as a
 * deliberate request to hand the subbie onward, not as an oversight.
 *
 * ⚠️ WHY EITHER PAGE WANTS IT OFF. Categorisation reads `done` for the whole of
 * the common returning state, so a page that auto-advances on mount bounces
 * straight back out to /questions the moment it loads. That made both of the
 * rail's new document links visible no-ops and put the bank upload form —
 * credit-card drop zone included — out of reach for every returning subbie.
 * Nothing is lost by switching it off there: the explicit "Check what we found"
 * anchor below still offers the questions page, and the rail's own `questions`
 * station is a second, consistent route to it.
 */
type ParseProgressAutoAdvance = {
  autoAdvance?: boolean;
};

/**
 * "Sent 10 September 2026", or nothing when the marker carried no usable time.
 *
 * The wording matches `CaseDocuments` on the signed-in dashboard deliberately: the
 * two surfaces describe the same documents, and a subbie may well see both.
 */
function formatSentDate(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return `Sent ${date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  })}`;
}

/** Is there anything left for a later poll to discover? */
function outstanding(p: WatchedProgress | null): boolean {
  if (!p) return false;
  // ⚠️ THE CATEGORISE HALF IS NOT OPTIONAL. Polling used to stop as soon as every
  // file was read, which was right when reading was all this screen reported. With
  // a categorise line below the list, stopping there freezes it on "sorting" and it
  // never reaches "sorted" — the batch finishes and the screen never says so.
  return (
    p.files.some((f) => f.state === "waiting") || p.categorised === "running"
  );
}

export function ParseProgressList(
  props: ParseProgressCredential & ParseProgressAutoAdvance,
) {
  // Destructured with its default here, so the flag is read once and every
  // existing call site keeps auto-advancing without passing anything.
  const { autoAdvance = true } = props;
  const [progress, setProgress] = useState<WatchedProgress | null>(null);
  /** True between pressing "Check again" and that request answering. */
  const [checking, setChecking] = useState(false);
  /**
   * "Check again", as a handle on the RUNNING poll loop rather than a second fetch
   * path beside it. The effect publishes a closure here that clears the pending
   * timer, resets the `polls` ceiling and ticks immediately.
   *
   * A ref and not an effect dependency: an unused dep is what Biome's
   * useExhaustiveDependencies calls out, and re-running the whole effect to make one
   * request would tear down and rebuild a loop that is working.
   */
  const restartRef = useRef<(() => void) | null>(null);

  /**
   * Sent forward exactly once. The poll keeps returning "done", so without this
   * ref every subsequent tick would re-trigger the navigation below. `handingOver`
   * is the rendered half of the same fact: it is what the tests can see, since
   * jsdom will not let them observe the navigation itself (see the effect below).
   */
  const advanced = useRef(false);
  const [handingOver, setHandingOver] = useState(false);

  // Destructured to a PRIMITIVE before the effect, never passed as the props
  // object: a `{ token }` literal would be a new reference on every render and
  // would restart the poll loop continuously.
  const { token } = props;

  useEffect(() => {
    let canceled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let polls = 0;

    const tick = async () => {
      // Once the auto-advance effect below has requested navigation, further
      // polling only wastes requests and, on a slow navigation, keeps
      // re-rendering a screen the subbie is already leaving.
      if (advanced.current) return;
      polls += 1;
      try {
        const response = await fetch("/api/upload/parse-status", {
          method: "POST",
          headers: { "content-type": "application/json" },
          // IN THE BODY, NEVER THE URL: a token in a query string would land in
          // edge logs and in the document URL's neighbourhood for no gain.
          body: JSON.stringify({ token }),
        });
        if (!response.ok) return;
        const body = (await response.json()) as {
          progress?: WatchedProgress | null;
        };
        if (canceled) return;

        const next = body?.progress ?? null;
        setProgress(next);

        // Only while something is still outstanding. A finished batch stops the
        // poll on its own, so a subbie who leaves the page open costs nothing.
        if (outstanding(next) && polls < MAX_POLLS)
          timer = setTimeout(tick, POLL_MS);
      } catch {
        // Absent is the fallback, and the poll stops: a browser that cannot reach
        // us will not be helped by asking every four seconds.
      } finally {
        // In `finally`, so a non-ok response and a thrown fetch both release the
        // button. Leaving it disabled would strand the one control that recovers
        // this screen exactly when the screen is failing.
        if (!canceled) setChecking(false);
      }
    };

    // Published for the button. It resets `polls` as well as clearing the pending
    // timer, so a screen that had reached MAX_POLLS gets a whole fresh cycle rather
    // than one lonely request — a tab left open overnight is exactly where this
    // button earns its place.
    restartRef.current = () => {
      if (timer) clearTimeout(timer);
      polls = 0;
      setChecking(true);
      void tick();
    };

    void tick();
    return () => {
      canceled = true;
      restartRef.current = null;
      if (timer) clearTimeout(timer);
    };
    // `restartRef` is deliberately ABSENT: a ref's identity is stable for the life
    // of the component, so Biome's useExhaustiveDependencies treats listing it as an
    // unnecessary dependency. The token is the only thing that may restart this
    // loop.
  }, [token]);

  useEffect(() => {
    if (advanced.current) return;
    // A station page opts out: it IS the destination the subbie chose, so
    // sending them on would make its own link a no-op and its form unreachable.
    // See ParseProgressAutoAdvance above.
    if (!autoAdvance) return;
    // Guards an empty token. TypeScript forecloses every OTHER way to reach
    // this line without one now that `ParseProgressCredential` is token-only,
    // so this is defensive against an empty string rather than a reachable
    // no-token case: do not delete it as dead, and there is no test that can
    // exercise it, because the type gives no way to construct one.
    if (!token) return;
    if (progress?.categorised !== "done") return;
    advanced.current = true;
    setHandingOver(true);
    // A DOCUMENT navigation, for the same reason the CTA below is an <a> and not
    // a <Link>: this URL is the credential, and a soft navigation would carry a
    // resident Meta Pixel onto it (see the CTA's own comment further down).
    window.location.assign(`/upload/${encodeURIComponent(token)}/questions`);
  }, [progress?.categorised, token, autoAdvance]);

  if (!progress) return null;

  /**
   * CIS statements have no parse pipeline, so this half is a plain receipt: names and
   * a date, with no state and nothing to poll for.
   *
   * ⚠️ IT IS GATED SEPARATELY FROM THE BANK HALF ON PURPOSE. A subbie can have sent
   * CIS statements and no bank statements at all, which is exactly the case that used
   * to render nothing; and the bank half's own heading and AI disclosure are claims
   * about reading, so showing them over an empty list would promise work that is not
   * happening.
   */
  const cis = progress.cis;
  const hasBank = progress.files.length > 0;

  // Absent is strictly better than an empty card, the rule this component already
  // follows on every failure.
  if (!cis && !hasBank) return null;

  /**
   * The list's row identity, named once here rather than reached for inside the JSX.
   *
   * THE POSITION IS THE IDENTITY, and that is a fact about the data rather than a
   * shortcut: `progress.files` is index-aligned with the batch's own file list — the
   * alignment `summarizeParsedFiles` and `buildParseProgress` both preserve
   * deliberately — so it is fixed-length, never reordered and never spliced, and
   * position i is the same document on every poll.
   *
   * The filename alone cannot serve, because two files in one batch can share a name
   * ("march.pdf" from two accounts), and colliding keys would swap two rows' state.
   */
  const rows = progress.files.map((file, i) => ({
    ...file,
    key: `${i}-${file.name}`,
  }));

  const cisSent = cis ? formatSentDate(cis.receivedAt) : null;
  // Keyed outside the JSX, for the reason the bank rows are: position is the
  // identity, because two statements in one submission can share a name.
  const cisRows = (cis?.files ?? []).map((file, i) => ({
    ...file,
    key: `${i}-${file.name}`,
  }));

  return (
    <div className="space-y-6">
      {cis && (
        <section
          data-slot="cis-received"
          aria-label="CIS statements we have"
          className="border-border bg-card rounded-xl border p-5"
        >
          {/* The same heading the signed-in dashboard uses, so the two surfaces
              cannot describe the same documents differently. */}
          <h2 className="text-lg font-semibold">CIS statements</h2>
          {cis.files.length > 0 ? (
            <>
              {cisSent && (
                <p className="text-muted-foreground mt-2 text-sm">{cisSent}</p>
              )}
              <ul className="mt-4 space-y-2">
                {cisRows.map((file) => (
                  <li
                    key={file.key}
                    className="border-border border-b pb-2 text-sm font-medium last:border-b-0 last:pb-0"
                  >
                    {file.name}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            // The row proved the arrival and the storage listing did not answer.
            // Naming nothing is right; saying nothing would read as "we never got
            // them", which is the failure this whole section exists to remove.
            <p className="text-muted-foreground mt-2 text-sm">
              We’ve got your CIS statements{cisSent ? `. ${cisSent}` : "."}
            </p>
          )}
        </section>
      )}

      {hasBank && (
        <section
          data-slot="parse-progress"
          aria-label="Reading your statements"
          className="border-border bg-card rounded-xl border p-5"
        >
          <h2 className="text-lg font-semibold">Reading your statements</h2>

          {/* THE AI DISCLOSURE, and the sentence that makes it defensible.
          Categorisation emits a proposal and never a claim — only the questions step
          produces a confirmed one — so "you check them" is a property of the type
          system, not a reassurance. Do not soften it into a general statement about
          AI, and do not drop the second half. */}
          <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
            Our AI reads every statement you send, finds the payments that count
            and suggests a category for each one. You check them: nothing goes
            on your return until you say so.
          </p>

          {/* THE PARTIAL-BATCH DISCLOSURE, ABOVE THE COUNTS ON PURPOSE. Once one
          document family's own chain joins, the counts just below are computed
          from that family ALONE — a blocked family no longer discards a usable
          one (Task 2, 15 Sep 2026) — so without this a subbie with 11 good card
          statements and 1 bad one would read "17 of 18 statements read" next to
          a spend total built from 6 bank files, with nothing saying so. Renders
          nothing when nothing was blocked. Same component and the same
          `BlockedFamily` shape the dashboard's question doors use, so this
          screen and those two cannot drift about what "blocked" means. */}
          <div className="mt-3">
            {/* `?? []`, not a bare read: a tab left open across a deploy polls the
            OLD route shape until it next reloads, same as `cis`/`categorised`
            below tolerate an older response rather than throwing on one. */}
            <BlockedDocumentsNotice
              blockedFamilies={progress.blockedFamilies ?? []}
              reviewHref={`/upload/${encodeURIComponent(token)}/bank`}
            />
          </div>

          {progress.read > 0 && (
            <p className="mt-3 text-sm font-medium">
              {progress.read} of {progress.total} statements read
            </p>
          )}
          {/* Only once there is something to report. A family's spend reaches this
          total only once ITS OWN files have all reconciled AND its own chain
          joins — a blocked family no longer blocks a usable one (Task 2, 15 Sep
          2026: no gate moved, no tolerance introduced) — so a zero here still
          reads as "nothing usable yet" rather than "not yet reached". */}
          {progress.merchants > 0 && (
            <p className="text-muted-foreground mt-1 text-sm">
              {progress.spendLines} payments found, grouped into{" "}
              {progress.merchants} places you buy from
            </p>
          )}

          <ul className="mt-4 space-y-2">
            {rows.map((file) => (
              <li
                key={file.key}
                className="border-border flex flex-col gap-0.5 border-b pb-2 last:border-b-0 last:pb-0"
              >
                <span className="text-sm font-medium">{file.name}</span>
                <span
                  className={cn(
                    "text-xs",
                    file.state === "read" || file.state === "waiting"
                      ? "text-muted-foreground"
                      : "text-destructive",
                  )}
                >
                  {STATE_COPY[file.state]}
                </span>
                {/* WHY, alongside the "send it again" call to action above —
                never in place of it. Only a `failed` file carries a reason;
                `missing` never does, since nothing was ever read to have a
                reason about. */}
                {file.reason && (
                  <span className="text-muted-foreground text-xs">
                    {REASON_COPY[file.reason]}
                  </span>
                )}
              </li>
            ))}
          </ul>

          {/* THE CATEGORISE STAGE, as ONE LINE FOR THE WHOLE BATCH — never a per-row
          badge. Categorising runs once over every file's grouped payments, so
          "this statement has been categorised" is not a fact that exists; see
          CategorizeState in lib/upload/parse-progress.ts.

          `pending` and `unknown` both render NOTHING, for different reasons that
          land in the same place: pending has nothing to report yet, and unknown
          could not read the table and may not guess.

          ⚠️ "Ready for you to check" is the strongest claim available here.
          Categorisation emits proposals and never claims; only the questions step
          confirms one. Do not upgrade this copy to say anything is agreed, applied,
          or on the return. */}
          {progress.categorised === "running" && (
            <p className="text-muted-foreground mt-4 text-sm" role="status">
              Sorting the payments we found into categories…
            </p>
          )}
          {progress.categorised === "done" && (
            <p className="mt-4 text-sm font-medium" role="status">
              {progress.merchants > 0
                ? `Sorted into categories: ${progress.merchants} places ready for you to check`
                : "Sorted into categories: ready for you to check"}
            </p>
          )}

          {/* THE AUTO-ADVANCE HANDOVER. A subbie who waited said "if it just
          automatically sends you to that page once they have been analysed
          that would prevent people thinking 'what am I meant to do now'" — this
          is that. jsdom cannot observe the `window.location.assign` call above,
          so this line is the observable half of the same event: it renders in
          lockstep with the navigation request, sent only once via `advanced`. */}
          {handingOver && (
            <p className="mt-4 text-sm font-medium" role="status">
              Ready. Taking you to your questions.
            </p>
          )}

          {/* THE ENDING — the answer to "nothing happened".
          Until this link existed, the line above was the last thing that ever
          happened to a subbie on this screen: they were told N places were
          ready to check and given nothing to check them with. Gabriel, 10 Sep
          2026, on reaching exactly that state: *"That was it."*

          ⛔ TOKEN CREDENTIAL ONLY, and now the only credential this component
          ever holds: the `leadId` arm was the calculator's, and the calculator
          no longer has a screen past capture that could hold one. The
          destination is `/upload/<token>/questions`, which proves ownership by
          the token — a lead id was never that proof, which is why removing it
          removed no upgrade path.

          ⛔ A RELATIVE HREF, and `<a>` rather than <Link>. This page carries the
          token in its own URL, and the Meta Pixel reads the full document URL on
          load with no uninstall API — a SOFT navigation would carry a resident
          pixel onto the destination and send the credential to Meta, undoing the
          leak PR #526 closed. `/upload` is in CONSENT.CREDENTIAL_ROUTE_PREFIXES
          so the pixel is suppressed on both ends, and a document navigation keeps
          it that way.

          ⚠️ `&& token` GUARDS AN EMPTY STRING, NOT A MISSING CREDENTIAL. The
          type forecloses every other way to reach a falsy token here — keep it
          rather than reading it as dead narrowing left over from the leadId
          arm. */}
          {progress.categorised === "done" && token && (
            <a
              href={`/upload/${encodeURIComponent(token)}/questions`}
              className="bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-ring/50 mt-4 inline-flex items-center justify-center rounded-lg px-4 py-2 text-sm font-semibold"
            >
              Check what we found
            </a>
          )}

          {/* THE ONE MANUAL CONTROL, and it is deliberately NOT a re-parse.
          A file that failed to parse fails identically on a second run, and
          re-sending it is a fresh disclosure of the subbie's bank statement to a
          third-party processor — so the two failure states above offer a re-upload
          instead, which is the action that can actually succeed.

          What this DOES do is real: every poll calls `resumeBatch` server-side, so
          pressing it picks up a batch whose next hop was dropped. That is the exact
          failure that strands a batch part-read (staging, 9 Sep 2026: 14 of 24),
          and it is why the button is offered only while something is still
          outstanding — once everything is read and sorted there is nothing left for
          it to find, and a button that cannot change anything is a lie about
          control. */}
          {outstanding(progress) && (
            <button
              type="button"
              onClick={() => restartRef.current?.()}
              disabled={checking}
              className="border-border text-foreground hover:bg-muted mt-4 rounded-lg border px-3 py-2 text-sm font-medium disabled:opacity-60"
            >
              {checking ? "Checking…" : "Check again"}
            </button>
          )}

          {/* TRUE ONLY WHEN A HOP WAS ACTUALLY DISPATCHED — the route sets `restarted`
          from the resume's own outcome. A batch past the hop ceiling gets no line
          here, because nothing automatic is coming and ops has been alerted instead. */}
          {progress.restarted && (
            <p className="text-muted-foreground mt-4 text-sm" role="status">
              This was taking longer than usual, so we’ve just picked it back
              up.
            </p>
          )}
        </section>
      )}
    </div>
  );
}
