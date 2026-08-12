"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import type { SecondCheckFlag } from "@/lib/recompute/second-check";
import type { RecomputeResult } from "@/lib/recompute/types";
import { AuthorisationSummary } from "./AuthorisationSummary";

/**
 * Client boundary around AuthorisationSummary — the piece that turns the
 * "Authorise this figure" button into a persisted act.
 *
 * Exists for the same reason LiveQuestionsFlow does: the questions page is a
 * server component, so it cannot hand a function prop to a client component.
 * This wrapper owns the fetch, the in-flight guard and the error line, and
 * leaves the summary itself presentational.
 *
 * `leadId` is this component's own CLAIM, exactly like the request body the API
 * route receives. The route re-derives session ownership AND recomputes the
 * figure from stored answers before writing anything — nothing this component
 * sends is trusted, and it deliberately does not send the total at all.
 */
export function AuthoriseAction({
  leadId,
  result,
  applied,
  flags,
  authorised,
}: {
  leadId: string;
  result: RecomputeResult;
  applied: AppliedAnswers;
  flags: readonly SecondCheckFlag[];
  authorised: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  // Two separate pieces of state, not one. `pending` guards the in-flight
  // window; `justAuthorised` covers the gap between a successful POST and the
  // server re-render that will pass `authorised` as a prop. Without the second
  // one the button reappears for the moment the refresh takes, on a screen
  // whose whole job is that the customer can trust what it says.
  const [pending, setPending] = useState(false);
  const [justAuthorised, setJustAuthorised] = useState(false);

  async function handleAuthorise() {
    // `return_authorisations` is append-only, so a double submit writes two
    // rows that can never be cleaned up. Cheap to prevent, impossible to undo.
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      const res = await fetch("/api/dashboard/authorise", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ leadId }),
      });
      if (!res.ok) {
        setError(
          "We couldn't record that just now — please try again in a moment.",
        );
        setPending(false);
        return;
      }
    } catch {
      setError("Network error — please try again in a moment.");
      setPending(false);
      return;
    }
    setJustAuthorised(true);
    // Re-runs the page server-side, which re-reads the store and renders the
    // authorised state from the row that now exists.
    router.refresh();
  }

  const isAuthorised = authorised || justAuthorised;

  return (
    <div className="flex flex-col gap-3">
      {error && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      )}
      <AuthorisationSummary
        result={result}
        applied={applied}
        flags={flags}
        authorised={isAuthorised}
        // Withheld once authorised so the summary renders its confirmation
        // rather than the button — the component treats an absent handler as
        // "there is nowhere to send this", which is exactly true here.
        onAuthorise={isAuthorised ? undefined : handleAuthorise}
      />
    </div>
  );
}
