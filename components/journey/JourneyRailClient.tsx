"use client";

import { useEffect, useState } from "react";
import { JourneyRail } from "@/components/journey/JourneyRail";
import type { Step } from "@/lib/calculator/steps";
import {
  furthestPosition,
  type JourneyArtifacts,
  type JourneyKnowledge,
  type JourneyNavSource,
  journeyStationsFrom,
  positionFromArtifacts,
  positionFromStep,
} from "@/lib/journey/stations";

/** What the route sends: presence, never counts. */
interface Presence {
  cisDocumentsReceived: boolean;
  hasStatementBatch: boolean;
  hasParsedStatement: boolean;
  hasAnswer: boolean;
  hasDeclaration: boolean;
}

/** Widen presence back into the artefact shape the pure module reads. */
function artifactsFrom(presence: Presence): JourneyArtifacts {
  return {
    cisDocumentsReceived: presence.cisDocumentsReceived,
    statementBatchCount: presence.hasStatementBatch ? 1 : 0,
    parsedStatementCount: presence.hasParsedStatement ? 1 : 0,
    answerCount: presence.hasAnswer ? 1 : 0,
    declarationCount: presence.hasDeclaration ? 1 : 0,
  };
}

/**
 * The journey rail inside the calculator.
 *
 * TWO FEEDERS, ONE RAIL. Pre-capture there is no lead, so the rail runs on the
 * step alone: that is the calculator's first screen, and it is where the whole
 * "it is only six stops" reassurance has to land. Once a `leadId` exists the
 * artifacts are fetched, and `furthestPosition` takes the later of the two, so
 * revisiting an earlier step never walks the rail backwards.
 *
 * ONE FETCH, ON MOUNT, NEVER POLLED, and it re-runs only when the lead id
 * changes: the step changing does not need fresh counts.
 *
 * NO LOADING STATE, deliberately. A skeleton that resolves to nothing is a
 * flash of a promise we may not be able to keep.
 */
export function JourneyRailClient({
  leadId,
  step,
  formReachable,
}: {
  leadId: string | null;
  step: Step;
  formReachable: boolean;
}) {
  const [knowledge, setKnowledge] = useState<JourneyKnowledge>({
    kind: "no_lead",
  });
  // Whether there is a tokenised journey to go back to. `undefined` means no,
  // which is also what a failed read degrades to: a rail that states where the
  // case is but offers no link is the behaviour this component had before, and
  // is strictly better than a link that 303s to the landing page.
  const [nav, setNav] = useState<JourneyNavSource | undefined>(undefined);

  useEffect(() => {
    if (!leadId) {
      setKnowledge({ kind: "no_lead" });
      setNav(undefined);
      return;
    }

    // `cancelled` rather than an AbortController: the request is tiny and the
    // only thing that must not happen is a setState after unmount.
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
        if (!response.ok) {
          if (!cancelled) {
            setKnowledge({ kind: "unreadable" });
            setNav(undefined);
          }
          return;
        }
        const body = (await response.json()) as {
          presence?: Presence | null;
          hasToken?: boolean;
        };
        if (cancelled) return;
        setKnowledge(
          body?.presence
            ? { kind: "known", artifacts: artifactsFrom(body.presence) }
            : { kind: "unreadable" },
        );
        // The route answers a boolean, never the token itself: this component
        // must never hold, store or pass the credential along.
        setNav(
          body?.hasToken === true ? { kind: "resume", leadId } : undefined,
        );
      } catch {
        // Nothing to log from a customer's browser.
        if (!cancelled) {
          setKnowledge({ kind: "unreadable" });
          setNav(undefined);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [leadId]);

  const position = furthestPosition(
    positionFromStep(step),
    knowledge.kind === "known"
      ? positionFromArtifacts(knowledge.artifacts)
      : null,
  );

  const stations = journeyStationsFrom(knowledge, position, {
    formReachable,
    nav,
  });
  if (!stations) return null;

  // The spacing lives HERE rather than on the caller's wrapper: this component
  // returns null on the two gates and on an unreadable fetch, and a wrapper the
  // parent renders unconditionally left 1.5rem of dead space at the top of the
  // calculator card in exactly those cases.
  return (
    <div className="mb-6">
      <JourneyRail stations={stations} />
    </div>
  );
}
