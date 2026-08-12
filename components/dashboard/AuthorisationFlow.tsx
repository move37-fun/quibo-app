"use client";

import { useState } from "react";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import type { SecondCheckFlag } from "@/lib/recompute/second-check";
import type { RecomputeResult } from "@/lib/recompute/types";
import { AuthorisationSummary } from "./AuthorisationSummary";

/**
 * The thin client bridge around `AuthorisationSummary` — it owns POSTing the
 * authorisation and nothing else, exactly as `LiveQuestionsFlow` does for
 * answers.
 *
 * It sends ONLY the lead id. The figure is recomputed server-side; posting the
 * number back would let a customer authorise any figure they liked, and it
 * would render perfectly everywhere afterwards.
 */
export function AuthorisationFlow({
  leadId,
  result,
  applied,
  flags,
}: {
  leadId: string;
  result: RecomputeResult;
  applied: AppliedAnswers;
  flags: readonly SecondCheckFlag[];
}) {
  const [state, setState] = useState<"idle" | "saving" | "done" | "failed">(
    "idle",
  );

  async function authorise() {
    setState("saving");
    try {
      const res = await fetch("/api/dashboard/authorise", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ leadId }),
      });
      setState(res.ok ? "done" : "failed");
    } catch {
      setState("failed");
    }
  }

  if (state === "done") {
    return (
      <div className="flex flex-col gap-4">
        <p data-slot="authorised-notice" className="text-sm">
          Thanks — we&apos;ve recorded that you&apos;re happy with this figure.
          We&apos;ll be in touch before anything is filed.
        </p>
        {/* Still shown afterwards: the customer has just authorised a number
            and taking it off screen the moment they do is exactly when they
            most want to re-read it. */}
        <AuthorisationSummary result={result} applied={applied} flags={flags} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {state === "failed" && (
        <p data-slot="authorise-error" className="text-sm text-destructive">
          We couldn&apos;t record that just now. Please try again — nothing
          you&apos;ve answered has been lost.
        </p>
      )}
      <AuthorisationSummary
        result={result}
        applied={applied}
        flags={flags}
        // Disabled while in flight by omitting the handler would hide the
        // button entirely (that is the provisional signal), so the guard is
        // inside `authorise` instead: a second click while saving re-POSTs,
        // and the table is append-only, so it would write a duplicate row.
        onAuthorise={state === "saving" ? () => {} : authorise}
      />
    </div>
  );
}
