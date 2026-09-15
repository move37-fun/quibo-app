"use client";

import { JourneyRail } from "@/components/journey/JourneyRail";
import type { Step } from "@/lib/calculator/steps";
import { journeyStationsFrom, positionFromStep } from "@/lib/journey/stations";

/**
 * The journey rail inside the calculator.
 *
 * PURE AND STEP-DRIVEN, WITH NO FETCH. The calculator never reaches a lead id:
 * every screen that used to come after capture (CIS and bank-statement upload,
 * questions, the prepared return) now lives behind the tokenised
 * `/upload/[token]` link, so there is no lead to look artefacts up for and
 * nothing to poll. A lead id is not a credential, and the route this used to
 * call on one alone (`/api/case/progress`) is deleted alongside this fetch.
 * Knowledge is always `{ kind: "no_lead" }`, so the rail draws from
 * `positionFromStep(step)` alone.
 *
 * NO LOADING STATE, deliberately. A skeleton that resolves to nothing is a
 * flash of a promise we may not be able to keep.
 */
export function JourneyRailClient({
  step,
  formReachable,
}: {
  step: Step;
  formReachable: boolean;
}) {
  const position = positionFromStep(step);
  const stations = journeyStationsFrom({ kind: "no_lead" }, position, {
    formReachable,
    // Literal `false`, never imported: `readEnv` reaches
    // `getCloudflareContext()`, which does not exist in the browser. This
    // component carries no `nav` source either, so the value never actually
    // reaches `navFor`.
    stepped: false,
  });
  if (!stations) return null;

  // The spacing lives HERE rather than on the caller's wrapper: this component
  // returns null on the two gates, and a wrapper the parent renders
  // unconditionally left 1.5rem of dead space at the top of the calculator card
  // in exactly that case.
  return (
    <div className="mb-6">
      <JourneyRail stations={stations} />
    </div>
  );
}
