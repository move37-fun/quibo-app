"use client";

/**
 * Drives the per-file statement-parse loop shared by every document type — bank
 * statements (via StatementParseRunner) and CIS statements alike.
 *
 * ---------------------------------------------------------------------------
 * ONE FILE AT A TIME. NEVER FAN OUT.
 * ---------------------------------------------------------------------------
 * MAX_BANK_STATEMENT_FILES is 12 (a full tax year) for the bank door;
 * MAX_STATEMENT_FILES is 24 for the CIS door — and the reasoning is STRONGER for CIS,
 * not weaker: 24 sequential Opus-5 calls at `effort: "high"` is a genuinely long run
 * with the tab open. Either way, sequential requests can exceed Cloudflare's ~100s
 * origin timeout if fanned out in one — which is why each route parses ONE file per
 * request. This loop awaits each file before starting the next. Sequential rather than
 * concurrent is also what makes Stop meaningful (one file in flight) and what keeps the
 * model's rate limits out of the picture; the bottleneck is the model, so concurrency
 * buys little and costs both.
 *
 * ---------------------------------------------------------------------------
 * IT SKIPS WHAT ALREADY RECONCILED — AND SO DOES THE ROUTE.
 * ---------------------------------------------------------------------------
 * Every parse re-transmits a customer's statement to a third-party processor, and a
 * sent document cannot be recalled. So the batch button walks only the outstanding files
 * (unparsed, failed, and never a path-less one), and re-running a reconciled file is a
 * per-file action behind a confirm that names the cost. That rule is enforced AGAIN in
 * the route (409 `already_reconciled` unless `force: true`), because this component is
 * one caller among several — curl still works, and two open tabs are two callers.
 *
 * Stop halts the loop AFTER the file in flight, never mid-request: a request already sent
 * cannot be unsent. Closing the tab does the same thing, and no beforeunload warning is
 * shown — every completed file is already durable in the relevant parsed table
 * (parsed_statements for bank, parsed_cis_statements for CIS), so pressing Parse again
 * simply resumes on what is left.
 */

import { Sparkles, Square } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Button } from "@/components/ui/button";
import type { FileReport, ParseFileView } from "@/lib/admin/parse-view";

/** Summary and action for a file, for alternate layouts within a client component. */
export interface ParseRowView {
  file: ParseFileView;
  index: number;
  label: { text: string; tone: "ok" | "bad" };
  /** Compact table status; diagnostics remain in label for the detail modal. */
  status: string;
  action: React.ReactNode;
}

/** Live state for one file, layered over the server-rendered status. */
type LiveState =
  | { kind: "parsing" }
  | { kind: "done"; report: FileReport }
  | { kind: "error"; message: string };

/**
 * Failure copy by server error CODE — never the server's human prose, which gets
 * reworded. Mirrors UploadLinkButton's messageFor.
 */
function messageFor(code: string | undefined, status: number): string {
  switch (code) {
    case "execution_unavailable":
      return "Could not register this parse. Check the batch processing status.";
    case "execution_unfinished":
      return "The parse has incomplete saved evidence. Check its request and result before retrying.";
    case "audit_unavailable":
      return "Can't log this. Retry";
    case "not_configured":
      return "ANTHROPIC_API_KEY isn't set";
    case "read_failed":
      // True of either read the CIS route can fail on (the document itself, or its
      // parsed rows) as well as the bank route's one — never named more specifically,
      // since the caller can't tell which read failed from the code alone.
      return "Can't check this file's parse state. Retry";
    case "already_reconciled":
      return "Already parsed (another tab got there first)";
    case "not_found":
      // Both routes 404 this way for an unknown document/batch id, distinct from the
      // flag-off 404 the default branch below assumes. Falling through to "Parsing is
      // off in this environment" here would be a confidently wrong diagnosis: the
      // transport IS on, the id just doesn't resolve to anything.
      return "This document no longer exists";
    default:
      return status === 404
        ? "Parsing is off in this environment"
        : "Could not parse this file.";
  }
}

/**
 * A file is outstanding when it has a path and has not reconciled — checked against
 * BOTH the server-rendered `status` and this session's own live result. Reading only
 * the `files` prop would leave the button showing stale work right after a run: props
 * don't update until `router.refresh()` lands, so a second click could re-post a file
 * this same tab just reconciled — landing a 409 the admin then reads as "another tab
 * got there first" about a file THIS tab just finished.
 */
function isOutstanding(f: ParseFileView, live: LiveState | undefined): boolean {
  if (f.path === null) return false;
  if (
    live?.kind === "done" &&
    live.report.outcome === "reconciled" &&
    live.report.stored
  ) {
    return false;
  }
  return ![
    "reconciled",
    "running_balances_verified",
    "source_verification_pending",
    "source_verification_failed",
  ].includes(f.status);
}

export function ParseRunner({
  endpoint,
  chainEndpoint,
  sourceResumeEndpoint,
  files,
  readFailed,
  enabled = true,
  renderFiles,
}: {
  endpoint: string;
  chainEndpoint?: string;
  sourceResumeEndpoint?: string;
  files: ParseFileView[];
  readFailed: boolean;
  enabled?: boolean;
  /** Client-side layout override: keeps the parse loop and its original indices intact. */
  renderFiles?: (
    rows: ParseRowView[],
    controls: React.ReactNode,
  ) => React.ReactNode;
}) {
  const router = useRouter();
  const [live, setLive] = React.useState<Record<number, LiveState>>({});
  const [running, setRunning] = React.useState(false);
  const [batchVerdict, setBatchVerdict] = React.useState<string | null>(null);
  const [sourceMessage, setSourceMessage] = React.useState<string | null>(null);
  const [sourceResuming, setSourceResuming] = React.useState(false);
  // A ref, not state: the loop reads it between awaits, and a state read there would
  // close over the value from the render that started the run.
  const stopRef = React.useRef(false);

  async function resumeSource() {
    if (!sourceResumeEndpoint) return;
    setSourceResuming(true);
    try {
      const response = await fetch(sourceResumeEndpoint, { method: "POST" });
      setSourceMessage(
        response.ok
          ? "Automatic checks queued."
          : "Could not resume checks. Refresh to see the current processing state.",
      );
      router.refresh();
    } catch {
      setSourceMessage("Could not resume checks. Try again.");
    } finally {
      setSourceResuming(false);
    }
  }

  /** Send one file. Returns nothing — the outcome lands in `live`. */
  async function parseOne(index: number, force: boolean) {
    setLive((prev) => ({ ...prev, [index]: { kind: "parsing" } }));
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(force ? { index, force: true } : { index }),
      });
      const data = (await res.json().catch(() => null)) as
        | (FileReport & { error?: string })
        | null;

      if (!res.ok || !data || data.error) {
        const message = messageFor(data?.error, res.status);
        setLive((prev) => ({ ...prev, [index]: { kind: "error", message } }));
        return;
      }
      setLive((prev) => ({ ...prev, [index]: { kind: "done", report: data } }));
    } catch {
      setLive((prev) => ({
        ...prev,
        [index]: { kind: "error", message: messageFor(undefined, 0) },
      }));
    }
  }

  async function run() {
    stopRef.current = false;
    setRunning(true);
    setBatchVerdict(null);

    const outstanding = files
      .map((f, i) => (isOutstanding(f, live[i]) ? i : -1))
      .filter((i) => i >= 0);

    for (const index of outstanding) {
      // Checked between files, never mid-request.
      if (stopRef.current) break;
      // Awaited one at a time — see the header. A Promise.all here would 524.
      await parseOne(index, false);
    }

    // The batch verdict is meaningless over anything less than the complete set, so it is
    // asked for once, at the end — not per file. Only the bank side has one: a CIS
    // statement carries no running balance, so there is nothing to chain.
    if (!stopRef.current && chainEndpoint) {
      try {
        const res = await fetch(chainEndpoint, { method: "POST" });
        const data = (await res.json().catch(() => null)) as {
          batch?: string;
        } | null;
        if (res.ok && data?.batch) setBatchVerdict(data.batch);
      } catch {
        // A missing verdict is not worth an error state: every per-file outcome is
        // already on screen and durable.
      }
    }

    setRunning(false);
    // Re-render the server tree so the card matches what is stored.
    router.refresh();
  }

  async function reparse(index: number) {
    if (
      !window.confirm(
        "This re-sends this statement to Anthropic. It already reconciled, so there is nothing to gain unless you know the stored result is wrong.",
      )
    ) {
      return;
    }
    setRunning(true);
    await parseOne(index, true);
    setRunning(false);
    router.refresh();
  }

  if (readFailed && !renderFiles) {
    return (
      <p className="mt-2 text-xs text-destructive" role="alert">
        Couldn't load parse state. Retry.
      </p>
    );
  }

  const outstandingCount = files.filter((f, i) =>
    isOutstanding(f, live[i]),
  ).length;

  const controls =
    enabled && !readFailed ? (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">
          AI parse
          {batchVerdict ? `: batch ${batchVerdict}` : ""}
        </span>
        <div className="flex items-center gap-2">
          {sourceResumeEndpoint &&
          files.some((f) => f.status === "source_verification_pending") &&
          !files.some((f) => f.status === "unparsed") ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={running || sourceResuming}
              onClick={resumeSource}
            >
              {sourceResuming ? "Resuming…" : "Resume automatic checks"}
            </Button>
          ) : null}
          {sourceMessage ? (
            <span role="status" className="text-xs text-muted-foreground">
              {sourceMessage}
            </span>
          ) : null}
          {running ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                stopRef.current = true;
              }}
            >
              <Square />
              Stop
            </Button>
          ) : null}
          {outstandingCount > 0 ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={running}
              onClick={run}
            >
              <Sparkles />
              {running
                ? "Parsing…"
                : `Parse ${outstandingCount} file${outstandingCount === 1 ? "" : "s"}`}
            </Button>
          ) : null}
        </div>
      </div>
    ) : null;

  if (renderFiles) {
    return renderFiles(
      files.map((file, index) => {
        const state = live[index];
        const reconciled =
          state?.kind === "done"
            ? state.report.outcome === "reconciled" && state.report.stored
            : file.status === "reconciled";
        return {
          file,
          index,
          label: readFailed
            ? { text: "Parse state unavailable", tone: "bad" as const }
            : describe(file, state),
          status: readFailed
            ? "Parse state unavailable"
            : state?.kind === "parsing"
              ? "Parsing…"
              : state?.kind === "error"
                ? "Failed"
                : state?.kind === "done"
                  ? !state.report.stored
                    ? "Not recorded"
                    : state.report.outcome === "reconciled"
                      ? "Reconciled"
                      : "Failed"
                  : (sourceStatusLabel(file.status) ??
                    (file.status === "reconciled"
                      ? "Reconciled"
                      : file.status === "failed"
                        ? "Failed"
                        : file.status === "held"
                          ? "Held (excluded)"
                          : file.status === "no_file"
                            ? "No stored file"
                            : "Not parsed")),
          action:
            enabled && !readFailed && reconciled && file.path && !running ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => reparse(index)}
              >
                Send again
              </Button>
            ) : null,
        };
      }),
      controls,
    );
  }

  return (
    <div className="mt-3 space-y-2 border-t border-border pt-3">
      {controls}

      <ul className="space-y-1">
        {files.map((f, i) => (
          // Keyed by index, not `path`: a non-null path carries no uniqueness
          // guarantee across a batch, while this list itself never reorders, inserts,
          // or removes — it is index-aligned 1:1 with the batch's fixed file list on
          // every render, and the index IS the identity the parse route addresses.
          <FileRow
            // biome-ignore lint/suspicious/noArrayIndexKey: list order is fixed by the batch.
            key={i}
            file={f}
            live={live[i]}
            busy={running}
            onReparse={() => reparse(i)}
          />
        ))}
      </ul>
    </div>
  );
}

/** One file's line: name, current state, and (for a reconciled file) a re-parse action. */
function FileRow({
  file,
  live,
  busy,
  onReparse,
}: {
  file: ParseFileView;
  live: LiveState | undefined;
  busy: boolean;
  onReparse: () => void;
}) {
  // The live result of this session wins over the server-rendered status; on refresh the
  // server value catches up.
  const label = describe(file, live);
  const reconciled =
    live?.kind === "done"
      ? live.report.outcome === "reconciled"
      : file.status === "reconciled";

  return (
    <li className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
      <span className="font-medium">{file.name}</span>
      <span className="flex items-center gap-2">
        <span
          className={
            label.tone === "bad" ? "text-destructive" : "text-muted-foreground"
          }
        >
          {label.text}
        </span>
        {reconciled && file.path && !busy ? (
          // "Send again" names the irreversible act plainly, matching the confirm
          // dialog's own wording below.
          <Button type="button" variant="ghost" size="sm" onClick={onReparse}>
            Send again
          </Button>
        ) : null}
      </span>
    </li>
  );
}

/** Human state for one file, preferring this session's live result. */
function describe(
  file: ParseFileView,
  live: LiveState | undefined,
): { text: string; tone: "ok" | "bad" } {
  if (live?.kind === "parsing") return { text: "Parsing…", tone: "ok" };
  if (live?.kind === "error") return { text: live.message, tone: "bad" };
  if (live?.kind === "done") {
    const r = live.report;
    if (!r.stored) {
      // The document WAS transmitted but nothing persisted, so a reload will show this
      // file as outstanding again. Saying "reconciled" here would be a success claim
      // with no row behind it.
      return { text: "Parsed but not recorded. Retry", tone: "bad" };
    }
    return r.outcome === "reconciled"
      ? { text: "Reconciled", tone: "ok" }
      : { text: detailText(r.reconCode, r.detail), tone: "bad" };
  }

  const sourceLabel = sourceStatusLabel(file.status);
  if (sourceLabel)
    return {
      text: sourceLabel,
      tone: file.status === "source_verification_failed" ? "bad" : "ok",
    };
  switch (file.status) {
    case "reconciled":
      return { text: "Reconciled", tone: "ok" };
    case "failed":
      return { text: detailText(file.reconCode, file.detail), tone: "bad" };
    case "no_file":
      return { text: "No stored file", tone: "bad" };
    default:
      return { text: "Not parsed", tone: "ok" };
  }
}

/** "code — detail", falling back to whichever is present. */
function detailText(code: string | null, detail: string | null): string {
  if (code && detail) return `${code}: ${detail}`;
  return code ?? detail ?? "Failed";
}

function sourceStatusLabel(status: ParseFileView["status"]): string | null {
  switch (status) {
    case "source_verification_pending":
      return "Checking statement against source";
    case "running_balances_verified":
      return "Running balances verified";
    case "source_verification_failed":
      return "Source check could not validate this statement";
    default:
      return null;
  }
}
