"use client";

/**
 * Drives POST /api/admin/bank-statements/[batchId]/categorize for one batch, from the
 * Bank statements card on /admin/leads/[id]. Sits beside StatementParseRunner but is
 * much simpler: categorise groups money-out over the WHOLE batch in a single call (see
 * the route's own header for why — grouping per file would split one merchant across
 * unrelated files), so there is no per-file loop to mirror.
 *
 * ---------------------------------------------------------------------------
 * DISABLED UNLESS THE ROUTE WILL ACTUALLY ACCEPT IT.
 * ---------------------------------------------------------------------------
 * The route refuses several ways (409 batch_incomplete, 409 lead_missing_tax_year, ...)
 * anyway, but a button that always fails reads as broken software. `disabledReason` is
 * computed server-side by `categorizeDisabledReason` (lib/admin/lead-detail.ts), which
 * models every one of the route's always-refuse paths this component doesn't need a DB
 * call to check — this component just renders it, it never re-derives readiness.
 * `null` means the route should accept the request.
 *
 * ---------------------------------------------------------------------------
 * FORCE SITS BEHIND A CONFIRM THAT NAMES THE COST.
 * ---------------------------------------------------------------------------
 * Re-sending an already-categorised batch re-transmits every merchant's narrative to
 * Anthropic again. The route's own guard (409 already_categorised unless force: true)
 * is what actually enforces this — curl still works, and two open tabs are two
 * callers — so the confirm here exists only to stop a human being surprised, exactly
 * like StatementParseRunner's "Send again".
 *
 * ---------------------------------------------------------------------------
 * NEVER RENDERS A MERCHANT KEY, NARRATIVE OR AMOUNT.
 * ---------------------------------------------------------------------------
 * Failure copy is mapped from the route's `error` discriminant, never its prose
 * (which could in principle change to include operator detail later); the success
 * report shows only the counts CategorizeReport itself carries.
 */

import { Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { Button } from "@/components/ui/button";

/** What the categorise route returns on success. Mirrors its exported CategorizeReport. */
interface CategorizeReport {
  batchId: string;
  merchants: number;
  proposed: number;
  personal: number;
  unplaceable: number;
  neverAllowable: number;
  /** False means the narratives WERE transmitted but nothing persisted — see the route. */
  stored: boolean;
}

type RunState =
  | { kind: "idle" }
  | { kind: "running" }
  | { kind: "done"; report: CategorizeReport }
  | { kind: "error"; message: string };

/**
 * Failure copy by server error CODE — never the server's human prose. Mirrors
 * StatementParseRunner's messageFor. Every discriminant the route can return (see its
 * header comment / task-4 report) is named here so nothing falls through to the
 * generic default without an explicit reason.
 */
function messageFor(code: string | undefined, status: number): string {
  switch (code) {
    case "not_configured":
      return "ANTHROPIC_API_KEY isn't set";
    case "lead_read_failed":
      return "Can't read this lead's tax year. Retry";
    case "lead_missing_tax_year":
      return "This lead has no tax year on file";
    case "read_failed":
      return "Can't check what's already parsed. Retry";
    case "proposals_read_failed":
      return "Can't check what's already categorised. Retry";
    case "batch_incomplete":
      return "Not every file in this batch is reconciled yet";
    case "batch_unchained":
      // Distinct from batch_incomplete on purpose: every file HAS reconciled, and
      // the run still has a hole, an overlap or a balance break. Names no file,
      // date or balance — the batch-chain runner above is where that is read.
      return "These statements don't join up. Check the batch chain first";
    case "batch_period_unreadable":
      // One statement, no period dates. Deliberately does NOT say "don't join
      // up": there is nothing to join, and that wording sent operators looking
      // for a month that was never missing. Re-parsing is the action, since the
      // dates are on the document even when the transcription missed them.
      return "Couldn't read this statement's period dates. Re-parse the file";
    case "no_money_out":
      return "No money-out lines to categorise";
    case "already_categorised":
      return "Already categorised (another tab got there first)";
    case "audit_unavailable":
      return "Can't log this. Retry";
    case "prompt_unavailable":
      return "The AI prompt is unavailable. Retry or ask an administrator";
    case "transport_failed":
      return "Processing stopped. Check the AI request record and review hold before retrying";
    case "invalid_review_evidence":
      return "Record at least 10 characters of review evidence";
    case "invalid_response":
      return "Anthropic's response didn't validate. Retry";
    case "forbidden":
      return "Not allowed";
    default:
      return status === 404
        ? "Categorising is off in this environment"
        : "Could not categorise this batch.";
  }
}

export function CategorizeButton({
  batchId,
  disabledReason,
  alreadyCategorized,
  controlled = false,
  reviewNeeded = false,
  appearance = "default",
}: {
  batchId: string;
  /** Why the button can't be used yet, or `null` when the route should accept it. */
  disabledReason: string | null;
  alreadyCategorized: boolean;
  controlled?: boolean;
  reviewNeeded?: boolean;
  /** Document modal action layout with the batch-wide effect explained beside the button. */
  appearance?: "default" | "document";
}) {
  const router = useRouter();
  const [state, setState] = React.useState<RunState>({ kind: "idle" });

  /** POST the batch. `force` is only ever true once the caller has confirmed. */
  async function run(force: boolean, reviewEvidence?: string) {
    setState({ kind: "running" });
    try {
      const res = await fetch(
        `/api/admin/bank-statements/${batchId}/categorize`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(force ? { force: true, reviewEvidence } : {}),
        },
      );
      const data = (await res.json().catch(() => null)) as
        | (CategorizeReport & { error?: string })
        | null;
      if (!res.ok || !data || data.error) {
        setState({
          kind: "error",
          message: messageFor(data?.error, res.status),
        });
      } else {
        setState({ kind: "done", report: data });
      }
    } catch {
      setState({ kind: "error", message: messageFor(undefined, 0) });
    }
    // Re-render the server tree so `disabled`/`alreadyCategorized` catch up with what
    // is now stored — matches StatementParseRunner's reparse().
    router.refresh();
  }

  function onClick() {
    if (alreadyCategorized || reviewNeeded) {
      // Names the cost, per the brief — the route's guard is the actual enforcement;
      // this is only so a human isn't surprised.
      if (
        !window.confirm(
          "This re-sends every merchant on this batch to Anthropic. Do it only if the last run was wrong.",
        )
      ) {
        return;
      }
      const reviewEvidence = controlled
        ? window
            .prompt(
              "Record why a second model send is approved after checking the previous request and result (at least 10 characters).",
            )
            ?.trim()
        : undefined;
      if (controlled && (!reviewEvidence || reviewEvidence.length < 10)) return;
      void run(true, reviewEvidence);
      return;
    }
    void run(false);
  }

  const running = state.kind === "running";

  return (
    <div
      className={
        appearance === "document"
          ? "space-y-2 py-3"
          : "mt-3 space-y-2 border-t border-border pt-3"
      }
    >
      <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
        <span
          className={
            appearance === "document"
              ? "text-sm text-muted-foreground"
              : "text-xs font-medium text-muted-foreground"
          }
        >
          {appearance === "document"
            ? reviewNeeded
              ? "Review the previous AI request before approving another send."
              : alreadyCategorized
                ? "Rerun AI categorisation for all documents in this upload. You'll confirm before merchant details are sent again."
                : "Ask AI to assign expense categories to merchants across all documents in this upload."
            : "AI categorise"}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="shrink-0"
          disabled={disabledReason !== null || running}
          onClick={onClick}
        >
          <Sparkles />
          {running
            ? "Categorising…"
            : reviewNeeded
              ? "Review and retry"
              : alreadyCategorized
                ? "Re-categorise"
                : "Categorise"}
        </Button>
      </div>
      {disabledReason !== null ? (
        <p className="text-xs text-muted-foreground">{disabledReason}</p>
      ) : null}
      {state.kind === "error" ? (
        <p className="text-xs text-destructive" role="alert">
          {state.message}
        </p>
      ) : null}
      {state.kind === "done" ? (
        <p className="text-xs text-muted-foreground">
          {state.report.merchants} merchant
          {state.report.merchants === 1 ? "" : "s"}: {state.report.proposed}{" "}
          proposed, {state.report.personal} personal, {state.report.unplaceable}{" "}
          unplaceable, {state.report.neverAllowable} never allowable.
          {!state.report.stored ? " Not recorded. Retry." : ""}
        </p>
      ) : null}
    </div>
  );
}
