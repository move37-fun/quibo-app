import { JOURNEY_STATIONS, type JourneyStation, stepPathFor } from "./stations";

/**
 * Where a request for one step should actually go.
 *
 * AHEAD REDIRECTS, BEHIND IS SERVED — EXCEPT `bank_documents`, WHICH IS
 * ALWAYS SERVED (fixed 15 Sep 2026). Running ahead of `ai_review` or
 * `questions` means asking for a screen whose inputs genuinely do not exist
 * yet (nothing has been parsed, nothing has been categorised), which is at
 * best an empty page and at worst a 404. `bank_documents` is different in the
 * same way `cis_documents` already is: its input is the subbie's own files,
 * so they can legitimately go there at any time, exactly as they can go back
 * to `cis_documents` — see `passed_without_sending` in stations.ts, which
 * exists precisely because both document steps are skippable. Before this
 * fix, a subbie standing on the CIS step with nothing to send had no working
 * control forward: the page's own Next button, the skip button, and the
 * rail's own "Bank documents" link all redirected straight back here, because
 * the guard read "ahead of my position" as "not ready yet" for a station
 * whose input never depends on the position at all. Falling BEHIND any
 * station is ordinary and wanted: sending another statement a week later is
 * the single most common thing a returning subbie does.
 *
 * The target is always `position` itself, never a hardcoded later station,
 * which is what keeps a forward redirect from ever landing on `/questions`
 * while that station's own artefacts have not put the subbie there. In
 * practice `stepPathFor(position, …)` below is only ever reached with
 * `position` equal to `cis_documents`, `bank_documents`, `ai_review` or
 * `questions` — every one of which has a page. `form`, the one station with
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
  // `bank_documents` is always servable, whatever the position — see above.
  if (here === "bank_documents") return null;
  const hereIndex = JOURNEY_STATIONS.indexOf(here);
  const positionIndex = JOURNEY_STATIONS.indexOf(position);
  if (hereIndex <= positionIndex) return null;
  return stepPathFor(position, token, { stepped: true, formReachable: true });
}
