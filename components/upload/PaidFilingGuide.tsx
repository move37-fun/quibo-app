"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import type { OnlineHandover } from "@/lib/filing/online-handover";
import type { CaseOwnership } from "@/lib/upload/case-ownership";
import { OnlineFilingTable } from "./OnlineFilingTable";
import { OnlineFilingWalkthrough } from "./OnlineFilingWalkthrough";

/** Read-only recovery: every request rechecks ownership, payment and the saved purchase. */
export function PaidFilingGuide({
  ownership,
  revisionId,
  filed = false,
}: {
  ownership: CaseOwnership;
  revisionId?: string;
  filed?: boolean;
}) {
  const [handover, setHandover] = useState<OnlineHandover | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const kind = ownership.kind;
  const subject =
    ownership.kind === "token" ? ownership.token : ownership.leadId;
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt explicitly retries the same saved purchase after a failed request.
  useEffect(() => {
    let active = true;
    setHandover(null);
    setError(false);
    const proof: CaseOwnership =
      kind === "token" ? { kind, token: subject } : { kind, leadId: subject };
    void (async () => {
      try {
        const response = await fetch("/api/prepared-return?format=boxes", {
          method: "POST",
          cache: "no-store",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            ownership: proof,
            ...(revisionId ? { revisionId } : {}),
          }),
        });
        if (!response.ok) throw new Error("unavailable");
        const body = await response.json();
        if (!body.ok || !body.handover || !Array.isArray(body.handover.figures))
          throw new Error("unavailable");
        if (active) setHandover(body.handover);
      } catch {
        if (active) setError(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [kind, subject, revisionId, attempt]);
  if (error)
    return (
      <div className="space-y-3">
        <p role="alert" className="text-sm text-destructive">
          Your payment is saved. We couldn’t load your filing table just now.
          Please try again.
        </p>
        <Button
          variant="outline"
          onClick={() => setAttempt((value) => value + 1)}
        >
          Try loading my table again
        </Button>
      </div>
    );
  if (!handover)
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Loading your saved filing table…
      </p>
    );
  return (
    <div className="space-y-6">
      <OnlineFilingTable handover={handover} />
      <OnlineFilingWalkthrough handover={handover} filed={filed} />
    </div>
  );
}
