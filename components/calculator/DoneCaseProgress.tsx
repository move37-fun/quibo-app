"use client";

import { useEffect, useState } from "react";
import { CaseProgress } from "@/components/upload/CaseProgress";
import { CASE_STAGES, type CaseStage } from "@/lib/case-status/progress";

/**
 * "Where is my case?" on the calculator's done screen.
 *
 * The done screen is reached client-side after the upload steps, so the stage has
 * to be fetched rather than server-rendered: at page load the case is always
 * `awaiting_documents`, which is wrong by the time this screen appears.
 *
 * IT RENDERS NOTHING ON EVERY FAILURE, and there are four of them — a rejected
 * fetch, a non-OK response, `stage: null` (the counts could not be read) and a
 * stage string this build has no copy for. Absent is the correct fallback for all
 * four, because the only alternative CaseProgress can draw from a missing stage is
 * "we're waiting for your documents" — which, shown to someone who has just
 * uploaded, reads as though we lost them.
 *
 * NO LOADING STATE, deliberately. A skeleton that resolves to nothing is a flash of
 * a promise we may not be able to keep, and this panel sits below copy that already
 * confirms the capture.
 *
 * ONE FETCH, ON MOUNT, NEVER POLLED. The coarse stage cannot change while this
 * screen is open — every input to it only accumulates, and nothing on this screen
 * uploads anything. The per-file watched list that DOES poll is a different surface
 * on a different door.
 *
 * `CaseProgress` is a plain function component with no hooks, no data access and no
 * `server-only` import anywhere in its graph, so rendering it from here is safe.
 */
export function DoneCaseProgress({ leadId }: { leadId: string }) {
  const [stage, setStage] = useState<CaseStage | null>(null);

  useEffect(() => {
    // `cancelled` rather than an AbortController: the request is tiny and the only
    // thing that must not happen is a setState after unmount.
    let cancelled = false;

    void (async () => {
      try {
        const response = await fetch("/api/case/progress", {
          method: "POST",
          headers: { "content-type": "application/json" },
          // In the BODY, not the URL. A lead id in a query string would land in
          // edge logs and in the document URL's neighbourhood for no gain.
          body: JSON.stringify({ leadId }),
        });
        if (!response.ok) return;
        const body = (await response.json()) as { stage?: unknown };
        // Validated against the stages this build actually has copy for, not cast:
        // CASE_STAGE_COPY is a Record over the union, so an unknown value would
        // index to undefined and throw inside CaseProgress.
        if (!cancelled && CASE_STAGES.includes(body?.stage as CaseStage)) {
          setStage(body.stage as CaseStage);
        }
      } catch {
        // Absent is the fallback. Nothing to log from a customer's browser.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [leadId]);

  if (!stage) return null;
  return <CaseProgress stage={stage} />;
}
