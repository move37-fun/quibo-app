import { JOURNEY_STATIONS, type JourneyStation, stepPathFor } from "./stations";

/**
 * Where a request for one step should actually go.
 *
 * AHEAD REDIRECTS, BEHIND IS SERVED — EXCEPT Documents, WHICH IS ALWAYS
 * SERVED. Its input is the subbie's own files, so they can legitimately return
 * at any point. Running ahead to Questions is different: it depends on uploaded and
 * categorized data that may not exist yet. The internal AI review stage
 * resolves to the status card on Documents.
 *
 * The target is always `position` itself, never a hardcoded later station,
 * which is what keeps a forward redirect from ever landing on `/questions`
 * while that station's own artefacts have not put the subbie there. In
 * practice `stepPathFor(position, …)` below is only ever reached with
 * `position` equal to `documents`, `ai_review` or
 * `questions` — each resolves to a page or its review anchor. `form`, the one station with
 * none, is also the LAST station, so it can never be "ahead" of any `here`
 * (`hereIndex <= positionIndex` is already true) and is always served before
 * this function would need to guess a route for it. `estimate`, the other
 * pageless station, is never returned by `positionFromArtifacts` at all (see
 * its own doc comment), so no caller here ever hands this function that
 * position either.
 *
 * PURE, and separate from the pages, so the rule is tested once rather than
 * four times.
 */
export function redirectTargetForStep(
  here: JourneyStation,
  position: JourneyStation,
  token: string,
): string | null {
  if (here === "documents") return null;
  const hereIndex = JOURNEY_STATIONS.indexOf(here);
  const positionIndex = JOURNEY_STATIONS.indexOf(position);
  if (hereIndex <= positionIndex) return null;
  return stepPathFor(position, token, { stepped: true, formReachable: true });
}
