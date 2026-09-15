import { JOURNEY_STATIONS, type JourneyStation, stepPathFor } from "./stations";

/**
 * Where a request for one step should actually go.
 *
 * AHEAD REDIRECTS, BEHIND IS SERVED. Running ahead means asking for a screen
 * whose inputs do not exist yet, which is at best an empty page and at worst a
 * 404. Falling behind is ordinary and wanted: sending another statement a week
 * later is the single most common thing a returning subbie does.
 *
 * ⛔ RETURNS NULL RATHER THAN A BEST GUESS whenever the position has no page.
 * A redirect into a route that does not exist is strictly worse than serving a
 * page that works, because the subbie was already somewhere valid. This is
 * also what keeps a forward redirect from ever landing on `/questions` while
 * that station's own artefacts have not put the subbie there: the target is
 * always `position` itself, so the only way to redirect to `questions` is for
 * the position to genuinely BE `questions` (or later, in which case
 * `stepPathFor` answers for whichever later station is actually reachable).
 *
 * PURE, and separate from the pages, so the rule is tested once rather than
 * four times.
 */
export function redirectTargetForStep(
  here: JourneyStation,
  position: JourneyStation,
  token: string,
): string | null {
  const hereIndex = JOURNEY_STATIONS.indexOf(here);
  const positionIndex = JOURNEY_STATIONS.indexOf(position);
  if (hereIndex <= positionIndex) return null;
  return stepPathFor(position, token, { stepped: true });
}
